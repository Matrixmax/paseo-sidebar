# Sidechat

Paseo plugin for private Sidechat conversations in a global history screen and an agent panel.

Use `/sidechat <question>` to ask about the current agent conversation without adding the question to the main agent's history. You can also select text and choose **在侧边聊天中提问** from the action bar that appears beside the selection.

## Features

- Native private forks for Claude, omp and Pi with tools disabled
- Remote Codex sibling agents with the main agent's provider and model
- Clear unsupported-provider errors when no supported remote execution path is available
- Persistent Sidechat history scoped to the current workspace
- Manual thread titles, deletion and automatic cleanup after 30 days
- Up to 100 threads per workspace
- Remote provider and model selection from the same host as the main agent
- Per-agent model and thinking overrides
- Hidden `send_to_main` action when the model decides the user explicitly asked it to assign work to the main agent
- Markdown answers with tables and code blocks

## Remote hosts

Install this plugin on the Paseo daemon that runs the agent. The plugin reads the remote agent snapshot, model catalog and session files on that daemon. The local Paseo client's model list is never used.

The remote daemon needs the matching CLI and its login for the main provider.

## Storage

Sidechat history is stored on the daemon in the plugin data directory.

```text
~/.paseo/plugin-data/paseo-sidechat/threads/
~/.paseo/paseo-sidechat.json
```

Model and thinking overrides are stored by agent ID. Old configuration and RPC names are not supported.

## Install and develop

```bash
paseo daemon config set pluginsEnabled true
paseo plugin install git:Matrixmax/paseo-sidechat
paseo plugin reload paseo-sidechat

npm install
npm run typecheck && npm test
```

The plugin requires a Paseo host with the current plugin SDK and global Screen support.

On web and desktop, selecting text in an agent message opens a direct action bar with **在侧边聊天中提问**. iOS and Android use Paseo's system selection menu because the public plugin SDK cannot add entries to that native menu.
