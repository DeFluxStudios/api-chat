// Direct mode's two commands: ask one question about the open text or chosen files, now or as a
// half-price batch, and collect finished batches. See direct.js for what the mode is for.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const direct = require('./direct');
const api = require('./direct-client');

const BATCHES = 'apiChat.batches';   // [{ id, question, model, created }]
const UPLOADS = 'apiChat.uploads';   // { "<key hash>|<path>|<size>|<mtime>": { id, title, kind, expiresAt } }
const BATCH_KEEP_MS = 29 * 86400000; // the API keeps a batch's results for 29 days
const cfg = () => vscode.workspace.getConfiguration('apiChat');

// The material for the question: the selection, else the whole open document, else files the person picks.
async function gatherMaterial() {
  const ed = vscode.window.activeTextEditor;
  if (ed) {
    const selected = ed.document.getText(ed.selection);
    const name = path.basename(ed.document.fileName || 'untitled');
    if (selected.trim()) return { texts: [{ name: name + ' (selection)', text: selected }], paths: [] };
    if (ed.document.getText().trim()) return { texts: [{ name, text: ed.document.getText() }], paths: [] };
  }
  const picked = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Ask about these files' });
  if (!picked || !picked.length) return null;
  const texts = [], paths = [];
  for (const uri of picked) {
    if (api.mimeOf(uri.fsPath)) paths.push(uri.fsPath);       // PDFs and images go through the Files API
    else texts.push({ name: path.basename(uri.fsPath), text: api.readText(uri.fsPath) });
  }
  return { texts, paths };
}

// Upload each PDF or image once; a later question about the same unchanged file reuses its id.
// An id belongs to the API workspace of the key that uploaded it, so the key is part of the lookup
// (as a hash; the key itself is never stored). fresh = true uploads again whatever is on record.
async function uploadAll(ctx, sdk, client, paths, apiKey, fresh) {
  const known = Object.assign({}, ctx.globalState.get(UPLOADS, {}));
  const owner = crypto.createHash('sha256').update(String(apiKey)).digest('hex').slice(0, 12);
  const files = [];
  for (const p of paths) {
    const st = fs.statSync(p), key = `${owner}|${p}|${st.size}|${st.mtimeMs}`;
    let f = known[key];
    if (fresh || !f || f.expiresAt < Date.now() + 3600000) { f = await api.uploadFile(sdk, client, p); known[key] = f; }
    files.push(f);
  }
  for (const key of Object.keys(known)) if (known[key].expiresAt < Date.now()) delete known[key];
  await ctx.globalState.update(UPLOADS, known);
  return files;
}

async function show(title, body) {
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: `# ${title}\n\n${body}\n` });
  await vscode.window.showTextDocument(doc, { preview: false });
}
const report = (answer, usageText) => [answer.note ? `> ${answer.note}` : '', answer.text, usageText ? `---\n${usageText}` + (answer.model ? ` · ${answer.model}` : '') : '']
  .filter(Boolean).join('\n\n');

async function ask(ctx, getKey) {
  let material;
  try { material = await gatherMaterial(); } catch (e) { vscode.window.showErrorMessage('API Chat: ' + e.message); return; }
  if (!material) return;
  const question = await vscode.window.showInputBox({ prompt: 'Question about ' + [...material.texts.map((t) => t.name), ...material.paths.map((p) => path.basename(p))].join(', '), ignoreFocusOut: true });
  if (!question || !question.trim()) return;
  const mode = await vscode.window.showQuickPick([
    { label: 'Now', description: 'Answer in a new tab when it is ready', id: 'now' },
    { label: 'Batch', description: 'Half price; the answer arrives within 24 hours, usually within one', id: 'batch' },
  ], { placeHolder: 'When do you need the answer?' });
  if (!mode) return;
  const key = await getKey(ctx, false);
  if (!key) { vscode.window.showWarningMessage('No API key set.'); return; }
  let sdk;
  try { sdk = api.loadSdk(); } catch (e) { vscode.window.showErrorMessage(e.message); return; }
  const client = api.makeClient(sdk, key);
  const model = String(cfg().get('defaultModel', 'claude-sonnet-5-5'));
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: mode.id === 'now' ? 'API Chat: asking…' : 'API Chat: sending the batch…' }, async () => {
      const build = async (fresh) => direct.buildParams({ model, texts: material.texts, question,
        files: await uploadAll(ctx, sdk, client, material.paths, key, fresh),
        stopSequences: cfg().get('directStopSequences', []), effort: String(cfg().get('directEffort', '') || ''),
        longCache: cfg().get('directLongCache', false) === true });
      let params = await build(false);
      if (mode.id === 'now') {
        let message;
        try { message = await api.runNow(client, direct.nowRequest(params)); } catch (e) {
          // a file id on record that the API no longer knows: upload again and ask once more
          if (!material.paths.length || !api.isNotFound(sdk, e)) throw e;
          params = await build(true);
          message = await api.runNow(client, direct.nowRequest(params));
        }
        await show(question.trim().slice(0, 80), report(direct.readAnswer(message), direct.usageLine(message.usage, false)));
      } else {
        const batch = await api.createBatch(client, [direct.batchEntry('q1', params)]);
        const list = ctx.globalState.get(BATCHES, []).concat([{ id: batch.id, question: question.trim(), model, created: Date.now() }]);
        await ctx.globalState.update(BATCHES, list);
        vscode.window.showInformationMessage('Batch sent. Run "API Chat: Collect Batch Answers" later to fetch the answer.');
      }
    });
  } catch (e) { vscode.window.showErrorMessage('API Chat: ' + api.explain(sdk, e)); }
}

async function collect(ctx, getKey) {
  const waiting = ctx.globalState.get(BATCHES, []);
  if (!waiting.length) { vscode.window.showInformationMessage('No batches are waiting.'); return; }
  const key = await getKey(ctx, false);
  if (!key) { vscode.window.showWarningMessage('No API key set.'); return; }
  let sdk;
  try { sdk = api.loadSdk(); } catch (e) { vscode.window.showErrorMessage(e.message); return; }
  const client = api.makeClient(sdk, key);
  const still = [];
  let shown = 0, dropped = 0;
  for (const b of waiting) {
    // results are kept for 29 days; after that nothing can be fetched, so the entry goes
    if (Date.now() - b.created > BATCH_KEEP_MS) { dropped += 1; continue; }
    let results;
    try {
      const state = await api.getBatch(client, b.id);
      if (state.processing_status !== 'ended') { still.push(b); continue; }
      results = await api.batchResults(client, b.id); // all of them before any tab opens, so none is shown twice
    } catch (e) {
      if (api.isNotFound(sdk, e)) dropped += 1; else still.push(b);
      vscode.window.showErrorMessage(`API Chat: batch ${b.id}: ` + api.explain(sdk, e));
      continue;
    }
    for (const entry of results) {
      const r = direct.readBatchResult(entry);
      await show(b.question.slice(0, 80), report(r, r.usage ? direct.usageLine(r.usage, true) : ''));
      shown += 1;
    }
  }
  await ctx.globalState.update(BATCHES, still);
  vscode.window.showInformationMessage(`${shown} answer${shown === 1 ? '' : 's'} opened; ${still.length} batch${still.length === 1 ? ' is' : 'es are'} still running`
    + (dropped ? `; ${dropped} removed from the list (older than 29 days, or unknown to this key).` : '.'));
}

function register(ctx, getKey) {
  ctx.subscriptions.push(
    vscode.commands.registerCommand('apiChat.directAsk', () => ask(ctx, getKey)),
    vscode.commands.registerCommand('apiChat.directCollect', () => collect(ctx, getKey)),
  );
}

module.exports = { register, ask, collect };
