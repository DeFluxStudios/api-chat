# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Status bar buttons and reload

- A status bar button that opens a panel.
- A reload button that loads the extension's own code again without restarting the window.
- The extension now activates on startup (`onStartupFinished`) so the buttons are there.
- New command `apiChat.reload`.
- Tests: `test/button.test.js` and `test/reload.test.js` (the reload test runs in its own process).
