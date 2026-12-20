# Changelog

Changes compared to the original API Chat (tunaria/api-chat, main at 42f11cb, version 0.0.2).

## Fewer permission cards

- Allow everything tick box, kept per working folder: runs start in `bypassPermissions` mode and no card is shown (Plan mode stays Plan). Hooks still apply.
- New permission mode in the menu: auto, the CLI's own safety check decides each step.
- Chained shell commands are allowed only when every part matches a saved prefix; `$`, backticks and redirects outside the working folders always ask.
- Script launchers (python, node, bash and others) get script-level prefixes such as `python tools/foo.py` for scripts inside the working folders; inline code (`-c`, `-e`, `-m`) always asks.
- Tests: `test/permit.test.js`.
- package.json: `files` now ships every root `.js` file (`*.js`) and an `npm test` script runs `test/run.js`.
