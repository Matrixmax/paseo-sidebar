import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readConfig } from "../server/config";
import { extractSidechatAction, engineFor, parseOmpLine, piForkSpec, ompForkSpec } from "../server/engines";
import { SidechatStore } from "../server/storage";
import { ThreadManager } from "../server/threads";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-sidechat-test-"));

function fakePi(answer = "pong"): string {
  const bin = path.join(tmp, `pi-${Math.random().toString(36).slice(2)}`);
  const log = `${bin}.argv`;
  const encoded = Buffer.from(answer).toString("base64");
  fs.writeFileSync(
    bin,
    `#!/bin/bash
printf '%s\\n' "$@" > "${log}"
printf '%s\\n' "$PWD" >> "${log}.cwd"
answer=$(printf '%s' '${encoded}' | base64 -d)
printf '%s\\n' '{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"hmm"}}'
printf '%s\\n' '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"'"$answer"'"}}'
printf '%s\\n' '{"type":"message_end","message":{"role":"assistant"}}'
printf '%s\\n' '{"type":"agent_end","messages":[]}'
`,
  );
  fs.chmodSync(bin, 0o755);
  return bin;
}

function fakePiWithAction(): string {
  const bin = path.join(tmp, `pi-action-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(
    bin,
    `#!/bin/bash
printf '%s\\n' "$@" > "${bin}.argv"
cat <<'JSON'
{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Answer <sidechat-action>{\\"type\\":\\"send_to_main\\",\\"message\\":\\"do the task\\"}</sidechat-action>"}}
{"type":"message_end","message":{"role":"assistant"}}
{"type":"agent_end","messages":[]}
JSON
`,
  );
  fs.chmodSync(bin, 0o755);
  return bin;
}

function argv(bin: string): string[] {
  return fs.readFileSync(`${bin}.argv`, "utf8").trimEnd().split("\n");
}

async function settle(manager: ThreadManager, threadId: string) {
  for (let i = 0; i < 150; i++) {
    const { thread } = manager.get({ threadId });
    if (thread && !thread.busy && thread.turns.at(-1)?.status !== "streaming") return thread;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("sidechat question never finished");
}

function record(id: string, parent: string, provider = "pi") {
  return { id, provider, cwd: tmp, workspaceId: "ws-1", sessionId: "p", nativeHandle: parent, model: "magpie/agent-model", thinking: "high" };
}

test("native providers are strict and unsupported providers do not become Pi", () => {
  assert.equal(engineFor("pi"), "pi-fork");
  assert.equal(engineFor("claude-code"), "claude-fork");
  assert.equal(engineFor("omp"), "omp-fork");
  assert.equal(engineFor("codex"), "codex-agent");
});

test("fork specs pass the selected remote model", () => {
  const pi = piForkSpec({ pi: "/bin/pi", forkFile: "/t/fork.jsonl", forkDir: "/t", cwd: "/proj", model: "magpie/m", thinking: "low", prompt: "why?" });
  assert.equal(pi.args[pi.args.indexOf("--model") + 1], "magpie/m");
  assert.equal(pi.args[pi.args.indexOf("--thinking") + 1], "low");
  const omp = ompForkSpec({ omp: "/bin/omp", forkFile: "/t/fork.jsonl", forkDir: "/t", cwd: "/proj", model: "remote/m", prompt: "q" });
  assert.equal(omp.args[omp.args.indexOf("--model") + 1], "remote/m");
});

test("the omp parser understands Pi json events", () => {
  assert.deepEqual(parseOmpLine({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "hi" } }), [{ type: "text", text: "hi" }]);
  assert.deepEqual(parseOmpLine({ type: "agent_end", messages: [] }), [{ type: "done", costUsd: null }]);
});

test("sidechat action markers are removed and validated", () => {
  const parsed = extractSidechatAction('Answer first.\n<sidechat-action>{"type":"send_to_main","message":"do the task"}</sidechat-action>');
  assert.equal(parsed.answer, "Answer first.");
  assert.deepEqual(parsed.action, { type: "send_to_main", message: "do the task" });
  assert.equal(extractSidechatAction("normal answer").action, null);
  assert.match(extractSidechatAction('<sidechat-action>{"type":"send_to_main","message":"a"}</sidechat-action><sidechat-action>{"type":"send_to_main","message":"b"}</sidechat-action>').error ?? "", /more than one/);
  assert.match(extractSidechatAction("<sidechat-action>bad</sidechat-action>").error ?? "", /malformed/);
});

test("a valid sidechat action is sent to the main agent without changing the visible answer", async () => {
  const pi = fakePiWithAction();
  const parent = path.join(tmp, "parent-action.jsonl");
  fs.writeFileSync(parent, "{}\n");
  const sent: string[] = [];
  const manager = new ThreadManager({
    readAgent: (id) => record(id, parent),
    findBinary: (name) => (name === "pi" ? pi : null),
    sendToMain: async (_id, message) => sent.push(message),
    store: new SidechatStore(path.join(tmp, "store-action-e2e")),
    tmpRoot: tmp,
  });
  const { threadId } = await manager.ask({ agentId: "action-agent", workspaceId: "ws-1", question: "tell the main agent to do it" });
  const thread = await settle(manager, threadId);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(thread.turns[0].answer, "Answer");
  assert.deepEqual(sent, ["do the task"]);
  assert.equal(manager.get({ threadId }).thread?.turns[0].mainSend?.status, "sent");
  manager.dispose();
});

test("Pi fork uses a private session copy and can send a hidden action to the main agent", async () => {
  const pi = fakePi("pong");
  const cwd = fs.mkdtempSync(path.join(tmp, "cwd-"));
  const parent = path.join(tmp, "parent.jsonl");
  fs.writeFileSync(parent, '{"type":"session","id":"p"}\n');
  const before = fs.readFileSync(parent, "utf8");
  const store = new SidechatStore(path.join(tmp, "store-action"));
  const sent: string[] = [];
  const manager = new ThreadManager({
    readAgent: (id) => ({ ...record(id, parent), cwd }),
    findBinary: (name) => (name === "pi" ? pi : null),
    readConfig: () => ({ model: null, thinking: null }),
    sendToMain: async (_id, message) => sent.push(message),
    store,
    tmpRoot: tmp,
  });
  const { threadId } = await manager.ask({ agentId: "a1", workspaceId: "ws-1", question: "what are we doing?" });
  const thread = await settle(manager, threadId);
  assert.equal(thread.engine, "pi-fork");
  assert.equal(thread.turns[0].answer, "pong");
  assert.equal(thread.turns[0].status, "done");
  assert.equal(thread.turns[0].thinking, "hmm");
  const args = argv(pi);
  const forkFile = args[args.indexOf("--session") + 1];
  assert.notEqual(forkFile, parent);
  assert.equal(fs.readFileSync(parent, "utf8"), before);
  manager.dispose();
});

test("agent override wins over the remote agent model", async () => {
  const pi = fakePi();
  const parent = path.join(tmp, "parent2.jsonl");
  fs.writeFileSync(parent, "{}\n");
  const manager = new ThreadManager({
    readAgent: (id) => record(id, parent),
    findBinary: (name) => (name === "pi" ? pi : null),
    readConfig: () => ({ model: "remote/cheap", thinking: "low" }),
    store: new SidechatStore(path.join(tmp, "store-override")),
    tmpRoot: tmp,
  });
  const { threadId } = await manager.ask({ agentId: "a2", workspaceId: "ws-1", question: "q" });
  await settle(manager, threadId);
  const args = argv(pi);
  assert.equal(args[args.indexOf("--model") + 1], "remote/cheap");
  assert.equal(args[args.indexOf("--thinking") + 1], "low");
  manager.dispose();
});

test("Codex sidechat creates one remote sibling and reuses it for follow-ups", async () => {
  const created: { model: string; agentId: string }[] = [];
  const prompts: string[] = [];
  const remote = {
    id: "codex-side-1",
    async run(prompt: string) {
      prompts.push(prompt);
      return { answer: `answer ${prompts.length}` };
    },
    async archive() {},
  };
  const manager = new ThreadManager({
    readAgent: (id) => record(id, path.join(tmp, "unused.jsonl"), "codex"),
    fetchMainContext: async () => "User: inspect the project\nAssistant: I am inspecting it.",
    createRemoteAgent: async (input) => {
      created.push({ model: input.model, agentId: input.agentId });
      return remote;
    },
    getRemoteAgent: (id) => (id === remote.id ? remote : null),
    readConfig: () => ({ model: null, thinking: null }),
    store: new SidechatStore(path.join(tmp, "store-codex")),
  });

  const first = await manager.ask({ agentId: "codex-agent", workspaceId: "ws-1", question: "what is happening?" });
  const firstThread = await settle(manager, first.threadId);
  assert.equal(firstThread.engine, "codex-agent");
  assert.equal(firstThread.remoteAgentId, remote.id);
  assert.equal(firstThread.turns[0].answer, "answer 1");
  assert.deepEqual(created, [{ model: "magpie/agent-model", agentId: "codex-agent" }]);
  assert.match(prompts[0], /User: inspect the project/);

  const second = await manager.ask({
    agentId: "codex-agent",
    workspaceId: "ws-1",
    threadId: first.threadId,
    question: "and next?",
  });
  const secondThread = await settle(manager, second.threadId);
  assert.equal(secondThread.turns[1].answer, "answer 2");
  assert.equal(created.length, 1);
  assert.match(prompts[1], /Q: what is happening\?/);
  manager.dispose();
});

test("persisted unsupported Codex threads migrate to the remote sibling engine", async () => {
  const store = new SidechatStore(path.join(tmp, "store-codex-migration"));
  store.save({
    id: "legacy-codex-thread",
    agentId: "legacy-codex-agent",
    workspaceId: "ws-1",
    title: "legacy",
    engine: "unsupported",
    turns: [],
    busy: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastUsedAt: Date.now(),
  });
  const remote = {
    id: "migrated-codex-side",
    async run() {
      return { answer: "migrated" };
    },
    async archive() {},
  };
  const manager = new ThreadManager({
    readAgent: (id) => record(id, path.join(tmp, "unused-migration.jsonl"), "codex"),
    createRemoteAgent: async () => remote,
    getRemoteAgent: () => remote,
    store,
  });
  assert.equal(manager.get({ threadId: "legacy-codex-thread" }).thread?.engine, "codex-agent");
  const { threadId } = await manager.ask({
    agentId: "legacy-codex-agent",
    workspaceId: "ws-1",
    threadId: "legacy-codex-thread",
    question: "continue",
  });
  const thread = await settle(manager, threadId);
  assert.equal(thread.engine, "codex-agent");
  assert.equal(thread.turns[0].answer, "migrated");
  manager.dispose();
});

test("Codex sibling creation errors stay on the sidechat thread", async () => {
  const manager = new ThreadManager({
    readAgent: (id) => record(id, path.join(tmp, "unused-codex.jsonl"), "codex"),
    createRemoteAgent: async () => {
      throw new Error("Codex provider is unavailable on the remote host.");
    },
    findBinary: () => fakePi(),
    store: new SidechatStore(path.join(tmp, "store-codex-error")),
  });
  const { threadId } = await manager.ask({ agentId: "codex-error", workspaceId: "ws-1", question: "summarize" });
  const thread = await settle(manager, threadId);
  assert.equal(thread.engine, "codex-agent");
  assert.match(thread.turns[0].error ?? "", /Codex provider is unavailable/);
  assert.equal(thread.turns[0].answer, "");
  manager.dispose();
});

test("Codex sibling can dispatch a hidden main-agent action", async () => {
  const sent: string[] = [];
  const remote = {
    id: "codex-action-side",
    async run() {
      return { answer: 'Visible answer <sidechat-action>{"type":"send_to_main","message":"run the requested task"}</sidechat-action>' };
    },
    async archive() {},
  };
  const manager = new ThreadManager({
    readAgent: (id) => record(id, path.join(tmp, "unused-action-codex.jsonl"), "codex"),
    createRemoteAgent: async () => remote,
    sendToMain: async (_id, message) => sent.push(message),
    store: new SidechatStore(path.join(tmp, "store-codex-action")),
  });
  const { threadId } = await manager.ask({ agentId: "codex-action", workspaceId: "ws-1", question: "tell the main agent to do it" });
  const thread = await settle(manager, threadId);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(thread.turns[0].answer, "Visible answer");
  assert.deepEqual(sent, ["run the requested task"]);
  assert.equal(manager.get({ threadId }).thread?.turns[0].mainSend?.status, "sent");
  manager.dispose();
});

test("expired Codex threads archive their remote sibling agent", async () => {
  const store = new SidechatStore(path.join(tmp, "store-codex-cleanup"));
  const old = Date.now() - 31 * 24 * 60 * 60 * 1000;
  store.save({
    id: "old-codex-thread",
    agentId: "codex-cleanup",
    workspaceId: "ws-cleanup",
    title: "old",
    engine: "codex-agent",
    remoteAgentId: "remote-old",
    turns: [],
    busy: false,
    createdAt: old,
    updatedAt: old,
    lastUsedAt: old,
  });
  const archived: string[] = [];
  const manager = new ThreadManager({
    archiveRemoteAgent: async (id) => archived.push(id),
    store,
  });
  assert.deepEqual(manager.history({ workspaceId: "ws-cleanup" }), []);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(archived, ["remote-old"]);
  manager.dispose();
});

test("unsupported providers return a clear error without a timeline fallback", async () => {
  const parent = path.join(tmp, "parent3.jsonl");
  fs.writeFileSync(parent, "{}\n");
  const manager = new ThreadManager({
    readAgent: (id) => record(id, parent, "gemini"),
    findBinary: () => fakePi(),
    fetchLive: async () => null,
    store: new SidechatStore(path.join(tmp, "store-unsupported")),
  });
  const { threadId } = await manager.ask({ agentId: "a3", workspaceId: "ws-1", question: "summarize" });
  const thread = await settle(manager, threadId);
  assert.equal(thread.engine, "unsupported");
  assert.match(thread.turns[0].error ?? "", /does not support/);
  manager.dispose();
});

test("missing native session does not fall back to timeline text", async () => {
  const manager = new ThreadManager({
    readAgent: (id) => ({ ...record(id, "/missing.jsonl"), nativeHandle: "/missing.jsonl" }),
    findBinary: (name) => (name === "pi" ? fakePi() : null),
    store: new SidechatStore(path.join(tmp, "store-missing")),
  });
  const { threadId } = await manager.ask({ agentId: "a4", workspaceId: "ws-1", question: "q" });
  const thread = await settle(manager, threadId);
  assert.match(thread.turns[0].error ?? "", /session file is unavailable/);
  manager.dispose();
});

test("readConfig tolerates a missing or malformed file", () => {
  assert.deepEqual(readConfig(path.join(tmp, "missing.json")), { agents: {} });
  const bad = path.join(tmp, "bad.json");
  fs.writeFileSync(bad, "{not json");
  assert.deepEqual(readConfig(bad), { agents: {} });
});
