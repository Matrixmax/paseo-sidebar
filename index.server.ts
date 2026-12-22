import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { readAgentRecord, type AgentRecord } from "./server/agent-record";
import { readAgentConfig, writeConfig } from "./server/config";
import { fromRemoteCatalog, listModels } from "./server/models";
import { SIDECHAT_SYSTEM_PROMPT } from "./server/engines";
import { ThreadManager, type RemoteSidechatAgent } from "./server/threads";
import { transcriptFromTimeline } from "./server/transcript";
import {
  askRpc,
  discardRpc,
  deleteThreadRpc,
  getThreadRpc,
  historyListRpc,
  optionsRpc,
  renameThreadRpc,
  setOptionsRpc,
  stopRpc,
  waitRpc,
} from "./shared/rpc";

async function remoteAgent(paseo: PluginHandlerContext["paseo"], agentId: string): Promise<AgentRecord | null> {
  const handle = paseo.agents.ref(agentId);
  const result = await handle.refresh();
  const snapshot = result?.agent ?? handle.current();
  if (!snapshot) return readAgentRecord(agentId);
  const persisted = snapshot.persistence;
  const runtime = snapshot.runtimeInfo;
  const local = readAgentRecord(agentId);
  return {
    id: snapshot.id,
    provider: snapshot.provider,
    cwd: snapshot.cwd,
    workspaceId: snapshot.workspaceId ?? null,
    sessionId: persisted?.sessionId ?? runtime?.sessionId ?? local?.sessionId ?? null,
    nativeHandle: persisted?.nativeHandle ?? local?.nativeHandle ?? null,
    model: snapshot.model ?? runtime?.model ?? local?.model ?? null,
    thinking: snapshot.effectiveThinkingOptionId ?? snapshot.thinkingOptionId ?? runtime?.thinkingOptionId ?? local?.thinking ?? null,
  };
}

function providerModel(provider: string, model: string): string {
  return provider.includes("/") ? provider : `${provider}/${model}`;
}

function remoteSidechatAgent(handle: ReturnType<PluginHandlerContext["paseo"]["agents"]["ref"]>): RemoteSidechatAgent {
  return {
    id: handle.id,
    async run(prompt) {
      const result = await handle.run(prompt, { timeoutMs: 10 * 60 * 1000 });
      if (result.status !== "idle") {
        throw new Error(result.error || `The remote Codex sidechat agent ended with status ${result.status}.`);
      }
      if (!result.lastMessage) throw new Error("The remote Codex sidechat agent returned no answer.");
      return { answer: result.lastMessage };
    },
    async archive() {
      await handle.archive();
    },
  };
}

export default function contribute(server: PluginServerContext) {
  let paseo: PluginHandlerContext["paseo"] | null = null;
  const threads = new ThreadManager({
    async loadAgent(agentId) {
      return paseo ? remoteAgent(paseo, agentId) : readAgentRecord(agentId);
    },
    async fetchLive(agentId) {
      if (!paseo) return null;
      const handle = paseo.agents.ref(agentId);
      await handle.refresh();
      const base = handle.status;
      if (!base) return null;
      const waitingForApproval = (handle.pendingPermissions?.length ?? 0) > 0;
      const running = base === "running" || base === "initializing";
      const status = waitingForApproval ? `${base}, waiting for the user to approve a tool call` : base;
      let tail = "";
      if (running) {
        const page = await handle.timeline.refetch({ direction: "tail", limit: 40, projection: "projected" });
        tail = transcriptFromTimeline(page.entries, 6_000);
      }
      return { status, running, tail };
    },
    async fetchMainContext(agentId) {
      if (!paseo) return "";
      const handle = paseo.agents.ref(agentId);
      const page = await handle.timeline.refetch({ direction: "tail", limit: 120, wholeTurns: true, projection: "projected" });
      return transcriptFromTimeline(page.entries);
    },
    async createRemoteAgent(input) {
      if (!paseo) throw new Error("The remote Paseo connection is unavailable.");
      const handle = await paseo.agents.create({
        parent: paseo.agents.ref(input.agentId),
        background: true,
        title: `Sidechat · ${input.title}`,
        cwd: input.record.cwd,
        config: {
          provider: providerModel(input.record.provider, input.model),
          systemPrompt: SIDECHAT_SYSTEM_PROMPT,
          toolPolicy: {
            preapproved: [],
            unmatched: "deny",
            denyMessage: "Sidechat agents cannot use tools.",
          },
        },
      });
      return remoteSidechatAgent(handle);
    },
    getRemoteAgent(remoteAgentId) {
      return paseo ? remoteSidechatAgent(paseo.agents.ref(remoteAgentId)) : null;
    },
    async archiveRemoteAgent(remoteAgentId) {
      if (!paseo) return;
      await paseo.agents.ref(remoteAgentId).archive();
    },
    async sendToMain(agentId, message) {
      if (!paseo) throw new Error("The remote Paseo connection is unavailable.");
      await paseo.agents.ref(agentId).send(message);
    },
  });

  server.handle(askRpc, (input, context) => {
    paseo = context.paseo;
    return threads.ask(input);
  });
  server.handle(getThreadRpc, (input) => threads.get(input));
  server.handle(waitRpc, (input) => threads.wait(input));
  server.handle(stopRpc, ({ threadId }) => threads.stop(threadId));
  server.handle(discardRpc, ({ threadId }) => threads.discard(threadId));
  server.handle(deleteThreadRpc, ({ threadId, workspaceId }) => threads.delete(threadId, workspaceId));
  server.handle(historyListRpc, (input) => ({ threads: threads.history(input) }));
  server.handle(renameThreadRpc, ({ threadId, workspaceId, title }) => threads.rename(threadId, workspaceId, title));

  server.handle(optionsRpc, async ({ agentId, refresh }, context) => {
    paseo = context.paseo;
    const record = await remoteAgent(context.paseo, agentId);
    if (!record) {
      return {
        provider: null,
        models: [],
        modelsError: "The main agent is unavailable on the remote Paseo host.",
        modelsSource: null,
        model: null,
        thinking: null,
        agentModel: null,
        agentThinking: null,
      };
    }
    const catalog = await listModels({
      provider: record.provider,
      cacheKey: `${record.provider}:${record.cwd}`,
      refresh: refresh === true,
      catalog: () => context.paseo!.providers.listModels(record.provider, record.cwd ? { cwd: record.cwd } : {}),
    });
    const config = readAgentConfig(agentId);
    return {
      provider: record.provider,
      models: catalog.models,
      modelsError: catalog.error,
      modelsSource: catalog.source,
      model: config.model,
      thinking: config.thinking,
      agentModel: record.model,
      agentThinking: record.thinking,
    };
  });

  server.handle(setOptionsRpc, async ({ agentId, model, thinking }, context) => {
    paseo = context.paseo;
    const record = await remoteAgent(context.paseo, agentId);
    if (!record) throw new Error("The main agent is unavailable on the remote Paseo host.");
    if (model) {
      const payload = await context.paseo.providers.listModels(record.provider, record.cwd ? { cwd: record.cwd } : {});
      const models = fromRemoteCatalog(payload);
      if (!models.some((candidate) => candidate.id === model)) {
        throw new Error("That model is not available from the main agent's remote provider.");
      }
    }
    writeConfig(agentId, { model, thinking });
    return { ok: true };
  });

  return () => threads.dispose();
}
