Paseo Sidebar adds a side chat to the right sidebar of any agent. Ask a quick question about the current conversation, such as "why did it pick that approach?", without interrupting the agent and without adding anything to its history. Answers render as Markdown, including tables and code blocks, and you can keep asking follow-ups in the same thread.

You can also select text in the agent's chat, right-click, and choose Add to Sidebar. The selection is quoted into the side chat's input as a removable chip and the panel opens. Type a question, or press Enter to ask for an explanation. You can stack several selections before sending. The `/btw` command and the Side question entry in the Command Center open the same panel.

## How it works

The side chat answers from a throwaway copy of the agent's session, so it sees the whole conversation rather than a summary. The panel header shows which method is in use.

- Claude agents: the session is forked and the fork answers with tools turned off.
- Pi and omp agents: the session file is copied to a temporary directory and the copy answers with tools turned off. The copy is made at your first question, so work the agent does afterwards is not visible until you press New.
- Other agents, such as Codex: the visible chat transcript (the most recent 60,000 characters) is sent as text to the Pi, Claude or omp command line tool found on the daemon host. Tool output is not included, so answers are less informed than with a real session copy.

A side thread is kept on the daemon, so closing the panel or reconnecting does not lose it. It is discarded when you press New or after two hours without use. Nothing is ever written to the agent's own session.

## Setup

The matching command line tool (`pi`, `claude` or `omp`) must be installed and signed in on the machine that runs the Paseo daemon. Requires Paseo 0.11.0 or later. The right-click action works in the desktop and web apps, not on phones.

The input card has a model picker and a thinking level picker, using the same model names and thinking options as Paseo's own composer for Pi. Both default to following the agent. Choosing something else saves it to `~/.paseo/paseo-sidebar.json`, which also accepts a `contextEngine` key (`pi`, `claude` or `omp`) to choose the tool used for agents without a session copy. The file is read on every question, so edits apply without a reload. Model and thinking choices apply to Pi only; Claude and omp agents keep their own settings.

## What it reads, runs and sends

- It reads the agent's record under `~/.paseo/agents` and its session file, and the chat transcript from the daemon.
- It runs the command line tool as a child process on the daemon host with the daemon's environment, so the tool can use your existing sign-in. The plugin makes no network requests of its own.
- Your question and the conversation are sent to whichever model provider that tool is configured to use.
- It writes a temporary directory per side thread (removed when the thread is discarded) and the settings file above.
- Quoted selections longer than 6,000 characters keep their beginning and end.

## Known limits

- Answers are plain conversation: the side chat cannot read files, run commands or edit anything.
- Markdown support covers common formatting. Images, footnotes and nested blocks inside list items are not rendered.
- The right-click action finds the agent by reading Paseo's internal interface structure, since plugins have no context menu API. If a Paseo update changes that structure, the normal right-click menu appears instead and the panel and `/btw` keep working.
