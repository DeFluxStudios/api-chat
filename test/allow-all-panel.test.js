// Drives the permission bridge end to end with the editor API and the CLI process replaced by
// stand-ins: Allow everything, the auto mode, chained-command prefixes and the token check.
// Simulated: no CLI runs; requests are posted to the panel's loopback bridge the way
// permission-mcp.js posts them.
// It replaces the editor API and child_process.spawn, so under test/run.js it runs in a process of
// its own and cannot disturb the other files.
if (require.main !== module) {
  const r = require('child_process').spawnSync(process.execPath, [__filename], { encoding: 'utf8' });
  process.stdout.write(r.stdout || '');
  if (r.status !== 0) { process.stderr.write(r.stderr || ''); process.exit(1); }
  return;
}
const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apichat-allowall-'));
const commands = {}, posts = [], state = new Map();
let onMessage = null, onDispose = null;
const vscode = {
  ViewColumn: { Beside: 2 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  commands: { registerCommand: (name, fn) => { commands[name] = fn; return { dispose() {} }; } },
  window: {
    createStatusBarItem: () => ({ show() {}, dispose() {} }),
    showInformationMessage() {}, showInputBox: async () => undefined,
    createWebviewPanel: () => ({
      title: '', webview: { html: '', cspSource: 'x', postMessage: (m) => { posts.push(m); }, onDidReceiveMessage: (fn) => { onMessage = fn; } },
      onDidDispose: (fn) => { onDispose = fn; },
    }),
  },
  workspace: { workspaceFolders: undefined, getConfiguration: () => ({ get: (key, def) => def }) },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
const spawns = [];
cp.spawn = (exe, args, opts) => {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter();
  proc.stdin = { on() {}, end() {} }; proc.kill = () => {};
  spawns.push({ args, proc });
  return proc;
};
const ext = require('../extension.js');
const ctx = {
  subscriptions: [], extensionPath: path.join(__dirname, '..'), globalStorageUri: { fsPath: tmp },
  secrets: { get: async () => 'sk-test-key', store: async () => {}, delete: async () => {} },
  globalState: { get: (key, def) => (state.has(key) ? state.get(key) : def), update: async (key, v) => { state.set(key, v); } },
};
const base = { type: 'send', text: 'go', model: 'claude-sonnet-5-5', effort: 'high', mode: 'default', advisor: false, autoReads: false, cwd: tmp, extraDirs: '', longCache: true };
const arg = (i, flag) => { const a = spawns[i].args; const k = a.indexOf(flag); return k < 0 ? undefined : a[k + 1]; };
const tick = () => new Promise((r) => setTimeout(r, 30));
// the bridge's port and token, from the MCP config the panel writes for a run
const bridge = () => {
  const f = fs.readdirSync(tmp).find((x) => /^mcp-.*\.json$/.test(x));
  const env = JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8')).mcpServers.apichat.env;
  return { port: Number(env.API_CHAT_PORT), token: env.API_CHAT_TOKEN };
};
const ask = (body, token) => new Promise((resolve, reject) => {
  const { port, token: t } = bridge();
  const s = JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path: '/ask', method: 'POST',
    headers: { 'content-type': 'application/json', 'x-token': token === undefined ? t : token, 'content-length': Buffer.byteLength(s) } }, (res) => {
    let d = ''; res.on('data', (x) => (d += x)); res.on('end', () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }));
  });
  req.on('error', reject); req.end(s);
});
const bash = (command) => ({ tool_name: 'Bash', input: { command }, tool_use_id: 't' + Math.random() });
const lastAsk = () => posts.filter((m) => m.type === 'ask').pop();
const asks = () => posts.filter((m) => m.type === 'ask').length;

(async () => {
  ext.activate(ctx);
  commands['apiChat.open']();
  await onMessage({ type: 'ready' });
  assert.deepStrictEqual(posts.filter((m) => m.type === 'allowAll').pop(), { type: 'allowAll', on: false }, 'off by default');

  // 1. off: the chosen mode is used, the budget and the Workflow block are passed
  await onMessage({ ...base, budget: '1' });
  assert.strictEqual(arg(0, '--permission-mode'), 'default');
  assert.strictEqual(arg(0, '--max-budget-usd'), '1');
  assert.strictEqual(arg(0, '--disallowedTools'), 'Workflow');

  // a chain asks once, and Always on it saves one prefix per part
  let pending = ask(bash('git status && npm test'));
  await tick();
  const a1 = lastAsk();
  assert.strictEqual(a1.prefix, 'git status + npm test');
  await onMessage({ type: 'answer', id: a1.id, decision: 'prefix' });
  assert.strictEqual((await pending).body.behavior, 'allow');
  assert.deepStrictEqual(state.get('apiChat.allows')[Object.keys(state.get('apiChat.allows'))[0]].prefixes, ['git status', 'npm test']);
  // later chains made only of saved parts pass without a card; one unsaved part asks
  let n = asks();
  assert.strictEqual((await ask(bash('npm test; git status --short'))).body.behavior, 'allow');
  assert.strictEqual(asks(), n, 'no card for a covered chain');
  pending = ask(bash('git status; rm -rf x'));
  await tick();
  assert.strictEqual(asks(), n + 1, 'a chain with an unsaved part asks');
  assert.strictEqual(lastAsk().prefix, 'git status + rm -rf');

  // 2. ticking Allow everything mid-run answers the waiting card and every later request
  await onMessage({ type: 'allowAll', cwd: tmp, on: true });
  assert.strictEqual((await pending).body.behavior, 'allow');
  assert.ok(posts.some((m) => m.type === 'answered' && m.why === 'Allow everything'), 'the card is taken down');
  n = asks();
  for (const req of [bash('python -c "import os"'), { tool_name: 'Write', input: { file_path: path.join(os.homedir(), 'x.txt'), content: 'x' } },
    { tool_name: 'Agent', input: { prompt: 'x' } }, { tool_name: 'mcp__x__y', input: {} }])
    assert.strictEqual((await ask(req)).body.behavior, 'allow', req.tool_name);
  assert.strictEqual(asks(), n, 'no cards while Allow everything is on');
  // the bridge still refuses a request without the token
  const bad = await ask(bash('git status'), 'wrong');
  assert.strictEqual(bad.status, 403);
  assert.strictEqual(bad.body.behavior, 'deny');
  spawns[0].proc.emit('close');

  // 3. the next run starts in bypassPermissions mode; budget and Workflow block still passed
  await onMessage({ ...base, budget: '1' });
  assert.strictEqual(arg(1, '--permission-mode'), 'bypassPermissions');
  assert.strictEqual(arg(1, '--max-budget-usd'), '1');
  assert.strictEqual(arg(1, '--disallowedTools'), 'Workflow');
  // unticking during that run says it takes effect next run
  posts.length = 0;
  await onMessage({ type: 'allowAll', cwd: tmp, on: false });
  assert.ok(posts.some((m) => m.type === 'sys' && /off from the next run/.test(m.text)));
  assert.deepStrictEqual(posts.find((m) => m.type === 'allowAll'), { type: 'allowAll', on: false });
  spawns[1].proc.emit('close');
  await onMessage({ ...base });
  assert.strictEqual(arg(2, '--permission-mode'), 'default');
  spawns[2].proc.emit('close');

  // 4. remembered per folder; Plan only stays plan; Ultracode lifts the Workflow block as before
  await onMessage({ type: 'allowAll', cwd: tmp, on: true });
  await onMessage({ type: 'getContext', cwd: path.join(tmp, 'other') });
  assert.deepStrictEqual(posts.filter((m) => m.type === 'allowAll').pop(), { type: 'allowAll', on: false }, 'another folder has its own switch');
  await onMessage({ type: 'getContext', cwd: tmp });
  assert.deepStrictEqual(posts.filter((m) => m.type === 'allowAll').pop(), { type: 'allowAll', on: true });
  await onMessage({ ...base, mode: 'plan', ultracode: true });
  assert.strictEqual(arg(3, '--permission-mode'), 'plan');
  assert.strictEqual(arg(3, '--disallowedTools'), undefined);
  spawns[3].proc.emit('close');

  // 5. the auto mode is passed through when Allow everything is off
  await onMessage({ type: 'allowAll', cwd: tmp, on: false });
  await onMessage({ ...base, mode: 'auto' });
  assert.strictEqual(arg(4, '--permission-mode'), 'auto');
  spawns[4].proc.emit('close');
  await onMessage({ ...base, mode: 'bypassPermissions' });
  assert.strictEqual(arg(5, '--permission-mode'), 'default', 'the mode menu cannot ask for bypass directly');
  spawns[5].proc.emit('close');

  onDispose();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('allow-all-panel.test.js ok');
})().catch((e) => { console.error(e); process.exit(1); });
