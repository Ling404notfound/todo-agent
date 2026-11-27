import { chatReplySchema, type ChatMessage, type ChatReply } from "../shared/chat.ts";

export async function requestReply(messages: ChatMessage[]): Promise<ChatReply> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: messages.map((message) =>
        message.role === "user"
          ? { role: message.role, content: message.content }
          : { role: message.role, content: message.content, selectionId: message.selectionId },
      ),
    }),
  });
  if (!response.ok) throw new Error("暂时无法发送，请重试。");

  const body: unknown = await response.json();
  const parsed = chatReplySchema.safeParse(body);
  if (parsed.success) return parsed.data;

  // 无法识别的附加事件不影响旧版纯文本回复。
  if (
    typeof body === "object" &&
    body !== null &&
    "reply" in body &&
    typeof body.reply === "string"
  ) {
    return { reply: body.reply };
  }
  throw new Error("智能体未返回可读取的回复。");
}
