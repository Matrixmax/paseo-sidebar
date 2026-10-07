import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/react-native";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { BtwEngine, BtwTurn } from "../shared/model";
import { askRpc, discardRpc, stopRpc } from "../shared/rpc";
import { Markdown } from "./Markdown";
import { OptionsChip } from "./Options";
import { useThread } from "./queries";
import { btw, useBtwState } from "./store";

const ENGINE_LABEL: Record<BtwEngine, string> = {
  "claude-fork": "Claude fork",
  "omp-fork": "omp fork",
  "pi-fork": "Pi fork",
  context: "Timeline context",
};

const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, SFMono-Regular, Menlo, monospace",
});

function useStyles(theme: PluginTheme, compact: boolean) {
  return useMemo(() => {
    const c = theme.colors;
    return {
      root: { flex: 1, minHeight: 0, backgroundColor: c.surface0 },
      bar: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: compact ? 12 : 16,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
      },
      badge: { flex: 1, color: c.foregroundMuted, fontSize: 11 },
      action: {
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: c.border,
      },
      actionText: { color: c.foreground, fontSize: 12 },
      scroll: { flex: 1, minHeight: 0 },
      scrollContent: { padding: compact ? 12 : 16, gap: 14 },
      empty: { color: c.foregroundMuted, fontSize: 13, lineHeight: 19 },
      turn: { gap: 6 },
      question: {
        alignSelf: "flex-end" as const,
        maxWidth: "88%" as const,
        backgroundColor: c.surface2,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 7,
      },
      questionText: { color: c.foreground, fontSize: 13, lineHeight: 18 },
      answer: { color: c.foreground, fontSize: 13, lineHeight: 19 },
      thinkingToggle: { color: c.foregroundMuted, fontSize: 11 },
      thinking: { color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontFamily: MONO },
      meta: { color: c.foregroundMuted, fontSize: 11 },
      error: { color: c.statusDanger, fontSize: 12, fontFamily: MONO },
      composer: {
        flexDirection: "row" as const,
        alignItems: "flex-end" as const,
        gap: 8,
        padding: compact ? 10 : 12,
        borderTopWidth: 1,
        borderTopColor: c.border,
      },
      input: {
        flex: 1,
        minHeight: 36,
        maxHeight: 120,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface1,
        color: c.foreground,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 13,
      },
      send: {
        height: 36,
        paddingHorizontal: 14,
        borderRadius: 8,
        justifyContent: "center" as const,
        backgroundColor: c.accent,
      },
      sendText: { color: c.accentForeground, fontSize: 13, fontWeight: "600" as const },
      stop: {
        height: 36,
        paddingHorizontal: 14,
        borderRadius: 8,
        justifyContent: "center" as const,
        borderWidth: 1,
        borderColor: c.border,
      },
    };
  }, [theme, compact]);
}

type Styles = ReturnType<typeof useStyles>;

function Turn({ turn, styles, theme }: { turn: BtwTurn; styles: Styles; theme: PluginTheme }) {
  const [showThinking, setShowThinking] = useState(false);
  const streaming = turn.status === "streaming";
  const seconds = ((turn.endedAt ?? Date.now()) - turn.startedAt) / 1000;
  return (
    <View style={styles.turn}>
      <View style={styles.question}>
        <Text style={styles.questionText} selectable>
          {turn.question}
        </Text>
      </View>
      {turn.thinking ? (
        <Pressable accessibilityRole="button" onPress={() => setShowThinking(!showThinking)}>
          <Text style={styles.thinkingToggle}>
            {showThinking ? "▾" : "▸"} Thinking{streaming && !turn.answer ? "…" : ""}
          </Text>
          {showThinking ? (
            <Text style={styles.thinking} selectable>
              {turn.thinking}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {turn.answer || streaming ? <Markdown source={turn.answer} theme={theme} cursor={streaming} /> : null}
      {turn.status === "error" ? <Text style={styles.error}>{turn.error ?? "Failed"}</Text> : null}
      {turn.status !== "streaming" ? (
        <Text style={styles.meta}>
          {[
            turn.status === "stopped" ? "Stopped" : null,
            `${seconds.toFixed(1)}s`,
            turn.costUsd !== null ? `$${turn.costUsd.toFixed(3)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The side thread in the btw panel. The thread lives on the daemon, so closing the panel or
 * reconnecting never loses an answer.
 */
export function BtwView({
  agentId,
  theme,
  compact,
}: {
  agentId: string;
  theme: PluginTheme;
  compact: boolean;
}) {
  const styles = useStyles(theme, compact);
  const query = useThread(agentId);
  const thread = query.data?.thread ?? null;
  const knownThread = useBtwState((s) => s.threadByAgent[agentId]);
  const ask = useRpc(askRpc);
  const stop = useRpc(stopRpc);
  const discard = useRpc(discardRpc);
  const [draft, setDraft] = useState("");
  const scroll = useRef<{ scrollToEnd(options?: { animated?: boolean }): void } | null>(null);

  // Adopt the agent's latest thread (e.g. after an app reload) so follow-ups continue it.
  useEffect(() => {
    if (thread && !knownThread) btw.setThread(agentId, thread.id);
  }, [thread, knownThread, agentId]);

  const send = useMutation({
    mutationFn: (question: string) => ask({ agentId, threadId: thread?.id, question }),
    onSuccess: ({ threadId }) => {
      setDraft("");
      btw.setThread(agentId, threadId);
    },
  });

  const submit = () => {
    const question = draft.trim();
    if (question && !thread?.busy && !send.isPending) send.mutate(question);
  };

  const startOver = async () => {
    if (thread) await discard({ threadId: thread.id });
    btw.setThread(agentId, null);
  };

  return (
    <View style={styles.root}>
      <View style={styles.bar}>
        <Text style={styles.badge} numberOfLines={1}>
          {thread ? `${ENGINE_LABEL[thread.engine]} · throwaway` : "Side question · throwaway fork"}
        </Text>
        <OptionsChip agentId={agentId} theme={theme} />
        {thread ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Start a new side thread" onPress={startOver} style={styles.action}>
            <Text style={styles.actionText}>New</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        ref={scroll as never}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        keyboardShouldPersistTaps="handled"
      >
        {!thread || thread.turns.length === 0 ? (
          <Text style={styles.empty}>
            Ask a side question about this conversation. It runs in a throwaway fork of the agent's
            session: the agent never sees it and nothing is added to its history.
          </Text>
        ) : (
          thread.turns.map((turn) => <Turn key={turn.id} turn={turn} styles={styles} theme={theme} />)
        )}
        {send.error ? <Text style={styles.error}>{send.error.message}</Text> : null}
        {query.error ? <Text style={styles.error}>{query.error.message}</Text> : null}
      </ScrollView>

      <View style={styles.composer}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={thread?.turns.length ? "Follow up…" : "Ask a side question…"}
          placeholderTextColor={theme.colors.foregroundMuted}
          onSubmitEditing={submit}
          blurOnSubmit={false}
          returnKeyType="send"
          style={styles.input}
          autoFocus
        />
        {thread?.busy ? (
          <Pressable accessibilityRole="button" onPress={() => void stop({ threadId: thread.id })} style={styles.stop}>
            <Text style={styles.actionText}>Stop</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ask"
            disabled={!draft.trim() || send.isPending}
            onPress={submit}
            style={[styles.send, !draft.trim() || send.isPending ? { opacity: 0.5 } : null]}
          >
            <Text style={styles.sendText}>Ask</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
