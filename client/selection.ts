/**
 * Select text in a chat and show a small action bar immediately beside it.
 *
 * Paseo does not expose a public plugin API for extending the native selection
 * menu. On web and desktop we therefore render a lightweight selection bar in
 * the app window. It appears after the selection is made, so no right-click is
 * needed. Mobile clients keep Paseo's system selection menu because browser
 * DOM APIs are unavailable there.
 */
import { getTypography, rel } from "./typography";

export interface SelectionTarget {
  agentId: string;
  workspaceId: string | null;
}

export interface SelectionBarOptions {
  onAdd(text: string, target: SelectionTarget): void;
}

const BAR_ID = "paseo-sidechat-selection-bar";
const MAX_FIBER_DEPTH = 600;
const MAX_DOM_DEPTH = 16;

export type Fiber = { memoizedProps?: unknown; return?: Fiber | null };

function fiberOf(node: Node | null): Fiber | null {
  let el: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
  for (let hops = 0; el && hops < 8; hops++, el = el.parentElement) {
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) {
        return (el as unknown as Record<string, Fiber>)[key] ?? null;
      }
    }
  }
  return null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function idFromProps(props: Record<string, unknown>, key: "agent" | "workspace"): string | null {
  const direct = str(props[`${key}Id`]);
  if (direct) return direct;
  const nested = record(props[key]);
  return str(nested?.id) ?? str(nested?.[`${key}Id`]);
}

function workspaceFromProps(props: Record<string, unknown>): string | null {
  const context = record(props.context);
  const agent = record(props.agent);
  const workspace = record(props.workspace);
  return (
    str(props.workspaceId) ??
    str(context?.workspaceId) ??
    str(agent?.workspaceId) ??
    str(workspace?.id) ??
    str(workspace?.workspaceId)
  );
}

function attribute(el: Element, names: readonly string[]): string | null {
  for (const name of names) {
    const value = str(el.getAttribute(name));
    if (value) return value;
  }
  return null;
}

function targetFromDom(node: Node | null): SelectionTarget | null {
  let el: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
  for (let depth = 0; el && depth < MAX_DOM_DEPTH; depth++, el = el.parentElement) {
    const agentId = attribute(el, ["data-agent-id", "data-agentid"]);
    if (agentId) {
      return {
        agentId,
        workspaceId: attribute(el, ["data-workspace-id", "data-workspaceid"]),
      };
    }
  }
  return null;
}

/** Finds the agent and workspace from stable DOM attributes or React props. */
export function findAgentTarget(node: Node | null): SelectionTarget | null {
  return targetFromDom(node) ?? agentFromFiber(fiberOf(node));
}

/** Finds the agent and workspace from the nearest usable props in the React tree. */
export function agentFromFiber(start: Fiber | null): SelectionTarget | null {
  let fiber = start;
  let agentId: string | null = null;
  let workspaceId: string | null = null;
  for (let depth = 0; fiber && depth < MAX_FIBER_DEPTH; depth++, fiber = fiber.return ?? null) {
    const props = fiber.memoizedProps;
    if (!props || typeof props !== "object") continue;
    const p = props as Record<string, unknown>;
    agentId ??= idFromProps(p, "agent");
    workspaceId ??= workspaceFromProps(p);
    if (agentId && workspaceId) break;
  }
  return agentId ? { agentId, workspaceId } : null;
}

function isEditable(node: Node | null): boolean {
  if (!(node instanceof Element)) return false;
  return !!node.closest("input, textarea, [contenteditable=''], [contenteditable='true']");
}

interface SelectionSnapshot {
  text: string;
  rect: DOMRect;
  anchor: Element | null;
  target: SelectionTarget;
}

function selectedText(): { text: string; rect: DOMRect; anchors: Node[] } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const range = selection.getRangeAt(0);
  const rects = Array.from(range.getClientRects());
  const rect = rects[0] ?? range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return { text, rect, anchors: [range.startContainer, range.endContainer] };
}

function colorsAt(el: Element | null): { bg: string; fg: string; border: string; hover: string } {
  let bg = "";
  for (let current: Element | null = el; current; current = current.parentElement) {
    const color = getComputedStyle(current).backgroundColor;
    if (color && color !== "transparent" && !/rgba\(.*\,\s*0\)$/.test(color)) {
      bg = color;
      break;
    }
  }
  const fg = el ? getComputedStyle(el).color : "";
  const dark = isDark(bg || "rgb(255,255,255)");
  return {
    bg: bg || (dark ? "#1e1e1e" : "#ffffff"),
    fg: fg || (dark ? "#e6e6e6" : "#1a1a1a"),
    border: dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)",
    hover: dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)",
  };
}

function isDark(color: string): boolean {
  const match = color.match(/\d+(\.\d+)?/g);
  if (!match || match.length < 3) return false;
  const [r, g, b] = match.map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Installs the direct selection action bar. Returns cleanup, or a no-op off web. */
export function installSelectionBar(options: SelectionBarOptions): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};

  const bar = document.createElement("div");
  bar.id = BAR_ID;
  bar.setAttribute("role", "toolbar");
  Object.assign(bar.style, {
    position: "fixed",
    zIndex: "2147483647",
    display: "none",
    alignItems: "center",
    gap: "4px",
    padding: "4px",
    borderRadius: "9px",
    boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
    userSelect: "none",
  } satisfies Partial<CSSStyleDeclaration>);

  const ask = document.createElement("button");
  ask.type = "button";
  ask.textContent = "在侧边聊天中提问";
  ask.title = "引用选中文本并打开 Sidechat";
  Object.assign(ask.style, {
    border: "0",
    borderRadius: "6px",
    padding: "6px 9px",
    background: "transparent",
    color: "inherit",
    font: `${rel(getTypography().ui, -1)}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`,
    cursor: "pointer",
    whiteSpace: "nowrap",
  } satisfies Partial<CSSStyleDeclaration>);
  bar.append(ask);
  document.body.appendChild(bar);

  let current: SelectionSnapshot | null = null;
  let pending = 0;
  let dismissedText: string | null = null;

  const hide = () => {
    current = null;
    bar.style.display = "none";
  };

  const place = (rect: DOMRect) => {
    const barRect = bar.getBoundingClientRect();
    const left = clamp(rect.left + rect.width / 2 - barRect.width / 2, 8, window.innerWidth - barRect.width - 8);
    const above = rect.top - barRect.height - 8;
    const below = rect.bottom + 8;
    const top = above >= 8 ? above : below;
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(clamp(top, 8, window.innerHeight - barRect.height - 8))}px`;
  };

  const sync = () => {
    pending = 0;
    const picked = selectedText();
    if (!picked || isEditable(picked.anchors[0] ?? null)) {
      hide();
      return;
    }
    if (dismissedText === picked.text) {
      hide();
      return;
    }
    dismissedText = null;
    const target = picked.anchors.map(findAgentTarget).find((candidate): candidate is SelectionTarget => candidate !== null);
    if (!target) {
      hide();
      return;
    }
    current = {
      text: picked.text,
      rect: picked.rect,
      anchor: picked.anchors[0] instanceof Element ? picked.anchors[0] : picked.anchors[0]?.parentElement ?? null,
      target,
    };
    const colors = colorsAt(current.anchor);
    bar.style.background = colors.bg;
    bar.style.color = colors.fg;
    bar.style.border = `1px solid ${colors.border}`;
    ask.onmouseenter = () => (ask.style.background = colors.hover);
    ask.onmouseleave = () => (ask.style.background = "transparent");
    bar.style.display = "flex";
    place(picked.rect);
  };

  const schedule = () => {
    if (pending === 0) pending = window.setTimeout(sync, 0);
  };

  const onDismiss = (event: MouseEvent) => {
    if (event.target instanceof Node && bar.contains(event.target)) return;
    dismissedText = null;
    hide();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") hide();
  };
  const onSelectionChange = () => schedule();
  const onPointerUp = () => schedule();
  const onViewportChange = () => {
    if (current) place(current.rect);
  };

  const keepSelection = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const askSelected = () => {
    const selected = current;
    if (!selected) return;
    dismissedText = selected.text;
    hide();
    options.onAdd(selected.text, selected.target);
  };
  bar.addEventListener("mousedown", keepSelection);
  ask.addEventListener("click", askSelected);
  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("mousedown", onDismiss, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", hide);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("scroll", onViewportChange, true);

  return () => {
    window.clearTimeout(pending);
    bar.removeEventListener("mousedown", keepSelection);
    ask.removeEventListener("click", askSelected);
    document.removeEventListener("selectionchange", onSelectionChange);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("mousedown", onDismiss, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", hide);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, true);
    bar.remove();
  };
}
