import { z } from "zod";
import { taskAttributes } from "../shared/task.ts";

export const createTaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  ...taskAttributes,
});

export const updateTaskSchema = createTaskSchema
  .partial()
  .extend({ done: z.boolean().optional() })
  .refine((changes) => Object.values(changes).some((value) => value !== undefined));

const treeEntrySchema = createTaskSchema.refine((task) => task.parentId == null, {
  message: "任务树中的父子关系由服务端创建。",
});

export const createTreeSchema = z.strictObject({
  parent: treeEntrySchema,
  children: z.array(treeEntrySchema).min(1).max(20),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
