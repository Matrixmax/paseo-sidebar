import { z } from "zod";

export const sidechatActionSchema = z.object({
  type: z.literal("send_to_main"),
  message: z.string().min(1),
});
export type SidechatAction = z.infer<typeof sidechatActionSchema>;

export const mainSendSchema = z.object({
  status: z.enum(["sending", "sent", "error"]),
  message: z.string(),
  error: z.string().nullable(),
  sentAt: z.number().nullable(),
});
export type MainSend = z.infer<typeof mainSendSchema>;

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
  mainSend: mainSendSchema.nullable(),
});
export type SidechatTurn = z.infer<typeof turnSchema>;

export const engineSchema = z.enum(["claude-fork", "omp-fork", "pi-fork", "codex-agent", "unsupported"]);
export type SidechatEngine = z.infer<typeof engineSchema>;

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export const thinkingSchema = z.enum(THINKING_LEVELS);
export type ThinkingLevel = z.infer<typeof thinkingSchema>;

export const thinkingOptionSchema = z.object({ id: z.string(), label: z.string() });
export type ThinkingOption = z.infer<typeof thinkingOptionSchema>;

export const sidechatModelSchema = z.object({
  id: z.string(),
  label: z.string(),
  thinkingOptions: z.array(thinkingOptionSchema),
  defaultThinking: z.string().nullable(),
});
export type SidechatModel = z.infer<typeof sidechatModelSchema>;

export const optionsSchema = z.object({
  provider: z.string().nullable(),
  models: z.array(sidechatModelSchema),
  modelsError: z.string().nullable(),
  modelsSource: z.literal("remote").nullable(),
  model: z.string().nullable(),
  thinking: thinkingSchema.nullable(),
  agentModel: z.string().nullable(),
  agentThinking: z.string().nullable(),
});
export type SidechatOptions = z.infer<typeof optionsSchema>;

export const threadSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  engine: engineSchema,
  remoteAgentId: z.string().optional(),
  turns: z.array(turnSchema),
  busy: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastUsedAt: z.number(),
});
export type SidechatThread = z.infer<typeof threadSchema>;

export const historySummarySchema = threadSchema.omit({ turns: true, busy: true });
export type SidechatHistorySummary = z.infer<typeof historySummarySchema>;
