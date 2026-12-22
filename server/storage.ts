import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { threadSchema, type SidechatHistorySummary, type SidechatThread, type SidechatTurn } from "../shared/model";

const PASEO_HOME = process.env.PASEO_HOME ?? path.join(os.homedir(), ".paseo");
export const DEFAULT_STORE_ROOT = path.join(PASEO_HOME, "plugin-data", "paseo-sidechat", "threads");

function safeId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id);
}

function normalizeLoaded(thread: SidechatThread): SidechatThread {
  const turns = thread.turns.map((turn): SidechatTurn => {
    if (turn.status !== "streaming") return turn;
    return {
      ...turn,
      status: "error",
      error: turn.error ?? "The sidechat process ended before Paseo reloaded this thread.",
      endedAt: turn.endedAt ?? Date.now(),
    };
  });
  return { ...thread, turns, busy: false };
}

export class SidechatStore {
  constructor(private readonly root = DEFAULT_STORE_ROOT) {}

  private file(id: string): string {
    if (!safeId(id)) throw new Error("Invalid sidechat thread id");
    return path.join(this.root, `${id}.json`);
  }

  load(id: string): SidechatThread | null {
    try {
      const parsed = threadSchema.safeParse(JSON.parse(fs.readFileSync(this.file(id), "utf8")));
      return parsed.success ? normalizeLoaded(parsed.data) : null;
    } catch {
      return null;
    }
  }

  list(workspaceId?: string): SidechatThread[] {
    let files: string[];
    try {
      files = fs.readdirSync(this.root).filter((file) => file.endsWith(".json"));
    } catch {
      return [];
    }
    const threads = files
      .map((file) => this.load(file.slice(0, -5)))
      .filter((thread): thread is SidechatThread => !!thread && (!workspaceId || thread.workspaceId === workspaceId));
    return threads.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  save(thread: SidechatThread): void {
    fs.mkdirSync(this.root, { recursive: true });
    const value = { ...thread, busy: false };
    const file = this.file(thread.id);
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(tmp, file);
  }

  remove(id: string): boolean {
    try {
      fs.rmSync(this.file(id), { force: true });
      return true;
    } catch {
      return false;
    }
  }

  summaries(workspaceId?: string, agentId?: string): SidechatHistorySummary[] {
    return this.list(workspaceId)
      .filter((thread) => !agentId || thread.agentId === agentId)
      .map(({ turns: _turns, busy: _busy, ...summary }) => summary);
  }

  cleanup(now: number, workspaceId: string, protectedIds = new Set<string>()): string[] {
    const cutoff = now - 30 * 24 * 60 * 60 * 1000;
    const removed: string[] = [];
    const candidates = this.list(workspaceId).filter((thread) => !protectedIds.has(thread.id));
    for (const thread of candidates) {
      if (thread.lastUsedAt < cutoff && this.remove(thread.id)) removed.push(thread.id);
    }

    const remaining = this.list(workspaceId).filter((thread) => !protectedIds.has(thread.id));
    if (remaining.length <= 100) return removed;
    const completed = remaining.filter((thread) => thread.turns.every((turn) => turn.status !== "streaming"));
    const ordered = [...completed, ...remaining.filter((thread) => !completed.includes(thread))].sort(
      (a, b) => a.lastUsedAt - b.lastUsedAt,
    );
    for (const thread of ordered) {
      if (this.list(workspaceId).length <= 100) break;
      if (this.remove(thread.id)) removed.push(thread.id);
    }
    return removed;
  }
}
