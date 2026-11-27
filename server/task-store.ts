import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { taskSchema, type Task } from "../shared/task.ts";
import {
  createTaskSchema,
  createTreeSchema,
  updateTaskSchema,
  type CreateTaskInput,
  type UpdateTaskInput,
} from "./task-input.ts";

const taskList = z.array(taskSchema);
const nullableFields = ["dueDate", "priority", "effort", "parentId"] as const;

export type DeleteMode = "cascade" | "detach" | "cancel";
export type DeletionPlan = {
  id: string;
  title: string;
  children: Task[];
  version: string;
};

export class TaskConflictError extends Error {}

export interface TaskStore {
  list(): Task[];
  create(title: string, attributes?: Omit<CreateTaskInput, "title">): Task;
  createTree(
    parent: CreateTaskInput,
    children: CreateTaskInput[],
  ): { parent: Task; children: Task[] };
  update(id: string, changes: UpdateTaskInput): Task | undefined;
  remove(id: string): boolean;
  deletionPlan(id: string): DeletionPlan | undefined;
  confirmDelete(id: string, version: string, mode: DeleteMode): "deleted" | "stale" | "cancelled";
}

function relationshipProblem(tasks: Task[]): string | undefined {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  if (byId.size !== tasks.length) return "任务 ID 重复。";
  for (const task of tasks) {
    if (task.parentId === undefined) continue;
    const parent = byId.get(task.parentId);
    if (!parent) return "父任务不存在。";
    if (parent.id === task.id) return "任务不能以自身作为父任务。";
    if (parent.parentId !== undefined) return "仅允许一层子任务关系。";
  }
}

function editTask(task: Task, changes: UpdateTaskInput): Task {
  const next = { ...task };
  if (changes.title !== undefined) next.title = changes.title;
  if (changes.done !== undefined) next.done = changes.done;
  for (const field of nullableFields) {
    const value = changes[field];
    if (value === null) delete next[field];
    else if (value !== undefined) Object.assign(next, { [field]: value });
  }
  return next;
}

function newTask(input: CreateTaskInput): Task {
  return editTask({ id: randomUUID(), title: input.title, done: false }, input);
}

function scopeFor(tasks: Task[], id: string) {
  const parent = tasks.find((task) => task.id === id);
  if (!parent) return undefined;
  const children = tasks.filter((task) => task.parentId === id);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([parent, children]))
    .digest("hex");
  return { id, title: parent.title, children, fingerprint };
}

export function createJsonTaskStore(filename: string): TaskStore {
  const plans = new Map<string, { version: string; fingerprint: string; expiresAt: number }>();

  function list(): Task[] {
    if (!existsSync(filename)) return [];
    const tasks = taskList.parse(JSON.parse(readFileSync(filename, "utf8")));
    const problem = relationshipProblem(tasks);
    if (problem) throw new Error("任务清单的父子关系无效。");
    return tasks;
  }

  // 同一服务进程内同步完成读写；替换文件前，原清单始终完整可读。
  function save(tasks: Task[]) {
    const problem = relationshipProblem(tasks);
    if (problem) throw new TaskConflictError(problem);
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
    renameSync(temporary, filename);
  }

  return {
    list,

    create(title, attributes) {
      const input = createTaskSchema.parse({ ...attributes, title });
      const task = newTask(input);
      save([...list(), task]);
      return task;
    },

    createTree(parent, children) {
      const input = createTreeSchema.parse({ parent, children });
      const root = newTask(input.parent);
      const leaves = input.children.map((child) => newTask({ ...child, parentId: root.id }));
      save([...list(), root, ...leaves]);
      return { parent: root, children: leaves };
    },

    update(id, changes) {
      const tasks = list();
      const index = tasks.findIndex((item) => item.id === id);
      if (index === -1) return undefined;
      const task = editTask(tasks[index], updateTaskSchema.parse(changes));
      tasks[index] = task;
      save(tasks);
      return task;
    },

    remove(id) {
      const tasks = list();
      const plan = scopeFor(tasks, id);
      if (!plan) return false;
      if (plan.children.length) throw new TaskConflictError("删除有子任务的任务前需要确认。");
      save(tasks.filter((task) => task.id !== id));
      return true;
    },

    deletionPlan(id) {
      const scope = scopeFor(list(), id);
      if (!scope) return undefined;
      const { fingerprint, ...plan } = scope;
      const current = plans.get(id);
      const now = Date.now();
      if (current?.fingerprint === fingerprint && current.expiresAt > now) {
        return { ...plan, version: current.version };
      }

      plans.delete(id);
      const oldest = plans.keys().next();
      if (plans.size >= 128 && !oldest.done) plans.delete(oldest.value);
      const version = randomBytes(32).toString("hex");
      plans.set(id, { version, fingerprint, expiresAt: now + 10 * 60_000 });
      return { ...plan, version };
    },

    confirmDelete(id, version, mode) {
      const issued = plans.get(id);
      if (!issued || issued.version !== version) return "stale";
      plans.delete(id);
      if (issued.expiresAt <= Date.now()) return "stale";
      const tasks = list();
      const scope = scopeFor(tasks, id);
      if (!scope || scope.fingerprint !== issued.fingerprint) return "stale";
      if (mode === "cancel") return "cancelled";

      const remaining = tasks.filter(
        (task) => task.id !== id && (mode !== "cascade" || task.parentId !== id),
      );
      if (mode === "detach") {
        for (const task of remaining) {
          if (task.parentId === id) delete task.parentId;
        }
      }
      save(remaining);
      return "deleted";
    },
  };
}
