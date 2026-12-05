// Cost guard: the settings and notices that keep a conversation's prompt cache from being paid for
// twice. Kept free of the editor API so it can be tested with plain node (test/cost.test.js).

// Input price in USD per million tokens. A cache write costs 1.25x input for the 5-minute cache and
// 2x for the 1-hour cache. Only used for estimates shown in notices.
const INPUT_USD = { 'claude-fable-5-1': 10, 'claude-opus-5-5': 4, 'claude-sonnet-5-5': 2, 'claude-haiku-5-5': 0.1 };
const WRITE_X = { short: 1.25, long: 2 };
const TTL_MS = { short: 5 * 60000, long: 60 * 60000 };
const SUBAGENT_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
const n = (x) => Number(x) || 0;
const k = (x) => (x >= 1000 ? (x / 1000).toFixed(1) + 'k' : String(x));
const usd = (x) => '$' + (x < 0.1 ? x.toFixed(3) : x.toFixed(2));

// Environment for the CLI. An API key gets a 5-minute cache unless the main conversation asks for
// one hour; subagents keep five minutes (they are short, and the longer write costs more).
function costEnv({ longCache, subagentModel }) {
  const env = {};
  if (longCache) env.CLAUDE_CODE_PROMPT_CACHE_TTL = '1h';
  if (SUBAGENT_MODELS.has(subagentModel)) env.CLAUDE_CODE_SUBAGENT_MODEL = subagentModel;
  return env;
}
const ttlMs = (longCache) => (longCache ? TTL_MS.long : TTL_MS.short);

// Tokens one request carries: what the next send has to read again (from cache, or at full price).
const contextTokens = (usage) => { const u = usage || {}; return n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens); };

// Estimated cost of writing `tokens` to the cache again. null when the model's price is not known.
function rewriteUsd(tokens, model, longCache) {
  const p = INPUT_USD[model];
  return p === undefined ? null : (tokens / 1e6) * p * (longCache ? WRITE_X.long : WRITE_X.short);
}
const about = (tokens, model, longCache) => {
  const c = rewriteUsd(tokens, model, longCache);
  return `about ${k(tokens)} tokens` + (c === null ? '' : `, about ${usd(c)}`);
};

// What the panel shows above the prompt for the open conversation: when the cache runs out, and
// what the next send costs once it has. null when there is nothing to say yet.
function cacheState({ lastAt, tokens, model, longCache }) {
  if (!lastAt || !tokens) return null;
  return { until: lastAt + ttlMs(longCache),
    cold: `Cache expired: the next send writes the conversation to the cache again (${about(tokens, model, longCache)}).` };
}

// Settings changed since the conversation started that cost money or do not take effect.
// base and cur: { model, advisor, advisorModel, autoReads, context }. Keys missing from base are skipped.
function guardNotes(base, cur, tokens, longCache) {
  const out = [];
  if (!base) return out;
  const has = (key) => base[key] !== undefined && base[key] !== cur[key];
  if (has('model')) out.push(`Model changed (this conversation is on ${base.model}): each model has its own cache, so the next send re-reads the whole conversation at full price` + (tokens ? ` (${about(tokens, cur.model, longCache)})` : '') + '. Switch back, or press New.');
  const late = [];
  if (has('advisor') || (cur.advisor && has('advisorModel'))) late.push('Advisor');
  if (has('autoReads')) late.push('Auto-allow reads');
  if (has('context')) late.push('Context for this folder');
  if (late.length) out.push(`${late.join(', ')} changed: a resumed conversation keeps the system prompt it started with, so the change may not apply until a new conversation. Press New to use it now.`);
  return out;
}

// Extra detail for the run line: how the cache writes split, and a flag when a resumed run read nothing.
function cacheLine(result, resumed) {
  const u = (result && result.usage) || {};
  const cr = n(u.cache_read_input_tokens), cw = n(u.cache_creation_input_tokens);
  const c = u.cache_creation || {};
  const parts = [];
  const h = n(c.ephemeral_1h_input_tokens), m = n(c.ephemeral_5m_input_tokens);
  if (h || m) parts.push(`Cache writes: ${k(h)} for 1 hour, ${k(m)} for 5 minutes`);
  if (resumed && cr === 0 && cw > 0) parts.push('Nothing was read from the cache on this run: it had expired, or the model or tools changed');
  return parts.join(' · ');
}

// Running totals for the conversation, so two settings can be compared on the same job.
function addRun(totals, result) {
  const t = Object.assign({ runs: 0, cost: 0, read: 0, input: 0 }, totals);
  const u = (result && result.usage) || {};
  t.runs += 1; t.cost += n(result && result.total_cost_usd);
  t.read += n(u.cache_read_input_tokens); t.input += contextTokens(u);
  return t;
}
const totalsLine = (t) => `Conversation: ${t.runs} run${t.runs === 1 ? '' : 's'} · ${usd(t.cost)} · ${t.input ? Math.round((t.read / t.input) * 100) : 0}% of input read from cache`;

// A long conversation re-sends its whole history on every step. Say so once it passes the threshold.
function contextNudge(tokens, threshold) {
  if (!(threshold > 0) || tokens < threshold) return '';
  return `Context is ${k(tokens)} tokens, and every step sends it again. For a new task, press New: it starts from the folder context only.`;
}

module.exports = { costEnv, ttlMs, contextTokens, rewriteUsd, cacheState, guardNotes, cacheLine, addRun, totalsLine, contextNudge };
