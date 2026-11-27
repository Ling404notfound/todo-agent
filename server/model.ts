import OpenAI from "openai";
import type {
  ChatCompletionFunctionTool,
  ChatCompletionMessage,
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionToolChoiceOption,
} from "openai/resources/chat/completions";

export type ModelMessage = ChatCompletionMessageParam;
export type ModelReply = Pick<ChatCompletionMessage, "content" | "tool_calls">;
export type ToolCall = ChatCompletionMessageFunctionToolCall;
export type ModelToolChoice = ChatCompletionToolChoiceOption;
type ModelRequest = { signal: AbortSignal; timeout: number };
export type Complete = (
  messages: ModelMessage[],
  tools: ChatCompletionFunctionTool[],
  toolChoice?: ModelToolChoice,
  request?: ModelRequest,
) => Promise<ModelReply>;

export const maxModelRequestMs = 12_000;
export const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";

export const missingModelKey = "请在 .env 中设置 DEEPSEEK_API_KEY 后重启服务。";

export function getModelClient(
  apiKey = process.env.DEEPSEEK_API_KEY,
  fetch?: typeof globalThis.fetch,
): OpenAI {
  if (!apiKey?.trim()) throw new Error(missingModelKey);
  return new OpenAI({
    apiKey,
    baseURL: "https://api.deepseek.com",
    timeout: maxModelRequestMs,
    maxRetries: 0,
    logLevel: "off",
    fetch,
  });
}

export function createModelCompletion(options?: {
  apiKey: string;
  fetch: typeof globalThis.fetch;
}): Complete {
  return async (messages, tools, toolChoice, request) => {
    const client = getModelClient(options?.apiKey, options?.fetch);
    const completion = await client.chat.completions.create(
      {
        model,
        messages,
        tools,
        tool_choice: toolChoice,
        reasoning_effort: "none",
        max_tokens: 768,
      },
      request,
    );
    const message = completion.choices[0]?.message;
    if (!message) throw new Error("模型未返回消息。");
    return message;
  };
}
