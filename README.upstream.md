# btw: Paseo plugin

`/btw` for Paseo. Ask a side question about an agent's conversation without interrupting it or
adding anything to its history. The question runs in a **throwaway fork** of the agent's session
and streams its answer into a **btw** panel in the right sidebar (a tab on phones).

| How | What happens |
| --- | --- |
| `/btw <question>` in the composer | Asks in the side thread and opens the btw panel. The text is never sent to the agent |
| `/btw` alone | Opens the btw panel |
| ⌘K / Ctrl+K → "Side question (btw)" | Opens the btw panel for the selected agent |

Type follow-ups in the panel. **Stop** cancels an answer that is still streaming, and **New**
discards the fork. The thread lives on the daemon, so closing the panel or reconnecting doesn't
lose an answer. Idle threads are discarded after 2 hours.

## How it forks

| Agent provider | Engine | Command |
| --- | --- | --- |
| Claude Code | Real fork | `claude -p --resume <session> --fork-session --no-session-persistence --tools "" --output-format stream-json --include-partial-messages` in the agent's cwd. Follow-ups re-fork and replay the side Q&A |
| omp | Real fork | The session file is copied to a temp dir, then `omp -p --resume <copy> --session-dir <tmp> --no-tools --mode json`. Follow-ups resume the same copy. The temp dir is deleted on New/discard |
| Anything else | Timeline context | The agent's Paseo timeline (user and assistant messages, tool names) is passed as text to `claude -p` (or `omp -p`) with no tools and no saved session |

Side answers never use tools and never write to the parent session. The session ID and model come
from Paseo's agent record (`~/.paseo/agents/*/<agentId>.json`). The CLIs are looked up on `PATH`
plus `~/.local/bin`, `~/.bun/bin`, `/usr/local/bin` and `/usr/bin` on the daemon host, and use
that host's logins.

## Install

Requires Paseo 0.9.1 or later. Install it on the daemon host that runs your agents: side
questions run there, with that host's `claude` / `omp` logins. The host needs `npm` on the
daemon's `PATH`.

```bash
paseo daemon config set pluginsEnabled true   # or Settings → Plugins → Enable plugins
paseo plugin install npm:paseo-btw
```

For a remote daemon, put `--host <host>` before the command, or paste `npm:paseo-btw` into
**Settings → Plugins** while connected to that host. Update with `paseo plugin update btw`.

## Develop

```bash
npm install
npm run typecheck && npm test
paseo plugin install "$PWD"      # directory install
paseo plugin reload btw          # after edits
paseo plugin logs btw
```

## Limits

- Claude side questions cost about the same as a short `claude -p` call; the parent's cached
  prompt makes them cheaper.
- Answers render as plain text (no Markdown yet).
