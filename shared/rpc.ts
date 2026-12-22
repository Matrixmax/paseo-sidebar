import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { historySummarySchema, optionsSchema, thinkingSchema, threadSchema } from "./model";

export const askRpc = defineRpc({
  name: "sidechat.ask",
  input: z.object({
    agentId: z.string(),
    workspaceId: z.string(),
    threadId: z.string().optional(),
    question: z.string().min(1),
  }),
  output: z.object({ threadId: z.string() }),
});

export const getThreadRpc = defineRpc({
  name: "sidechat.get",
  input: z.object({ threadId: z.string().optional(), agentId: z.string().optional(), workspaceId: z.string() }),
  output: z.object({ thread: threadSchema.nullable() }),
});

export const waitRpc = defineRpc({
  name: "sidechat.wait",
  input: z.object({ threadId: z.string().optional(), agentId: z.string().optional() }),
  output: z.object({ thread: threadSchema.nullable(), settled: z.boolean() }),
});

export const stopRpc = defineRpc({
  name: "sidechat.stop",
  input: z.object({ threadId: z.string() }),
  output: z.object({ ok: z.boolean() }),
});

export const optionsRpc = defineRpc({
  name: "sidechat.options",
  input: z.object({ agentId: z.string(), refresh: z.boolean().optional() }),
  output: optionsSchema,
});

export const setOptionsRpc = defineRpc({
  name: "sidechat.set-options",
  input: z.object({ agentId: z.string(), model: z.string().nullable(), thinking: thinkingSchema.nullable() }),
  output: z.object({ ok: z.boolean() }),
});

export const discardRpc = defineRpc({
  name: "sidechat.discard",
  input: z.object({ threadId: z.string() }),
  output: z.object({ ok: z.boolean() }),
});

export const historyListRpc = defineRpc({
  name: "sidechat.history.list",
  input: z.object({ workspaceId: z.string().optional(), agentId: z.string().optional() }),
  output: z.object({ threads: z.array(historySummarySchema) }),
});

export const renameThreadRpc = defineRpc({
  name: "sidechat.thread.rename",
  input: z.object({ threadId: z.string(), workspaceId: z.string(), title: z.string().trim().min(1).max(160) }),
  output: z.object({ thread: threadSchema }),
});

export const deleteThreadRpc = defineRpc({
  name: "sidechat.thread.delete",
  input: z.object({ threadId: z.string(), workspaceId: z.string() }),
  output: z.object({ ok: z.boolean() }),
});
