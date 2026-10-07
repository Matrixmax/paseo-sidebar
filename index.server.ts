import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { readAgentRecord } from "./server/agent-record";
import { findBinary } from "./server/bin";
import { readConfig, writeConfig } from "./server/config";
import { listModels } from "./server/models";
import { ThreadManager } from "./server/threads";
import { transcriptFromTimeline } from "./server/transcript";
import { askRpc, discardRpc, getThreadRpc, optionsRpc, setOptionsRpc, stopRpc } from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  // The Paseo API is only handed to RPC handlers; keep the latest for the timeline fallback.
  let paseo: PluginHandlerContext["paseo"] | null = null;
  const threads = new ThreadManager({
    async fetchTranscript(agentId) {
      if (!paseo) return "";
      const page = await paseo.agents
        .ref(agentId)
        .timeline.refetch({ direction: "tail", limit: 300, projection: "projected" });
      return transcriptFromTimeline(page.entries);
    },
  });

  server.handle(askRpc, (input, context) => {
    paseo = context.paseo;
    return threads.ask(input);
  });
  server.handle(getThreadRpc, (input) => threads.get(input));
  server.handle(stopRpc, ({ threadId }) => threads.stop(threadId));
  server.handle(discardRpc, ({ threadId }) => threads.discard(threadId));

  server.handle(optionsRpc, async ({ agentId, refresh }, context) => {
    paseo = context.paseo;
    const config = readConfig();
    const record = agentId ? readAgentRecord(agentId) : null;
    const api = context.paseo;
    const { models, source, error } = await listModels({
      catalog: () =>
        api.providers.listModels("pi" as Parameters<typeof api.providers.listModels>[0], record?.cwd ? { cwd: record.cwd } : {}),
      pi: findBinary("pi"),
      refresh: refresh === true,
    });
    return {
      models,
      modelsError: error,
      modelsSource: source,
      model: config.model,
      thinking: config.thinking,
      agentModel: record?.provider === "pi" ? record.model : null,
      agentThinking: record?.provider === "pi" ? record.thinking : null,
    };
  });
  server.handle(setOptionsRpc, ({ model, thinking }) => {
    writeConfig({ model, thinking });
    return { ok: true };
  });

  return () => threads.dispose();
}
