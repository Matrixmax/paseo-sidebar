import type { PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { BtwView } from "./BtwView";

/** The side thread as an agent panel, opened in the right sidebar (a tab on phones). */
export function BtwDockPanel({ theme, layout, agentId }: PluginAgentPanelProps) {
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <BtwView agentId={agentId} theme={theme} compact={layout.compact} />
    </View>
  );
}
