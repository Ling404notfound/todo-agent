import { randomUUID } from "node:crypto";
import type { ChatEvent, ChatMessage, ChatReply } from "../shared/chat.ts";
import type { Task } from "../shared/task.ts";
import type { CreateTaskInput, UpdateTaskInput } from "./task-input.ts";
import type { DeletionPlan } from "./task-store.ts";

export type TaskOperation =
  | { action: "complete_task" | "delete_task" }
  | { action: "update_task"; changes: UpdateTaskInput }
  | { action: "create_child"; input: CreateTaskInput };
type Selection = {
  reply: string;
  items: Task[];
  events?: ChatEvent[];
  operation?: TaskOperation;
  deletion?: DeletionPlan;
  chosenNumber?: number;
};

const chineseDigits = "零一二三四五六七八九";

export function selectionNumber(text: string, standalone = false): number | undefined {
  const source = text.normalize("NFKC").trim();
  const pattern = standalone
    ? /^(?:选\s*)?第?\s*(\d{1,5}|[一二两三四五六七八九十]{1,3})\s*(?:条|项|个)?[。.!！]?$/
    : /第\s*(\d{1,5}|[一二两三四五六七八九十]{1,3})\s*(?:条|项|个)/g;
  const matches = standalone
    ? [source.match(pattern)].filter((match) => match !== null)
    : [...source.matchAll(pattern)];
  if (matches.length !== 1) return undefined;
  const value = matches[0][1].replaceAll("两", "二");
  if (/^\d+$/.test(value)) return Number(value);
  if (value.length === 1 && value !== "十") return chineseDigits.indexOf(value);
  const parts = value.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (parts) {
    return (
      (parts[1] ? chineseDigits.indexOf(parts[1]) : 1) * 10 +
      (parts[2] ? chineseDigits.indexOf(parts[2]) : 0)
    );
  }
}

export function displayTitle(title: string): string {
  return (
    "「" +
    title.replace(/\s+/g, " ").replace(/[「」]/g, (quote) => (quote === "「" ? "『" : "』")) +
    "」"
  );
}

export function createTaskSelections() {
  const recent = new Map<string, Selection>();

  function remember(selection: Selection): ChatReply {
    const { reply, events } = selection;
    if (!selection.items.length && !selection.deletion) return { reply, events };
    const oldest = recent.keys().next();
    if (recent.size >= 128 && !oldest.done) recent.delete(oldest.value);
    const selectionId = randomUUID();
    recent.set(selectionId, selection);
    return { reply, selectionId, events };
  }

  return {
    display(
      items: Task[],
      lines: string[],
      operation?: TaskOperation,
      rows?: string[],
      events?: ChatEvent[],
    ): ChatReply {
      const numbered =
        rows ??
        items.map(
          ({ title, done }, index) =>
            `${index + 1}. ${displayTitle(title)} ${done ? "已完成" : "待办"}`,
        );
      return remember({
        reply: [...lines, ...numbered].join("\n"),
        items,
        events,
        operation,
      });
    },

    confirm(deletion: DeletionPlan, reply: string, events: ChatEvent[]): ChatReply {
      return remember({ items: [], reply, deletion, events });
    },

    forget(id: string): void {
      recent.delete(id);
    },

    keep(
      selection: Selection & { id: string },
      reply: string,
      chosenNumber = selection.chosenNumber,
    ): ChatReply {
      recent.delete(selection.id);
      return remember({
        ...selection,
        reply,
        chosenNumber,
        events: selection.events?.filter((event) => event.kind === "choices"),
      });
    },

    fromHistory(messages: ChatMessage[]): (Selection & { id: string }) | undefined {
      const last = messages.findLast((item) => item.role === "assistant");
      if (last?.role !== "assistant" || !last.selectionId) return;
      const selection = recent.get(last.selectionId);
      if (selection?.reply === last.content) return { ...selection, id: last.selectionId };
    },
  };
}

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, "");
}

export function matchTasks(tasks: Task[], reference: string, semantic: Task[]): Task[] {
  const query = normalize(reference);
  // 短片段可能命中很多不相关任务，单字只接受精确标题。
  const exact = query ? tasks.filter((task) => normalize(task.title) === query) : [];
  if (exact.length) return exact;

  const semanticTitles = new Set(semantic.map((task) => normalize(task.title)));
  return tasks.filter((task) => {
    const title = normalize(task.title);
    return semanticTitles.has(title) || (query.length >= 2 && title.includes(query));
  });
}
