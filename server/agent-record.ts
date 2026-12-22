import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PASEO_HOME = process.env.PASEO_HOME ?? path.join(os.homedir(), ".paseo");

export interface AgentRecord {
  id: string;
  provider: string;
  cwd: string;
  workspaceId: string | null;
  /** Provider session id (Claude session id, omp session id). */
  sessionId: string | null;
  /** Provider-native handle: omp's session file path; Claude repeats the session id. */
  nativeHandle: string | null;
  model: string | null;
  /** Paseo thinking option of the agent ("high", …), if any. */
  thinking: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Reads Paseo's persisted agent record (~/.paseo/agents/<group>/<agentId>.json). */
export function readAgentRecord(agentId: string, home = PASEO_HOME): AgentRecord | null {
  if (!/^[\w-]+$/.test(agentId)) return null;
  const agentsDir = path.join(home, "agents");
  let groups: string[];
  try {
    groups = fs.readdirSync(agentsDir);
  } catch {
    return null;
  }
  for (const group of groups) {
    let record: Record<string, unknown> | null = null;
    try {
      record = asRecord(JSON.parse(fs.readFileSync(path.join(agentsDir, group, `${agentId}.json`), "utf8")));
    } catch {
      continue;
    }
    if (!record) continue;
    const persistence = asRecord(record.persistence);
    const runtime = asRecord(record.runtimeInfo);
    const config = asRecord(record.config);
    const metadata = asRecord(persistence?.metadata);
    return {
      id: agentId,
      provider: str(record.provider) ?? "unknown",
      cwd: str(record.cwd) ?? os.homedir(),
      workspaceId: str(record.workspaceId) ?? str(metadata?.workspaceId),
      sessionId: str(persistence?.sessionId) ?? str(runtime?.sessionId),
      nativeHandle: str(persistence?.nativeHandle),
      model: str(runtime?.model) ?? str(config?.model) ?? str(metadata?.model),
      thinking: str(runtime?.thinkingOptionId) ?? str(config?.thinkingOptionId),
    };
  }
  return null;
}
