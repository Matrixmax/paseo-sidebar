import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readConfig, writeConfig } from "../server/config";
import { piForkSpec } from "../server/engines";
import { fromPaseoCatalog, listModels, parseListModels, prettyModel } from "../server/models";
import { parseInline, parseMarkdown, plainText } from "../shared/markdown";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-sidebar-opt-"));

// ── Markdown ────────────────────────────────────────────────────────────────

test("GFM table with alignment, inline styles and escaped pipes", () => {
  const md = [
    "Here:",
    "",
    "| 方案 | 推荐度 | Notes |",
    "|:---|:---:|---:|",
    "| **paseo-btw** | ⭐⭐⭐ | uses `a|b` and a \\| pipe |",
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
  assert.deepEqual(table.rows[0][0], [{ text: "paseo-btw", bold: true }]);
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

test("parseListModels reads pi --list-models output", () => {
  const out = [
    "Warning: something",
    "provider  model                        context  max-out  thinking  images",
    "magpie    cursor/claude-opus-5-5-fast  200K     32K      yes       yes",
    "magpie    gpt-mini                     128K     16K      no        no",
    "",
  ].join("\n");
  const models = parseListModels(out);
  assert.deepEqual(
    models.map((m) => [m.id, m.label, m.thinkingOptions.length]),
    [
      ["magpie/cursor/claude-opus-5-5-fast", "Claude Opus 5.5 Fast · Cursor", 7],
      ["magpie/gpt-mini", "GPT Mini", 0],
    ],
  );
  assert.deepEqual(parseListModels("No models available."), []);
});

test("piForkSpec passes --thinking", () => {
  const spec = piForkSpec({ pi: "pi", forkFile: "f", forkDir: "d", cwd: "/", model: "m/x", thinking: "low", prompt: "q" });
  assert.equal(spec.args[spec.args.indexOf("--thinking") + 1], "low");
  const none = piForkSpec({ pi: "pi", forkFile: "f", forkDir: "d", cwd: "/", model: null, thinking: null, prompt: "q" });
  assert.ok(!none.args.includes("--thinking") && !none.args.includes("--model"));
});

test("writeConfig saves model/thinking, keeps other keys, null removes", () => {
  const file = path.join(tmp, "paseo-sidebar.json");
  fs.writeFileSync(file, JSON.stringify({ contextEngine: "pi", extra: 1 }));
  assert.deepEqual(writeConfig({ model: "magpie/x", thinking: "medium" }, file), {
    model: "magpie/x",
    thinking: "medium",
    contextEngine: "pi",
  });
  writeConfig({ model: null, thinking: null }, file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { contextEngine: "pi", extra: 1 });
  fs.writeFileSync(file, JSON.stringify({ thinking: "bogus" }));
  assert.equal(readConfig(file).thinking, null, "unknown levels are ignored");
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

test("fromPaseoCatalog keeps labels and per-model thinking options", () => {
  assert.deepEqual(fromPaseoCatalog(catalog), [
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

test("listModels prefers Paseo's catalog and falls back to pi", async () => {
  const fromPaseo = await listModels({ catalog: async () => catalog, pi: null, refresh: true });
  assert.equal(fromPaseo.source, "paseo");
  assert.equal(fromPaseo.models[0].label, "Claude Opus 5.5 Fast · Cursor");

  const bin = path.join(tmp, "fake-pi");
  fs.writeFileSync(bin, "#!/bin/bash\necho 'provider  model  context  max-out  thinking  images'\necho 'magpie    m-1    1K       1K       yes       no'\n");
  fs.chmodSync(bin, 0o755);
  const fallback = await listModels({
    catalog: async () => {
      throw new Error("catalog unavailable");
    },
    pi: bin,
    refresh: true,
  });
  assert.equal(fallback.source, "pi");
  assert.deepEqual(
    fallback.models.map((m) => m.id),
    ["magpie/m-1"],
  );
});
