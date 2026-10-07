import { z } from "zod";

export const turnSchema = z.object({
  id: z.string(),
  question: z.string(),
  answer: z.string(),
  thinking: z.string(),
  status: z.enum(["streaming", "done", "error", "stopped"]),
  error: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  costUsd: z.number().nullable(),
});
export type BtwTurn = z.infer<typeof turnSchema>;

/**
 * How the side question sees the conversation:
 * - claude-fork: `claude --resume <session> --fork-session --no-session-persistence`
 * - omp-fork: the omp session file copied to a temp dir and resumed there
 * - pi-fork: the Pi session file copied to a temp dir and continued with `pi --session <copy>`
 * - context: the Paseo timeline passed as text (any other provider)
 */
export const engineSchema = z.enum(["claude-fork", "omp-fork", "pi-fork", "context"]);
export type BtwEngine = z.infer<typeof engineSchema>;

/** Pi's `--thinking` levels. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export const thinkingSchema = z.enum(THINKING_LEVELS);
export type ThinkingLevel = z.infer<typeof thinkingSchema>;

export const thinkingOptionSchema = z.object({ id: z.string(), label: z.string() });
export type ThinkingOption = z.infer<typeof thinkingOptionSchema>;

export const piModelSchema = z.object({
  /** "provider/id", as accepted by `pi --model`. */
  id: z.string(),
  /** Display name, e.g. "Claude Opus 5.5 Fast · Cursor" (from Paseo's catalog when available). */
  label: z.string(),
  /** Thinking levels this model accepts; empty = no thinking control. */
  thinkingOptions: z.array(thinkingOptionSchema),
  defaultThinking: z.string().nullable(),
});
export type PiModel = z.infer<typeof piModelSchema>;

export const optionsSchema = z.object({
  models: z.array(piModelSchema),
  /** Why the model list is empty, if it is. */
  modelsError: z.string().nullable(),
  /** Where the list came from: Paseo's provider catalog, or `pi --list-models`. */
  modelsSource: z.enum(["paseo", "pi"]).nullable(),
  /** Saved override; null = same as the agent. */
  model: z.string().nullable(),
  thinking: thinkingSchema.nullable(),
  /** What "same as the agent" resolves to for this agent. */
  agentModel: z.string().nullable(),
  agentThinking: z.string().nullable(),
});
export type BtwOptions = z.infer<typeof optionsSchema>;

export const threadSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  engine: engineSchema,
  turns: z.array(turnSchema),
  busy: z.boolean(),
  createdAt: z.number(),
});
export type BtwThread = z.infer<typeof threadSchema>;
