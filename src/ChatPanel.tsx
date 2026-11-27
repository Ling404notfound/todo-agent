import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChatHistory, type DisplayMessage } from "./ChatHistory.tsx";
import { requestReply } from "./chat-client.ts";

const shortcuts = [
  { label: "今日到期", prompt: "今天有哪些任务到期？" },
  { label: "逾期任务", prompt: "看看我的逾期任务" },
];

function isSendShortcut(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  return event.key === "Enter" && !event.shiftKey && !composing;
}

export function ChatPanel({
  onTasksChanged,
  focusRequest,
}: {
  onTasksChanged: () => Promise<void>;
  focusRequest: number;
}) {
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; resend?: string }>();
  const input = useRef<HTMLTextAreaElement>(null);
  const locked = useRef(false);
  const draftRevision = useRef(0);

  useEffect(() => {
    if (focusRequest) input.current?.focus();
  }, [focusRequest]);

  function fillExample(text: string) {
    draftRevision.current += 1;
    setDraft(text);
    input.current?.focus();
  }

  async function send(text: string, fromDraft = false) {
    const content = text.trim();
    if (!content || locked.current) return;

    locked.current = true;
    const revision = draftRevision.current;
    const outgoing: DisplayMessage[] = [...messages, { role: "user", content }];
    setMessages(outgoing);
    if (fromDraft) setDraft("");
    setPending(true);
    setError(undefined);
    try {
      const answer = await requestReply(outgoing);
      const unavailable = answer.events?.find((event) => event.kind === "unavailable");
      if (unavailable) {
        fail("TaskFlow AI 暂不可用，请稍后重试。");
      } else {
        setMessages([
          ...outgoing,
          {
            role: "assistant",
            content: answer.reply,
            selectionId: answer.selectionId,
            events: answer.events,
          },
        ]);
      }
    } catch {
      fail("发送失败，暂时无法确认结果。重试前请核对任务清单。");
    } finally {
      // 网络失败时，服务端仍可能已经写入任务。
      void onTasksChanged().catch(() => undefined);
      locked.current = false;
      setPending(false);
      if (fromDraft) requestAnimationFrame(() => input.current?.focus());
    }

    function fail(message: string) {
      setMessages(messages);
      const canRestore = fromDraft && revision === draftRevision.current;
      if (canRestore) setDraft(text);
      setError({ message, resend: canRestore ? undefined : content });
    }
  }

  return (
    <aside className="chat-panel" aria-label="TaskFlow AI">
      <div className="chat-heading">
        <img className="chat-avatar" src="/taskflow.svg" alt="" />
        <div className="chat-heading-copy">
          <h2>TaskFlow AI</h2>
          <span>任务助手</span>
        </div>
      </div>
      <ChatHistory
        messages={messages}
        pending={pending}
        onExample={fillExample}
        onChoose={(text) => void send(text)}
      />
      <div className="chat-compose">
        <div className="chat-shortcuts">
          {shortcuts.map(({ label, prompt }) => (
            <button key={label} type="button" disabled={pending} onClick={() => void send(prompt)}>
              {label}
            </button>
          ))}
        </div>
        {error && (
          <div className="chat-error" role="alert">
            <span>{error.message}</span>
            {error.resend && (
              <button type="button" disabled={pending} onClick={() => void send(error.resend!)}>
                重发上一条
              </button>
            )}
          </div>
        )}
        <form
          className="chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send(draft, true);
          }}
        >
          <textarea
            ref={input}
            aria-label="消息"
            placeholder="告诉 TaskFlow AI 你的计划…"
            rows={2}
            maxLength={4000}
            value={draft}
            onChange={(event) => {
              draftRevision.current += 1;
              setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (isSendShortcut(event)) {
                event.preventDefault();
                void send(draft, true);
              }
            }}
          />
          <button
            className="chat-send"
            disabled={pending || !draft.trim()}
            type="submit"
            aria-label="发送消息"
          >
            {pending ? "发送中" : "发送"}
          </button>
        </form>
        <small className="chat-hint">Enter 发送 · Shift + Enter 换行</small>
      </div>
    </aside>
  );
}
