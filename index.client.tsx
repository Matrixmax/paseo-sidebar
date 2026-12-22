import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { SidechatDockPanel } from "./client/Dock";
import { SidechatComposerPill } from "./client/SidechatComposerPill";
import { SidechatScreen, SidechatHeaderItem } from "./client/SidechatScreen";
import { installSelectionBar } from "./client/selection";
import { configureNotifier, watchForCompletion } from "./client/notify";
import { SIDECHAT_PANEL, SIDECHAT_SCREEN, sidechat } from "./client/store";
import { configureTypography } from "./client/typography";
import { askRpc, waitRpc } from "./shared/rpc";
import { z } from "zod";

export default function contribute(client: PluginClientContext) {
  // Sidechat type follows the app's Appearance settings (interface / content / code size).
  configureTypography({
    native: Platform.OS === "ios" || Platform.OS === "android",
    mono: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "ui-monospace, SFMono-Regular, Menlo, monospace",
    }),
  });

  // The Sidechat thread runs in an agent panel and opens as a tab on compact layouts.
  client.addAgentPanel({
    id: SIDECHAT_PANEL,
    title: "Sidechat",
    icon: "MessageCircle",
    locations: ["explorer", "workspace"],
    params: z.object({ threadId: z.string().optional() }),
    Component: SidechatDockPanel,
  });

  client.addScreen({ id: SIDECHAT_SCREEN, title: "Sidechat history", Component: SidechatScreen });
  client.addSidebarHeaderItem({ id: "sidechat-history", title: "Sidechat history", Component: SidechatHeaderItem });
  const removeComposerPill = client.addComposerPillItem({ id: "sidechat-history", title: "所有侧边聊天", Component: SidechatComposerPill });

  // `/sidechat <question>` in the composer: never sent to the agent. Asks in the sidechat thread and opens
  // the Sidechat panel; `/sidechat` alone just opens it.
  client.addSlashCommand({
    name: "sidechat",
    description: "Ask a private sidechat question using the remote agent session",
    argumentHint: "<question>",
    context: "agent",
    async onSubmit({ args, agent, rpc }) {
      const question = args.trim();
      if (question) {
        sidechat.setWorkspace(agent.workspace.id);
        const { threadId } = await rpc(askRpc, {
          agentId: agent.id,
          workspaceId: agent.workspace.id,
          threadId: sidechat.thread(agent.id),
          question,
        });
        sidechat.setThread(agent.id, threadId);
        watchForCompletion(agent.id, threadId);
      }
      client.workspaceLayout(agent.workspace.id).open(
        { panelId: SIDECHAT_PANEL, params: { agentId: agent.id } },
        { placement: { type: "explorer" }, intent: "reveal" },
      );
    },
  });

  client.addCommandCenterItem({
    id: "open-sidechat",
    title: "Sidechat",
    icon: "MessageCircle",
    keywords: ["sidechat", "sidechat question", "private conversation", "fork"],
    context: "agent",
    onSelect: ({ workspace, agent, openScreen }) => {
      sidechat.setWorkspace(workspace.id);
      openScreen({ screenId: SIDECHAT_SCREEN, params: { workspaceId: workspace.id, agentId: agent.id } });
    },
  });

  // Select text in an agent view to show "在侧边聊天中提问". The selection is
  // quoted into the Sidechat composer and the panel opens; nothing is sent until you press Enter.
  const removeSelectionBar = installSelectionBar({
    onAdd(text, target) {
      sidechat.addQuote(target.agentId, text);
      void openFor(target.agentId, target.workspaceId);
    },
  });

  // System notification when a sidechat answer finishes while the panel is not on screen.
  const removeNotifier = configureNotifier({
    wait: (agentId, threadId) => client.rpc(waitRpc, threadId ? { threadId } : { agentId }),
    open: (agentId) => void openFor(agentId, null),
  });

  async function openFor(agentId: string, workspaceId: string | null) {
    let ws = workspaceId;
    if (!ws) {
      try {
        const handle = client.paseo.agents.ref(agentId);
        await handle.refresh();
        ws = handle.workspaceId;
      } catch {
        ws = null;
      }
    }
    if (ws) {
      client.workspaceLayout(ws).open(
        { panelId: SIDECHAT_PANEL, params: { agentId } },
        { placement: { type: "explorer" }, intent: "reveal" },
      );
    }
    if (ws) sidechat.setWorkspace(ws);
  }

  return () => {
    removeComposerPill();
    removeSelectionBar();
    removeNotifier();
  };
}
