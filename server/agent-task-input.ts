import { z } from "zod";
import { effortSchema, prioritySchema, taskIdSchema } from "../shared/task.ts";
import type { createTaskCalendar } from "./task-date.ts";
import { createTaskSchema, updateTaskSchema } from "./task-input.ts";

export const taskActions = ["complete_task", "delete_task", "update_task"] as const;
export type TaskAction = (typeof taskActions)[number];

const reference = z.string().trim().min(1).max(400);
const relativeDate = z.string().trim().min(1).max(60);
const candidateIds = z.array(taskIdSchema).max(30).optional();

const dateForWrite = relativeDate.nullable().optional();
const creationFields = createTaskSchema.omit({ parentId: true }).extend({ dueDate: dateForWrite });
export const agentCreateSchema = creationFields
  .extend({
    parent_reference: reference.optional(),
    parent_candidate_ids: candidateIds,
    children: z.array(creationFields).min(1).max(20).optional(),
  })
  .refine(
    ({ parent_reference, children, parent_candidate_ids }) =>
      !(parent_reference && children) &&
      (!parent_candidate_ids?.length || Boolean(parent_reference)),
  );

export const targetSchema = z.strictObject({
  reference,
  parent_reference: reference.optional(),
  candidate_ids: candidateIds,
});

// Raw dates are interpreted by the calendar before passing the shared API validator.
const changeFields = createTaskSchema.omit({ parentId: true }).partial().extend({
  dueDate: dateForWrite,
  done: z.boolean().optional(),
});
export const agentUpdateSchema = targetSchema.extend({ changes: changeFields });

export const agentListSchema = z.strictObject({
  show: z.boolean().optional(),
  for_action: z.enum([...taskActions, "create_task"]).optional(),
  done: z.boolean().optional(),
  due: z.enum(["today", "overdue", "on", "between"]).optional(),
  dueDate: relativeDate.optional(),
  from: relativeDate.optional(),
  to: relativeDate.optional(),
  priority: prioritySchema.optional(),
  effort: effortSchema.optional(),
  parent_reference: reference.optional(),
});

export type Calendar = ReturnType<typeof createTaskCalendar>;
export type ListInput = z.infer<typeof agentListSchema>;
export const INVALID_DATE = "无法确定截止日期，请提供明确日期或具体星期。";

export function resolveDate<T extends { dueDate?: string | null }>(
  fields: T,
  calendar: Calendar,
  today: string,
): T | undefined {
  if (typeof fields.dueDate !== "string") return fields;
  const dueDate = calendar.parse(fields.dueDate, today);
  return dueDate ? { ...fields, dueDate } : undefined;
}

export function validateChanges(
  input: z.infer<typeof changeFields>,
  calendar: Calendar,
  today: string,
) {
  const resolved = resolveDate(input, calendar, today);
  if (!resolved) return { error: INVALID_DATE } as const;
  const changes = updateTaskSchema.safeParse(resolved);
  return changes.success ? { changes: changes.data } : { error: "请提供要修改的任务字段。" };
}

export function resolveFilter(input: ListInput, calendar: Calendar, today: string) {
  const { due, dueDate, from, to, done, priority, effort, parent_reference } = input;
  const date = dueDate ? calendar.parse(dueDate, today) : undefined;
  const first = from ? calendar.parse(from, today) : undefined;
  const last = to ? calendar.parse(to, today) : undefined;
  if (
    (dueDate && !date) ||
    (from && !first) ||
    (to && !last) ||
    (first && last && first > last) ||
    (due === "on" && !date) ||
    (due === "between" && !first && !last) ||
    (dueDate && (from || to || due === "today" || due === "overdue" || due === "between")) ||
    ((from || to) && due && due !== "between")
  ) {
    return;
  }
  return { due, date, first, last, done, priority, effort, parent_reference };
}

export type ListFilter = NonNullable<ReturnType<typeof resolveFilter>>;
