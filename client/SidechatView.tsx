import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { SidechatEngine, SidechatTurn } from "../shared/model";
import { askRpc, stopRpc } from "../shared/rpc";
import { Markdown } from "./Markdown";
import { panelMounted, watchForCompletion } from "./notify";
import { Composer } from "./Composer";
import { useThread } from "./queries";
import { sidechat, NO_QUOTES, useSidechatState } from "./store";
import { lineFor, rel, useTypography } from "./typography";
import { composeQuestion, splitQuestion } from "../shared/quote";

const ENGINE_LABEL: Record<SidechatEngine, string> = {
  "claude-fork": "Claude fork",
  "omp-fork": "omp fork",
  "pi-fork": "Pi fork",
  "codex-agent": "Codex sibling",
  unsupported: "Unsupported provider",
};

function useStyles(theme: PluginTheme, compact: boolean) {
  const t = useTypography();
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
      badge: { flex: 1, color: c.foregroundMuted, fontSize: rel(t.ui, -3) },
      action: {
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: c.border,
      },
      actionText: { color: c.foreground, fontSize: rel(t.ui, -2) },
      scroll: { flex: 1, minHeight: 0 },
      scrollContent: { padding: compact ? 12 : 16, gap: 14 },
      empty: { color: c.foregroundMuted, fontSize: t.ui, lineHeight: lineFor(t.ui) },
      turn: { gap: 6 },
      question: {
        alignSelf: "flex-end" as const,
        maxWidth: "88%" as const,
        backgroundColor: c.surface2,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 7,
      },
      questionText: { color: c.foreground, fontSize: t.content, lineHeight: lineFor(t.content) },
      answer: { color: c.foreground, fontSize: t.content, lineHeight: lineFor(t.content) },
      thinkingToggle: { color: c.foregroundMuted, fontSize: rel(t.ui, -3) },
      thinking: { color: c.foregroundMuted, fontSize: rel(t.code, -1), lineHeight: lineFor(rel(t.code, -1), 1.4), fontFamily: t.mono },
      meta: { color: c.foregroundMuted, fontSize: rel(t.ui, -3) },
      error: { color: c.statusDanger, fontSize: t.code, fontFamily: t.mono },
    };
  }, [theme, compact, t]);
}

type Styles = ReturnType<typeof useStyles>;

/** The user's bubble; quoted selections show as muted blocks above the question. */
function Question({ text, styles, theme }: { text: string; styles: Styles; theme: PluginTheme }) {
  const { quotes, rest } = splitQuestion(text);
  return (
    <View style={[styles.question, { gap: 6 }]}>
      {quotes.map((quote, i) => (
        <View
          key={i}
          style={{ borderLeftWidth: 2, borderLeftColor: theme.colors.foregroundMuted, paddingLeft: 7 }}
        >
          <Text style={[styles.questionText, { color: theme.colors.foregroundMuted }]} numberOfLines={6} selectable>
            {quote}
          </Text>
        </View>
      ))}
      {rest ? (
        <Text style={styles.questionText} selectable>
          {rest}
        </Text>
      ) : null}
    </View>
  );
}

function Turn({ turn, styles, theme }: { turn: SidechatTurn; styles: Styles; theme: PluginTheme }) {
  const [showThinking, setShowThinking] = useState(false);
  const streaming = turn.status === "streaming";
  const seconds = ((turn.endedAt ?? Date.now()) - turn.startedAt) / 1000;
  return (
    <View style={styles.turn}>
      <Question text={turn.question} styles={styles} theme={theme} />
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
      {turn.mainSend?.status === "sent" ? <Text style={styles.meta}>Sent a task to the main agent</Text> : null}
      {turn.mainSend?.status === "sending" ? <Text style={styles.meta}>Sending a task to the main agent…</Text> : null}
      {turn.mainSend?.status === "error" ? <Text style={styles.error}>{turn.mainSend.error ?? "Could not send the task to the main agent."}</Text> : null}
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
 * The sidechat thread in the Sidechat panel. The thread lives on the daemon, so closing the panel or
 * reconnecting never loses an answer.
 */
export function SidechatView({
  agentId,
  workspaceId,
  initialThreadId,
  theme,
  compact,
}: {
  agentId: string;
  workspaceId: string;
  initialThreadId?: string;
  theme: PluginTheme;
  compact: boolean;
}) {
  const styles = useStyles(theme, compact);
  const [selectedThreadId, setSelectedThreadId] = useState(initialThreadId ?? sidechat.thread(agentId));
  const [newThread, setNewThread] = useState(false);
  useEffect(() => {
    setSelectedThreadId(initialThreadId ?? sidechat.thread(agentId));
    setNewThread(false);
  }, [initialThreadId, agentId]);
  const query = useThread(agentId, workspaceId, selectedThreadId, !newThread);
  const thread = query.data?.thread ?? null;
  const ask = useRpc(askRpc);
  const stop = useRpc(stopRpc);
  const [draft, setDraft] = useState("");
  const quotes = useSidechatState((s) => s.quotesByAgent[agentId] ?? NO_QUOTES);
  const quoteRevision = useSidechatState((s) => s.quoteRevision);
  const scroll = useRef<{ scrollToEnd(options?: { animated?: boolean }): void } | null>(null);

  // Adopt the agent's latest thread (e.g. after an app reload) so follow-ups continue it.
  useEffect(() => {
    if (thread && !selectedThreadId) {
      setSelectedThreadId(thread.id);
      sidechat.setThread(agentId, thread.id);
    }
  }, [thread, selectedThreadId, agentId]);

  // Tells the notifier this panel is on screen, so it does not notify about answers you can see.
  useEffect(() => panelMounted(agentId), [agentId]);

  const send = useMutation({
    mutationFn: (question: string) => ask({ agentId, workspaceId, threadId: selectedThreadId ?? thread?.id, question }),
    onSuccess: ({ threadId }) => {
      setDraft("");
      sidechat.clearQuotes(agentId);
      sidechat.setThread(agentId, threadId);
      setSelectedThreadId(threadId);
      setNewThread(false);
      watchForCompletion(agentId, threadId);
    },
  });

  const submit = () => {
    const question = composeQuestion(quotes, draft);
    if (question && !thread?.busy && !send.isPending) send.mutate(question);
  };

  const startOver = async () => {
    setSelectedThreadId(undefined);
    setNewThread(true);
    sidechat.setThread(agentId, null);
  };

  return (
    <View style={styles.root}>
      <View style={styles.bar}>
        <Text style={styles.badge} numberOfLines={1}>
          {thread
            ? `${ENGINE_LABEL[thread.engine]} · ${thread.engine === "codex-agent" ? "remote sibling" : "remote fork"}`
            : "Sidechat · remote session"}
        </Text>
        {thread ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Start a new sidechat thread" onPress={startOver} style={styles.action}>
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
            Ask a sidechat question about this conversation. It runs in a private remote session on
            the Paseo host. The main agent does not see normal sidechat questions.
          </Text>
        ) : (
          thread.turns.map((turn) => <Turn key={turn.id} turn={turn} styles={styles} theme={theme} />)
        )}
        {send.error ? <Text style={styles.error}>{send.error.message}</Text> : null}
        {query.error ? <Text style={styles.error}>{query.error.message}</Text> : null}
      </ScrollView>

      <Composer
        agentId={agentId}
        theme={theme}
        compact={compact}
        draft={draft}
        onChangeDraft={setDraft}
        quotes={quotes}
        quoteRevision={quoteRevision}
        onRemoveQuote={(id) => sidechat.removeQuote(agentId, id)}
        placeholder={thread?.turns.length ? "Follow up…" : "Ask a sidechat question…"}
        busy={!!thread?.busy}
        sending={send.isPending}
        onSubmit={submit}
        onStop={() => thread && void stop({ threadId: thread.id })}
      />
    </View>
  );
}
