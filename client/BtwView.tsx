import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { BtwEngine, BtwTurn } from "../shared/model";
import { askRpc, discardRpc, stopRpc } from "../shared/rpc";
import { Markdown } from "./Markdown";
import { Composer } from "./Composer";
import { useThread } from "./queries";
import { btw, NO_QUOTES, useBtwState } from "./store";
import { composeQuestion, splitQuestion } from "../shared/quote";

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
    };
  }, [theme, compact]);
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

function Turn({ turn, styles, theme }: { turn: BtwTurn; styles: Styles; theme: PluginTheme }) {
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
  const quotes = useBtwState((s) => s.quotesByAgent[agentId] ?? NO_QUOTES);
  const quoteRevision = useBtwState((s) => s.quoteRevision);
  const scroll = useRef<{ scrollToEnd(options?: { animated?: boolean }): void } | null>(null);

  // Adopt the agent's latest thread (e.g. after an app reload) so follow-ups continue it.
  useEffect(() => {
    if (thread && !knownThread) btw.setThread(agentId, thread.id);
  }, [thread, knownThread, agentId]);

  const send = useMutation({
    mutationFn: (question: string) => ask({ agentId, threadId: thread?.id, question }),
    onSuccess: ({ threadId }) => {
      setDraft("");
      btw.clearQuotes(agentId);
      btw.setThread(agentId, threadId);
    },
  });

  const submit = () => {
    const question = composeQuestion(quotes, draft);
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

      <Composer
        agentId={agentId}
        theme={theme}
        compact={compact}
        draft={draft}
        onChangeDraft={setDraft}
        quotes={quotes}
        quoteRevision={quoteRevision}
        onRemoveQuote={(id) => btw.removeQuote(agentId, id)}
        placeholder={thread?.turns.length ? "Follow up…" : "Ask a side question…"}
        busy={!!thread?.busy}
        sending={send.isPending}
        onSubmit={submit}
        onStop={() => thread && void stop({ threadId: thread.id })}
      />
    </View>
  );
}
