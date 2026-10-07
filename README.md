# paseo-sidebar: Paseo plugin — side chat in the right sidebar (with native Pi support)

Leon's fork of [`paseo-btw`](https://www.npmjs.com/package/paseo-btw) 0.2.0 (MIT, by rekcah5) with **native Pi support**.
The original README is kept in `README.upstream.md`.

`/btw <question>` asks a side question about an agent's conversation without interrupting it.
The answer streams into a **btw** panel in the right sidebar. Nothing is written to the agent's session or timeline.

## What changed vs upstream

| Agent provider | Upstream 0.2.0 | This fork |
| --- | --- | --- |
| Pi | Timeline text → needs `claude` or `omp` | **Pi fork**: the Pi session file is copied to a temp dir and continued with `pi -p --session <copy> --no-tools --mode json`. Full session context; follow-ups reuse the copy |
| Codex / others | Timeline text → `claude` or `omp` | Timeline text → `claude`, `omp`, **or `pi`** |
| Claude Code / omp | Real fork | Unchanged |

Other changes:
- **Right-click → Add to Sidebar** (Cursor-style, desktop/web): select text in an agent's chat, right-click, pick *Add to Sidebar*. The selection is quoted into the btw composer (as a removable chip) and the panel opens; type a question or just press Enter ("Explain this."). Several selections can be stacked. The menu only replaces the default one when you right-click a selection inside an agent view; it also offers Copy. Paseo has no context-menu API for plugins, so this listens for `contextmenu` in the app window and finds the agent from React props (`agentId` on `AgentStreamView`); if a Paseo update changes that, you just get the normal menu.
- **Markdown answers**: headings, lists, quotes, code blocks (with Copy), links and GFM tables (column alignment, horizontal scroll, CJK-aware widths). Upstream renders plain text.
- **Native-style composer**: rounded input card with a toolbar below it, like Paseo's own: model pill, thinking pill (dropdown menus that open upward) and a round send / stop button. Enter sends, Shift+Enter adds a line. Model names and per-model thinking options come from Paseo's provider catalog (`providers.listModels("pi")`), falling back to `pi --list-models`. "Same as agent" follows the Pi agent's own model and thinking. Saved to the config file below and applied from the next question.
- Plugin id is `paseo-sidebar` (formerly `btw-pi`), so it never collides with an installed upstream `btw`. The command is still `/btw`.
- Optional config file `~/.paseo/paseo-sidebar.json` (an existing `~/.paseo/btw-pi.json` is still read until the first save), read on every question (no reload needed):

  ```json
  {
    "model": "magpie/cursor/claude-opus-5-5-fast",
    "thinking": "low",
    "contextEngine": "pi"
  }
  ```

  - `model`: Pi model for side answers. Unset means the Pi agent's own model (Pi fork) or Pi's default model (timeline mode).
  - `thinking`: `off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`. Unset means the Pi agent's thinking level (Pi fork) or Pi's default.
  - `contextEngine`: which CLI answers in timeline mode (`pi` / `claude` / `omp`). Unset means claude, then omp, then pi.

## Install

```bash
paseo daemon config set pluginsEnabled true      # once
paseo plugin install git:Matrixmax/paseo-sidebar   # or a local checkout:
paseo plugin install /Users/leon/WorkBuddy/2026-10-07-15-18-26/paseo-sidebar
paseo plugin ls                                    # paseo-sidebar should be "running"
```

After editing the source: `paseo plugin reload paseo-sidebar`. Logs: `paseo plugin logs paseo-sidebar`.
Remove: `paseo plugin remove paseo-sidebar`.

Don't install it alongside upstream `btw`: both register `/btw`.

## Develop

```bash
npm install
npm run typecheck && npm test
```

## Limits

- The Pi fork is a snapshot taken at the first question. Later progress of the main agent is not seen until you press **New**.
- Side answers have no tools. They answer from what is already in context.
- The picker sets Pi's model and thinking. Claude/omp agents keep their own settings.
- Markdown is a built-in subset: no images, footnotes, or nested block elements inside list items.
- If Pi reports `EEXIST ... .lock`, a running Pi briefly holds `~/.pi/agent/*.json.lock`; ask again.
