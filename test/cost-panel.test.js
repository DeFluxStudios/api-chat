// Drives extension.js end to end with the editor API and the CLI process replaced by stand-ins:
// opens a panel, sends, feeds stream-json lines, and checks what the panel is told. No CLI, no key,
// no network beyond the panel's own loopback listener.
const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apichat-test-'));
const commands = {}, posts = [], state = new Map();
let onMessage = null, onDispose = null;
const vscode = {
  ViewColumn: { Beside: 2 },
  commands: { registerCommand: (name, fn) => { commands[name] = fn; return { dispose() {} }; } },
  window: {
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
  spawns.push({ args, env: opts.env, proc });
  return proc;
};

const ext = require('../extension.js');
const ctx = {
  subscriptions: [], extensionPath: path.join(__dirname, '..'), globalStorageUri: { fsPath: tmp },
  secrets: { get: async () => 'sk-test-key', store: async () => {}, delete: async () => {} },
  globalState: { get: (key, def) => (state.has(key) ? state.get(key) : def), update: async (key, v) => { state.set(key, v); } },
};
const sysText = () => posts.filter((m) => m.type === 'sys' || m.type === 'done').map((m) => m.text).join('\n');
const lines = (proc, events) => proc.stdout.emit('data', Buffer.from(events.map((e) => JSON.stringify(e)).join('\n') + '\n'));
const usage = (read, write) => ({ input_tokens: 10, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 5,
  cache_creation: { ephemeral_1h_input_tokens: write, ephemeral_5m_input_tokens: 0 } });
const base = { type: 'send', effort: 'high', mode: 'default', advisor: true, advisorModel: 'claude-opus-5-5', autoReads: true, cwd: tmp, extraDirs: '', longCache: true };

(async () => {
  ext.activate(ctx);
  commands['apiChat.open']();
  assert.ok(onMessage, 'panel opened');

  // first run: 1-hour cache asked for, context size recorded, cache state sent to the panel
  await onMessage({ ...base, text: 'hello', model: 'claude-sonnet-5-5' });
  assert.strictEqual(spawns.length, 1);
  assert.strictEqual(spawns[0].env.CLAUDE_CODE_PROMPT_CACHE_TTL, '1h');
  assert.strictEqual(spawns[0].env.CLAUDE_CODE_SUBAGENT_MODEL, undefined);
  lines(spawns[0].proc, [
    { type: 'system', subtype: 'init', session_id: 's1' },
    { type: 'assistant', session_id: 's1', message: { content: [{ type: 'text', text: 'hi' }], usage: usage(0, 40000) } },
    { type: 'result', subtype: 'success', session_id: 's1', total_cost_usd: 0.16, result: 'hi', usage: usage(0, 40000) },
  ]);
  spawns[0].proc.emit('close');
  const g1 = posts.filter((m) => m.type === 'guard').pop();
  assert.ok(g1 && g1.cache && g1.cache.until > Date.now() + 50 * 60000, 'cache state: warm for about an hour');
  assert.deepStrictEqual(g1.notes, []);
  assert.ok(/Cache writes: 40\.0k for 1 hour/.test(sysText()), sysText());
  assert.ok(!/Nothing was read from the cache/.test(sysText()), 'a first run is not flagged');
  assert.ok(posts.some((m) => m.type === 'busy' && m.on === false), 'run ended cleanly');

  // changing the model in the open conversation warns before the send, and again in the log on send
  await onMessage({ type: 'prefs', prefs: { model: 'claude-opus-5-5' } });
  const g2 = posts.filter((m) => m.type === 'guard').pop();
  assert.ok(g2.notes.length === 1 && /Model changed/.test(g2.notes[0]) && /40\.0k tokens/.test(g2.notes[0]), JSON.stringify(g2.notes));
  posts.length = 0;
  await onMessage({ ...base, text: 'again', model: 'claude-opus-5-5' });
  assert.ok(spawns[1].args.includes('--resume') && spawns[1].args.includes('s1'));
  assert.ok(/Model changed/.test(sysText()), sysText());
  lines(spawns[1].proc, [
    { type: 'assistant', session_id: 's1', message: { content: [{ type: 'text', text: 'ok' }], usage: usage(0, 41000) } },
    { type: 'result', subtype: 'success', session_id: 's1', total_cost_usd: 0.33, result: 'ok', usage: usage(0, 41000) },
  ]);
  spawns[1].proc.emit('close');
  assert.ok(/Nothing was read from the cache/.test(sysText()), sysText());
  assert.ok(/Conversation: 2 runs · \$0\.49 · 0% of input read from cache/.test(sysText()), sysText());

  // a send after the cache has run out says what it costs; Long cache off sends no TTL
  const list = state.get('apiChat.conversations');
  list.find((c) => c.id === 's1').lastAt = Date.now() - 2 * 3600000;
  posts.length = 0;
  await onMessage({ ...base, text: 'later', model: 'claude-opus-5-5', longCache: false });
  assert.ok(/Cache expired/.test(sysText()), sysText());
  assert.strictEqual(spawns[2].env.CLAUDE_CODE_PROMPT_CACHE_TTL, undefined);
  spawns[2].proc.emit('close');

  onDispose();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('cost-panel.test.js ok');
})().catch((e) => { console.error(e); process.exit(1); });
