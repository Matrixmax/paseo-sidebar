import type { SidechatThread } from "../shared/model";

/**
 * "Sidechat answered" notifications. Paseo only notifies for real agents, so the plugin raises its
 * own system notification when a sidechat answer finishes while you are looking elsewhere.
 *
 * It long-polls the daemon (`sidechat.wait`) rather than using timers, because browsers throttle timers
 * heavily once the window is in the background, which is exactly when a notification matters.
 */

type WaitResult = { thread: SidechatThread | null; settled: boolean };

interface Deps {
  /** Resolves when the sidechat answer has finished (or after ~20 s with settled=false). */
  wait: (agentId: string, threadId: string | undefined) => Promise<WaitResult>;
  /** Called when the notification is clicked: bring the sidechat panel back. */
  open: (agentId: string) => void;
}

interface NotificationLike {
  onclick: (() => void) | null;
  close(): void;
}
interface NotificationCtor {
  new (title: string, options?: { body?: string; tag?: string }): NotificationLike;
  readonly permission: "default" | "granted" | "denied";
  requestPermission(): Promise<unknown>;
}

const MAX_WATCH_MS = 30 * 60 * 1000;
const MAX_CONSECUTIVE_FAILURES = 5;

let deps: Deps | null = null;
/** The live watcher per agent; a newer one (after "New") supersedes an older one. */
const watching = new Map<string, symbol>();
/** Panels currently mounted per agent: if you are looking at one, no notification is needed. */
const mounted = new Map<string, number>();

export function configureNotifier(next: Deps): () => void {
  deps = next;
  return () => {
    deps = null;
  };
}

/** Marks the sidechat panel of `agentId` as on screen. Returns the unmount callback. */
export function panelMounted(agentId: string): () => void {
  mounted.set(agentId, (mounted.get(agentId) ?? 0) + 1);
  return () => {
    const left = (mounted.get(agentId) ?? 1) - 1;
    if (left <= 0) mounted.delete(agentId);
    else mounted.set(agentId, left);
  };
}

function notificationApi(): NotificationCtor | null {
  const ctor = (globalThis as { Notification?: NotificationCtor }).Notification;
  return ctor ?? null;
}

/** Browsers only show the permission prompt from a user gesture, so ask when a question is sent. */
function ensurePermission(): void {
  const api = notificationApi();
  if (api && api.permission === "default") void Promise.resolve(api.requestPermission()).catch(() => undefined);
}

function userIsLooking(agentId: string): boolean {
  if (typeof document === "undefined") return false;
  const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
  return focused && (mounted.get(agentId) ?? 0) > 0;
}

function firstLine(text: string, max: number): string {
  const line =
    text
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s`]+/, "").trim())
      .find(Boolean) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function announce(agentId: string, thread: SidechatThread): void {
  const turn = thread.turns[thread.turns.length - 1];
  if (!turn || turn.status === "stopped" || turn.status === "streaming") return;
  if (userIsLooking(agentId)) return;
  const api = notificationApi();
  if (!api || api.permission !== "granted") return;
  const failed = turn.status === "error";
  const title = failed ? "Sidechat failed" : "Sidechat finished";
  const body = failed ? firstLine(turn.error ?? "", 140) || "The sidechat question failed." : firstLine(turn.answer, 140);
  try {
    const note = new api(title, { body, tag: `paseo-sidechat:${agentId}` });
    note.onclick = () => {
      try {
        (globalThis as { focus?: () => void }).focus?.();
      } catch {
        // Not focusable here; the panel still opens.
      }
      deps?.open(agentId);
      note.close();
    };
  } catch {
    // Notifications unavailable in this host.
  }
}

/** Starts watching `agentId`'s sidechat thread; notifies once when the current answer finishes. */
export function watchForCompletion(agentId: string, threadId?: string): void {
  if (!deps) return;
  const token = Symbol(agentId);
  watching.set(agentId, token);
  ensurePermission();
  const started = Date.now();
  void (async () => {
    let failures = 0;
    try {
      while (deps && watching.get(agentId) === token && Date.now() - started < MAX_WATCH_MS) {
        try {
          const { thread, settled } = await deps.wait(agentId, threadId);
          failures = 0;
          if (watching.get(agentId) !== token) return;
          if (!thread) return; // discarded ("New") while waiting
          if (settled) {
            announce(agentId, thread);
            return;
          }
        } catch {
          failures += 1;
          if (failures >= MAX_CONSECUTIVE_FAILURES) return;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    } finally {
      if (watching.get(agentId) === token) watching.delete(agentId);
    }
  })();
}
