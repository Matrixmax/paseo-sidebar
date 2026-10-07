import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { optionsSchema, thinkingSchema, threadSchema } from "./model";

export const askRpc = defineRpc({
  name: "btw.ask",
  input: z.object({
    agentId: z.string(),
    /** Continue this side thread; omitted (or unknown) starts a new one. */
    threadId: z.string().optional(),
    question: z.string().min(1),
  }),
  output: z.object({ threadId: z.string() }),
});

export const getThreadRpc = defineRpc({
  name: "btw.get",
  /** threadId, or the agent's latest thread. */
  input: z.object({ threadId: z.string().optional(), agentId: z.string().optional() }),
  output: z.object({ thread: threadSchema.nullable() }),
});

export const stopRpc = defineRpc({
  name: "btw.stop",
  input: z.object({ threadId: z.string() }),
  output: z.object({ ok: z.boolean() }),
});

/** Pi models available on the daemon host, plus the saved model / thinking choice. */
export const optionsRpc = defineRpc({
  name: "btw.options",
  input: z.object({ agentId: z.string().optional(), refresh: z.boolean().optional() }),
  output: optionsSchema,
});

/** Saves the side-answer model / thinking (null = same as the agent) to ~/.paseo/paseo-sidebar.json. */
export const setOptionsRpc = defineRpc({
  name: "btw.set-options",
  input: z.object({ model: z.string().nullable(), thinking: thinkingSchema.nullable() }),
  output: z.object({ ok: z.boolean() }),
});

export const discardRpc = defineRpc({
  name: "btw.discard",
  input: z.object({ threadId: z.string() }),
  output: z.object({ ok: z.boolean() }),
});
