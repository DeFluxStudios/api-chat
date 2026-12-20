# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Prompt cache and cost guard

- New settings: `apiChat.longCache` (1-hour prompt cache, default on), `apiChat.subagentModel` and `apiChat.contextNudgeTokens`.
- Warns before a send that would rewrite the cache (model, advisor, read setting or folder context changed) and gives a cold-cache notice.
- Run line shows cache detail; a conversation total line; a one-time nudge when the context grows large.
- The conversation's cache baseline moves to each completed run's settings.
- Tests: `test/cost.test.js` and `test/cost-panel.test.js` (editor API and CLI replaced by stand-ins).
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
