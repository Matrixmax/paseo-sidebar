import { execFile } from "node:child_process";
import os from "node:os";
import { THINKING_LEVELS, type PiModel, type ThinkingOption } from "../shared/model";

const PI_LEVELS: ThinkingOption[] = THINKING_LEVELS.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }));

/** "magpie/cursor/claude-opus-5-5-fast" -> "Claude Opus 5.5 Fast · Cursor" (best effort). */
export function prettyModel(id: string): string {
  const parts = id.split("/");
  const name = parts[parts.length - 1];
  const vendor = parts.length >= 3 ? parts[parts.length - 2] : null;
  const words = name
    .replace(/(\d)-(?=\d)/g, "$1.")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => (/^(gpt|glm|api|ai)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
  const title = words.join(" ");
  return vendor ? `${title} · ${vendor[0].toUpperCase()}${vendor.slice(1)}` : title;
}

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
    const reasoning = thinkingAt >= 0 ? cols[thinkingAt] === "yes" : true;
    const id = `${cols[0]}/${cols[1]}`;
    models.push({ id, label: prettyModel(id), thinkingOptions: reasoning ? PI_LEVELS : [], defaultThinking: null });
  }
  return models;
}

/** The subset of Paseo's `providers.listModels` payload we use. */
export interface PaseoModelsPayload {
  models?: readonly {
    id: string;
    label: string;
    isSelectable?: boolean;
    thinkingOptions?: readonly { id: string; label: string }[];
    defaultThinkingOptionId?: string;
  }[];
  error?: string | null;
}

/** Paseo's catalog for the pi provider: the same names and thinking options as the native composer. */
export function fromPaseoCatalog(payload: PaseoModelsPayload): PiModel[] {
  return (payload.models ?? [])
    .filter((m) => m.isSelectable !== false)
    .map((m) => ({
      id: m.id,
      label: m.label || prettyModel(m.id),
      thinkingOptions: (m.thinkingOptions ?? []).map((t) => ({ id: t.id, label: t.label || t.id })),
      defaultThinking: m.defaultThinkingOptionId ?? null,
    }));
}

const TTL_MS = 10 * 60 * 1000;
let cache: { at: number; models: PiModel[]; source: "paseo" | "pi" } | null = null;

export interface ModelList {
  models: PiModel[];
  source: "paseo" | "pi" | null;
  error: string | null;
}

/**
 * Pi models for the picker. Paseo's provider catalog first (labels and per-model thinking
 * options), `pi --list-models` as a fallback. Cached for 10 minutes.
 */
export async function listModels(input: {
  catalog: (() => Promise<PaseoModelsPayload>) | null;
  pi: string | null;
  refresh?: boolean;
}): Promise<ModelList> {
  if (!input.refresh && cache && Date.now() - cache.at < TTL_MS) {
    return { models: cache.models, source: cache.source, error: null };
  }
  let catalogError: string | null = null;
  if (input.catalog) {
    try {
      const payload = await input.catalog();
      const models = fromPaseoCatalog(payload);
      if (models.length) {
        cache = { at: Date.now(), models, source: "paseo" };
        return { models, source: "paseo", error: null };
      }
      catalogError = payload.error ?? null;
    } catch (error) {
      catalogError = error instanceof Error ? error.message : String(error);
    }
  }
  const fromPi = await listPiModels(input.pi);
  if (fromPi.models.length) {
    cache = { at: Date.now(), models: fromPi.models, source: "pi" };
    return { models: fromPi.models, source: "pi", error: null };
  }
  return {
    models: cache?.models ?? [],
    source: cache?.source ?? null,
    error: [catalogError, fromPi.error].filter(Boolean).join("\n") || "No models",
  };
}

function listPiModels(pi: string | null): Promise<{ models: PiModel[]; error: string | null }> {
  if (!pi) return Promise.resolve({ models: [], error: "The pi CLI isn't installed on the daemon host." });
  return new Promise((resolve) => {
    execFile(pi, ["--list-models"], { cwd: os.homedir(), timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const models = parseListModels(String(stdout));
      if (models.length) return resolve({ models, error: null });
      const detail = String(stderr).trim().split("\n").slice(-3).join("\n") || String(stdout).trim().split("\n")[0];
      resolve({ models: [], error: err ? `pi --list-models failed: ${detail || err.message}` : detail || "No models" });
    });
  });
}
