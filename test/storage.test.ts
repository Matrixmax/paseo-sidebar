import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SidechatStore } from "../server/storage";
import type { SidechatThread } from "../shared/model";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-sidechat-storage-"));
function thread(id: string, workspaceId: string, lastUsedAt: number, status: "done" | "streaming" = "done"): SidechatThread {
  return {
    id,
    agentId: `agent-${id}`,
    workspaceId,
    title: id,
    engine: "pi-fork",
    turns: [{
      id: `turn-${id}`,
      question: "q",
      answer: "a",
      thinking: "",
      status,
      error: null,
      startedAt: lastUsedAt,
      endedAt: status === "done" ? lastUsedAt : null,
      costUsd: null,
      mainSend: null,
    }],
    busy: status === "streaming",
    createdAt: lastUsedAt,
    updatedAt: lastUsedAt,
    lastUsedAt,
  };
}

test("SidechatStore persists and filters by workspace", () => {
  const store = new SidechatStore(path.join(root, "filter"));
  store.save({ ...thread("one", "ws-1", 10), agentId: "agent-other" });
  store.save({ ...thread("same-agent", "ws-2", 20), agentId: "agent-one" });
  store.save(thread("two", "ws-2", 30));
  assert.deepEqual(store.summaries("ws-1").map((item) => item.id), ["one"]);
  assert.deepEqual(store.summaries(undefined, "agent-one").map((item) => item.id), ["same-agent"]);
  assert.equal(store.load("one")?.turns[0].answer, "a");
});

test("SidechatStore removes old threads and keeps the newest 100", () => {
  const store = new SidechatStore(path.join(root, "cleanup"));
  const now = Date.now();
  const old = Date.now() - 31 * 24 * 60 * 60 * 1000;
  store.save(thread("old", "ws-1", old));
  for (let i = 0; i < 101; i++) store.save(thread(`t-${i}`, "ws-1", now - 1000 + i));
  const removed = store.cleanup(now, "ws-1");
  assert.ok(removed.includes("old"));
  assert.equal(store.list("ws-1").length, 100);
});
