import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, SidebarRow, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { SidechatHistorySummary } from "../shared/model";
import { deleteThreadRpc, getThreadRpc, historyListRpc, renameThreadRpc } from "../shared/rpc";
import { SIDECHAT_SCREEN, sidechat } from "./store";
import { SidechatView } from "./SidechatView";
import { lineFor, rel, useTypography } from "./typography";

function screenParams(workspaceId: string | null, thread?: SidechatHistorySummary | null): Record<string, string> {
  const params: Record<string, string> = {};
  const resolvedWorkspaceId = workspaceId ?? thread?.workspaceId ?? null;
  if (resolvedWorkspaceId) params.workspaceId = resolvedWorkspaceId;
  if (thread) {
    params.threadId = thread.id;
    params.agentId = thread.agentId;
  }
  return params;
}

function dateLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function HistoryRow({
  thread,
  active,
  theme,
  onPress,
}: {
  thread: SidechatHistorySummary;
  active: boolean;
  theme: PluginTheme;
  onPress(): void;
}) {
  const c = theme.colors;
  const t = useTypography();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ paddingHorizontal: 10, paddingVertical: 9, borderRadius: 8, backgroundColor: active ? c.surface2 : "transparent", gap: 3 }}
    >
      <Text numberOfLines={2} style={{ color: c.foreground, fontSize: rel(t.ui, -1), lineHeight: lineFor(rel(t.ui, -1)) }}>
        {thread.title}
      </Text>
      <Text style={{ color: c.foregroundMuted, fontSize: rel(t.ui, -3) }}>{dateLabel(thread.updatedAt)}</Text>
    </Pressable>
  );
}

function HistoryList({
  theme,
  workspaceId,
  agentId,
  selectedId,
  threads,
  onSelect,
}: {
  theme: PluginTheme;
  workspaceId: string | null;
  agentId: string | null;
  selectedId: string | null;
  threads: SidechatHistorySummary[];
  onSelect(thread: SidechatHistorySummary): void;
}) {
  const c = theme.colors;
  const t = useTypography();
  return (
    <View style={{ width: 280, minWidth: 220, borderRightWidth: 1, borderRightColor: c.border, backgroundColor: c.surface0 }}>
      <View style={{ paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <Text style={{ color: c.foreground, fontSize: t.ui, fontWeight: "600" }}>所有侧边聊天</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: rel(t.ui, -3), marginTop: 3 }} numberOfLines={1}>
          {workspaceId
            ? `${threads.length} conversations in this workspace`
            : agentId
              ? `当前主对话中的 ${threads.length} 个侧边聊天`
              : "Open Sidechat from a workspace"}
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 6, gap: 2 }}>
        {threads.length ? (
          threads.map((thread) => <HistoryRow key={thread.id} thread={thread} active={thread.id === selectedId} theme={theme} onPress={() => onSelect(thread)} />)
        ) : (
          <Text style={{ color: c.foregroundMuted, fontSize: t.ui, padding: 10 }}>
            {agentId ? "当前主对话还没有侧边聊天。" : "No Sidechat conversations yet."}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

function RenameBar({
  theme,
  thread,
  onRenamed,
  onDeleted,
}: {
  theme: PluginTheme;
  thread: SidechatHistorySummary;
  onRenamed(): void;
  onDeleted(): void;
}) {
  const c = theme.colors;
  const t = useTypography();
  const [title, setTitle] = useState(thread.title);
  const queryClient = useQueryClient();
  const renameCall = useRpc(renameThreadRpc);
  const deleteCall = useRpc(deleteThreadRpc);
  useEffect(() => setTitle(thread.title), [thread.id, thread.title]);
  const rename = useMutation({
    mutationFn: () => renameCall({ threadId: thread.id, workspaceId: thread.workspaceId, title: title.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sidechat", "history", thread.workspaceId] });
      onRenamed();
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteCall({ threadId: thread.id, workspaceId: thread.workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sidechat", "history", thread.workspaceId] });
      onDeleted();
    },
  });
  return (
    <View style={{ padding: 8, borderBottomWidth: 1, borderBottomColor: c.border, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <TextInput
          value={title}
          onChangeText={setTitle}
          style={{ flex: 1, minWidth: 0, color: c.foreground, backgroundColor: c.surface1, borderRadius: 7, paddingHorizontal: 8, paddingVertical: 6, fontSize: rel(t.ui, -1) }}
          placeholder="Conversation title"
          placeholderTextColor={c.foregroundMuted}
        />
        <Pressable
          accessibilityRole="button"
          disabled={!title.trim() || rename.isPending}
          onPress={() => rename.mutate()}
          style={{ paddingHorizontal: 9, paddingVertical: 7, borderRadius: 7, backgroundColor: c.surface2 }}
        >
          <Text style={{ color: c.foreground, fontSize: rel(t.ui, -2) }}>Save</Text>
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" onPress={() => remove.mutate()}>
        <Text style={{ color: c.statusDanger, fontSize: rel(t.ui, -3) }}>Delete this conversation</Text>
      </Pressable>
      {rename.error ? <Text style={{ color: c.statusDanger, fontSize: rel(t.ui, -3) }}>{rename.error.message}</Text> : null}
      {remove.error ? <Text style={{ color: c.statusDanger, fontSize: rel(t.ui, -3) }}>{remove.error.message}</Text> : null}
    </View>
  );
}

export function SidechatScreen({ theme, layout, params, openScreen }: PluginScreenProps) {
  const workspaceId = params.workspaceId ?? (params.agentId ? null : sidechat.workspace());
  const agentId = params.agentId ?? null;
  const selectedId = params.threadId ?? null;
  const list = useRpc(historyListRpc);
  const history = useQuery({
    queryKey: ["sidechat", "history", workspaceId, agentId],
    queryFn: () => list({ workspaceId: workspaceId ?? undefined, agentId: agentId ?? undefined }),
    enabled: !!workspaceId || !!agentId,
  });
  const threads = history.data?.threads ?? [];
  const selected = useMemo(() => threads.find((thread) => thread.id === selectedId) ?? null, [threads, selectedId]);
  const get = useRpc(getThreadRpc);
  const selectedThread = useQuery({
    queryKey: ["sidechat", "history-thread", selectedId],
    queryFn: () => get({ threadId: selectedId!, workspaceId: workspaceId! }),
    enabled: !!selectedId && !!workspaceId,
  });
  const currentSummary = selected ?? (selectedThread.data?.thread
    ? threads.find((thread) => thread.id === selectedThread.data!.thread!.id) ?? null
    : null);
  const c = theme.colors;
  const t = useTypography();
  const selectedAgentId = agentId ?? currentSummary?.agentId ?? null;
  const selectedWorkspaceId = workspaceId ?? currentSummary?.workspaceId ?? null;
  const empty = !workspaceId && !agentId ? "Open Sidechat from an agent or workspace to see its history." : "Select a Sidechat conversation from the list.";

  return (
    <View style={{ flex: 1, flexDirection: layout.compact ? "column" : "row", backgroundColor: c.surface0 }}>
      <HistoryList
        theme={theme}
        workspaceId={selectedWorkspaceId}
        agentId={agentId}
        selectedId={selectedId}
        threads={threads}
        onSelect={(thread) => openScreen({ screenId: SIDECHAT_SCREEN, params: screenParams(workspaceId, thread) })}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        {currentSummary ? <RenameBar theme={theme} thread={currentSummary} onRenamed={() => {}} onDeleted={() => openScreen({ screenId: SIDECHAT_SCREEN, params: screenParams(workspaceId) })} /> : null}
        {currentSummary && selectedAgentId && selectedWorkspaceId ? (
          <SidechatView agentId={selectedAgentId} workspaceId={selectedWorkspaceId} initialThreadId={currentSummary.id} theme={theme} compact={layout.compact} />
        ) : (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
            <Icon name="MessageCircle" size={28} color={c.foregroundMuted} />
            <Text style={{ color: c.foregroundMuted, fontSize: t.ui, marginTop: 10, textAlign: "center" }}>{empty}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function SidechatHeaderItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const workspaceId = currentScreen?.params.workspaceId ?? sidechat.workspace();
  return <SidebarRow icon="MessageCircle" label="Sidechat history" active={currentScreen?.screenId === SIDECHAT_SCREEN} onPress={() => openScreen({ screenId: SIDECHAT_SCREEN, params: workspaceId ? { workspaceId } : {} })} />;
}
