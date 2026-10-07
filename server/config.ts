import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Optional user config, read on every question so edits apply without a reload.
 *
 *   ~/.paseo/btw-pi.json
 *   {
 *     "model": "magpie/cursor/claude-opus-5-5-fast",   // Pi model for side answers (all engines that use pi)
 *     "contextEngine": "pi"                             // which CLI answers in timeline-context mode: "pi" | "claude" | "omp"
 *   }
 *
 * Desktop-managed daemons don't read shell rc files, so a file is more reliable than env vars.
 */
export interface BtwConfig {
  /** Pi model ("provider/id", optional ":thinking"). Unset: the agent's own model, or Pi's default. */
  model: string | null;
  /** Preferred CLI for timeline-context answers. Falls back to whatever is installed. */
  contextEngine: "pi" | "claude" | "omp" | null;
}

const PASEO_HOME = process.env.PASEO_HOME ?? path.join(os.homedir(), ".paseo");
export const CONFIG_PATH = path.join(PASEO_HOME, "btw-pi.json");

export function readConfig(file = CONFIG_PATH): BtwConfig {
  const empty: BtwConfig = { model: null, contextEngine: null };
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return empty;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const value = raw as Record<string, unknown>;
  const model = typeof value.model === "string" && value.model.trim() ? value.model.trim() : null;
  const engine = value.contextEngine;
  const contextEngine = engine === "pi" || engine === "claude" || engine === "omp" ? engine : null;
  return { model, contextEngine };
}
