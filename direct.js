// Direct mode: one question about chosen text or files, sent straight to the Messages API instead
// of through the CLI. It exists for the request-level features the CLI does not expose: cache
// breakpoints placed by hand, stop sequences, the Files API and Message Batches (half price,
// results within 24 hours). No tools run in this mode, so nothing needs a permission card.
// This file only builds requests and reads replies; it never touches the network or the editor
// (test/direct.test.js). direct-client.js does the calls.

const MAX_TOKENS = 64000; // a cap, not a target; Now runs are streamed, so there is no timeout to fear
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
// Models that take the server-side fallback: a declined request is re-run on another model inside the same call.
const HAS_FALLBACK = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5']);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const INSTRUCTIONS = 'You answer one question about the material you are given. Work only from that material and say so '
  + 'when it does not hold the answer. Be direct: answer first, then the reasoning that supports it.';

// The request body. Order matters for the cache, which matches from the start: the fixed
// instructions first, then the material (the same for every question asked of it), then the
// question. One breakpoint closes the material, so a second question about the same material
// reads the instructions and the material from the cache. Material below the model's minimum
// cacheable size (roughly one to four thousand tokens) is simply not cached; that is not an error.
//   texts: [{ name, text }]   files: [{ id, title, kind: 'document' | 'image' }]   (from the Files API)
function buildParams({ model, texts = [], files = [], question, stopSequences = [], effort, longCache }) {
  const q = String(question || '').trim();
  if (!q) throw new Error('No question given.');
  if (!texts.length && !files.length) throw new Error('Nothing to ask about: select text, open a file, or choose files.');
  const mark = longCache ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };
  const material = [];
  for (const f of files) {
    material.push(f.kind === 'image'
      ? { type: 'image', source: { type: 'file', file_id: f.id } }
      : { type: 'document', source: { type: 'file', file_id: f.id }, title: f.title });
  }
  for (const t of texts) material.push({ type: 'text', text: `<document name="${String(t.name).replace(/"/g, "'")}">\n${t.text}\n</document>` });
  material[material.length - 1].cache_control = mark;
  const params = {
    model, max_tokens: MAX_TOKENS,
    system: [{ type: 'text', text: INSTRUCTIONS }],
    messages: [{ role: 'user', content: [...material, { type: 'text', text: q }] }],
  };
  const stops = stopSequences.map((s) => String(s)).filter((s) => s.trim() !== '');
  if (stops.length) params.stop_sequences = stops;
  if (EFFORTS.has(effort)) params.output_config = { effort };
  return params;
}

// A request to run now. Where the model supports it, a declined request falls back to another
// model inside the same call; that needs the beta endpoint.
function nowRequest(params) {
  if (!HAS_FALLBACK.has(params.model)) return { beta: false, params };
  return { beta: true, params: { ...params, betas: [FALLBACK_BETA], fallbacks: 'default' } };
}

// One entry of a batch. Batches take no fallback, so a declined request comes back as declined.
const batchEntry = (customId, params) => ({ custom_id: customId, params });

// The text of a reply and a note when it did not end normally. Check the note before trusting the text.
function readAnswer(message) {
  const text = (message.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
  let note = '';
  if (message.stop_reason === 'refusal') {
    const d = message.stop_details || {};
    note = 'The model declined this request' + (d.category ? ` (${d.category})` : '') + (d.explanation ? `: ${d.explanation}` : '.');
  } else if (message.stop_reason === 'max_tokens') note = 'The answer was cut off at the output limit.';
  else if (message.stop_reason === 'stop_sequence') note = `Stopped at the stop sequence ${JSON.stringify(message.stop_sequence)}.`;
  return { text, note, model: message.model };
}

// One line of token counts for the result document.
function usageLine(usage, batch) {
  const u = usage || {}, n = (x) => Number(x) || 0;
  const k = (x) => (x >= 1000 ? (x / 1000).toFixed(1) + 'k' : String(x));
  const read = n(u.cache_read_input_tokens), write = n(u.cache_creation_input_tokens), total = n(u.input_tokens) + read + write;
  return `Tokens: ${k(total)} in (${k(read)} read from cache, ${k(write)} written to cache), ${k(n(u.output_tokens))} out`
    + (batch ? ' · batch: half price' : '');
}

// The result of one batch entry as { text, note }.
function readBatchResult(entry) {
  const r = (entry && entry.result) || {};
  if (r.type === 'succeeded') return { ...readAnswer(r.message), usage: r.message.usage };
  if (r.type === 'errored') return { text: '', note: 'The request failed: ' + ((r.error && (r.error.message || (r.error.error && r.error.error.message))) || 'no detail given') + '.' };
  if (r.type === 'expired') return { text: '', note: 'The batch expired before this request ran. Send it again.' };
  if (r.type === 'canceled') return { text: '', note: 'The batch was cancelled before this request ran.' };
  return { text: '', note: 'No result for this request.' };
}

module.exports = { buildParams, nowRequest, batchEntry, readAnswer, readBatchResult, usageLine, MAX_TOKENS, INSTRUCTIONS, FALLBACK_BETA };
