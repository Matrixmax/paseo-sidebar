import type { PluginClientContext } from "@getpaseo/plugin/client";
import { BtwDockPanel } from "./client/Dock";
import { BTW_PANEL, btw } from "./client/store";
import { askRpc } from "./shared/rpc";

export default function contribute(client: PluginClientContext) {
  // The side thread: an agent panel, opened in the right sidebar (a tab on phones).
  client.addWorkspacePanel({
    id: BTW_PANEL,
    title: "btw",
    icon: "MessageCircle",
    context: "agent",
    locations: ["explorer", "workspace"],
    Component: BtwDockPanel,
  });

  // `/btw <question>` in the composer: never sent to the agent. Asks in the side thread and opens
  // the btw panel; `/btw` alone just opens it.
  client.addSlashCommand({
    name: "btw",
    description: "Ask a side question in a throwaway fork of this session",
    argumentHint: "<question>",
    context: "agent",
    async onSubmit({ args, agent, rpc, openPanel }) {
      const question = args.trim();
      if (question) {
        const { threadId } = await rpc(askRpc, { agentId: agent.id, threadId: btw.thread(agent.id), question });
        btw.setThread(agent.id, threadId);
      }
      openPanel(BTW_PANEL, { location: "explorer" });
    },
  });

  client.addCommandCenterItem({
    id: "open-btw",
    title: "Side question (btw)",
    icon: "MessageCircle",
    keywords: ["btw", "side question", "fork", "aside"],
    context: "agent",
    onSelect: ({ openPanel }) => openPanel(BTW_PANEL, { location: "explorer" }),
  });

  return () => {};
}
