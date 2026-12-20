# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Hook results and CLI events in the panel

- New setting `apiChat.showEvents`: off, problems (default) or all.
- Problems: hooks that blocked or failed, MCP servers that failed to connect, API retries, context compaction, and the run's permission denials counted by tool.
- All: also every hook result, a Loaded line (model, mode, tools, MCP, CLI version) and failed tool results.
- Passes `--include-hook-events` unless the setting is off. CLI stderr is read by whole lines.
- Tests: `test/events.test.js` with sample stream lines.
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
