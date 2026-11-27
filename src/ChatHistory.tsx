import { useEffect, useRef } from "react";
import type { ChatEvent, ChatMessage } from "../shared/chat.ts";
import type { Task } from "../shared/task.ts";

export type DisplayMessage = ChatMessage & { events?: ChatEvent[] };

const priority = { low: "低优先级", medium: "中优先级", high: "高优先级" };
const effort = { small: "小工作量", medium: "中工作量", large: "大工作量" };

function TaskLines({ tasks, numbered = false }: { tasks: Task[]; numbered?: boolean }) {
  return (
    <ul className="chat-task-list">
      {tasks.map((task, index) => {
        const meta = [
          task.done ? "已完成" : "待办",
          task.dueDate,
          typeof task.priority === "string" && priority[task.priority],
          task.effort && effort[task.effort],
        ].filter(Boolean);
        return (
          <li key={task.id}>
            <span>
              {numbered && `${index + 1}. `}
              {task.title}
            </span>
            <small className="chat-task-meta">{meta.join(" · ")}</small>
          </li>
        );
      })}
    </ul>
  );
}

function ChatEventCard({
  event,
  canChoose,
  onChoose,
}: {
  event: ChatEvent;
  canChoose: boolean;
  onChoose: (text: string) => void;
}) {
  switch (event.kind) {
    case "result":
      return (
        <section className={event.ok ? "chat-event" : "chat-event chat-event-failed"}>
          <strong>{event.message}</strong>
          {!!event.tasks?.length && <TaskLines tasks={event.tasks} />}
        </section>
      );
    case "list":
      return (
        <section className="chat-event">
          <strong>任务清单 · {event.tasks.length} 项</strong>
          {!!event.tasks.length && <TaskLines tasks={event.tasks} numbered />}
        </section>
      );
    case "choices":
      return (
        <section className="chat-event">
          <strong>请选择对应任务</strong>
          <div className="chat-actions">
            {event.items.map(({ number, task, parentTitle }) => (
              <button
                type="button"
                key={task.id}
                disabled={!canChoose}
                onClick={() => onChoose(`第 ${number} 条`)}
              >
                {number}. {task.title}
                {parentTitle && <small className="chat-task-meta">{parentTitle}</small>}
              </button>
            ))}
          </div>
        </section>
      );
    case "delete":
      return (
        <section className="chat-event chat-event-failed">
          <strong>删除「{event.title}」</strong>
          <TaskLines tasks={event.children} />
          <div className="chat-actions">
            {["删除全部", "保留子任务", "取消"].map((choice) => (
              <button
                className={choice === "删除全部" ? "chat-action-danger" : undefined}
                type="button"
                key={choice}
                disabled={!canChoose}
                onClick={() => onChoose(choice)}
              >
                {choice}
              </button>
            ))}
          </div>
        </section>
      );
    case "unavailable":
      return <p className="chat-error">{event.message}</p>;
  }
}

const examples = [
  { label: "记录任务", prompt: "帮我记一下周五交实验报告，优先级高。" },
  { label: "拆分计划", prompt: "把准备期末考试拆成三个复习任务。" },
  { label: "查看安排", prompt: "今天有哪些任务需要完成？" },
  { label: "更新进度", prompt: "实验报告已经写完了。" },
];

export function ChatHistory({
  messages,
  pending,
  onChoose,
  onExample,
}: {
  messages: DisplayMessage[];
  pending: boolean;
  onChoose: (text: string) => void;
  onExample: (text: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);

  useEffect(() => {
    const element = viewport.current;
    if (
      element &&
      element.clientHeight &&
      (nearBottom.current || messages.at(-1)?.role === "user")
    ) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages, pending]);

  return (
    <div
      className="chat-history"
      ref={viewport}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        nearBottom.current = scrollHeight - scrollTop - clientHeight < 72;
      }}
    >
      {!messages.length ? (
        <section className="chat-empty">
          <img className="chat-avatar" src="/taskflow.svg" alt="" />
          <h3>今天想完成什么？</h3>
          <p>直接告诉我你的计划，我可以帮你记录任务、拆分步骤、安排截止日期和更新进度。</p>
          <div className="welcome-examples">
            {examples.map(({ label, prompt }) => (
              <button key={label} type="button" onClick={() => onExample(prompt)}>
                <strong>{label}</strong>
                <span>{prompt}</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="chat-thread" role="log" aria-label="对话记录" aria-live="polite">
          {messages.map((message, index) => (
            <article key={index} className={`chat-message chat-${message.role}`}>
              <small>{message.role === "user" ? "你" : "TaskFlow AI"}</small>
              {message.events?.length ? (
                <div className="chat-events">
                  {message.events.map((event, eventIndex) => (
                    <ChatEventCard
                      key={eventIndex}
                      event={event}
                      canChoose={
                        !pending &&
                        index === messages.length - 1 &&
                        message.role === "assistant" &&
                        !!message.selectionId
                      }
                      onChoose={onChoose}
                    />
                  ))}
                </div>
              ) : (
                <p className="chat-copy">{message.content}</p>
              )}
            </article>
          ))}
          {pending && (
            <p className="chat-pending" role="status">
              TaskFlow AI 正在处理…
            </p>
          )}
        </div>
      )}
    </div>
  );
}
