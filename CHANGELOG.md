# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Cleaner panel layout

- The prompt box comes first, settings sit under it, and the log is grouped by turn with an Activity fold for tool and event rows.
- Messages between the panel and the extension are unchanged; only `media/chat.html` changes.
- Tests: `test/panel.test.js` (panel HTML in a stand-in webview).
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
