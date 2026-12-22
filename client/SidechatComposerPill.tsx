import type { PluginComposerPillItemProps, PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { useRpc, useWorkspaceLayout } from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import type { SidechatHistorySummary } from "../shared/model";
import { historyListRpc } from "../shared/rpc";
import { SIDECHAT_PANEL } from "./store";
import { lineFor, rel, useTypography } from "./typography";

function dateLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function ThreadRow({ thread, theme, onPress }: { thread: SidechatHistorySummary; theme: PluginComposerPillPopoverProps["theme"]; onPress(): void }) {
  const c = theme.colors;
  const t = useTypography();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: 10,
        paddingVertical: 9,
        borderRadius: 8,
        backgroundColor: pressed ? c.surface2 : "transparent",
        gap: 3,
      })}
    >
      <Text numberOfLines={2} style={{ color: c.foreground, fontSize: rel(t.ui, -1), lineHeight: lineFor(rel(t.ui, -1)) }}>
        {thread.title}
      </Text>
      <Text style={{ color: c.foregroundMuted, fontSize: rel(t.ui, -3) }}>{dateLabel(thread.updatedAt)}</Text>
    </Pressable>
  );
}

export function SidechatHistoryPopover({ theme, workspaceId, agentId, close }: PluginComposerPillPopoverProps) {
  const c = theme.colors;
  const t = useTypography();
  const layout = useWorkspaceLayout(workspaceId);
  const list = useRpc(historyListRpc);
  const history = useQuery({
    queryKey: ["sidechat", "history", workspaceId, agentId],
    queryFn: () => list({ workspaceId, agentId }),
  });
  const threads = history.data?.threads ?? [];

  return (
    <View style={{ width: 320, maxWidth: "100%", maxHeight: 460, backgroundColor: c.surface0, borderRadius: 12, overflow: "hidden" }}>
      <View style={{ paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <Text style={{ color: c.foreground, fontSize: t.ui, fontWeight: "600" }}>所有侧边聊天</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: rel(t.ui, -3), marginTop: 3 }}>
          当前主对话中的 {threads.length} 个侧边聊天
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 6, gap: 2 }}>
        {history.isPending ? <Text style={{ color: c.foregroundMuted, fontSize: t.ui, padding: 10 }}>正在加载…</Text> : null}
        {history.error ? <Text style={{ color: c.statusDanger, fontSize: rel(t.ui, -2), padding: 10 }}>{history.error.message}</Text> : null}
        {!history.isPending && !history.error && threads.length === 0 ? (
          <Text style={{ color: c.foregroundMuted, fontSize: t.ui, padding: 10 }}>当前主对话还没有侧边聊天。</Text>
        ) : null}
        {threads.map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            theme={theme}
            onPress={() => {
              close();
              layout.open(
                { panelId: SIDECHAT_PANEL, params: { agentId, threadId: thread.id } },
                { placement: { type: "beside" }, intent: "reveal" },
              );
            }}
          />
        ))}
      </ScrollView>
    </View>
  );
}

export function SidechatComposerPill({ openPopover }: PluginComposerPillItemProps) {
  return <ComposerPill icon="MessageCircle" label="所有侧边聊天" onPress={() => openPopover(SidechatHistoryPopover)} />;
}
