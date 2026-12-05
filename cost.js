// Cost guard: the settings and notices that keep a conversation's prompt cache from being paid for
// twice. Kept free of the editor API so it can be tested with plain node (test/cost.test.js).

// Input price in USD per million tokens, from the Anthropic pricing page on 2026-12-04. Only used
// for the estimates in notices, which all say "about". A cache write costs 1.25x input for the
// 5-minute cache and 2x for the 1-hour cache. Haiku 5.5 costs more for prompts over 100k tokens.
const INPUT_USD = { 'claude-fable-5-1': 10, 'claude-opus-5-5': 4, 'claude-sonnet-5-5': 2, 'claude-haiku-5-5': 0.1 };
const LARGE_PROMPT = { 'claude-haiku-5-5': { over: 100000, usd: 0.5 } };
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
// It leaves out the reply that request produced, so it reads a little low.
const contextTokens = (usage) => { const u = usage || {}; return n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens); };

// Estimated cost of writing `tokens` to the cache again. null when the model's price is not known.
function rewriteUsd(tokens, model, longCache) {
  let p = INPUT_USD[model];
  if (p === undefined) return null;
  const big = LARGE_PROMPT[model];
  if (big && tokens > big.over) p = big.usd;
  return (tokens / 1e6) * p * (longCache ? WRITE_X.long : WRITE_X.short);
}
const about = (tokens, model, longCache) => {
  const c = rewriteUsd(tokens, model, longCache);
  return `about ${k(tokens)} tokens` + (c === null ? '' : `, about ${usd(c)}`);
};

// What the panel shows above the prompt for the open conversation: when the cache runs out, and
// what the next send costs once it has. The cache lasts as long as the setting it was written with
// (longCache); the next write is priced with the setting the next send will use (nextLong).
// null when there is nothing to say yet.
function cacheState({ lastAt, tokens, model, longCache, nextLong }) {
  if (!lastAt || !tokens) return null;
  const priceLong = nextLong === undefined ? longCache : nextLong;
  return { until: lastAt + ttlMs(longCache),
    cold: `Cache expired: the next send writes the conversation to the cache again (${about(tokens, model, priceLong)}).` };
}

// Settings changed since the conversation started that cost money or do not take effect.
// base and cur: { model, advisor, advisorModel, autoReads, context }. Keys missing from base are skipped.
function guardNotes(base, cur, tokens, longCache) {
  const out = [];
  if (!base) return out;
  const has = (key) => base[key] !== undefined && base[key] !== cur[key];
  if (has('model')) out.push(`Model changed (this conversation is on ${base.model}): each model has its own cache, so the next send writes the whole conversation to the new model's cache` + (tokens ? ` (${about(tokens, cur.model, longCache)})` : '') + '. Switch back, or press New.');
  if (has('advisor') || (cur.advisor && has('advisorModel'))) out.push('Advisor changed: this can re-write the cache on the next send. Switch back, or press New.');
  const late = [];
  if (has('autoReads')) late.push('Auto-allow reads');
  if (has('context')) late.push('Context for this folder');
  if (late.length) out.push(`${late.join(' and ')} changed: a resumed conversation keeps the system prompt it started with, so the change waits for a new conversation. Press New to use it now.`);
  return out;
}

// Extra detail for the run line, only when something is off: a resumed run that read nothing from
// the cache, or Long cache on while the CLI wrote to the 5-minute cache only.
function cacheLine(result, resumed, longCache) {
  const u = (result && result.usage) || {};
  const cr = n(u.cache_read_input_tokens), cw = n(u.cache_creation_input_tokens);
  const c = u.cache_creation || {};
  const h = n(c.ephemeral_1h_input_tokens), m = n(c.ephemeral_5m_input_tokens);
  const parts = [];
  if (longCache && m > 0 && h === 0) parts.push(`Long cache is on, but this run wrote ${k(m)} tokens to the 5-minute cache and none to the 1-hour cache. The setting needs Claude Code 2.1.242 or later`);
  if (resumed && cr === 0 && cw > 0) parts.push('Nothing was read from the cache on this run: it had probably expired, or the model or tools changed');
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
