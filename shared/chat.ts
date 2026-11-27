import { z } from "zod";
import { taskSchema } from "./task.ts";

const content = z.string().trim().min(1);
const selectionId = z.uuid().optional();

const messageSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), content }),
  z.object({ role: z.literal("assistant"), content, selectionId }),
]);

export type ChatMessage = z.infer<typeof messageSchema>;

export const chatRequestSchema = z.object({
  messages: z
    .array(messageSchema)
    .min(1)
    .refine((messages) => messages.at(-1)?.role === "user"),
});

export const chatEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("result"),
    ok: z.boolean(),
    message: content,
    tasks: z.array(taskSchema).optional(),
  }),
  z.object({ kind: z.literal("list"), tasks: z.array(taskSchema) }),
  z.object({
    kind: z.literal("choices"),
    items: z.array(
      z.object({
        number: z.int().positive(),
        task: taskSchema,
        parentTitle: z.string().optional(),
      }),
    ),
  }),
  z.object({ kind: z.literal("delete"), title: z.string(), children: z.array(taskSchema) }),
  z.object({ kind: z.literal("unavailable"), message: content }),
]);

export type ChatEvent = z.infer<typeof chatEventSchema>;

export const chatReplySchema = z.object({
  reply: content,
  selectionId,
  events: z.array(chatEventSchema).optional(),
});
export type ChatReply = z.infer<typeof chatReplySchema>;
