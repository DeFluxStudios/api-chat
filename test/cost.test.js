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

// cache state shown above the prompt
assert.strictEqual(c.cacheState({ lastAt: 0, tokens: 5000, model: 'claude-sonnet-5-5', longCache: true }), null);
assert.strictEqual(c.cacheState({ lastAt: 1000, tokens: 0, model: 'claude-sonnet-5-5', longCache: true }), null);
const cs = c.cacheState({ lastAt: 1000, tokens: 36000, model: 'claude-sonnet-5-5', longCache: false });
assert.strictEqual(cs.until, 301000);
assert.ok(/36\.0k tokens, about \$0\.090/.test(cs.cold), cs.cold);
assert.ok(!/\$/.test(c.cacheState({ lastAt: 1, tokens: 900, model: 'x', longCache: true }).cold), 'no price for an unknown model');

// guard rails
const base = { model: 'claude-sonnet-5-5', advisor: true, advisorModel: 'claude-opus-5-5', autoReads: true, context: 'a' };
assert.deepStrictEqual(c.guardNotes(base, { ...base }, 1000, true), []);
assert.deepStrictEqual(c.guardNotes(null, base, 1000, true), []);
let g = c.guardNotes(base, { ...base, model: 'claude-opus-5-5' }, 50000, true);
assert.strictEqual(g.length, 1);
assert.ok(/Model changed \(this conversation is on claude-sonnet-5-5\)/.test(g[0]) && /50\.0k tokens, about \$0\.40/.test(g[0]), g[0]);
g = c.guardNotes(base, { ...base, autoReads: false, context: 'b' }, 0, true);
assert.strictEqual(g.length, 1);
assert.ok(/^Auto-allow reads, Context for this folder changed/.test(g[0]), g[0]);
assert.strictEqual(c.guardNotes(base, { ...base, advisor: false, advisorModel: 'claude-sonnet-5-5' }, 0, true).length, 1);
assert.deepStrictEqual(c.guardNotes({ ...base, advisor: false }, { ...base, advisor: false, advisorModel: 'claude-sonnet-5-5' }, 0, true), [], 'advisor model is ignored while the advisor is off');
assert.deepStrictEqual(c.guardNotes({ model: 'claude-sonnet-5-5' }, { ...base, context: 'zzz' }, 0, true), [], 'a conversation with only a model on record is checked for the model only');
assert.deepStrictEqual(c.guardNotes(base, { ...base, effort: 'low' }, 0, true), [], 'effort is not a guard rail: it keeps the cache on these models');

// run line
assert.strictEqual(c.cacheLine({ usage: { cache_read_input_tokens: 9, cache_creation_input_tokens: 5 } }, true), '');
assert.ok(/Nothing was read from the cache/.test(c.cacheLine({ usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 5000 } }, true)));
assert.strictEqual(c.cacheLine({ usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 5000 } }, false), '', 'a first run always writes');
assert.strictEqual(c.cacheLine({ usage: { cache_creation: { ephemeral_1h_input_tokens: 51200, ephemeral_5m_input_tokens: 0 }, cache_read_input_tokens: 1 } }, true), 'Cache writes: 51.2k for 1 hour, 0 for 5 minutes');
assert.strictEqual(c.cacheLine(null, true), '');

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
