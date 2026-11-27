import { Router } from "express";
import { z } from "zod";
import { dateSchema, effortSchema, prioritySchema, taskIdSchema } from "../shared/task.ts";
import { createTaskCalendar } from "./task-date.ts";
import { createTaskSchema, createTreeSchema, updateTaskSchema } from "./task-input.ts";
import { TaskConflictError, type TaskStore } from "./task-store.ts";

const taskNotFound = { error: "找不到这条任务。" };
const deleteConfirmation = z.strictObject({
  version: z.string().regex(/^[a-f0-9]{64}$/),
  mode: z.enum(["cascade", "detach", "cancel"]),
});
const listFilters = z.object({
  done: z.enum(["true", "false"]).optional(),
  dueDate: dateSchema.optional(),
  dueBefore: dateSchema.optional(),
  dueAfter: dateSchema.optional(),
  priority: prioritySchema.optional(),
  effort: effortSchema.optional(),
  parentId: taskIdSchema.optional(),
});

export function taskRouter(tasks: TaskStore) {
  const router = Router();
  const calendar = createTaskCalendar();

  router.get("/", (req, res) => {
    const input = listFilters.safeParse(req.query);
    if (!input.success) return res.status(400).json({ error: "任务筛选条件无效。" });
    const query = input.data;
    res.set("X-Task-Date", calendar.today());
    res.json(
      tasks
        .list()
        .filter(
          (task) =>
            (query.done === undefined || task.done === (query.done === "true")) &&
            (query.dueDate === undefined || task.dueDate === query.dueDate) &&
            (query.dueBefore === undefined ||
              (task.dueDate !== undefined && task.dueDate < query.dueBefore)) &&
            (query.dueAfter === undefined ||
              (task.dueDate !== undefined && task.dueDate > query.dueAfter)) &&
            (query.priority === undefined || task.priority === query.priority) &&
            (query.effort === undefined || task.effort === query.effort) &&
            (query.parentId === undefined || task.parentId === query.parentId),
        ),
    );
  });

  router.post("/", (req, res) => {
    const input = createTaskSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "任务标题或属性无效。" });
    const { title, ...attributes } = input.data;
    try {
      res.status(201).json(tasks.create(title, attributes));
    } catch (error) {
      if (!(error instanceof TaskConflictError)) throw error;
      res.status(409).json({ error: error.message });
    }
  });

  router.post("/tree", (req, res) => {
    const input = createTreeSchema.safeParse(req.body);
    if (!input.success)
      return res.status(400).json({ error: "任务树无效，请提供父任务及 1 至 20 条子任务。" });
    res.status(201).json(tasks.createTree(input.data.parent, input.data.children));
  });

  router.patch("/:id", (req, res) => {
    const input = updateTaskSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "请提供有效的任务属性。" });
    try {
      const updated = tasks.update(req.params.id, input.data);
      if (!updated) return res.status(404).json(taskNotFound);
      res.json(updated);
    } catch (error) {
      if (!(error instanceof TaskConflictError)) throw error;
      res.status(409).json({ error: error.message });
    }
  });

  router.delete("/:id", (req, res) => {
    try {
      if (!tasks.remove(req.params.id)) return res.status(404).json(taskNotFound);
      res.sendStatus(204);
    } catch (error) {
      if (!(error instanceof TaskConflictError)) throw error;
      res
        .status(409)
        .json({ error: error.message, confirmation: tasks.deletionPlan(req.params.id) });
    }
  });

  router.post("/:id/delete-confirm", (req, res) => {
    const input = deleteConfirmation.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "删除确认参数无效。" });
    const outcome = tasks.confirmDelete(req.params.id, input.data.version, input.data.mode);
    if (outcome === "stale")
      return res.status(409).json({ error: "任务或子任务已变化，请重新确认。" });
    if (outcome === "cancelled") return res.json({ status: "cancelled" });
    res.sendStatus(204);
  });

  return router;
}
