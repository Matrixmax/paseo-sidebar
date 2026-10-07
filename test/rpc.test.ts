import assert from "node:assert/strict";
import { test } from "node:test";
import * as rpcs from "../shared/rpc";

// Paseo rejects the whole plugin at load time if any RPC name breaks this rule.
const RPC_NAME = /^[a-z][a-z0-9._-]*$/;

test("every RPC name is valid for Paseo and unique", () => {
  const names = Object.values(rpcs).map((rpc) => (rpc as { name: string }).name);
  assert.ok(names.length >= 6);
  for (const name of names) assert.match(name, RPC_NAME, name);
  assert.equal(new Set(names).size, names.length);
});
