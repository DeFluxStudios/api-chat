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
  writes/edits or web tools. Shell commands can be approved by their first two words. Active allows
  and saved prefixes are listed under the toolbar; click × to remove one.
- **Shell prefixes and chains**: a command chained with `&&`, `||`, `;` or `|` is allowed only when
  every part matches a saved prefix on its own, and never when it holds `$`, backticks, brackets,
  `<`, a lone `&`, more than one line, or a redirect to a file outside the working folders. Always on
  a chain saves one prefix per part. `python`, `node`, `bash` and the other script launchers get a
  script-level prefix such as `python tools/foo.py` (the script must be inside the working folders);
  a bare launcher, `-c`, `-e`, `-m` and other inline code always ask.
- **auto (Claude decides safe steps)** runs the CLI in its `auto` permission mode: the CLI's own safety
  check approves routine steps; what it refuses goes back to the model as a denial, and what it cannot
  check comes to the panel as a card.
- **Allow everything (no permission cards)** is a tick box kept per working folder. Runs start with
  `--permission-mode bypassPermissions` and the panel answers anything the CLI still asks with allow,
  so no card is shown; ticking it also answers the cards already waiting. Unticking takes effect on the
  next run. PreToolUse hooks still run and can block a call, and tools denied with `--disallowedTools`
  stay denied. With **plan only** chosen the run stays in plan mode.

## Choosing a model

- **Sonnet 5.5** (default): most work.
- **Opus 5.5**: deep reasoning, hard bugs, design decisions.
- **Fable 5.1**: long-horizon agent runs.
- **Haiku 5.5**: quick, simple tasks where speed matters.

Opus and Fable runs pass `--fallback-model claude-sonnet-5-5`, so an overloaded model doesn't stop the run.

**Advisor** (on by default): the run gets a read-only `advisor` agent (Read, Glob, Grep only) on the advisor model (Opus 5.5 by default). The main model does routine work itself and consults the advisor for plans, reviews and hard calls, so you pay the big-model price only for the parts that need it.

The CLI caches repeated context (system prompt, tools, conversation) automatically. After each run the panel shows tokens in, the share read from cache, tokens out and the cost.

The Batch API (50% off, results arrive asynchronously) is for bulk jobs run by a script, not for this chat panel.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `apiChat.claudePath` | `""` | Path to the `claude` executable, checked before anything else. |
| `apiChat.defaultModel` | `claude-sonnet-5-5` | Model a new panel starts with. |
| `apiChat.advisor` | `true` | Give the run a read-only advisor agent. |
| `apiChat.advisorModel` | `claude-opus-5-5` | Model the advisor runs on. |
| `apiChat.backgroundWaitCeilingMs` | `0` | How long a run waits for background tasks (subagents, long commands) before exiting. `0` waits however long they take. |

## License

MIT
