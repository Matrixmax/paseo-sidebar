import type { BtwEngine, BtwTurn } from "../shared/model";

export const SIDE_SYSTEM_PROMPT =
  "The user is asking a quick side question (/btw) about the conversation so far. Answer briefly " +
  "and directly from what you already know. You have no tools in this side thread: do not start " +
  "new work and do not continue the main task.";

/** Longest single argv string Linux accepts is 128 KiB; stay well under it. */
const MAX_PROMPT_CHARS = 100_000;

export interface SpawnSpec {
  command: string;
  args: string[];
  cwd: string;
}

/** Stream events every engine is reduced to. */
export type EngineEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "final"; text: string }
  | { type: "done"; costUsd: number | null }
  | { type: "error"; message: string };

function capTail(text: string, max = MAX_PROMPT_CHARS): string {
  return text.length > max ? `…${text.slice(text.length - max)}` : text;
}

/** Prior side turns, replayed into engines that re-fork from the parent on every turn. */
export function sidePrompt(previous: readonly BtwTurn[], question: string): string {
  const done = previous.filter((turn) => turn.status === "done" && turn.answer);
  if (done.length === 0) return question;
  const history = done.map((turn) => `Q: ${turn.question}\nA: ${turn.answer}`).join("\n\n");
  return capTail(`Side conversation so far (not part of the main task):\n\n${history}\n\nNext side question: ${question}`);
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
    SIDE_SYSTEM_PROMPT,
  ];
  if (input.model) args.push("--model", input.model);
  args.push(capTail(input.prompt));
  // Claude finds the session through the project slug of its cwd, so run in the agent's cwd.
  return { command: input.claude, args, cwd: input.cwd };
}

export function ompForkSpec(input: {
  omp: string;
  forkFile: string;
  forkDir: string;
  cwd: string;
  prompt: string;
}): SpawnSpec {
  return {
    command: input.omp,
    args: [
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
      "--append-system-prompt",
      SIDE_SYSTEM_PROMPT,
      capTail(input.prompt),
    ],
    cwd: input.forkDir,
  };
}

/**
 * Pi: continue a private copy of the agent's session file. Pi's `--mode json` emits the same
 * events as omp (message_update / message_end / agent_end), so the omp parser is reused.
 * Pi has no --cwd / --no-title / --allow-home; the process cwd is the agent's cwd.
 */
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
  args.push("--append-system-prompt", SIDE_SYSTEM_PROMPT, capTail(input.prompt));
  return { command: input.pi, args, cwd: input.cwd };
}

export type ContextEngine = "claude" | "omp" | "pi";

/** Other providers: the Paseo timeline as text, answered by whichever CLI is installed. */
export function contextSpec(input: {
  claude: string | null;
  omp: string | null;
  pi?: string | null;
  /** Pi model for the pi answerer; null uses Pi's default model. */
  piModel?: string | null;
  piThinking?: string | null;
  /** Try this CLI first when it is installed. */
  prefer?: ContextEngine | null;
  transcript: string;
  prompt: string;
  cwd: string;
}): { spec: SpawnSpec; parser: "claude" | "omp" } | null {
  const prompt = capTail(
    `Here is the conversation so far between the user and a coding agent:\n\n<conversation>\n${input.transcript}\n</conversation>\n\n${SIDE_SYSTEM_PROMPT}\n\n${input.prompt}`,
  );
  const order: ContextEngine[] = ["claude", "omp", "pi"];
  if (input.prefer) order.sort((a, b) => Number(b === input.prefer) - Number(a === input.prefer));
  for (const engine of order) {
    if (engine === "pi" && input.pi) {
      const args = ["-p", "--no-session", "--no-tools", "--mode", "json"];
      if (input.piModel) args.push("--model", input.piModel);
      if (input.piThinking) args.push("--thinking", input.piThinking);
      args.push(prompt);
      return { parser: "omp", spec: { command: input.pi, args, cwd: input.cwd } };
    }
    if (engine === "claude" && input.claude) return claudeContext(input.claude, prompt, input.cwd);
    if (engine === "omp" && input.omp) return ompContext(input.omp, prompt, input.cwd);
  }
  return null;
}

function claudeContext(claude: string, prompt: string, cwd: string): { spec: SpawnSpec; parser: "claude" | "omp" } {
  return {
    parser: "claude",
    spec: {
      command: claude,
      args: [
        "-p",
        "--no-session-persistence",
        "--tools",
        "",
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--verbose",
        prompt,
      ],
      cwd,
    },
  };
}

function ompContext(omp: string, prompt: string, cwd: string): { spec: SpawnSpec; parser: "claude" | "omp" } {
  return {
    parser: "omp",
    spec: {
      command: omp,
      args: ["-p", "--no-session", "--no-tools", "--no-title", "--allow-home", "--mode", "json", prompt],
      cwd,
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** One line of `claude -p --output-format stream-json --include-partial-messages --verbose`. */
export function parseClaudeLine(line: Record<string, unknown>): EngineEvent[] {
  if (line.type === "stream_event") {
    const event = asRecord(line.event);
    const delta = asRecord(event?.delta);
    if (event?.type !== "content_block_delta" || !delta) return [];
    if (delta.type === "text_delta" && typeof delta.text === "string") return [{ type: "text", text: delta.text }];
    if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
      return [{ type: "thinking", text: delta.thinking }];
    }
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

/** One line of `omp -p --mode json`. */
export function parseOmpLine(line: Record<string, unknown>): EngineEvent[] {
  if (line.type === "message_update") {
    const event = asRecord(line.assistantMessageEvent);
    if (event?.type === "text_delta" && typeof event.delta === "string") return [{ type: "text", text: event.delta }];
    if (event?.type === "thinking_delta" && typeof event.delta === "string") {
      return [{ type: "thinking", text: event.delta }];
    }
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

export function engineFor(provider: string): BtwEngine {
  if (provider.includes("claude")) return "claude-fork";
  if (provider === "omp") return "omp-fork";
  if (provider === "pi") return "pi-fork";
  return "context";
}
