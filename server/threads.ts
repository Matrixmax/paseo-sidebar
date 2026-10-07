import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BtwEngine, BtwThread, BtwTurn } from "../shared/model";
import { type AgentRecord, readAgentRecord } from "./agent-record";
import { findBinary } from "./bin";
import { asThinking, type BtwConfig, readConfig } from "./config";
import {
  claudeForkSpec,
  contextSpec,
  type EngineEvent,
  engineFor,
  ompForkSpec,
  parseClaudeLine,
  parseOmpLine,
  piForkSpec,
  type SpawnSpec,
  sidePrompt,
} from "./engines";

const IDLE_TTL_MS = 2 * 60 * 60 * 1000;
const STDERR_TAIL = 4_000;

interface ThreadState {
  id: string;
  agentId: string;
  engine: BtwEngine;
  record: AgentRecord | null;
  turns: BtwTurn[];
  child: ChildProcess | null;
  /** omp-fork / pi-fork: temp dir holding the copied session file. */
  forkDir: string | null;
  createdAt: number;
  lastUsedAt: number;
}

export interface ThreadDeps {
  readAgent?: (agentId: string) => AgentRecord | null;
  findBinary?: (name: string) => string | null;
  /** Conversation text for providers without a native fork (Paseo timeline). */
  fetchTranscript: (agentId: string) => Promise<string>;
  tmpRoot?: string;
  readConfig?: () => BtwConfig;
}

function killTree(child: ChildProcess): void {
  try {
    if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGTERM");
    else child.kill("SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

let counter = 0;
function newId(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}`;
}

/**
 * Side threads (/btw). Each question runs as a child process against a throwaway fork of the
 * agent's session; the parent session and the agent's Paseo timeline are never written to.
 */
export class ThreadManager {
  private readonly threads = new Map<string, ThreadState>();
  private readonly latestByAgent = new Map<string, string>();
  private readonly readAgent: (agentId: string) => AgentRecord | null;
  private readonly findBinary: (name: string) => string | null;
  private readonly tmpRoot: string;
  private readonly readConfig: () => BtwConfig;

  constructor(private readonly deps: ThreadDeps) {
    this.readAgent = deps.readAgent ?? ((agentId) => readAgentRecord(agentId));
    this.findBinary = deps.findBinary ?? findBinary;
    this.tmpRoot = deps.tmpRoot ?? os.tmpdir();
    this.readConfig = deps.readConfig ?? (() => readConfig());
  }

  private prune(now: number): void {
    for (const thread of this.threads.values()) {
      if (!thread.child && now - thread.lastUsedAt > IDLE_TTL_MS) this.discard(thread.id);
    }
  }

  private createThread(agentId: string): ThreadState {
    const record = this.readAgent(agentId);
    let engine = engineFor(record?.provider ?? "unknown");
    // Fall back to timeline context when there is nothing to fork yet.
    if (engine === "claude-fork" && !record?.sessionId) engine = "context";
    if (
      (engine === "omp-fork" || engine === "pi-fork") &&
      !(record?.nativeHandle && fs.existsSync(record.nativeHandle))
    ) {
      engine = "context";
    }
    // No pi CLI on this host: answer from the timeline with whatever else is installed.
    if (engine === "pi-fork" && !this.findBinary("pi")) engine = "context";
    const thread: ThreadState = {
      id: newId("btw"),
      agentId,
      engine,
      record,
      turns: [],
      child: null,
      forkDir: null,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    };
    this.threads.set(thread.id, thread);
    this.latestByAgent.set(agentId, thread.id);
    return thread;
  }

  async ask(input: { agentId: string; threadId?: string; question: string }): Promise<{ threadId: string }> {
    const now = Date.now();
    this.prune(now);
    const existing = input.threadId ? this.threads.get(input.threadId) : undefined;
    const thread = existing && existing.agentId === input.agentId ? existing : this.createThread(input.agentId);
    if (thread.child) throw new Error("Still answering the previous side question. Stop it or wait.");
    thread.lastUsedAt = now;

    const previous = [...thread.turns];
    const turn: BtwTurn = {
      id: newId("turn"),
      question: input.question,
      answer: "",
      thinking: "",
      status: "streaming",
      error: null,
      startedAt: now,
      endedAt: null,
      costUsd: null,
    };
    thread.turns.push(turn);

    try {
      const { spec, parser } = await this.buildSpec(thread, previous, input.question);
      this.run(thread, turn, spec, parser);
    } catch (error) {
      turn.status = "error";
      turn.error = error instanceof Error ? error.message : String(error);
      turn.endedAt = Date.now();
    }
    return { threadId: thread.id };
  }

  private async buildSpec(
    thread: ThreadState,
    previous: BtwTurn[],
    question: string,
  ): Promise<{ spec: SpawnSpec; parser: "claude" | "omp" }> {
    const record = thread.record;
    const cwd = record?.cwd && fs.existsSync(record.cwd) ? record.cwd : os.homedir();
    if (thread.engine === "claude-fork" && record?.sessionId) {
      const claude = this.findBinary("claude");
      if (!claude) throw new Error("The claude CLI isn't installed on the daemon host (checked PATH and ~/.local/bin).");
      return {
        parser: "claude",
        spec: claudeForkSpec({
          claude,
          sessionId: record.sessionId,
          cwd,
          model: record.model,
          prompt: sidePrompt(previous, question),
        }),
      };
    }
    if (thread.engine === "omp-fork" && record?.nativeHandle) {
      const omp = this.findBinary("omp");
      if (!omp) throw new Error("The omp CLI isn't installed on the daemon host.");
      if (!thread.forkDir) {
        // omp can't combine --resume with --no-session, so the fork is a copy of the session file.
        thread.forkDir = fs.mkdtempSync(path.join(this.tmpRoot, "paseo-btw-"));
        fs.copyFileSync(record.nativeHandle, path.join(thread.forkDir, "fork.jsonl"));
      }
      return {
        parser: "omp",
        // The copied session keeps earlier side turns, so only the new question is sent.
        spec: ompForkSpec({
          omp,
          forkFile: path.join(thread.forkDir, "fork.jsonl"),
          forkDir: thread.forkDir,
          cwd,
          prompt: question,
        }),
      };
    }
    const config = this.readConfig();
    if (thread.engine === "pi-fork" && record?.nativeHandle) {
      const pi = this.findBinary("pi");
      if (!pi) throw new Error("The pi CLI isn't installed on the daemon host.");
      if (!thread.forkDir) {
        // Work on a private copy, so the parent Pi session file is never written to.
        thread.forkDir = fs.mkdtempSync(path.join(this.tmpRoot, "paseo-sidebar-"));
        fs.copyFileSync(record.nativeHandle, path.join(thread.forkDir, "fork.jsonl"));
      }
      return {
        parser: "omp",
        // The copy keeps earlier side turns, so only the new question is sent.
        spec: piForkSpec({
          pi,
          forkFile: path.join(thread.forkDir, "fork.jsonl"),
          forkDir: thread.forkDir,
          cwd,
          model: config.model ?? record.model,
          thinking: config.thinking ?? asThinking(record.thinking),
          prompt: question,
        }),
      };
    }
    const transcript = await this.deps.fetchTranscript(thread.agentId);
    const built = contextSpec({
      claude: this.findBinary("claude"),
      omp: this.findBinary("omp"),
      pi: this.findBinary("pi"),
      piModel: config.model,
      piThinking: config.thinking,
      prefer: config.contextEngine,
      transcript,
      prompt: sidePrompt(previous, question),
      cwd,
    });
    if (!built) throw new Error("No pi, claude or omp CLI on the daemon host to answer with.");
    return built;
  }

  private run(thread: ThreadState, turn: BtwTurn, spec: SpawnSpec, parser: "claude" | "omp"): void {
    const parse = parser === "claude" ? parseClaudeLine : parseOmpLine;
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: process.env,
      // stdin closed: omp otherwise waits for piped input before starting.
      stdio: ["ignore", "pipe", "pipe"],
      // Own process group, so Stop also ends anything the CLI spawned.
      detached: process.platform !== "win32",
    });
    thread.child = child;
    let partial = "";
    let stderr = "";

    const apply = (event: EngineEvent) => {
      if (turn.status !== "streaming") return;
      switch (event.type) {
        case "text":
          turn.answer += event.text;
          break;
        case "thinking":
          turn.thinking += event.text;
          break;
        case "final":
          if (!turn.answer.trim()) turn.answer = event.text;
          break;
        case "done":
          turn.status = "done";
          turn.costUsd = event.costUsd;
          turn.endedAt = Date.now();
          break;
        case "error":
          turn.status = "error";
          turn.error = event.message;
          turn.endedAt = Date.now();
          break;
      }
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      const lines = (partial + chunk).split("\n");
      partial = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const value = JSON.parse(line);
          if (value && typeof value === "object") for (const event of parse(value)) apply(event);
        } catch {
          // Non-JSON output (warnings) is ignored.
        }
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL);
    });
    child.on("error", (error) => {
      apply({ type: "error", message: `Couldn't start ${path.basename(spec.command)}: ${error.message}` });
    });
    child.on("close", (code) => {
      if (thread.child === child) thread.child = null;
      thread.lastUsedAt = Date.now();
      if (turn.status !== "streaming") return;
      if (code === 0 && turn.answer.trim()) {
        apply({ type: "done", costUsd: null });
      } else {
        apply({ type: "error", message: stderr.trim().split("\n").slice(-6).join("\n") || `exited with code ${code}` });
      }
    });
  }

  get(input: { threadId?: string; agentId?: string }): { thread: BtwThread | null } {
    const id = input.threadId ?? (input.agentId ? this.latestByAgent.get(input.agentId) : undefined);
    const thread = id ? this.threads.get(id) : undefined;
    if (!thread) return { thread: null };
    return {
      thread: {
        id: thread.id,
        agentId: thread.agentId,
        engine: thread.engine,
        turns: thread.turns.map((turn) => ({ ...turn })),
        busy: thread.child !== null,
        createdAt: thread.createdAt,
      },
    };
  }

  stop(threadId: string): { ok: boolean } {
    const thread = this.threads.get(threadId);
    if (!thread?.child) return { ok: false };
    const turn = thread.turns[thread.turns.length - 1];
    if (turn?.status === "streaming") {
      turn.status = "stopped";
      turn.endedAt = Date.now();
    }
    killTree(thread.child);
    return { ok: true };
  }

  discard(threadId: string): { ok: boolean } {
    const thread = this.threads.get(threadId);
    if (!thread) return { ok: false };
    if (thread.child) killTree(thread.child);
    if (thread.forkDir) fs.rmSync(thread.forkDir, { recursive: true, force: true });
    this.threads.delete(threadId);
    if (this.latestByAgent.get(thread.agentId) === threadId) this.latestByAgent.delete(thread.agentId);
    return { ok: true };
  }

  dispose(): void {
    for (const id of [...this.threads.keys()]) this.discard(id);
  }
}
