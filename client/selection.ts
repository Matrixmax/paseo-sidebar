/**
 * Cursor-style "select text → right-click → Add to Sidebar".
 *
 * Paseo's plugin SDK has no context-menu contribution point, but plugin client code runs in the
 * app's own window (react-native-web). So on web/desktop we listen for `contextmenu`, and when
 * the user right-clicks a text selection inside an agent view we show a small menu of our own
 * (Add to Sidebar / Copy) instead of the default Copy/Paste menu.
 *
 * Which agent the text belongs to is read from React: the agent chat is rendered by
 * `AgentStreamView`, whose props carry `agentId`. If Paseo ever renames that prop, the lookup just
 * finds nothing and the normal context menu shows; nothing breaks.
 */

export interface SelectionTarget {
  agentId: string;
  workspaceId: string | null;
}

export interface SelectionMenuOptions {
  onAdd(text: string, target: SelectionTarget): void;
}

const MENU_ID = "paseo-sidebar-selection-menu";
const MAX_FIBER_DEPTH = 600;

export type Fiber = { memoizedProps?: unknown; return?: Fiber | null };

function fiberOf(node: Node | null): Fiber | null {
  let el: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
  // Text inside RN-web views sits in plain spans that still carry a fiber, but be lenient.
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

/** Walk up the React tree from `node` to the nearest component that knows its agent. */
export function findAgentTarget(node: Node | null): SelectionTarget | null {
  return agentFromFiber(fiberOf(node));
}

/** Nearest `agentId` prop up the React tree, plus the nearest `workspaceId` at or above it. */
export function agentFromFiber(start: Fiber | null): SelectionTarget | null {
  let fiber = start;
  let agentId: string | null = null;
  let workspaceId: string | null = null;
  for (let depth = 0; fiber && depth < MAX_FIBER_DEPTH; depth++, fiber = fiber.return ?? null) {
    const props = fiber.memoizedProps;
    if (!props || typeof props !== "object") continue;
    const p = props as Record<string, unknown>;
    if (!agentId) {
      agentId = str(p.agentId);
      if (agentId) {
        const ctx = p.context as Record<string, unknown> | undefined;
        const agent = p.agent as Record<string, unknown> | undefined;
        workspaceId = str(p.workspaceId) ?? str(ctx?.workspaceId) ?? str(agent?.workspaceId);
        if (workspaceId) break;
        continue;
      }
    } else {
      workspaceId = str(p.workspaceId);
      if (workspaceId) break;
    }
  }
  return agentId ? { agentId, workspaceId } : null;
}

function isEditable(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  return !!node.closest("input, textarea, [contenteditable=''], [contenteditable='true']");
}

/** The selected text, if the right-click landed on (or right next to) it. */
function selectedText(event: MouseEvent): { text: string; anchor: Node } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const text = selection.toString();
  if (!text.trim()) return null;
  const range = selection.getRangeAt(0);
  const target = event.target instanceof Node ? event.target : null;
  const pad = 6;
  const onSelection =
    (target && selection.containsNode(target, true)) ||
    Array.from(range.getClientRects()).some(
      (r) =>
        event.clientX >= r.left - pad &&
        event.clientX <= r.right + pad &&
        event.clientY >= r.top - pad &&
        event.clientY <= r.bottom + pad,
    );
  if (!onSelection) return null;
  return { text, anchor: range.startContainer };
}

/** Colors borrowed from where the user clicked, so the menu fits light and dark themes. */
function colorsAt(el: Element | null): { bg: string; fg: string; border: string; hover: string } {
  let bg = "";
  for (let e: Element | null = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c)) {
      bg = c;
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
  const m = color.match(/\d+(\.\d+)?/g);
  if (!m || m.length < 3) return false;
  const [r, g, b] = m.map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

function closeMenu(): void {
  document.getElementById(MENU_ID)?.remove();
}

function showMenu(
  x: number,
  y: number,
  anchorEl: Element | null,
  items: { label: string; hint?: string; onSelect(): void }[],
): void {
  closeMenu();
  const c = colorsAt(anchorEl);
  const menu = document.createElement("div");
  menu.id = MENU_ID;
  menu.setAttribute("role", "menu");
  Object.assign(menu.style, {
    position: "fixed",
    zIndex: "2147483647",
    minWidth: "190px",
    padding: "4px",
    borderRadius: "10px",
    border: `1px solid ${c.border}`,
    background: c.bg,
    color: c.fg,
    boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
    font: "13px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    userSelect: "none",
  } satisfies Partial<CSSStyleDeclaration>);

  for (const item of items) {
    const row = document.createElement("div");
    row.setAttribute("role", "menuitem");
    Object.assign(row.style, {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "16px",
      padding: "6px 10px",
      borderRadius: "6px",
      cursor: "default",
    } satisfies Partial<CSSStyleDeclaration>);
    const label = document.createElement("span");
    label.textContent = item.label;
    row.appendChild(label);
    if (item.hint) {
      const hint = document.createElement("span");
      hint.textContent = item.hint;
      hint.style.opacity = "0.55";
      hint.style.fontSize = "12px";
      row.appendChild(hint);
    }
    row.addEventListener("mouseenter", () => (row.style.background = c.hover));
    row.addEventListener("mouseleave", () => (row.style.background = "transparent"));
    // mousedown, not click: keeps the text selection alive until we have read it.
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      item.onSelect();
    });
    menu.appendChild(row);
  }

  document.body.appendChild(menu);
  const rect = menu.getBoundingClientRect();
  const left = Math.min(x, window.innerWidth - rect.width - 8);
  const top = y + rect.height > window.innerHeight - 8 ? Math.max(8, y - rect.height) : y;
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${top}px`;
}

/** Installs the right-click handler. Returns a cleanup; a no-op off the web. */
export function installSelectionMenu(options: SelectionMenuOptions): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};

  const onContextMenu = (event: MouseEvent) => {
    closeMenu();
    if (isEditable(event.target)) return;
    const picked = selectedText(event);
    if (!picked) return;
    const target = findAgentTarget(picked.anchor);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const text = picked.text;
    showMenu(event.clientX, event.clientY, event.target instanceof Element ? event.target : null, [
      { label: "Add to Sidebar", hint: "side question", onSelect: () => options.onAdd(text, target) },
      {
        label: "Copy",
        hint: "⌘C",
        onSelect: () => {
          void navigator.clipboard?.writeText(text).catch(() => document.execCommand("copy"));
        },
      },
    ]);
  };

  const onDismiss = (event: Event) => {
    const menu = document.getElementById(MENU_ID);
    if (menu && event.target instanceof Node && menu.contains(event.target)) return;
    closeMenu();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") closeMenu();
  };

  document.addEventListener("contextmenu", onContextMenu, true);
  document.addEventListener("mousedown", onDismiss, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", closeMenu);
  window.addEventListener("resize", closeMenu);
  document.addEventListener("scroll", closeMenu, true);

  return () => {
    closeMenu();
    document.removeEventListener("contextmenu", onContextMenu, true);
    document.removeEventListener("mousedown", onDismiss, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", closeMenu);
    window.removeEventListener("resize", closeMenu);
    document.removeEventListener("scroll", closeMenu, true);
  };
}
