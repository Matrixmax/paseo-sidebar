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

export const threadSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  engine: engineSchema,
  turns: z.array(turnSchema),
  busy: z.boolean(),
  createdAt: z.number(),
});
export type BtwThread = z.infer<typeof threadSchema>;
