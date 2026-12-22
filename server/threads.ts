import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SidechatAgentConfig } from "./config";
import { asThinking, readAgentConfig } from "./config";
import type { AgentRecord } from "./agent-record";
import { readAgentRecord } from "./agent-record";
import { findBinary } from "./bin";
import {
  claudeForkSpec,
  engineFor,
  extractSidechatAction,
  type EngineEvent,
  type LiveContext,
  ompForkSpec,
  parseClaudeLine,
  parseOmpLine,
  piForkSpec,
  type SpawnSpec,
  sidechatPrompt,
} from "./engines";
import { SidechatStore } from "./storage";
import type { SidechatEngine, SidechatHistorySummary, SidechatThread, SidechatTurn } from "../shared/model";

const STDERR_TAIL = 4_000;
const LIVE_TIMEOUT_MS = 3_000;

interface ThreadState {
  id: string;
  agentId: string;
  workspaceId: string;
  title: string;
  engine: SidechatEngine;
  remoteAgentId?: string;
  record: AgentRecord | null;
  turns: SidechatTurn[];
  child: ChildProcess | null;
  remoteBusy: boolean;
  remotePending: boolean;
  deleted: boolean;
  forkDir: string | null;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number;
}

export interface RemoteSidechatAgentResult {
  answer: string;
  thinking?: string;
  costUsd?: number | null;
}

export interface RemoteSidechatAgent {
  id: string;
  run(prompt: string): Promise<RemoteSidechatAgentResult>;
  archive(): Promise<void>;
}

export interface RemoteSidechatAgentInput {
  agentId: string;
  record: AgentRecord;
  model: string;
  title: string;
}

export interface ThreadDeps {
  readAgent?: (agentId: string) => AgentRecord | null;
  loadAgent?: (agentId: string) => Promise<AgentRecord | null>;
  findBinary?: (name: string) => string | null;
  fetchLive?: (agentId: string) => Promise<LiveContext | null>;
  fetchMainContext?: (agentId: string) => Promise<string>;
  createRemoteAgent?: (input: RemoteSidechatAgentInput) => Promise<RemoteSidechatAgent>;
  getRemoteAgent?: (remoteAgentId: string) => RemoteSidechatAgent | null;
  archiveRemoteAgent?: (remoteAgentId: string) => Promise<void>;
  sendToMain?: (agentId: string, message: string) => Promise<void>;
  tmpRoot?: string;
  readConfig?: (agentId: string) => SidechatAgentConfig;
  store?: SidechatStore;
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

function titleFor(question: string): string {
  const oneLine = question.replace(/\s+/g, " ").trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 79)}…` : oneLine || "Sidechat conversation";
}

function toAgentConfig(input: SidechatAgentConfig | undefined): SidechatAgentConfig {
  return input ?? { model: null, thinking: null };
}

export class ThreadManager {
  private readonly threads = new Map<string, ThreadState>();
  private readonly latestByAgent = new Map<string, string>();
  private readonly readAgent: (agentId: string) => AgentRecord | null;
  private readonly loadAgent: (agentId: string) => Promise<AgentRecord | null>;
  private readonly findBinary: (name: string) => string | null;
  private readonly tmpRoot: string;
  private readonly readConfig: (agentId: string) => SidechatAgentConfig;
  private readonly store: SidechatStore;

  constructor(private readonly deps: ThreadDeps) {
    this.readAgent = deps.readAgent ?? ((agentId) => readAgentRecord(agentId));
    this.loadAgent = deps.loadAgent ?? (async (agentId) => this.readAgent(agentId));
    this.findBinary = deps.findBinary ?? findBinary;
    this.tmpRoot = deps.tmpRoot ?? os.tmpdir();
    this.readConfig = deps.readConfig ?? ((agentId) => readAgentConfig(agentId));
    this.store = deps.store ?? new SidechatStore();
    this.hydrate();
  }

  private hydrate(): void {
    for (const stored of this.store.list()) {
      const thread = this.fromStored(stored);
      this.threads.set(thread.id, thread);
      this.setLatest(thread);
      this.store.save(this.toPublic(thread));
    }
  }

  private fromStored(thread: SidechatThread): ThreadState {
    const record = this.readAgent(thread.agentId);
    const currentEngine = engineFor(record?.provider ?? "unknown");
    return {
      ...thread,
      // Threads written before Codex support used `unsupported`. Re-evaluate that legacy value
      // against the current main-agent record so their history remains usable after an upgrade.
      engine: thread.engine === "unsupported" && currentEngine !== "unsupported" ? currentEngine : thread.engine,
      record,
      child: null,
      remoteBusy: false,
      remotePending: false,
      deleted: false,
      forkDir: null,
    };
  }

  private setLatest(thread: ThreadState): void {
    const current = this.latestByAgent.get(thread.agentId);
    const existing = current ? this.threads.get(current) : null;
    if (!existing || existing.updatedAt <= thread.updatedAt) this.latestByAgent.set(thread.agentId, thread.id);
  }

  private toPublic(thread: ThreadState): SidechatThread {
    return {
      id: thread.id,
      agentId: thread.agentId,
      workspaceId: thread.workspaceId,
      title: thread.title,
      engine: thread.engine,
      remoteAgentId: thread.remoteAgentId,
      turns: thread.turns.map((turn) => ({ ...turn, mainSend: turn.mainSend ? { ...turn.mainSend } : null })),
      busy: thread.child !== null || thread.remoteBusy,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      lastUsedAt: thread.lastUsedAt,
    };
  }

  private persist(thread: ThreadState): void {
    thread.updatedAt = Date.now();
    this.store.save(this.toPublic(thread));
  }

  private cleanup(workspaceId: string, now = Date.now()): void {
    const protectedIds = new Set(
      [...this.threads.values()]
        .filter((thread) => thread.workspaceId === workspaceId && (thread.child || thread.remotePending))
        .map((thread) => thread.id),
    );
    for (const id of this.store.cleanup(now, workspaceId, protectedIds)) {
      const thread = this.threads.get(id);
      if (!thread?.child && !thread?.remotePending) {
        if (thread) void this.archiveRemoteThread(thread);
        this.threads.delete(id);
        if (thread && this.latestByAgent.get(thread.agentId) === id) this.latestByAgent.delete(thread.agentId);
      }
    }
  }

  private async archiveRemoteThread(thread: ThreadState): Promise<void> {
    if (!thread.remoteAgentId || !this.deps.archiveRemoteAgent) return;
    try {
      await this.deps.archiveRemoteAgent(thread.remoteAgentId);
    } catch {
      // The remote agent may already have been archived or removed.
    }
  }

  private async currentAgent(agentId: string): Promise<AgentRecord | null> {
    const record = await this.loadAgent(agentId);
    return record ?? this.readAgent(agentId);
  }

  private createThread(agentId: string, workspaceId: string, record: AgentRecord | null): ThreadState {
    const thread: ThreadState = {
      id: newId("sidechat"),
      agentId,
      workspaceId,
      title: "Sidechat conversation",
      engine: engineFor(record?.provider ?? "unknown"),
      remoteAgentId: undefined,
      record,
      turns: [],
      child: null,
      remoteBusy: false,
      remotePending: false,
      deleted: false,
      forkDir: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastUsedAt: Date.now(),
    };
    this.threads.set(thread.id, thread);
    this.setLatest(thread);
    this.persist(thread);
    return thread;
  }

  private findThread(threadId: string): ThreadState | null {
    const existing = this.threads.get(threadId);
    if (existing) return existing;
    const stored = this.store.load(threadId);
    if (!stored) return null;
    const thread = this.fromStored(stored);
    this.threads.set(thread.id, thread);
    this.setLatest(thread);
    return thread;
  }

  async ask(input: { agentId: string; workspaceId: string; threadId?: string; question: string }): Promise<{ threadId: string }> {
    const now = Date.now();
    const record = await this.currentAgent(input.agentId);
    const workspaceId = record?.workspaceId ?? input.workspaceId;
    this.cleanup(workspaceId, now);
    const existing = input.threadId ? this.findThread(input.threadId) : null;
    if (existing && (existing.agentId !== input.agentId || existing.workspaceId !== workspaceId)) {
      throw new Error("That sidechat thread belongs to another agent or workspace.");
    }
    const thread = existing ?? this.createThread(input.agentId, workspaceId, record);
    if (thread.child || thread.remotePending) throw new Error("Still answering the previous sidechat question. Stop it or wait.");
    thread.record = record;
    if (thread.engine === "unsupported") {
      const currentEngine = engineFor(record?.provider ?? "unknown");
      if (currentEngine !== "unsupported") thread.engine = currentEngine;
    }
    thread.lastUsedAt = now;
    if (thread.turns.length === 0 || thread.title === "Sidechat conversation") thread.title = titleFor(input.question);
    const previous = [...thread.turns];
    const turn: SidechatTurn = {
      id: newId("turn"),
      question: input.question,
      answer: "",
      thinking: "",
      status: "streaming",
      error: null,
      startedAt: now,
      endedAt: null,
      costUsd: null,
      mainSend: null,
    };
    thread.turns.push(turn);
    this.persist(thread);

    try {
      const run = await this.buildSpec(thread, previous, input.question);
      if (run.kind === "remote") this.runRemote(thread, turn, run);
      else this.run(thread, turn, run.spec, run.parser);
    } catch (error) {
      turn.status = "error";
      turn.error = error instanceof Error ? error.message : String(error);
      turn.endedAt = Date.now();
      this.persist(thread);
    }
    return { threadId: thread.id };
  }

  private async liveContext(agentId: string): Promise<LiveContext | null> {
    if (!this.deps.fetchLive) return null;
    try {
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), LIVE_TIMEOUT_MS).unref?.());
      return (await Promise.race([this.deps.fetchLive(agentId), timeout])) ?? null;
    } catch {
      return null;
    }
  }

  private async buildSpec(
    thread: ThreadState,
    previous: SidechatTurn[],
    question: string,
  ): Promise<
    | { kind: "process"; spec: SpawnSpec; parser: "claude" | "omp" }
    | { kind: "remote"; model: string; prompt: string }
  > {
    const record = thread.record;
    if (!record) throw new Error("The main agent is unavailable on the remote Paseo host.");
    const cwd = record.cwd && fs.existsSync(record.cwd) ? record.cwd : os.homedir();
    const live = await this.liveContext(thread.agentId);
    const config = toAgentConfig(this.readConfig(thread.agentId));
    const model = config.model ?? record.model;
    const prompt = sidechatPrompt(previous, question, live);

    if (thread.engine === "unsupported") {
      throw new Error(`Sidechat does not support the main agent provider "${record.provider}".`);
    }
    if (thread.engine === "codex-agent") {
      if (!model) throw new Error("The remote Codex model is unavailable, so Sidechat cannot create a sibling agent.");
      const context = this.deps.fetchMainContext ? await this.deps.fetchMainContext(thread.agentId) : "";
      const contextBlock = context ? `Main conversation context from the remote Paseo host:\n\n${context}\n\n` : "";
      return { kind: "remote", model, prompt: `${contextBlock}${prompt}` };
    }
    if (thread.engine === "claude-fork") {
      if (!record.sessionId) throw new Error("The remote Claude session handle is unavailable, so Sidechat cannot fork it.");
      const claude = this.findBinary("claude");
      if (!claude) throw new Error("The claude CLI isn't installed on the remote daemon host.");
      return { kind: "process", parser: "claude", spec: claudeForkSpec({ claude, sessionId: record.sessionId, cwd, model, prompt }) };
    }
    if (thread.engine === "omp-fork") {
      if (!record.nativeHandle || !fs.existsSync(record.nativeHandle)) throw new Error("The remote omp session file is unavailable, so Sidechat cannot fork it.");
      const omp = this.findBinary("omp");
      if (!omp) throw new Error("The omp CLI isn't installed on the remote daemon host.");
      thread.forkDir ??= fs.mkdtempSync(path.join(this.tmpRoot, "paseo-sidechat-"));
      const forkFile = path.join(thread.forkDir, "fork.jsonl");
      const { snapshotSession } = await import("./snapshot");
      snapshotSession(record.nativeHandle, forkFile);
      return { kind: "process", parser: "omp", spec: ompForkSpec({ omp, forkFile, forkDir: thread.forkDir, cwd, model, prompt }) };
    }
    if (!record.nativeHandle || !fs.existsSync(record.nativeHandle)) throw new Error("The remote Pi session file is unavailable, so Sidechat cannot fork it.");
    const pi = this.findBinary("pi");
    if (!pi) throw new Error("The pi CLI isn't installed on the remote daemon host.");
    thread.forkDir ??= fs.mkdtempSync(path.join(this.tmpRoot, "paseo-sidechat-"));
    const forkFile = path.join(thread.forkDir, "fork.jsonl");
    const { snapshotSession } = await import("./snapshot");
    snapshotSession(record.nativeHandle, forkFile);
    return {
      kind: "process",
      parser: "omp",
      spec: piForkSpec({
        pi,
        forkFile,
        forkDir: thread.forkDir,
        cwd,
        model,
        thinking: config.thinking ?? asThinking(record.thinking),
        prompt,
      }),
    };
  }

  private dispatchMainAction(thread: ThreadState, turn: SidechatTurn, action: { message: string }): void {
    if (thread.deleted) return;
    turn.mainSend = { status: "sending", message: action.message, error: null, sentAt: null };
    this.persist(thread);
    if (!this.deps.sendToMain) {
      turn.mainSend = { status: "error", message: action.message, error: "The main-agent send interface is unavailable.", sentAt: null };
      this.persist(thread);
      return;
    }
    void this.deps.sendToMain(thread.agentId, action.message).then(
      () => {
        turn.mainSend = { status: "sent", message: action.message, error: null, sentAt: Date.now() };
        this.persist(thread);
      },
      (error: unknown) => {
        turn.mainSend = {
          status: "error",
          message: action.message,
          error: error instanceof Error ? error.message : String(error),
          sentAt: null,
        };
        this.persist(thread);
      },
    );
  }

  private finishTurn(thread: ThreadState, turn: SidechatTurn, costUsd: number | null): void {
    if (thread.deleted || turn.status !== "streaming") return;
    const extracted = extractSidechatAction(turn.answer);
    turn.answer = extracted.answer;
    if (extracted.error) turn.mainSend = { status: "error", message: "", error: extracted.error, sentAt: null };
    if (extracted.action) this.dispatchMainAction(thread, turn, extracted.action);
    turn.status = "done";
    turn.costUsd = costUsd;
    turn.endedAt = Date.now();
    thread.lastUsedAt = Date.now();
    this.persist(thread);
  }

  private runRemote(thread: ThreadState, turn: SidechatTurn, run: { kind: "remote"; model: string; prompt: string }): void {
    const record = thread.record;
    if (!record) {
      turn.status = "error";
      turn.error = "The main agent is unavailable on the remote Paseo host.";
      turn.endedAt = Date.now();
      this.persist(thread);
      return;
    }
    thread.remoteBusy = true;
    thread.remotePending = true;
    this.persist(thread);
    void (async () => {
      try {
        let agent: RemoteSidechatAgent | null = null;
        if (thread.remoteAgentId) {
          agent = this.deps.getRemoteAgent?.(thread.remoteAgentId) ?? null;
          if (!agent) throw new Error("The remote Codex sidechat agent is unavailable.");
        } else {
          if (!this.deps.createRemoteAgent) throw new Error("The remote Codex sidechat interface is unavailable.");
          agent = await this.deps.createRemoteAgent({
            agentId: thread.agentId,
            record,
            model: run.model,
            title: thread.title,
          });
          thread.remoteAgentId = agent.id;
          this.persist(thread);
        }
        const result = await agent.run(run.prompt);
        if (thread.deleted || turn.status !== "streaming") return;
        turn.answer = result.answer;
        if (result.thinking) turn.thinking = result.thinking;
        this.finishTurn(thread, turn, result.costUsd ?? null);
      } catch (error) {
        if (thread.deleted || turn.status !== "streaming") return;
        turn.status = "error";
        turn.error = error instanceof Error ? error.message : String(error);
        turn.endedAt = Date.now();
        this.persist(thread);
      } finally {
        thread.remoteBusy = false;
        thread.remotePending = false;
        if (!thread.deleted) this.persist(thread);
      }
    })();
  }

  private run(thread: ThreadState, turn: SidechatTurn, spec: SpawnSpec, parser: "claude" | "omp"): void {
    const parse = parser === "claude" ? parseClaudeLine : parseOmpLine;
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    thread.child = child;
    this.persist(thread);
    let partial = "";
    let stderr = "";

    const finish = (costUsd: number | null) => {
      this.finishTurn(thread, turn, costUsd);
    };

    const apply = (event: EngineEvent) => {
      if (thread.deleted || turn.status !== "streaming") return;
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
          finish(event.costUsd);
          return;
        case "error":
          turn.status = "error";
          turn.error = event.message;
          turn.endedAt = Date.now();
          break;
      }
      this.persist(thread);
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
          // Non-JSON output is a warning from the remote CLI.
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
      if (thread.deleted) return;
      if (thread.child === child) thread.child = null;
      thread.lastUsedAt = Date.now();
      if (turn.status !== "streaming") {
        this.persist(thread);
        return;
      }
      if (code === 0 && turn.answer.trim()) finish(null);
      else apply({ type: "error", message: stderr.trim().split("\n").slice(-6).join("\n") || `exited with code ${code}` });
      this.persist(thread);
    });
  }

  get(input: { threadId?: string; agentId?: string; workspaceId?: string }): { thread: SidechatThread | null } {
    const id = input.threadId ?? (input.agentId ? this.latestByAgent.get(input.agentId) : undefined);
    const thread = id ? this.findThread(id) : null;
    if (!thread || (input.workspaceId && thread.workspaceId !== input.workspaceId)) return { thread: null };
    return { thread: this.toPublic(thread) };
  }

  history(input: { workspaceId?: string; agentId?: string }): SidechatHistorySummary[] {
    const workspaceIds = input.workspaceId
      ? [input.workspaceId]
      : [...new Set(this.store.list().filter((thread) => !input.agentId || thread.agentId === input.agentId).map((thread) => thread.workspaceId))];
    for (const workspaceId of workspaceIds) this.cleanup(workspaceId);
    return this.store.summaries(input.workspaceId, input.agentId);
  }

  rename(threadId: string, workspaceId: string, title: string): { thread: SidechatThread } {
    const thread = this.findThread(threadId);
    if (!thread) throw new Error("Sidechat thread not found.");
    if (thread.workspaceId !== workspaceId) throw new Error("That sidechat thread belongs to another workspace.");
    thread.title = title.trim();
    this.persist(thread);
    return { thread: this.toPublic(thread) };
  }

  async wait(input: { threadId?: string; agentId?: string; timeoutMs?: number }): Promise<{ thread: SidechatThread | null; settled: boolean }> {
    const deadline = Date.now() + Math.min(Math.max(input.timeoutMs ?? 20_000, 0), 30_000);
    for (;;) {
      const { thread } = this.get(input);
      const last = thread?.turns[thread.turns.length - 1];
      const settled = !thread || (!thread.busy && last?.status !== "streaming");
      if (settled || Date.now() >= deadline) return { thread, settled };
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  stop(threadId: string): { ok: boolean } {
    const thread = this.findThread(threadId);
    if (!thread?.child && !thread?.remotePending) return { ok: false };
    const turn = thread.turns[thread.turns.length - 1];
    if (turn?.status === "streaming") {
      turn.status = "stopped";
      turn.endedAt = Date.now();
    }
    if (thread.child) killTree(thread.child);
    if (thread.remoteBusy) thread.remoteBusy = false;
    this.persist(thread);
    return { ok: true };
  }

  delete(threadId: string, workspaceId?: string): { ok: boolean } {
    const thread = this.findThread(threadId);
    if (!thread) return { ok: false };
    if (workspaceId && thread.workspaceId !== workspaceId) throw new Error("That sidechat thread belongs to another workspace.");
    thread.deleted = true;
    if (thread.child) killTree(thread.child);
    void this.archiveRemoteThread(thread);
    if (thread.forkDir) fs.rmSync(thread.forkDir, { recursive: true, force: true });
    this.threads.delete(threadId);
    if (this.latestByAgent.get(thread.agentId) === threadId) this.latestByAgent.delete(thread.agentId);
    return { ok: this.store.remove(threadId) };
  }

  discard(threadId: string): { ok: boolean } {
    return this.delete(threadId);
  }

  dispose(): void {
    for (const thread of this.threads.values()) {
      if (thread.child) {
        const turn = thread.turns[thread.turns.length - 1];
        if (turn?.status === "streaming") {
          turn.status = "stopped";
          turn.error = "Sidechat process stopped while the plugin was reloading.";
          turn.endedAt = Date.now();
        }
        killTree(thread.child);
        thread.child = null;
      }
      if (thread.forkDir) fs.rmSync(thread.forkDir, { recursive: true, force: true });
      this.persist(thread);
    }
    this.threads.clear();
    this.latestByAgent.clear();
  }
}
