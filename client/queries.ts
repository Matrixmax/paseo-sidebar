import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { getThreadRpc } from "../shared/rpc";
import { useSidechatState } from "./store";

/** The agent's sidechat thread; streams (polls every 250 ms) while an answer is being written. */
export function useThread(agentId: string, workspaceId: string, selectedThreadId?: string, enabled = true) {
  const get = useRpc(getThreadRpc);
  const storedThreadId = useSidechatState((s) => s.threadByAgent[agentId]);
  const threadId = selectedThreadId ?? storedThreadId;
  const revision = useSidechatState((s) => s.revision);
  return useQuery({
    queryKey: ["sidechat", "thread", agentId, workspaceId ?? null, threadId ?? null, revision],
    queryFn: () => get(threadId ? { threadId, workspaceId } : { agentId, workspaceId }),
    enabled,
    refetchInterval: (query) => (query.state.data?.thread?.busy ? 250 : 3000),
  });
}
