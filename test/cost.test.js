// node test/cost.test.js (or npm test). Plain asserts; no editor API needed.
const assert = require('assert');
const c = require('../cost');

// environment for the CLI
assert.deepStrictEqual(c.costEnv({ longCache: true, subagentModel: '' }), { CLAUDE_CODE_PROMPT_CACHE_TTL: '1h' });
assert.deepStrictEqual(c.costEnv({ longCache: false, subagentModel: '' }), {});
assert.deepStrictEqual(c.costEnv({ longCache: false, subagentModel: 'claude-haiku-5-5' }), { CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-5-5' });
assert.deepStrictEqual(c.costEnv({ longCache: false, subagentModel: 'rm -rf' }), {}, 'unknown model names never reach the environment');
assert.strictEqual(c.ttlMs(true), 3600000);
assert.strictEqual(c.ttlMs(false), 300000);

// context size and re-write estimate
assert.strictEqual(c.contextTokens({ input_tokens: 10, cache_read_input_tokens: 30000, cache_creation_input_tokens: 6000 }), 36010);
assert.strictEqual(c.contextTokens(undefined), 0);
assert.ok(Math.abs(c.rewriteUsd(36000, 'claude-sonnet-5-5', false) - 0.09) < 1e-9, '36k on Sonnet at 5 minutes is 9 cents');
assert.ok(Math.abs(c.rewriteUsd(36000, 'claude-sonnet-5-5', true) - 0.144) < 1e-9);
assert.strictEqual(c.rewriteUsd(1000, 'some-future-model', true), null);
assert.ok(Math.abs(c.rewriteUsd(100000, 'claude-haiku-5-5', false) - 0.0125) < 1e-9, 'Haiku up to 100k: $0.10 input');
assert.ok(Math.abs(c.rewriteUsd(200000, 'claude-haiku-5-5', false) - 0.125) < 1e-9, 'Haiku over 100k: $0.50 input');

// cache state shown above the prompt
assert.strictEqual(c.cacheState({ lastAt: 0, tokens: 5000, model: 'claude-sonnet-5-5', longCache: true }), null);
assert.strictEqual(c.cacheState({ lastAt: 1000, tokens: 0, model: 'claude-sonnet-5-5', longCache: true }), null);
const cs = c.cacheState({ lastAt: 1000, tokens: 36000, model: 'claude-sonnet-5-5', longCache: false });
assert.strictEqual(cs.until, 301000);
assert.ok(/36\.0k tokens, about \$0\.090/.test(cs.cold), cs.cold);
assert.ok(!/\$/.test(c.cacheState({ lastAt: 1, tokens: 900, model: 'x', longCache: true }).cold), 'no price for an unknown model');
const sw = c.cacheState({ lastAt: 1000, tokens: 36000, model: 'claude-sonnet-5-5', longCache: false, nextLong: true });
assert.strictEqual(sw.until, 301000, 'expiry follows the setting the cache was written with');
assert.ok(/about \$0\.14/.test(sw.cold), 'the price follows the setting of the next send: ' + sw.cold);

// guard rails
const base = { model: 'claude-sonnet-5-5', advisor: true, advisorModel: 'claude-opus-5-5', autoReads: true, context: 'a' };
assert.deepStrictEqual(c.guardNotes(base, { ...base }, 1000, true), []);
assert.deepStrictEqual(c.guardNotes(null, base, 1000, true), []);
let g = c.guardNotes(base, { ...base, model: 'claude-opus-5-5' }, 50000, true);
assert.strictEqual(g.length, 1);
assert.ok(/Model changed \(this conversation is on claude-sonnet-5-5\)/.test(g[0]) && /50\.0k tokens, about \$0\.40/.test(g[0]), g[0]);
g = c.guardNotes(base, { ...base, autoReads: false, context: 'b' }, 0, true);
assert.strictEqual(g.length, 1);
assert.ok(/^Auto-allow reads and Context for this folder changed/.test(g[0]) && /waits for a new conversation/.test(g[0]), g[0]);
g = c.guardNotes(base, { ...base, advisor: false, advisorModel: 'claude-sonnet-5-5' }, 0, true);
assert.ok(g.length === 1 && /^Advisor changed: this can re-write the cache/.test(g[0]), JSON.stringify(g));
assert.strictEqual(c.guardNotes(base, { ...base, advisorModel: 'claude-sonnet-5-5' }, 0, true).length, 1, 'advisor model counts while the advisor is on');
assert.deepStrictEqual(c.guardNotes({ ...base, advisor: false }, { ...base, advisor: false, advisorModel: 'claude-sonnet-5-5' }, 0, true), [], 'advisor model is ignored while the advisor is off');
assert.deepStrictEqual(c.guardNotes({ model: 'claude-sonnet-5-5' }, { ...base, context: 'zzz' }, 0, true), [], 'a conversation with only a model on record is checked for the model only');
assert.deepStrictEqual(c.guardNotes(base, { ...base, effort: 'low' }, 0, true), [], 'effort is not a guard rail: it keeps the cache on these models');

// run line
assert.strictEqual(c.cacheLine({ usage: { cache_read_input_tokens: 9, cache_creation_input_tokens: 5 } }, true, true), '');
assert.ok(/Nothing was read from the cache on this run: it had probably expired/.test(c.cacheLine({ usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 5000 } }, true, false)));
assert.strictEqual(c.cacheLine({ usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 5000 } }, false, false), '', 'a first run always writes');
const split = (h, m) => ({ usage: { cache_creation: { ephemeral_1h_input_tokens: h, ephemeral_5m_input_tokens: m }, cache_read_input_tokens: 1 } });
assert.strictEqual(c.cacheLine(split(51200, 0), true, true), '', 'writes went to the 1-hour cache as asked: nothing to say');
assert.strictEqual(c.cacheLine(split(51200, 900), true, true), '', 'some 5-minute writes beside 1-hour ones are normal (subagents)');
assert.ok(/^Long cache is on, but this run wrote 51\.2k tokens to the 5-minute cache and none to the 1-hour cache/.test(c.cacheLine(split(0, 51200), true, true)));
assert.strictEqual(c.cacheLine(split(0, 51200), true, false), '', 'Long cache off: 5-minute writes are expected');
assert.strictEqual(c.cacheLine(null, true, true), '');

// conversation totals
let t = c.addRun(undefined, { total_cost_usd: 0.5, usage: { input_tokens: 100, cache_read_input_tokens: 300, cache_creation_input_tokens: 600 } });
t = c.addRun(t, { total_cost_usd: 0.25, usage: { input_tokens: 0, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } });
assert.deepStrictEqual(t, { runs: 2, cost: 0.75, read: 1300, input: 2000 });
assert.strictEqual(c.totalsLine(t), 'Conversation: 2 runs · $0.75 · 65% of input read from cache');
assert.strictEqual(c.totalsLine(c.addRun(undefined, null)), 'Conversation: 1 run · $0.000 · 0% of input read from cache');

// context nudge
assert.strictEqual(c.contextNudge(99999, 100000), '');
assert.ok(/^Context is 130\.0k tokens/.test(c.contextNudge(130000, 100000)));
assert.strictEqual(c.contextNudge(130000, 0), '', '0 turns the nudge off');

console.log('cost.test.js ok');
