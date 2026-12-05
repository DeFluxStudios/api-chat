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

## Direct mode

Two commands call the Messages API themselves, without the CLI. They are for one question about text
or files you choose, with no tools, so nothing asks for permission and the workspace's hooks and
`CLAUDE.md` do not apply. They give access to request features the CLI does not expose.

- **API Chat: Ask About This Text or File** uses the selection, or the open document, or files you
  pick, then asks for the question and whether you want the answer **Now** or as a **Batch**.
- **Batch** costs half as much and the answer arrives within 24 hours, usually within one.
  **API Chat: Collect Batch Answers** opens the answers that are ready.
- The material is sent before the question with a cache breakpoint after it. When the material is
  large enough to cache (roughly one to four thousand tokens, depending on the model), a second
  question about it within the cache's lifetime reads it from the cache.
- PDFs and images are uploaded once through the Files API and referred to by id afterwards. An
  uploaded file can be read by any key in the same API workspace. The upload asks for the file to
  expire after seven days.
- Text files over 2 MB and files that are not text, PDF or an image are refused with a reason.
- `apiChat.directStopSequences` ends the answer at a string you choose.
- If the model declines a request, Fable, Opus and Sonnet runs fall back to another model inside the
  same call (not in a batch). The answer tab says which model answered.

Direct mode uses the `@anthropic-ai/sdk` package. Run `npm install` in the extension folder if the
command reports that it is missing.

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
