// Run with: node test/button.test.js
// The status bar button: made at start-up, opens a panel, and is disposed with the extension.
const assert = require('assert');
const Module = require('module');
const path = require('path');

const pkg = require('../package.json');
// without a start-up activation event the extension loads only when a command runs, so the button would never show
assert.ok(pkg.activationEvents.includes('onStartupFinished'));
assert.ok(pkg.contributes.commands.some((c) => c.command === 'apiChat.open'));

const items = [];
const registered = [];
const fake = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  window: {
    createStatusBarItem(alignment, priority) {
      const item = { alignment, priority, shown: false, show() { this.shown = true; }, dispose() {} };
      items.push(item);
      return item;
    },
  },
  commands: { registerCommand(name) { registered.push(name); return { dispose() {} }; } },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? fake : load.call(this, request, ...rest); };
const ctx = { subscriptions: [], secrets: {}, globalState: { get() {}, update() {} } };
// the stub stays in place through activate(): modules it loads then may ask for vscode too
try {
  delete require.cache[path.join(__dirname, '..', 'extension.js')];
  require('../extension.js').activate(ctx);
} finally {
  Module._load = load;
  // leave nothing loaded against this file's stub for the next test file
  const root = path.join(__dirname, '..') + path.sep;
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(root) && !k.includes('node_modules') && !k.startsWith(__dirname + path.sep)) delete require.cache[k];
  }
}
const button = items.find((i) => i.command === 'apiChat.open');
assert.ok(button, 'one item opens a panel');
assert.strictEqual(button.command, 'apiChat.open');
assert.ok(registered.includes('apiChat.open'), 'the button points at a command that exists');
assert.ok(button.text.includes('API Chat'));
assert.strictEqual(button.alignment, fake.StatusBarAlignment.Right);
assert.strictEqual(button.shown, true);
assert.ok(ctx.subscriptions.includes(button), 'disposed with the extension');
console.log('button.test.js: ok');
