import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readAgentConfig, readConfig, writeConfig } from "../server/config";
import { piForkSpec } from "../server/engines";
import { fromRemoteCatalog, listModels, prettyModel } from "../server/models";
import { parseInline, parseMarkdown, plainText } from "../shared/markdown";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-sidechat-opt-"));

// ── Markdown ────────────────────────────────────────────────────────────────

test("GFM table with alignment, inline styles and escaped pipes", () => {
  const md = [
    "Here:",
    "",
    "| 方案 | 推荐度 | Notes |",
    "|:---|:---:|---:|",
    "| **paseo-sidechat** | ⭐⭐⭐ | uses `a|b` and a \\| pipe |",
    "| fork | ⭐ |",
  ].join("\n");
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, "paragraph");
  const table = blocks[1];
  assert.equal(table.type, "table");
  if (table.type !== "table") return;
  assert.deepEqual(table.align, ["left", "center", "right"]);
  assert.deepEqual(table.header.map(plainText), ["方案", "推荐度", "Notes"]);
  assert.equal(table.rows.length, 2);
  assert.deepEqual(table.rows[0][0], [{ text: "paseo-sidechat", bold: true }]);
  assert.equal(plainText(table.rows[0][2]), "uses a|b and a | pipe");
  assert.ok(table.rows[0][2].some((s) => s.code && s.text === "a|b"));
  assert.deepEqual(table.rows[1].map(plainText), ["fork", "⭐", ""], "short rows are padded");
});

test("table without outer pipes, directly after a paragraph line", () => {
  const blocks = parseMarkdown("Results\na | b\n--|--\n1 | 2");
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["paragraph", "table"],
  );
});

test("a dashed line under text is not a table", () => {
  const blocks = parseMarkdown("just text\n---\nmore");
  assert.ok(!blocks.some((b) => b.type === "table"));
});

test("headings, lists, quotes, rules and code fences", () => {
  const md = "# Title\n\n- a\n  - b\n1. one\n\n> quoted **x**\n\n---\n\n```ts\nconst x = 1;\n```\n";
  const types = parseMarkdown(md).map((b) => b.type);
  assert.deepEqual(types, ["heading", "list", "quote", "hr", "code"]);
  const list = parseMarkdown("- a\n  - b\n1. one")[0];
  assert.equal(list.type, "list");
  if (list.type === "list") {
    assert.deepEqual(
      list.items.map((i) => [i.marker, i.depth, plainText(i.inlines)]),
      [
        ["•", 0, "a"],
        ["•", 1, "b"],
        ["1.", 0, "one"],
      ],
    );
  }
});

test("an unclosed fence while streaming is still a code block", () => {
  const blocks = parseMarkdown("text\n```py\nprint(1)");
  assert.equal(blocks[1].type, "code");
  if (blocks[1].type === "code") assert.equal(blocks[1].text, "print(1)");
});

test("inline: bold, italic, code, link, strike; snake_case stays literal", () => {
  assert.deepEqual(parseInline("a **b** *c* `d` ~~e~~"), [
    { text: "a " },
    { text: "b", bold: true },
    { text: " " },
    { text: "c", italic: true },
    { text: " " },
    { text: "d", code: true },
    { text: " " },
    { text: "e", strike: true },
  ]);
  assert.deepEqual(parseInline("[docs](https://x.dev)"), [{ text: "docs", href: "https://x.dev" }]);
  assert.equal(plainText(parseInline("snake_case_name")), "snake_case_name");
  assert.ok(parseInline("snake_case_name").every((s) => !s.italic));
  assert.equal(plainText(parseInline("2 * 3 * 4")), "2 * 3 * 4", "lone asterisks stay literal");
  assert.equal(plainText(parseInline("**unclosed")), "**unclosed");
});

// ── Models & thinking ──────────────────────────────────────────────────────

test("piForkSpec passes --thinking", () => {
  const spec = piForkSpec({ pi: "pi", forkFile: "f", forkDir: "d", cwd: "/", model: "m/x", thinking: "low", prompt: "q" });
  assert.equal(spec.args[spec.args.indexOf("--thinking") + 1], "low");
  const none = piForkSpec({ pi: "pi", forkFile: "f", forkDir: "d", cwd: "/", model: null, thinking: null, prompt: "q" });
  assert.ok(!none.args.includes("--thinking") && !none.args.includes("--model"));
});

test("writeConfig saves model/thinking per agent and null removes", () => {
  const file = path.join(tmp, "paseo-sidechat.json");
  fs.writeFileSync(file, JSON.stringify({ extra: 1 }));
  writeConfig("agent-1", { model: "magpie/x", thinking: "medium" }, file);
  assert.deepEqual(readAgentConfig("agent-1", file), { model: "magpie/x", thinking: "medium" });
  writeConfig("agent-1", { model: null, thinking: null }, file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { extra: 1, agents: {} });
  fs.writeFileSync(file, JSON.stringify({ agents: { "agent-1": { thinking: "bogus" } } }));
  assert.deepEqual(readConfig(file), { agents: { "agent-1": { model: null, thinking: null } } });
});

test("prettyModel matches Paseo's naming style", () => {
  assert.equal(prettyModel("magpie/cursor/claude-opus-5-5-fast"), "Claude Opus 5.5 Fast · Cursor");
  assert.equal(prettyModel("openai/gpt-5-mini"), "GPT 5 Mini");
});

const catalog = {
  models: [
    {
      id: "magpie/cursor/claude-opus-5-5-fast",
      label: "Claude Opus 5.5 Fast · Cursor",
      thinkingOptions: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
      defaultThinkingOptionId: "high",
    },
    { id: "magpie/hidden", label: "Hidden", isSelectable: false },
  ],
};

test("fromRemoteCatalog keeps labels and per-model thinking options", () => {
  assert.deepEqual(fromRemoteCatalog(catalog), [
    {
      id: "magpie/cursor/claude-opus-5-5-fast",
      label: "Claude Opus 5.5 Fast · Cursor",
      thinkingOptions: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
      defaultThinking: "high",
    },
  ]);
});

test("listModels only uses the remote provider catalog", async () => {
  const remote = await listModels({ provider: "pi", catalog: async () => catalog, refresh: true });
  assert.equal(remote.source, "remote");
  assert.equal(remote.models[0].label, "Claude Opus 5.5 Fast · Cursor");

  const unavailable = await listModels({ provider: "codex", catalog: async () => { throw new Error("catalog unavailable"); }, refresh: true });
  assert.equal(unavailable.source, null);
  assert.deepEqual(unavailable.models, []);
  assert.match(unavailable.error ?? "", /catalog unavailable/);
});
