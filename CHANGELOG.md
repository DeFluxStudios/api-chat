# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Per-run spend cap and Workflow gate

- New setting `apiChat.maxBudgetUsd` (default 2, 0 = no cap) and a Budget field in the panel, passed to the CLI as `--max-budget-usd`.
- When a run finishes past its cap, the panel says it reached the budget even if the CLI reports success.
- The Workflow tool is refused (`--disallowedTools Workflow`) unless Ultracode is ticked.
- Tests: `test/spend.test.js` (plain node, no API calls).
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
