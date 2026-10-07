import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { THINKING_LEVELS, type ThinkingLevel } from "../shared/model";

/**
 * User config, read on every question so edits apply without a reload. The btw panel's settings
 * write it too.
 *
 *   ~/.paseo/paseo-sidebar.json   (falls back to the old ~/.paseo/btw-pi.json if only that exists)
 *   {
 *     "model": "magpie/cursor/claude-opus-5-5-fast",  // Pi model for side answers; unset = same as the agent
 *     "thinking": "low",                               // off|minimal|low|medium|high|xhigh|max; unset = same as the agent
 *     "contextEngine": "pi"                            // CLI for timeline-context answers: "pi" | "claude" | "omp"
 *   }
 *
 * Desktop-managed daemons don't read shell rc files, so a file is more reliable than env vars.
 */
export interface BtwConfig {
  model: string | null;
  thinking: ThinkingLevel | null;
  contextEngine: "pi" | "claude" | "omp" | null;
}

const PASEO_HOME = process.env.PASEO_HOME ?? path.join(os.homedir(), ".paseo");
export const CONFIG_PATH = path.join(PASEO_HOME, "paseo-sidebar.json");
/** Name used before the project was renamed to paseo-sidebar. */
export const LEGACY_CONFIG_PATH = path.join(PASEO_HOME, "btw-pi.json");

/** Where settings are read from: the new file, or the legacy one if only that exists. */
function sourceFor(file: string): string {
  if (file === CONFIG_PATH && !fs.existsSync(CONFIG_PATH) && fs.existsSync(LEGACY_CONFIG_PATH)) return LEGACY_CONFIG_PATH;
  return file;
}

export function asThinking(value: unknown): ThinkingLevel | null {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value)
    ? (value as ThinkingLevel)
    : null;
}

function readRaw(file: string): Record<string, unknown> {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function readConfig(file = CONFIG_PATH): BtwConfig {
  const value = readRaw(sourceFor(file));
  const model = typeof value.model === "string" && value.model.trim() ? value.model.trim() : null;
  const engine = value.contextEngine;
  const contextEngine = engine === "pi" || engine === "claude" || engine === "omp" ? engine : null;
  return { model, thinking: asThinking(value.thinking), contextEngine };
}

/** Updates model / thinking, keeping any other keys in the file. null removes the override. */
export function writeConfig(patch: { model: string | null; thinking: ThinkingLevel | null }, file = CONFIG_PATH): BtwConfig {
  // Carries legacy settings over; from then on only the new file is used.
  const value = readRaw(sourceFor(file));
  if (patch.model) value.model = patch.model;
  else delete value.model;
  if (patch.thinking) value.thinking = patch.thinking;
  else delete value.thinking;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return readConfig(file);
}
