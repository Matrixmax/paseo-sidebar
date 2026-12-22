import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { THINKING_LEVELS, type ThinkingLevel } from "../shared/model";

export interface SidechatAgentConfig {
  model: string | null;
  thinking: ThinkingLevel | null;
}

export interface SidechatConfig {
  agents: Record<string, SidechatAgentConfig>;
}

const PASEO_HOME = process.env.PASEO_HOME ?? path.join(os.homedir(), ".paseo");
export const CONFIG_PATH = path.join(PASEO_HOME, "paseo-sidechat.json");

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

function parseAgent(value: unknown): SidechatAgentConfig {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const model = typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : null;
  return { model, thinking: asThinking(raw.thinking) };
}

export function readConfig(file = CONFIG_PATH): SidechatConfig {
  const raw = readRaw(file);
  const agents: Record<string, SidechatAgentConfig> = {};
  if (raw.agents && typeof raw.agents === "object" && !Array.isArray(raw.agents)) {
    for (const [agentId, value] of Object.entries(raw.agents)) agents[agentId] = parseAgent(value);
  }
  return { agents };
}

export function readAgentConfig(agentId: string, file = CONFIG_PATH): SidechatAgentConfig {
  return readConfig(file).agents[agentId] ?? { model: null, thinking: null };
}

export function writeConfig(
  agentId: string,
  patch: { model: string | null; thinking: ThinkingLevel | null },
  file = CONFIG_PATH,
): SidechatConfig {
  const raw = readRaw(file);
  const agents = raw.agents && typeof raw.agents === "object" && !Array.isArray(raw.agents)
    ? { ...(raw.agents as Record<string, unknown>) }
    : {};
  const existing = agents[agentId] && typeof agents[agentId] === "object" && !Array.isArray(agents[agentId])
    ? { ...(agents[agentId] as Record<string, unknown>) }
    : {};
  if (patch.model) existing.model = patch.model;
  else delete existing.model;
  if (patch.thinking) existing.thinking = patch.thinking;
  else delete existing.thinking;
  if (Object.keys(existing).length) agents[agentId] = existing;
  else delete agents[agentId];
  raw.agents = agents;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return readConfig(file);
}
