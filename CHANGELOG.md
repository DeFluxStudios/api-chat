# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Direct mode through the Messages API

- Optional one-shot questions sent straight to the Messages API, beside the CLI mode: cache breakpoints, stop sequences, Files API uploads and Message Batches.
- New settings `apiChat.directStopSequences`, `apiChat.directEffort` and `apiChat.directLongCache`.
- Adds the `@anthropic-ai/sdk` dependency (with a lock file).
- Tests against a stand-in SDK, not the live API.
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
