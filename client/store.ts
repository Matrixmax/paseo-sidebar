import { useSyncExternalStore } from "react";
import type { SidechatQuote } from "../shared/quote";

export const SIDECHAT_PANEL = "sidechat";
export const SIDECHAT_SCREEN = "sidechat-history";

interface State {
  /** Current sidechat thread per Paseo agent. */
  threadByAgent: Readonly<Record<string, string>>;
  /** Text picked with "在侧边聊天中提问" (selecting text), waiting in the composer. */
  quotesByAgent: Readonly<Record<string, readonly SidechatQuote[]>>;
  /** Bumped whenever a quote is added, so the composer can take focus. */
  quoteRevision: number;
  /** Bumped when a question is sent outside the view, so an open panel refetches at once. */
  revision: number;
  lastWorkspaceId: string | null;
}

export const NO_QUOTES: readonly SidechatQuote[] = [];

let state: State = { threadByAgent: {}, quotesByAgent: {}, quoteRevision: 0, revision: 0, lastWorkspaceId: null };
const listeners = new Set<() => void>();
let nextQuoteId = 1;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function useSidechatState<T>(select: (state: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

export const sidechat = {
  workspace: (): string | null => state.lastWorkspaceId,
  setWorkspace(workspaceId: string | null): void {
    if (workspaceId && workspaceId !== state.lastWorkspaceId) set({ ...state, lastWorkspaceId: workspaceId });
  },
  thread: (agentId: string): string | undefined => state.threadByAgent[agentId],
  setThread(agentId: string, threadId: string | null): void {
    const next = { ...state.threadByAgent };
    if (threadId) next[agentId] = threadId;
    else delete next[agentId];
    set({ ...state, threadByAgent: next, revision: state.revision + 1 });
  },
  quotes: (agentId: string): readonly SidechatQuote[] => state.quotesByAgent[agentId] ?? NO_QUOTES,
  addQuote(agentId: string, text: string): void {
    const clean = text.replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n").trim();
    if (!clean) return;
    const current = state.quotesByAgent[agentId] ?? NO_QUOTES;
    const quotes = current.some((q) => q.text === clean) ? current : [...current, { id: `q${nextQuoteId++}`, text: clean }];
    set({
      ...state,
      quotesByAgent: { ...state.quotesByAgent, [agentId]: quotes },
      quoteRevision: state.quoteRevision + 1,
    });
  },
  removeQuote(agentId: string, quoteId: string): void {
    const current = state.quotesByAgent[agentId] ?? NO_QUOTES;
    set({ ...state, quotesByAgent: { ...state.quotesByAgent, [agentId]: current.filter((q) => q.id !== quoteId) } });
  },
  clearQuotes(agentId: string): void {
    if (!state.quotesByAgent[agentId]?.length) return;
    const next = { ...state.quotesByAgent };
    delete next[agentId];
    set({ ...state, quotesByAgent: next });
  },
};
