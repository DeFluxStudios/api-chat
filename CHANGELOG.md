# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Always-allow rules kept per working folder

- "Always" rules are saved per working folder and kept between conversations and restarts.
- One "Always" answers every waiting permission card it covers.
- Never offered for Agent, Task, Workflow or MCP tools. Rules saved by older conversations move to their folder when opened.
- Panels open on the same folder share one saved list, so one cannot undo another's change.
- A failed save is reported in the panel.
- Tests: `test/allows.test.js`.
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
