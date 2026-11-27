import { z } from "zod";
import { dateSchema, taskAttributes, taskSchema, type Task } from "../shared/task.ts";

const listSchema = z.array(taskSchema);
const planSchema = z.object({
  id: z.string(),
  title: z.string(),
  children: listSchema,
  version: z.string().regex(/^[a-f0-9]{64}$/),
});
const errorSchema = z.object({ error: z.string(), confirmation: planSchema.optional() });
export type TaskDeletion = z.infer<typeof planSchema>;
export type DeleteMode = "cascade" | "detach" | "cancel";
type Attributes = { [Key in keyof typeof taskAttributes]?: z.input<(typeof taskAttributes)[Key]> };
export type TaskWrite = Attributes & { title?: string; done?: boolean };

function accessError(response: Response, body: unknown): Error {
  const details = errorSchema.safeParse(body);
  return new Error(
    response.status < 500 && details.success ? details.data.error : "任务服务暂时不可用，请重试。",
  );
}

function taskUrl(id: string): string {
  return "/api/tasks/" + encodeURIComponent(id);
}

async function request(url: string, init: RequestInit, fetcher: typeof fetch) {
  const response = await fetcher(url, init);
  const body: unknown =
    response.status === 204 ? undefined : await response.json().catch(() => null);
  return { response, body };
}

function json(method: string, body: object): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export async function fetchTasks(
  signal?: AbortSignal,
  fetcher = fetch,
): Promise<{ tasks: Task[]; today?: string }> {
  const { response, body } = await request("/api/tasks", { cache: "no-store", signal }, fetcher);
  if (!response.ok) throw accessError(response, body);
  const tasks = listSchema.safeParse(body);
  if (!tasks.success) throw new Error("任务清单格式无效。");
  return {
    tasks: tasks.data,
    today: dateSchema.safeParse(response.headers.get("X-Task-Date")).data,
  };
}

export async function saveTask(changes: TaskWrite, id?: string, fetcher = fetch) {
  const { response, body } = await request(
    id ? taskUrl(id) : "/api/tasks",
    json(id ? "PATCH" : "POST", changes),
    fetcher,
  );
  if (!response.ok) throw accessError(response, body);
  const task = taskSchema.safeParse(body);
  if (!task.success) throw new Error("任务已提交，但无法读取返回的数据。请刷新清单核对。");
  return task.data;
}

export async function requestTaskDeletion(
  id: string,
  fetcher = fetch,
): Promise<TaskDeletion | undefined> {
  const { response, body } = await request(taskUrl(id), { method: "DELETE" }, fetcher);
  if (response.status === 204) return;
  const details = errorSchema.safeParse(body);
  if (response.status === 409 && details.success && details.data.confirmation?.id === id) {
    return details.data.confirmation;
  }
  throw accessError(response, body);
}

export async function confirmTaskDeletion(plan: TaskDeletion, mode: DeleteMode, fetcher = fetch) {
  const { response, body } = await request(
    taskUrl(plan.id) + "/delete-confirm",
    json("POST", { version: plan.version, mode }),
    fetcher,
  );
  if (!response.ok) throw accessError(response, body);
}
