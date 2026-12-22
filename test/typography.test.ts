import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TYPOGRAPHY, lineFor, parseTypography, rel } from "../client/typography";

test("no stored settings gives Paseo's defaults", () => {
  assert.deepEqual(parseTypography(null), DEFAULT_TYPOGRAPHY);
  assert.deepEqual(parseTypography("{not json"), DEFAULT_TYPOGRAPHY);
  assert.deepEqual(parseTypography("{}"), DEFAULT_TYPOGRAPHY);
});

test("sizes follow the app settings", () => {
  const t = parseTypography(
    JSON.stringify({ uiBaseFontSize: 16, contentFontSize: 18, codeFontSize: 13, monoFontFamily: "Maple Mono" }),
  );
  assert.equal(t.ui, 16);
  assert.equal(t.content, 18);
  assert.equal(t.code, 13);
  assert.ok(t.mono.startsWith("Maple Mono, "));
});

test("out-of-range or wrong-typed values are clamped or ignored, like the app does", () => {
  const t = parseTypography(JSON.stringify({ uiBaseFontSize: 99, contentFontSize: "big", codeFontSize: 1, monoFontFamily: "x;{evil}" }));
  assert.equal(t.ui, 21);
  assert.equal(t.content, DEFAULT_TYPOGRAPHY.content);
  assert.equal(t.code, 9);
  assert.equal(t.mono, DEFAULT_TYPOGRAPHY.mono);
});

test("helpers", () => {
  assert.equal(lineFor(15), 22);
  assert.equal(rel(10, -3), 9);
  assert.equal(rel(14, -3), 11);
});
