# Sidechat

Sidechat is a small private chat that sits beside your Paseo agent. Use it to ask quick follow-up questions, talk through a piece of code, or look at selected text without filling up the main conversation.

## What you get

- A ChatGPT-style chat in a right-side panel.
- A quick way to ask about highlighted text, without typing a slash command.
- A separate history for each Paseo workspace. You can open, rename, and delete past chats.
- A way to ask the main agent to take over a task when you clearly want it to do something.

## How to use it

1. Open Sidechat from the composer, the Sidechat entry, or the Sidechat command.
2. Ask about the current conversation, some code, a decision, or anything the agent just said.
3. Highlight text in an agent message on web or desktop, then choose **Ask in Sidechat** from the small menu beside the selection.
4. Click **All sidechats** in the composer row to find chats from the current workspace.

Your Sidechat questions stay in Sidechat. They do not clutter the main conversation.

## Ask the main agent to do something

Sidechat can send a task to the main agent when you clearly ask for it. You can say things like “run the tests”, “fix this function”, or “continue that change”. Sidechat sends the task right away through Paseo, without a special command or another confirmation popup.

Some useful examples are these.

- Ask the main agent to run the test suite after Sidechat explains a failing function.
- Ask it to fix the selected function after Sidechat finds the bug.
- Ask it to continue an implementation step you discussed in Sidechat.
- Ask it to summarize the side discussion and apply the agreed change.

Regular explanations and suggestions stay in Sidechat.

## Remote models and agent types

Sidechat runs on the Paseo host where the plugin is installed. It uses the session files, model list, and login on that remote host. This keeps Sidechat aligned with the agent you are already using instead of accidentally picking a model from the local Paseo app.

By default, Sidechat follows the current main agent's remote model setup. You can save a different Sidechat model for each main agent, and the picker only shows models available to that agent on the remote host.

The supported setups are these.

- Pi uses a private copy of the remote Pi session.
- Claude Code uses a private copy of the remote Claude session.
- omp uses a private copy of the remote omp session.
- Codex uses a separate remote Codex side session with the same model service and model.

If an agent type has no supported Sidechat path, Sidechat shows a clear error. It does not silently switch to Pi or another model service. Sidechat replies run without tools by default, while the remote model service's own settings still apply.

## Setup and requirements

- Paseo `0.22.1` or newer.
- A Paseo host with this plugin installed.
- The same remote model service and login when the main agent needs one. The supported command-line tools are `pi`, `claude`, and `omp`.
- For Codex, the remote host must be able to create a background side session.

You do not need a separate token for Sidechat. It uses the model-service login already set up on the remote host.

On web and desktop, you can use the text-selection menu on agent messages. On iOS and Android, Paseo uses its own selection menu because the public plugin API cannot currently add a custom button there. The Sidechat panel and history need Paseo's plugin UI support.

## History, data, and privacy

Sidechat saves its history on the remote Paseo host, inside the plugin data folder. Each workspace has its own history. A saved chat includes its title, model information, questions, answers, and any task sent to the main agent.

The default storage locations are these.

```text
~/.paseo/plugin-data/paseo-sidechat/threads/
~/.paseo/paseo-sidechat.json
```

Your question, selected text, and relevant remote agent context are sent to the selected remote model. When you clearly ask Sidechat to delegate a task, that task is sent to the current main agent.

Chats unused for 30 days are removed automatically. Each workspace keeps at most 100 chats. The oldest completed chats are removed first, while chats that are still running are kept.

## Limitations

- Support depends on the remote host's installed model service, login, session files, and available models.
- OpenCode does not currently have a Sidechat path.
- The remote model service can add its own tools or MCP integrations through its settings. Check those settings when you need stricter isolation.
- The selection menu is available on web and desktop. Mobile clients follow Paseo's native selection-menu limitations.

## Screenshots

![Sidechat panel](assets/sidechat-panel.png)

![Ask in Sidechat from selected text](assets/sidechat-selection.png)

![Sidechat history](assets/sidechat-history.png)
