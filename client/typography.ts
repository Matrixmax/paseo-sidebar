import { useSyncExternalStore } from "react";

/**
 * Keeps the sidechat's type in step with the Paseo app: interface size, content (chat) size, code
 * size and the code font are read from the app's own settings, so changing them in Settings →
 * Appearance changes this panel too. The interface font family needs no work here: Paseo applies
 * it to every element through a root CSS rule, which the panel inherits.
 *
 * Plugins get no settings API, so this reads the app's stored settings (`@paseo:app-settings`, in
 * localStorage on web / desktop) and re-reads them while a panel is on screen. On hosts without
 * localStorage the app's defaults are used.
 */

const STORAGE_KEY = "@paseo:app-settings";
const POLL_MS = 1000;

export interface Typography {
  /** Interface size: navigation, controls, labels. */
  ui: number;
  /** Content size: chat text and rendered Markdown. */
  content: number;
  /** Code size: code blocks, inline code. */
  code: number;
  /** Code font family from settings, or a platform monospace. */
  mono: string;
}

/** Paseo's defaults: 14 / 15 / 12 on web and desktop, 15 / 16 / 12 on phones. */
export const DEFAULT_TYPOGRAPHY: Typography = {
  ui: 14,
  content: 15,
  code: 12,
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
};

/** Kept free of react-native so the parsing can be unit-tested; the plugin entry sets the platform. */
let defaults: Typography = DEFAULT_TYPOGRAPHY;

/** Called once at startup with the host's platform defaults (phones use larger defaults). */
export function configureTypography(platform: { native: boolean; mono: string }): void {
  defaults = {
    ui: platform.native ? 15 : 14,
    content: platform.native ? 16 : 15,
    code: 12,
    mono: platform.mono,
  };
  raw = undefined;
  refresh();
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function readRaw(): string | null {
  try {
    const storage = (globalThis as { localStorage?: { getItem(key: string): string | null } }).localStorage;
    return storage ? storage.getItem(STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

/** Pure: turns the stored settings JSON into the sizes the panel uses. */
export function parseTypography(raw: string | null, base: Typography = DEFAULT_TYPOGRAPHY): Typography {
  if (!raw) return base;
  try {
    const s = JSON.parse(raw) as Record<string, unknown>;
    // Same ranges Paseo accepts for these settings.
    const mono = typeof s.monoFontFamily === "string" ? s.monoFontFamily.trim() : "";
    return {
      ui: clamp(s.uiBaseFontSize, 10, 21, base.ui),
      content: clamp(s.contentFontSize, 10, 21, base.content),
      code: clamp(s.codeFontSize, 9, 22, base.code),
      mono: mono && !/[<>{};]/.test(mono) ? `${mono}, ${base.mono}` : base.mono,
    };
  } catch {
    return base;
  }
}

let raw: string | null | undefined = readRaw();
let current = parseTypography(raw ?? null, defaults);
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function refresh(): void {
  const next = readRaw();
  if (next === raw) return;
  raw = next;
  const parsed = parseTypography(next, defaults);
  if (
    parsed.ui === current.ui &&
    parsed.content === current.content &&
    parsed.code === current.code &&
    parsed.mono === current.mono
  ) {
    return;
  }
  current = parsed;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  refresh();
  if (!timer) {
    // `storage` events only reach other windows, so a change made in this window's Settings is
    // caught by polling (one string comparison per second).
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

export function getTypography(): Typography {
  refresh();
  return current;
}

/** The app's current interface / content / code sizes; re-renders when they change. */
export function useTypography(): Typography {
  return useSyncExternalStore(subscribe, () => current, () => defaults);
}

/** Line height for a font size. */
export function lineFor(size: number, ratio = 1.45): number {
  return Math.round(size * ratio);
}

/** A size relative to `base`, never below 9. */
export function rel(base: number, delta: number): number {
  return Math.max(9, base + delta);
}
