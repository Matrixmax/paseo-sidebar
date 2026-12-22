import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSendShortcut, shouldSubmitForKey } from "../client/send-shortcut";

test("Sidechat reads Paseo's send shortcut from app settings", () => {
  assert.equal(parseSendShortcut('{"sendShortcut":"mod-enter"}'), "mod-enter");
  assert.equal(parseSendShortcut('{"sendShortcut":"enter"}'), "enter");
  assert.equal(parseSendShortcut('{"sendShortcut":"unknown"}'), "enter");
  assert.equal(parseSendShortcut(null), "enter");
});

test("Sidechat submits with the same Enter or modifier-plus-Enter behavior", () => {
  assert.equal(shouldSubmitForKey({ key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, isComposing: false }, "enter"), true);
  assert.equal(shouldSubmitForKey({ key: "Enter", shiftKey: true, metaKey: false, ctrlKey: false, isComposing: false }, "enter"), false);
  assert.equal(shouldSubmitForKey({ key: "Enter", shiftKey: false, metaKey: true, ctrlKey: false, isComposing: false }, "mod-enter"), true);
  assert.equal(shouldSubmitForKey({ key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, isComposing: false }, "mod-enter"), false);
});
