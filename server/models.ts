import { execFile } from "node:child_process";
import os from "node:os";
import type { PiModel } from "../shared/model";

/**
 * Parses `pi --list-models`:
 *
 *   provider  model                        context  max-out  thinking  images
 *   magpie    cursor/claude-opus-5-5-fast  200K     32K      yes       yes
 */
export function parseListModels(stdout: string): PiModel[] {
  const models: PiModel[] = [];
  let header: string[] | null = null;
  for (const raw of stdout.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const cols = line.trim().split(/\s{2,}/);
    if (!header) {
      if (cols[0] === "provider" && cols[1] === "model") header = cols;
      continue;
    }
    if (cols.length < 2) continue;
    const thinkingAt = header.indexOf("thinking");
    models.push({
      id: `${cols[0]}/${cols[1]}`,
      provider: cols[0],
      reasoning: thinkingAt >= 0 ? cols[thinkingAt] === "yes" : true,
    });
  }
  return models;
}

const TTL_MS = 10 * 60 * 1000;
let cache: { at: number; models: PiModel[] } | null = null;

/** Models pi can use on this host (those with credentials). Cached for 10 minutes. */
export function listPiModels(pi: string | null, refresh = false): Promise<{ models: PiModel[]; error: string | null }> {
  if (!pi) return Promise.resolve({ models: [], error: "The pi CLI isn't installed on the daemon host." });
  if (!refresh && cache && Date.now() - cache.at < TTL_MS) return Promise.resolve({ models: cache.models, error: null });
  return new Promise((resolve) => {
    execFile(pi, ["--list-models"], { cwd: os.homedir(), timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const models = parseListModels(String(stdout));
      if (models.length) {
        cache = { at: Date.now(), models };
        resolve({ models, error: null });
        return;
      }
      const detail = String(stderr).trim().split("\n").slice(-3).join("\n") || String(stdout).trim().split("\n")[0];
      resolve({ models: cache?.models ?? [], error: err ? `pi --list-models failed: ${detail || err.message}` : detail || "No models" });
    });
  });
}
