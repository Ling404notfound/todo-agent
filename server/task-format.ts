import type { Task } from "../shared/task.ts";
import { displayTitle } from "./task-selection.ts";

const priorityLabels = { low: "低", medium: "中", high: "高" };
const effortLabels = { small: "小", medium: "中", large: "大" };

export function formatTaskList(
  all: Task[],
  visible: Task[],
  today: string,
): { items: Task[]; lines: string[]; numbered: string[] } {
  if (visible.length === 0) {
    return {
      items: [],
      lines: [all.length ? "没有符合条件的任务。" : "当前没有任务。"],
      numbered: [],
    };
  }

  const tasks = new Map(all.map((task) => [task.id, task]));
  const progress = new Map<string, { count: number; done: number }>();
  for (const task of all) {
    if (!task.parentId) continue;
    const count = progress.get(task.parentId) ?? { count: 0, done: 0 };
    count.count += 1;
    if (task.done) count.done += 1;
    progress.set(task.parentId, count);
  }

  const items: Task[] = [];
  const numbered: string[] = [];
  const pending = visible.filter((task) => !task.done);
  const completed = visible.filter((task) => task.done);

  function append(task: Task, nested: boolean) {
    items.push(task);
    const suffix: string[] = [];
    if (task.dueDate) {
      suffix.push("截止 " + task.dueDate);
      if (!task.done && task.dueDate < today) suffix.push("已逾期");
    }
    const priority = typeof task.priority === "string" ? priorityLabels[task.priority] : undefined;
    if (priority) suffix.push("优先级" + priority);
    const effort =
      task.effort && Object.hasOwn(effortLabels, task.effort)
        ? effortLabels[task.effort]
        : undefined;
    if (effort) suffix.push("工作量" + effort);
    const childProgress = progress.get(task.id);
    if (childProgress) suffix.push("子任务 " + childProgress.done + "/" + childProgress.count);

    const parent = task.parentId && tasks.get(task.parentId);
    if (parent && !nested) suffix.push("父任务" + displayTitle(parent.title));

    const prefix = nested ? "  " : "";
    const status = task.done ? "已完成" : "待办";
    numbered.push(
      [prefix + items.length + ". " + displayTitle(task.title) + " " + status, ...suffix].join(
        " · ",
      ),
    );
  }

  function group(groupTasks: Task[], heading: string) {
    if (!groupTasks.length) return;
    numbered.push(heading);
    const groupIds = new Set(groupTasks.map(({ id }) => id));
    const children = new Map<string, Task[]>();
    for (const task of groupTasks) {
      if (task.parentId && groupIds.has(task.parentId)) {
        const siblings = children.get(task.parentId) ?? [];
        siblings.push(task);
        children.set(task.parentId, siblings);
      }
    }
    for (const task of groupTasks) {
      if (task.parentId && groupIds.has(task.parentId)) continue;
      append(task, false);
      for (const child of children.get(task.id) ?? []) append(child, true);
    }
  }

  group(pending, "待办");
  group(completed, "已完成");
  return {
    items,
    lines: [
      "当前任务清单：",
      "共 " + visible.length + " 项 · 待办 " + pending.length + " · 已完成 " + completed.length,
    ],
    numbered,
  };
}
