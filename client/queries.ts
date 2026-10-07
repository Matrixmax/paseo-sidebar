import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { getThreadRpc } from "../shared/rpc";
import { useBtwState } from "./store";

/** The agent's side thread; streams (polls every 250 ms) while an answer is being written. */
export function useThread(agentId: string, enabled = true) {
  const get = useRpc(getThreadRpc);
  const threadId = useBtwState((s) => s.threadByAgent[agentId]);
  const revision = useBtwState((s) => s.revision);
  return useQuery({
    queryKey: ["btw", "thread", agentId, threadId ?? null, revision],
    queryFn: () => get(threadId ? { threadId } : { agentId }),
    enabled,
    refetchInterval: (query) => (query.state.data?.thread?.busy ? 250 : 3000),
  });
}
