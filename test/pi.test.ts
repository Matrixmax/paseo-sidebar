import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readConfig } from "../server/config";
import { contextSpec, engineFor, parseOmpLine, piForkSpec } from "../server/engines";
import { ThreadManager } from "../server/threads";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-sidebar-test-"));

/** A fake `pi` that logs its argv and prints Pi-format `--mode json` events. */
function fakePi(answer = "pong"): string {
  const bin = path.join(tmp, `pi-${Math.random().toString(36).slice(2)}`);
  const log = `${bin}.argv`;
  fs.writeFileSync(
    bin,
    `#!/bin/bash
printf '%s\\n' "$@" > "${log}"
printf '%s\\n' "$PWD" >> "${log}.cwd"
echo 'Warning: some non-json line'
echo '{"type":"session","version":3,"id":"x"}'
echo '{"type":"message_update","usage":{},"assistantMessageEvent":{"type":"thinking_delta","contentIndex":0,"delta":"hmm"}}'
echo '{"type":"message_update","usage":{},"assistantMessageEvent":{"type":"text_delta","contentIndex":1,"delta":"${answer.slice(0, 2)}"}}'
echo '{"type":"message_update","usage":{},"assistantMessageEvent":{"type":"text_delta","contentIndex":1,"delta":"${answer.slice(2)}"}}'
echo '{"type":"message_end","message":{"role":"assistant"}}'
echo '{"type":"agent_end","messages":[]}'
`,
  );
  fs.chmodSync(bin, 0o755);
  return bin;
}

function argv(bin: string): string[] {
  return fs.readFileSync(`${bin}.argv`, "utf8").trimEnd().split("\n");
}

async function settle(manager: ThreadManager, threadId: string) {
  for (let i = 0; i < 100; i++) {
    const { thread } = manager.get({ threadId });
    if (thread && !thread.busy && thread.turns.at(-1)?.status !== "streaming") return thread;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("side question never finished");
}

test("pi agents use the pi-fork engine", () => {
  assert.equal(engineFor("pi"), "pi-fork");
  assert.equal(engineFor("claude"), "claude-fork");
  assert.equal(engineFor("omp"), "omp-fork");
  assert.equal(engineFor("codex"), "context");
});

test("piForkSpec builds a pi command without omp-only flags", () => {
  const spec = piForkSpec({
    pi: "/bin/pi",
    forkFile: "/t/fork.jsonl",
    forkDir: "/t",
    cwd: "/proj",
    model: "magpie/m",
    prompt: "why?",
  });
  assert.equal(spec.cwd, "/proj");
  assert.deepEqual(spec.args.slice(0, 8), ["-p", "--session", "/t/fork.jsonl", "--session-dir", "/t", "--no-tools", "--mode", "json"]);
  assert.deepEqual(spec.args.slice(8, 10), ["--model", "magpie/m"]);
  assert.equal(spec.args.at(-1), "why?");
  for (const flag of ["--no-title", "--allow-home", "--cwd", "--resume"]) assert.ok(!spec.args.includes(flag), flag);
});

test("the omp parser understands Pi json events", () => {
  assert.deepEqual(
    parseOmpLine({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hi" } }),
    [{ type: "text", text: "hi" }],
  );
  assert.deepEqual(parseOmpLine({ type: "agent_end", messages: [] }), [{ type: "done", costUsd: null }]);
  assert.deepEqual(
    parseOmpLine({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "No API key" } }),
    [{ type: "error", message: "No API key" }],
  );
});

test("pi-fork answers from a private copy and never touches the parent session", async () => {
  const pi = fakePi("pong");
  const cwd = fs.mkdtempSync(path.join(tmp, "cwd-"));
  const parent = path.join(tmp, "parent.jsonl");
  fs.writeFileSync(parent, '{"type":"session","id":"p"}\n{"type":"message"}\n');
  const before = fs.readFileSync(parent, "utf8");
  const manager = new ThreadManager({
    readAgent: (id) => ({ id, provider: "pi", cwd, sessionId: "p", nativeHandle: parent, model: "magpie/agent-model", thinking: "high" }),
    findBinary: (name) => (name === "pi" ? pi : null),
    fetchTranscript: async () => assert.fail("pi-fork must not need the timeline"),
    readConfig: () => ({ model: null, thinking: null, contextEngine: null }),
    tmpRoot: tmp,
  });

  const { threadId } = await manager.ask({ agentId: "a1", question: "what are we doing?" });
  const thread = await settle(manager, threadId);
  assert.equal(thread.engine, "pi-fork");
  assert.equal(thread.turns[0].status, "done", thread.turns[0].error ?? "");
  assert.equal(thread.turns[0].answer, "pong");
  assert.equal(thread.turns[0].thinking, "hmm");

  const args = argv(pi);
  const forkFile = args[args.indexOf("--session") + 1];
  assert.notEqual(forkFile, parent);
  assert.ok(fs.existsSync(forkFile));
  assert.equal(args[args.indexOf("--model") + 1], "magpie/agent-model");
  assert.equal(args[args.indexOf("--thinking") + 1], "high", "agent thinking is inherited");
  assert.equal(args.at(-1), "what are we doing?");
  assert.equal(fs.realpathSync(fs.readFileSync(`${pi}.argv.cwd`, "utf8").trim()), fs.realpathSync(cwd));
  assert.equal(fs.readFileSync(parent, "utf8"), before);

  // Follow-up continues the same copy and sends only the new question.
  await manager.ask({ agentId: "a1", threadId, question: "and next?" });
  await settle(manager, threadId);
  const again = argv(pi);
  assert.equal(again[again.indexOf("--session") + 1], forkFile);
  assert.equal(again.at(-1), "and next?");

  manager.discard(threadId);
  assert.ok(!fs.existsSync(path.dirname(forkFile)), "fork dir is removed on discard");
});

test("config model overrides the agent model", async () => {
  const pi = fakePi();
  const parent = path.join(tmp, "parent2.jsonl");
  fs.writeFileSync(parent, "{}\n");
  const manager = new ThreadManager({
    readAgent: (id) => ({ id, provider: "pi", cwd: tmp, sessionId: null, nativeHandle: parent, model: "agent/model", thinking: "high" }),
    findBinary: (name) => (name === "pi" ? pi : null),
    fetchTranscript: async () => "",
    readConfig: () => ({ model: "cheap/fast", thinking: "low", contextEngine: null }),
    tmpRoot: tmp,
  });
  const { threadId } = await manager.ask({ agentId: "a2", question: "q" });
  await settle(manager, threadId);
  const args = argv(pi);
  assert.equal(args[args.indexOf("--model") + 1], "cheap/fast");
  assert.equal(args[args.indexOf("--thinking") + 1], "low", "config thinking wins");
  manager.dispose();
});

test("other providers (codex) fall back to the timeline answered by pi", async () => {
  const pi = fakePi("ok!");
  const manager = new ThreadManager({
    readAgent: (id) => ({ id, provider: "codex", cwd: tmp, sessionId: "s", nativeHandle: null, model: null, thinking: null }),
    findBinary: (name) => (name === "pi" ? pi : null),
    fetchTranscript: async () => "User: hello\n\nAssistant: hi",
    readConfig: () => ({ model: null, thinking: null, contextEngine: null }),
    tmpRoot: tmp,
  });
  const { threadId } = await manager.ask({ agentId: "a3", question: "summarize" });
  const thread = await settle(manager, threadId);
  assert.equal(thread.engine, "context");
  assert.equal(thread.turns[0].answer, "ok!");
  const args = argv(pi);
  assert.deepEqual(args.slice(0, 5), ["-p", "--no-session", "--no-tools", "--mode", "json"]);
  // The prompt is one multi-line argv entry; the fake logs one line per line of text.
  assert.match(args.join("\n"), /<conversation>\nUser: hello\n\nAssistant: hi\n<\/conversation>[\s\S]*summarize$/);
  manager.dispose();
});

test("a pi agent whose session file is gone falls back to the timeline", async () => {
  const pi = fakePi();
  const manager = new ThreadManager({
    readAgent: (id) => ({ id, provider: "pi", cwd: tmp, sessionId: null, nativeHandle: "/nope.jsonl", model: null, thinking: null }),
    findBinary: (name) => (name === "pi" ? pi : null),
    fetchTranscript: async () => "User: x",
    readConfig: () => ({ model: null, thinking: null, contextEngine: null }),
    tmpRoot: tmp,
  });
  const { threadId } = await manager.ask({ agentId: "a4", question: "q" });
  assert.equal((await settle(manager, threadId)).engine, "context");
  manager.dispose();
});

test("contextSpec honours the preferred engine and still works without it", () => {
  const base = { transcript: "t", prompt: "p", cwd: "/" };
  assert.equal(contextSpec({ ...base, claude: "/c", omp: null, pi: "/pi" })?.spec.command, "/c");
  assert.equal(contextSpec({ ...base, claude: "/c", omp: null, pi: "/pi", prefer: "pi" })?.spec.command, "/pi");
  assert.equal(contextSpec({ ...base, claude: null, omp: null, pi: "/pi", prefer: "claude" })?.spec.command, "/pi");
  assert.equal(contextSpec({ ...base, claude: null, omp: null, pi: null }), null);
});

test("readConfig tolerates a missing or malformed file", () => {
  assert.deepEqual(readConfig(path.join(tmp, "missing.json")), { model: null, thinking: null, contextEngine: null });
  const bad = path.join(tmp, "bad.json");
  fs.writeFileSync(bad, "{not json");
  assert.deepEqual(readConfig(bad), { model: null, thinking: null, contextEngine: null });
  const good = path.join(tmp, "good.json");
  fs.writeFileSync(good, JSON.stringify({ model: " magpie/x ", contextEngine: "pi" }));
  assert.deepEqual(readConfig(good), { model: "magpie/x", thinking: null, contextEngine: "pi" });
});
