import { sidechatActionSchema, type SidechatAction, type SidechatEngine, type SidechatTurn } from "../shared/model";

export const SIDECHAT_SYSTEM_PROMPT =
  "The user is asking a quick sidechat question (/sidechat) about the conversation so far. Answer briefly and directly from what you already know. " +
  "You have no tools in this sidechat thread. Do not start work yourself. " +
  "If and only if the user explicitly asks you to instruct the main agent to do something, keep your normal answer and append exactly one hidden control block in this form: " +
  '<sidechat-action>{"type":"send_to_main","message":"the task for the main agent"}</sidechat-action>. ' +
  "The message must be the task you want the main agent to receive. Never emit this block for a normal explanation, suggestion, or summary. Do not discuss the control block.";

const MAX_PROMPT_CHARS = 100_000;
const ACTION_RE = /<sidechat-action>\s*([\s\S]*?)\s*<\/sidechat-action>/g;

export interface SpawnSpec {
  command: string;
  args: string[];
  cwd: string;
}

export type EngineEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "final"; text: string }
  | { type: "done"; costUsd: number | null }
  | { type: "error"; message: string };

function capTail(text: string, max = MAX_PROMPT_CHARS): string {
  return text.length > max ? `…${text.slice(text.length - max)}` : text;
}

export interface LiveContext {
  status: string;
  running: boolean;
  tail: string;
}

export function liveNote(live: LiveContext | null | undefined): string {
  if (!live) return "";
  const head = `Main agent status right now: ${live.status}.`;
  if (!live.running) return head;
  const lines = [`${head} It is still working on the main task, so the saved conversation may lag behind.`];
  if (live.tail) lines.push("Its most recent activity, live:", "<live-activity>", live.tail, "</live-activity>");
  return lines.join("\n");
}

export function sidechatPrompt(previous: readonly SidechatTurn[], question: string, live?: LiveContext | null): string {
  const done = previous.filter((turn) => turn.status === "done" && turn.answer);
  const note = liveNote(live);
  if (done.length === 0 && !note) return question;
  const blocks: string[] = [];
  if (note) blocks.push(note);
  if (done.length > 0) {
    const history = done.map((turn) => `Q: ${turn.question}\nA: ${turn.answer}`).join("\n\n");
    blocks.push(`Sidechat conversation so far (not part of the main task):\n\n${history}`);
  }
  blocks.push(`${done.length > 0 ? "Next sidechat question" : "Sidechat question"}: ${question}`);
  return capTail(blocks.join("\n\n"));
}

export function extractSidechatAction(answer: string): { answer: string; action: SidechatAction | null; error: string | null } {
  const matches = [...answer.matchAll(ACTION_RE)];
  if (!matches.length) return { answer, action: null, error: null };
  const visible = answer.replace(ACTION_RE, "").replace(/[ \t]+\n/g, "\n").trim();
  if (matches.length > 1) return { answer: visible, action: null, error: "The sidechat answer contained more than one main-agent action." };
  try {
    const parsed = JSON.parse(matches[0][1]);
    const action = sidechatActionSchema.safeParse(parsed);
    if (!action.success) return { answer: visible, action: null, error: "The sidechat answer contained an invalid main-agent action." };
    return { answer: visible, action: action.data, error: null };
  } catch {
    return { answer: visible, action: null, error: "The sidechat answer contained malformed main-agent action JSON." };
  }
}

export function claudeForkSpec(input: {
  claude: string;
  sessionId: string;
  cwd: string;
  model: string | null;
  prompt: string;
}): SpawnSpec {
  const args = [
    "-p",
    "--resume",
    input.sessionId,
    "--fork-session",
    "--no-session-persistence",
    "--tools",
    "",
    "--output-format",
    "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--append-system-prompt",
    SIDECHAT_SYSTEM_PROMPT,
  ];
  if (input.model) args.push("--model", input.model);
  args.push(capTail(input.prompt));
  return { command: input.claude, args, cwd: input.cwd };
}

export function ompForkSpec(input: {
  omp: string;
  forkFile: string;
  forkDir: string;
  cwd: string;
  model: string | null;
  prompt: string;
}): SpawnSpec {
  const args = [
    "-p",
    "--resume",
    input.forkFile,
    "--session-dir",
    input.forkDir,
    "--no-tools",
    "--no-title",
    "--allow-home",
    "--cwd",
    input.cwd,
    "--mode",
    "json",
  ];
  if (input.model) args.push("--model", input.model);
  args.push("--append-system-prompt", SIDECHAT_SYSTEM_PROMPT, capTail(input.prompt));
  return { command: input.omp, args, cwd: input.forkDir };
}

export function piForkSpec(input: {
  pi: string;
  forkFile: string;
  forkDir: string;
  cwd: string;
  model: string | null;
  thinking?: string | null;
  prompt: string;
}): SpawnSpec {
  const args = ["-p", "--session", input.forkFile, "--session-dir", input.forkDir, "--no-tools", "--mode", "json"];
  if (input.model) args.push("--model", input.model);
  if (input.thinking) args.push("--thinking", input.thinking);
  args.push("--append-system-prompt", SIDECHAT_SYSTEM_PROMPT, capTail(input.prompt));
  return { command: input.pi, args, cwd: input.cwd };
}

export function parseClaudeLine(line: Record<string, unknown>): EngineEvent[] {
  if (line.type === "stream_event") {
    const event = asRecord(line.event);
    const delta = asRecord(event?.delta);
    if (event?.type !== "content_block_delta" || !delta) return [];
    if (delta.type === "text_delta" && typeof delta.text === "string") return [{ type: "text", text: delta.text }];
    if (delta.type === "thinking_delta" && typeof delta.thinking === "string") return [{ type: "thinking", text: delta.thinking }];
    return [];
  }
  if (line.type === "result") {
    const cost = typeof line.total_cost_usd === "number" ? line.total_cost_usd : null;
    if (line.is_error === true) {
      const message = typeof line.result === "string" && line.result ? line.result : String(line.subtype ?? "error");
      return [{ type: "error", message }];
    }
    const events: EngineEvent[] = [];
    if (typeof line.result === "string") events.push({ type: "final", text: line.result });
    events.push({ type: "done", costUsd: cost });
    return events;
  }
  return [];
}

export function parseOmpLine(line: Record<string, unknown>): EngineEvent[] {
  if (line.type === "message_update") {
    const event = asRecord(line.assistantMessageEvent);
    if (event?.type === "text_delta" && typeof event.delta === "string") return [{ type: "text", text: event.delta }];
    if (event?.type === "thinking_delta" && typeof event.delta === "string") return [{ type: "thinking", text: event.delta }];
    return [];
  }
  if (line.type === "message_end") {
    const message = asRecord(line.message);
    if (message?.role === "assistant" && typeof message.errorMessage === "string" && message.errorMessage) {
      return [{ type: "error", message: message.errorMessage }];
    }
    return [];
  }
  if (line.type === "agent_end") return [{ type: "done", costUsd: null }];
  return [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function engineFor(provider: string): SidechatEngine {
  const normalized = provider.toLowerCase();
  if (normalized.includes("claude")) return "claude-fork";
  if (normalized === "omp" || normalized.includes("omp")) return "omp-fork";
  if (normalized === "pi" || normalized.startsWith("pi/")) return "pi-fork";
  if (normalized === "codex" || normalized.startsWith("codex/")) return "codex-agent";
  return "unsupported";
}
