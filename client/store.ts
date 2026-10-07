import { useSyncExternalStore } from "react";

export const BTW_PANEL = "btw";

interface State {
  /** Current side thread per Paseo agent. */
  threadByAgent: Readonly<Record<string, string>>;
  /** Bumped when a question is sent outside the view, so an open panel refetches at once. */
  revision: number;
}

let state: State = { threadByAgent: {}, revision: 0 };
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBtwState<T>(select: (state: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

export const btw = {
  thread: (agentId: string): string | undefined => state.threadByAgent[agentId],
  setThread(agentId: string, threadId: string | null): void {
    const next = { ...state.threadByAgent };
    if (threadId) next[agentId] = threadId;
    else delete next[agentId];
    state = { threadByAgent: next, revision: state.revision + 1 };
    for (const listener of listeners) listener();
  },
};
