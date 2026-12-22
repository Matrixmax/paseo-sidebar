import { THINKING_LEVELS, type SidechatModel, type ThinkingOption } from "../shared/model";

const DEFAULT_LEVELS: ThinkingOption[] = THINKING_LEVELS.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }));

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

export interface RemoteModelsPayload {
  models?: readonly {
    id: string;
    label: string;
    isSelectable?: boolean;
    thinkingOptions?: readonly { id: string; label: string }[];
    defaultThinkingOptionId?: string;
  }[];
  error?: string | null;
}

export function fromRemoteCatalog(payload: RemoteModelsPayload): SidechatModel[] {
  return (payload.models ?? [])
    .filter((model) => model.isSelectable !== false)
    .map((model) => ({
      id: model.id,
      label: model.label || prettyModel(model.id),
      thinkingOptions: (model.thinkingOptions ?? []).map((option) => ({ id: option.id, label: option.label || option.id })),
      defaultThinking: model.defaultThinkingOptionId ?? null,
    }));
}

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; models: SidechatModel[] }>();

export interface ModelList {
  models: SidechatModel[];
  source: "remote" | null;
  error: string | null;
}

export async function listModels(input: {
  provider: string;
  cacheKey?: string;
  catalog: () => Promise<RemoteModelsPayload>;
  refresh?: boolean;
}): Promise<ModelList> {
  const key = input.cacheKey ?? input.provider;
  const cached = cache.get(key);
  if (!input.refresh && cached && Date.now() - cached.at < TTL_MS) {
    return { models: cached.models, source: "remote", error: null };
  }
  try {
    const payload = await input.catalog();
    const models = fromRemoteCatalog(payload);
    if (models.length) {
      cache.set(key, { at: Date.now(), models });
      return { models, source: "remote", error: null };
    }
    return { models: cached?.models ?? [], source: cached ? "remote" : null, error: payload.error || `No models available for provider ${input.provider}.` };
  } catch (error) {
    return {
      models: cached?.models ?? [],
      source: cached ? "remote" : null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
