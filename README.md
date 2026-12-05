# API Chat

A VS Code extension that runs the Claude CLI (`claude -p`) in an editor panel, billed to your own
Anthropic API key instead of a Claude subscription. Every permission request the CLI makes, from the
main agent or any subagent, is shown in the panel for you to allow or deny. Conversations are saved and
can be resumed; print-mode conversations the CLI saved for the open workspace folders are listed too.

## Requirements

- Desktop VS Code, Cursor or Antigravity IDE. The extension starts a local process and a localhost
  permission server, so it does not run in VS Code for the Web; in a remote window it runs where the
  workspace is.
- The Claude CLI: either the Claude Code extension (its bundled CLI is found automatically) or the
  `claude` CLI installed on its own (`~/.local/bin` or on PATH), or set `apiChat.claudePath`.
- An Anthropic API key.

## Install

Either package it and install the VSIX:

```
npx @vscode/vsce package
```

then run **Extensions: Install from VSIX...** and pick the `.vsix` file. Or copy this folder into the
editor's extensions folder (`~/.vscode/extensions`, `~/.cursor/extensions` or
`~/.antigravity-ide/extensions`) as `tunaria.api-chat-0.0.1` and reload the window.

## Commands

- **API Chat: Open** opens a chat panel (you can open more than one).
- **API Chat: Set API Key** stores or replaces the key.
- **API Chat: Clear API Key** removes it.

The key is kept in the editor's SecretStorage, never in settings or files, and is passed to the CLI as
`ANTHROPIC_API_KEY`. All usage is billed to that key; the panel shows the cost of each run and the
panel total. The key is redacted from anything the CLI prints.

## Permissions

- **Auto-allow reads** lets Read, Glob, Grep, LS and TodoWrite run without asking, but only inside the
  working folder and the extra folders. Reads elsewhere still ask.
- **auto-accept file edits** allows edits only inside those same folders.
- **Always allow** is offered for other tools for the rest of the conversation, but not for file
  writes/edits or web tools. Shell commands can be approved by their first two words (simple commands
  only). Active allows and saved prefixes are listed under the toolbar; click × to remove one.

## Choosing a model

- **Sonnet 5.5** (default): most work.
- **Opus 5.5**: deep reasoning, hard bugs, design decisions.
- **Fable 5.1**: long-horizon agent runs.
- **Haiku 5.5**: quick, simple tasks where speed matters.

Opus and Fable runs pass `--fallback-model claude-sonnet-5-5`, so an overloaded model doesn't stop the run.

**Advisor** (on by default): the run gets a read-only `advisor` agent (Read, Glob, Grep only) on the advisor model (Opus 5.5 by default). The main model does routine work itself and consults the advisor for plans, reviews and hard calls, so you pay the big-model price only for the parts that need it.

The CLI caches repeated context (system prompt, tools, conversation) automatically. After each run the panel shows tokens in, the share read from cache, tokens out and the cost.

The Batch API (50% off, results arrive asynchronously) is for bulk jobs run by a script, not for this chat panel.

## Cost guard

A conversation is sent to the model again on every step, and the prompt cache is what keeps that cheap.
These settings and notices help avoid writing the same conversation to the cache more than once.

- **Long cache** asks for a 1-hour prompt cache for the conversation. With an API key the CLI's cache
  lasts 5 minutes, so a send after a short pause writes the whole conversation to the cache again. A
  1-hour write costs 2x the input price, not 1.25x; a read costs a tenth or less. Leave it on unless
  every send follows the last within five minutes.
- The line above the prompt says how long the cache stays warm. Once it has expired, the line gives
  the size and estimated cost of the next send.
- **Changing the model** inside a conversation makes the next send write everything to the new
  model's cache, because each model has its own. The panel warns before you send. Changing Effort
  keeps the cache on Fable 5.1, Opus 5.5, Sonnet 5.5 and Haiku 5.5 (Claude Code's prompt caching
  documentation).
- **Auto-allow reads and the folder context** are part of the system prompt. A resumed conversation
  keeps the prompt it started with, so the panel says when a change will wait for a new
  conversation. Changing the **Advisor** can re-write the cache; the panel says so.
- After a run the panel flags a resumed run that read nothing from the cache, says when Long cache
  is on but the CLI wrote only to the 5-minute cache, and from the second run gives the
  conversation's total cost and cache share.
- When the context first passes `apiChat.contextNudgeTokens`, the panel suggests a new conversation
  for the next task.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `apiChat.claudePath` | `""` | Path to the `claude` executable, checked before anything else. |
| `apiChat.defaultModel` | `claude-sonnet-5-5` | Model a new panel starts with. |
| `apiChat.advisor` | `true` | Give the run a read-only advisor agent. |
| `apiChat.advisorModel` | `claude-opus-5-5` | Model the advisor runs on. |
| `apiChat.backgroundWaitCeilingMs` | `0` | How long a run waits for background tasks (subagents, long commands) before exiting. `0` waits however long they take. |
| `apiChat.longCache` | `true` | Ask for a 1-hour prompt cache for the main conversation. The panel's Long cache box overrides it. |
| `apiChat.subagentModel` | empty | Model for subagents and workflow agents that do not name one. Empty leaves the choice to the CLI. The built-in Explore and Plan agents are not changed. |
| `apiChat.contextNudgeTokens` | `100000` | Context size at which the panel suggests a new conversation. `0` turns it off. |

## License

MIT
