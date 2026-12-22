import type { PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { SidechatView } from "./SidechatView";

/** The sidechat thread as an agent panel, opened in the right sidechat (a tab on phones). */
export function SidechatDockPanel({ theme, layout, params, workspaceId }: PluginAgentPanelProps<{ threadId?: string }>) {
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <SidechatView
        agentId={params.agentId}
        workspaceId={workspaceId}
        initialThreadId={params.threadId}
        theme={theme}
        compact={layout.compact}
      />
    </View>
  );
}
