import type { Task } from "../shared/task.ts";

export type TaskFilter =
  | "all"
  | "today"
  | "upcoming"
  | "overdue"
  | "completed"
  | "high"
  | "medium"
  | "low";

export const filters: readonly { id: TaskFilter; label: string }[] = [
  { id: "all", label: "全部任务" },
  { id: "today", label: "今日到期" },
  { id: "upcoming", label: "即将到期" },
  { id: "overdue", label: "已逾期" },
  { id: "completed", label: "已完成" },
  { id: "high", label: "高优先级" },
  { id: "medium", label: "中优先级" },
  { id: "low", label: "低优先级" },
];

function endOfWeek(today: string): string {
  const date = new Date(today + "T00:00:00.000Z");
  if (!Number.isFinite(date.valueOf())) return today;
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}

export function taskMatches(task: Task, filter: TaskFilter, today: string): boolean {
  switch (filter) {
    case "all":
      return true;
    case "today":
      return task.dueDate === today;
    case "upcoming":
      return (
        !task.done &&
        Boolean(task.dueDate && task.dueDate > today && task.dueDate <= endOfWeek(today))
      );
    case "overdue":
      return !task.done && Boolean(task.dueDate && task.dueDate < today);
    case "completed":
      return task.done;
    default:
      return task.priority === filter;
  }
}

export function taskSections(tasks: Task[]) {
  return [false, true].map((done) => {
    const group = tasks.filter((task) => task.done === done);
    const groupIds = new Set(group.map(({ id }) => id));
    const children = new Map<string, Task[]>();
    const roots: Task[] = [];
    for (const task of group) {
      if (task.parentId && groupIds.has(task.parentId)) {
        const siblings = children.get(task.parentId) ?? [];
        siblings.push(task);
        children.set(task.parentId, siblings);
      } else {
        roots.push(task);
      }
    }
    return {
      done,
      rows: roots.flatMap((task) => [
        { task, nested: false },
        ...(children.get(task.id) ?? []).map((child) => ({ task: child, nested: true })),
      ]),
    };
  });
}
