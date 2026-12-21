// Run with: node test/reload.test.js
// Reload button: loads the extension's own files again, refuses mid-run, keeps the running copy when the new one is broken.
// It swaps loaded modules, so under test/run.js it runs in a process of its own and cannot disturb the other files.
if (require.main !== module) {
  const r = require('child_process').spawnSync(process.execPath, [__filename], { encoding: 'utf8' });
  process.stdout.write(r.stdout || '');
  if (r.status !== 0) { process.stderr.write(r.stderr || ''); process.exit(1); }
  return;
}
const assert = require('assert');
const Module = require('module');
const path = require('path');
const cp = require('child_process');
const { EventEmitter } = require('events');

const items = [], commands = {}, warnings = [], errors = [], panels = [];
const thing = (extra) => Object.assign({ dispose() {} }, extra);
const fake = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { Beside: 2 },
  window: {
    createStatusBarItem: () => { const i = thing({ show() {} }); items.push(i); return i; },
    showWarningMessage: (t) => { warnings.push(t); },
    showErrorMessage: (t) => { errors.push(t); },
    showInformationMessage() {}, showInputBox: async () => undefined,
    setStatusBarMessage() {},
    createWebviewPanel: () => {
      const p = { title: '', closed: false, posts: [], onMessage: null, onClose: [],
        webview: { html: '', cspSource: 'x', postMessage(m) { p.posts.push(m); }, onDidReceiveMessage(fn) { p.onMessage = fn; } },
        onDidDispose(fn) { p.onClose.push(fn); },
        dispose() { p.closed = true; for (const fn of p.onClose) fn(); } };
      panels.push(p);
      return p;
    },
  },
  commands: { registerCommand: (name, fn) => { commands[name] = fn; return thing(); } },
  workspace: { workspaceFolders: undefined, getConfiguration: () => ({ get: (key, def) => def }) },
};
const file = path.join(__dirname, '..', 'extension.js');
let broken = false, loads = 0;
const load = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'vscode') return fake;
  if (parent && parent.filename === file && request === file) { loads++; if (broken) throw new Error('bad new file'); }
  return load.call(this, request, parent, ...rest);
};
const spawn = cp.spawn;
const state = new Map([['apiChat.conversations', []]]);
const ctx = {
  subscriptions: [], extensionPath: path.join(__dirname, '..'), globalStorageUri: { fsPath: require('os').tmpdir() },
  secrets: { get: async () => 'sk-test-key', store: async () => {}, delete: async () => {} },
  globalState: { get: (key, def) => (state.has(key) ? state.get(key) : def), update: async (key, v) => { state.set(key, v); } },
};
const tick = () => new Promise((r) => setTimeout(r, 5));

(async () => {
  try {
    delete require.cache[file];
    const first = require(file);
    first.activate(ctx);
    const reloadItem = items.find((i) => i.command === 'apiChat.reload');
    assert.ok(reloadItem && /refresh/.test(reloadItem.text), 'a second status bar item reloads');
    assert.ok(/this extension only/.test(reloadItem.tooltip));
    assert.strictEqual(typeof commands['apiChat.reload'], 'function');

    // nothing open: reload swaps the code, disposes what the old copy registered and registers again
    const before = ctx.subscriptions.slice();
    let gone = 0;
    for (const d of before) { const real = d.dispose; d.dispose = function () { gone++; return real.apply(this, arguments); }; }
    const oldOpen = commands['apiChat.open'];
    assert.strictEqual(commands['apiChat.reload'](), true);
    assert.strictEqual(loads, 1, 'the extension file was read again');
    assert.notStrictEqual(require(file), first, 'a new copy of the module is in use');
    assert.strictEqual(gone, before.length, 'everything the old copy registered was disposed');
    assert.ok(ctx.subscriptions.length === before.length && ctx.subscriptions.every((d) => !before.includes(d)));
    assert.notStrictEqual(commands['apiChat.open'], oldOpen);

    // an idle panel is closed and one is opened in its place
    commands['apiChat.open']();
    assert.strictEqual(panels.length, 1);
    assert.strictEqual(commands['apiChat.reload'](), true);
    assert.strictEqual(panels[0].closed, true);
    assert.strictEqual(panels.length, 2, 'the panel came back');
    assert.strictEqual(panels[1].closed, false);

    // a panel on a saved conversation comes back on that conversation
    state.set('apiChat.conversations', [{ id: 'conv-1', title: 'Earlier talk', cwd: ctx.extensionPath, model: 'claude-sonnet-5-5', updated: 1 }]);
    await panels[1].onMessage({ type: 'pick', id: 'conv-1' });
    assert.strictEqual(commands['apiChat.reload'](), true);
    assert.strictEqual(panels.length, 3);
    await panels[2].onMessage({ type: 'ready' });
    await tick();
    assert.ok(panels[2].posts.some((m) => m.type === 'resumed'), 'the reopened panel resumed its conversation');
    assert.ok(/Earlier talk/.test(panels[2].title));
    panels[1] = panels[2];

    // a broken new file: the running copy stays, nothing is closed, the person is told
    broken = true;
    const kept = commands['apiChat.reload'];
    assert.strictEqual(kept(), false);
    assert.strictEqual(errors.length, 1);
    assert.ok(/still in use/.test(errors[0]) && /bad new file/.test(errors[0]));
    assert.strictEqual(panels[1].closed, false);
    assert.strictEqual(commands['apiChat.reload'], kept);
    broken = false;

    // mid-run: refused with a plain reason, the run is not touched
    let killed = false;
    cp.spawn = () => { const proc = new EventEmitter(); proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter();
      proc.stdin = { on() {}, end() {}, write() {} }; proc.kill = () => { killed = true; }; return proc; };
    await panels[1].onMessage({ type: 'send', text: 'hello', model: 'claude-sonnet-5-5', effort: 'high', mode: 'default',
      advisor: false, advisorModel: 'claude-opus-5-5', autoReads: true, cwd: ctx.extensionPath, extraDirs: '' });
    await tick();
    const loadsBefore = loads;
    assert.strictEqual(commands['apiChat.reload'](), false);
    assert.strictEqual(warnings.length, 1);
    assert.ok(/still going/.test(warnings[0]));
    assert.strictEqual(loads, loadsBefore, 'nothing was loaded');
    assert.strictEqual(killed, false);
    assert.strictEqual(panels[1].closed, false);
    panels[1].dispose();
    console.log('reload.test.js: ok');
  } finally {
    Module._load = load; cp.spawn = spawn;
    const root = path.join(__dirname, '..') + path.sep;
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(root) && !k.includes('node_modules') && !k.startsWith(__dirname + path.sep)) delete require.cache[k];
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
