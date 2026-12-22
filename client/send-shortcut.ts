import { useSyncExternalStore } from "react";

export type SidechatSendShortcut = "enter" | "mod-enter";

/** Paseo stores this app-wide preference in the renderer's local storage. */
export const PASEO_APP_SETTINGS_KEY = "@paseo:app-settings";
const POLL_MS = 1000;

export interface SidechatKeyEvent {
  key?: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  isComposing?: boolean;
}

export function parseSendShortcut(raw: string | null): SidechatSendShortcut {
  if (!raw) return "enter";
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    return value.sendShortcut === "mod-enter" ? "mod-enter" : "enter";
  } catch {
    return "enter";
  }
}

function readRaw(): string | null {
  try {
    const storage = (globalThis as { localStorage?: { getItem(key: string): string | null } }).localStorage;
    return storage?.getItem(PASEO_APP_SETTINGS_KEY) ?? null;
  } catch {
    return null;
  }
}

let raw: string | null | undefined = readRaw();
let current = parseSendShortcut(raw ?? null);
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function refresh(): void {
  const next = readRaw();
  if (next === raw) return;
  raw = next;
  const parsed = parseSendShortcut(next);
  if (parsed === current) return;
  current = parsed;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  refresh();
  if (!timer) {
    timer = setInterval(refresh, POLL_MS);
    (globalThis as { addEventListener?: (type: string, fn: () => void) => void }).addEventListener?.("storage", refresh);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
      (globalThis as { removeEventListener?: (type: string, fn: () => void) => void }).removeEventListener?.(
        "storage",
        refresh,
      );
    }
  };
}

/** Reads Paseo's current app setting and follows changes made in Settings. */
export function usePaseoSendShortcut(): SidechatSendShortcut {
  return useSyncExternalStore(subscribe, () => current, () => "enter");
}

export function shouldSubmitForKey(event: SidechatKeyEvent, shortcut: SidechatSendShortcut): boolean {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return false;
  if (shortcut === "mod-enter") return Boolean(event.metaKey || event.ctrlKey);
  return true;
}
