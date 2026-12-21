// node test/direct.test.js (or npm test). Request building, reply reading, the client wrapper and
// the two commands, with the SDK and the editor API replaced by stand-ins. No network, no key.
const assert = require('assert');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const d = require('../direct');

// request building: instructions, then material, then the question; a breakpoint closes each stable part
let p = d.buildParams({ model: 'claude-sonnet-5-5', texts: [{ name: 'a.md', text: 'alpha' }, { name: 'b "x".md', text: 'beta' }], question: ' why? ' });
assert.strictEqual(p.model, 'claude-sonnet-5-5');
assert.strictEqual(p.max_tokens, d.MAX_TOKENS);
assert.deepStrictEqual(p.system, [{ type: 'text', text: d.INSTRUCTIONS }], 'the short instructions carry no breakpoint of their own');
const c = p.messages[0].content;
assert.strictEqual(c.length, 3);
assert.strictEqual(c[0].cache_control, undefined, 'only the last piece of material carries the breakpoint');
assert.deepStrictEqual(c[1], { type: 'text', text: '<document name="b \'x\'.md">\nbeta\n</document>', cache_control: { type: 'ephemeral' } });
assert.deepStrictEqual(c[2], { type: 'text', text: 'why?' }, 'the question comes after the last breakpoint and is never cached');
assert.ok(!('stop_sequences' in p) && !('output_config' in p) && !('thinking' in p) && !('temperature' in p));
const same = d.buildParams({ model: 'claude-sonnet-5-5', texts: [{ name: 'a.md', text: 'alpha' }, { name: 'b "x".md', text: 'beta' }], question: 'something else' });
assert.strictEqual(JSON.stringify(same.system) + JSON.stringify(same.messages[0].content.slice(0, 2)), JSON.stringify(p.system) + JSON.stringify(c.slice(0, 2)),
  'a second question about the same material has a byte-identical prefix');

p = d.buildParams({ model: 'claude-opus-5-5', files: [{ id: 'file_1', title: 'r.pdf', kind: 'document' }, { id: 'file_2', title: 'p.png', kind: 'image' }],
  texts: [], question: 'q', stopSequences: ['END', ' ', ''], effort: 'low', longCache: true });
assert.deepStrictEqual(p.messages[0].content[0], { type: 'document', source: { type: 'file', file_id: 'file_1' }, title: 'r.pdf' });
assert.deepStrictEqual(p.messages[0].content[1], { type: 'image', source: { type: 'file', file_id: 'file_2' }, cache_control: { type: 'ephemeral', ttl: '1h' } });
assert.strictEqual(JSON.stringify(p).split('cache_control').length - 1, 1, 'one breakpoint in the whole request');
assert.deepStrictEqual(p.stop_sequences, ['END']);
assert.deepStrictEqual(p.output_config, { effort: 'low' });
assert.ok(!('output_config' in d.buildParams({ model: 'm', texts: [{ name: 'a', text: 'b' }], question: 'q', effort: 'turbo' })), 'unknown effort is dropped');
assert.throws(() => d.buildParams({ model: 'm', texts: [{ name: 'a', text: 'b' }], question: '  ' }), /No question/);
assert.throws(() => d.buildParams({ model: 'm', question: 'q' }), /Nothing to ask about/);

// now and batch forms
let now = d.nowRequest(p);
assert.ok(now.beta && now.params.fallbacks === 'default' && now.params.betas[0] === d.FALLBACK_BETA);
assert.ok(!('fallbacks' in p), 'the shared params are not changed');
now = d.nowRequest({ ...p, model: 'claude-haiku-5-5' });
assert.ok(!now.beta && !('fallbacks' in now.params), 'Haiku has no server-side fallback');
assert.deepStrictEqual(d.batchEntry('q1', p), { custom_id: 'q1', params: p });

// reading replies
assert.deepStrictEqual(d.readAnswer({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }), { text: 'a\n\nb', note: '', model: 'm' });
assert.ok(/declined this request \(cyber\): no/.test(d.readAnswer({ stop_reason: 'refusal', stop_details: { category: 'cyber', explanation: 'no' }, content: [] }).note));
assert.ok(/declined this request\.$/.test(d.readAnswer({ stop_reason: 'refusal', stop_details: null, content: [] }).note));
assert.ok(/cut off/.test(d.readAnswer({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'x' }] }).note));
assert.ok(/stop sequence "END"/.test(d.readAnswer({ stop_reason: 'stop_sequence', stop_sequence: 'END', content: [] }).note));
assert.strictEqual(d.usageLine({ input_tokens: 12, cache_read_input_tokens: 30000, cache_creation_input_tokens: 0, output_tokens: 900 }, true),
  'Tokens: 30.0k in (30.0k read from cache, 0 written to cache), 900 out · batch: half price');
assert.strictEqual(d.readBatchResult({ result: { type: 'succeeded', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { output_tokens: 1 } } } }).text, 'ok');
assert.ok(/failed: bad model/.test(d.readBatchResult({ result: { type: 'errored', error: { error: { message: 'bad model' } } } }).note));
assert.ok(/expired/.test(d.readBatchResult({ result: { type: 'expired' } }).note));
assert.ok(/cancelled/.test(d.readBatchResult({ result: { type: 'canceled' } }).note));
assert.ok(/No result/.test(d.readBatchResult({}).note));

// the client wrapper and the commands, against a stand-in SDK and editor
const calls = [];
class APIError extends Error {}
class AuthenticationError extends APIError {}
class NotFoundError extends APIError {}
class FakeAnthropic {
  constructor(opts) {
    calls.push(['new', opts.apiKey]);
    const reply = { model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'the answer' }], usage: { input_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 2000, output_tokens: 7 } };
    const stream = (name) => (params) => { calls.push([name, params]); return { finalMessage: async () => { if (FakeAnthropic.fail) throw new AuthenticationError('bad key');
      if (FakeAnthropic.gone && JSON.stringify(params).includes(FakeAnthropic.gone)) throw new NotFoundError('no such file'); return reply; } }; };
    this.messages = { stream: stream('stream'), batches: {
      create: async (body) => { calls.push(['batch.create', body]); return { id: 'batch_1', processing_status: 'in_progress' }; },
      retrieve: async (id) => { calls.push(['batch.retrieve', id]); if (id === 'batch_lost') throw new NotFoundError('no such batch'); return { id, processing_status: FakeAnthropic.ended ? 'ended' : 'in_progress' }; },
      results: async (id) => { calls.push(['batch.results', id]); return (async function* () { yield { custom_id: 'q1', result: { type: 'succeeded', message: reply } }; })(); },
    } };
    this.beta = { messages: { stream: stream('beta.stream') } };
    this.files = { upload: async (body) => { calls.push(['upload', Object.keys(body).sort().join(','), body.expires_in_seconds]); FakeAnthropic.uploads = (FakeAnthropic.uploads || 0) + 1; return { id: 'file_' + (8 + FakeAnthropic.uploads) }; } };
  }
}
Object.assign(FakeAnthropic, { APIError, AuthenticationError, NotFoundError });
const sdk = { default: FakeAnthropic, toFile: async (stream, name, opts) => { await new Promise((done, fail) => { stream.once('open', done); stream.once('error', fail); }); stream.destroy(); return { name, type: opts.type }; } };

const shown = [], notes = [], state = new Map(), commands = {};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apichat-direct-'));
const pdf = path.join(tmp, 'report.pdf'); fs.writeFileSync(pdf, '%PDF-1.4 stand-in');
let answers = [];
const vscode = {
  ProgressLocation: { Notification: 15 },
  commands: { registerCommand: (name, fn) => { commands[name] = fn; return {}; } },
  workspace: { getConfiguration: () => ({ get: (key, def) => (key === 'directStopSequences' ? ['###'] : def) }),
    openTextDocument: async (o) => { shown.push(o.content); return o; } },
  window: {
    activeTextEditor: { selection: {}, document: { fileName: 'C:/x/notes.md', getText: (sel) => (sel ? '' : 'whole file text') } },
    showInputBox: async () => answers.shift(), showQuickPick: async (items) => { const want = answers.shift(); return items.find((i) => i.id === want); },
    showOpenDialog: async () => [{ fsPath: pdf }], showTextDocument: async () => {},
    withProgress: async (o, fn) => fn(),
    showInformationMessage: (m) => notes.push(m), showWarningMessage: (m) => notes.push(m), showErrorMessage: (m) => notes.push('ERR ' + m),
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'vscode') return vscode;
  if (request === '@anthropic-ai/sdk') { if (Module.noSdk) throw new Error('Cannot find module'); return sdk; }
  return load.call(this, request, ...rest);
};
const ctx = { subscriptions: [], globalState: { get: (k, def) => (state.has(k) ? state.get(k) : def), update: async (k, v) => { state.set(k, v); } } };
let apiKey = 'sk-test';
const getKey = async () => apiKey;

// Another test in the same run may have loaded these modules against its own stand-in editor; load them fresh.
for (const id of Object.keys(require.cache)) if (/^direct(-client|-commands)?\.js$/.test(path.basename(id))) delete require.cache[id];

(async () => {
  require('../direct-commands').register(ctx, getKey);

  // now: the open document is the material; Sonnet goes through the beta endpoint with the fallback
  answers = ['What is this?', 'now'];
  await commands['apiChat.directAsk']();
  const run = calls.find((x) => x[0] === 'beta.stream');
  assert.ok(run, 'ran through the beta endpoint: ' + JSON.stringify(calls.map((x) => x[0])));
  assert.strictEqual(run[1].fallbacks, 'default');
  assert.deepStrictEqual(run[1].stop_sequences, ['###']);
  assert.ok(/<document name="notes\.md">\nwhole file text/.test(run[1].messages[0].content[0].text));
  assert.ok(/^# What is this\?\n\nthe answer\n\n---\nTokens: 2\.0k in \(0 read from cache, 2\.0k written to cache\), 7 out · claude-sonnet-5-5\n$/.test(shown[0]), JSON.stringify(shown[0]));

  // batch: a picked PDF is uploaded once with an expiry, the batch id is kept, and collecting opens the answer
  vscode.window.activeTextEditor = undefined; calls.length = 0; shown.length = 0;
  answers = ['Summarise', 'batch'];
  await commands['apiChat.directAsk']();
  assert.deepStrictEqual(calls.find((x) => x[0] === 'upload'), ['upload', 'expires_in_seconds,file', 7 * 86400]);
  const made = calls.find((x) => x[0] === 'batch.create')[1];
  assert.strictEqual(made.requests.length, 1);
  assert.ok(!('fallbacks' in made.requests[0].params) && !('betas' in made.requests[0].params), 'a batch entry carries no fallback');
  assert.deepStrictEqual(made.requests[0].params.messages[0].content[0], { type: 'document', source: { type: 'file', file_id: 'file_9' }, title: 'report.pdf', cache_control: { type: 'ephemeral' } });
  assert.strictEqual(state.get('apiChat.batches')[0].id, 'batch_1');
  calls.length = 0; answers = ['Again', 'batch'];
  await commands['apiChat.directAsk']();
  assert.ok(!calls.some((x) => x[0] === 'upload'), 'the unchanged file is not uploaded a second time');
  await commands['apiChat.directCollect']();
  assert.strictEqual(state.get('apiChat.batches').length, 2, 'batches still running are kept');
  assert.ok(/0 answers opened; 2 batches are still running/.test(notes[notes.length - 1]), notes[notes.length - 1]);
  FakeAnthropic.ended = true;
  await commands['apiChat.directCollect']();
  assert.strictEqual(state.get('apiChat.batches').length, 0);
  assert.ok(/the answer\n\n---\nTokens: .* · batch: half price/.test(shown[0]), shown[0]);

  // an old batch and one the API does not know leave the list; neither opens a tab
  shown.length = 0;
  await ctx.globalState.update('apiChat.batches', [{ id: 'batch_old', question: 'old', model: 'm', created: Date.now() - 30 * 86400000 }, { id: 'batch_lost', question: 'lost', model: 'm', created: Date.now() }]);
  await commands['apiChat.directCollect']();
  assert.strictEqual(state.get('apiChat.batches').length, 0);
  assert.strictEqual(shown.length, 0);
  assert.ok(/2 removed from the list/.test(notes[notes.length - 1]), notes[notes.length - 1]);

  // a stored file id the API no longer knows: the file is uploaded again and the question asked once more
  vscode.window.activeTextEditor = undefined; calls.length = 0; shown.length = 0;
  FakeAnthropic.gone = 'file_9'; answers = ['Third', 'now'];
  await commands['apiChat.directAsk']();
  assert.strictEqual(calls.filter((x) => x[0] === 'upload').length, 1, 'uploaded again after the 404');
  assert.strictEqual(calls.filter((x) => x[0] === 'beta.stream').length, 2);
  assert.ok(/the answer/.test(shown[0]));
  // another API key does not reuse the first key's upload
  calls.length = 0; apiKey = 'sk-other'; answers = ['Fourth', 'now'];
  await commands['apiChat.directAsk']();
  assert.strictEqual(calls.filter((x) => x[0] === 'upload').length, 1, 'a different key uploads its own copy');
  assert.ok(!JSON.stringify([...state.entries()]).includes('sk-'), 'no API key in stored state');

  // a file that is not text is refused before anything is sent
  const bin = path.join(tmp, 'archive.zip'); fs.writeFileSync(bin, Buffer.from([80, 75, 0, 0, 1]));
  vscode.window.showOpenDialog = async () => [{ fsPath: bin }]; calls.length = 0; answers = ['q', 'now'];
  await commands['apiChat.directAsk']();
  assert.ok(/archive\.zip is not a text file/.test(notes[notes.length - 1]) && calls.length === 0, notes[notes.length - 1]);

  // a rejected key is explained through the SDK's typed error; a missing SDK says how to install it
  vscode.window.activeTextEditor = { selection: {}, document: { fileName: 'n.md', getText: () => 'text' } };
  FakeAnthropic.fail = true; answers = ['q', 'now'];
  await commands['apiChat.directAsk']();
  assert.ok(/^ERR API Chat: The API key was rejected/.test(notes[notes.length - 1]), notes[notes.length - 1]);
  Module.noSdk = true; answers = ['q', 'now'];
  await commands['apiChat.directAsk']();
  assert.ok(/needs the @anthropic-ai\/sdk package/.test(notes[notes.length - 1]), notes[notes.length - 1]);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('direct.test.js ok');
})().catch((e) => { console.error(e); process.exit(1); });
