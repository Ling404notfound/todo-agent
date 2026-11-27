import { z } from "zod";

export const dateSchema = z.iso.date();
export const prioritySchema = z.enum(["low", "medium", "high"]);
export const effortSchema = z.enum(["small", "medium", "large"]);
export const taskIdSchema = z.string().min(1).max(200);

// null 表示清除，字段缺失表示保留当前值。
export const taskAttributes = {
  dueDate: dateSchema.nullish(),
  priority: prioritySchema.nullish(),
  effort: effortSchema.nullish(),
  parentId: taskIdSchema.nullish(),
};

export const taskSchema = z.looseObject({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
  dueDate: dateSchema.optional(),
  // 原模板允许额外字段，保留已有的旧数字优先级，新增与更新仍只接受枚举。
  priority: prioritySchema.or(z.number()).optional(),
  effort: effortSchema.optional(),
  parentId: taskIdSchema.optional(),
});

export type Task = z.infer<typeof taskSchema>;
