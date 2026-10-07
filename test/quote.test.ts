import assert from "node:assert/strict";
import { test } from "node:test";
import { agentFromFiber, type Fiber } from "../client/selection";
import { capQuote, composeQuestion, MAX_QUOTE_CHARS, quotePreview, splitQuestion } from "../shared/quote";

const q = (id: string, text: string) => ({ id, text });

test("composeQuestion quotes selections before the question", () => {
  assert.equal(composeQuestion([], "  hi "), "hi");
  assert.equal(composeQuestion([q("1", "line a\n\nline b")], "why?"), "> line a\n>\n> line b\n\nwhy?");
  assert.equal(composeQuestion([q("1", "x")], ""), "> x\n\nExplain this.");
  assert.equal(composeQuestion([q("1", "x"), q("2", "y")], " "), "> x\n\n> y\n\nExplain these.");
});

test("splitQuestion round-trips composeQuestion for display", () => {
  const quotes = [q("1", "const a = 1;\n\nreturn a"), q("2", "| a | b |")];
  const { quotes: back, rest } = splitQuestion(composeQuestion(quotes, "what does this do?\nand this"));
  assert.deepEqual(back, ["const a = 1;\n\nreturn a", "| a | b |"]);
  assert.equal(rest, "what does this do?\nand this");
  assert.deepEqual(splitQuestion("plain question"), { quotes: [], rest: "plain question" });
});

test("long selections are capped, previews are one line", () => {
  const long = "a".repeat(MAX_QUOTE_CHARS + 500);
  assert.ok(capQuote(long).length <= MAX_QUOTE_CHARS + 3);
  assert.equal(quotePreview("foo\n  bar\tbaz"), "foo bar baz");
  assert.equal(quotePreview("x".repeat(100), 10), "xxxxxxxxx…");
});

function chain(...props: unknown[]): Fiber {
  // props[0] is the leaf (text span); each next entry is its parent.
  let parent: Fiber | null = null;
  for (let i = props.length - 1; i >= 0; i--) parent = { memoizedProps: props[i], return: parent };
  return parent as Fiber;
}

test("agentFromFiber finds AgentStreamView's agentId and the workspace above it", () => {
  const leaf = chain(
    { children: "text" },
    { style: {} },
    { agentId: "agent-1", serverId: "srv", context: { id: "agent-1" } },
    { foo: 1 },
    { workspaceId: "ws-9" },
  );
  assert.deepEqual(agentFromFiber(leaf), { agentId: "agent-1", workspaceId: "ws-9" });
});

test("agentFromFiber takes workspaceId from the agent context when present", () => {
  const leaf = chain({ children: "t" }, { agentId: "a2", context: { workspaceId: "ws-2" } }, { workspaceId: "outer" });
  assert.deepEqual(agentFromFiber(leaf), { agentId: "a2", workspaceId: "ws-2" });
});

test("agentFromFiber returns null outside agent views", () => {
  assert.equal(agentFromFiber(chain({ children: "t" }, { workspaceId: "ws" })), null);
  assert.equal(agentFromFiber(null), null);
  assert.deepEqual(agentFromFiber(chain({ agentId: "solo" })), { agentId: "solo", workspaceId: null });
});
