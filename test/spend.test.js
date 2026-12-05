// Run with: node test/spend.test.js
const assert = require('assert');
const { budgetUsd, spendArgs, hitBudget } = require('../spend.js');

// the panel field wins when it holds a number; blank or bad input falls back to the setting
assert.strictEqual(budgetUsd('1.5', 2), 1.5);
assert.strictEqual(budgetUsd('', 2), 2);
assert.strictEqual(budgetUsd(undefined, 2), 2);
assert.strictEqual(budgetUsd('abc', 2), 2);
assert.strictEqual(budgetUsd('-1', 2), 2);
assert.strictEqual(budgetUsd('', undefined), 0);
// 0 in the field is an explicit "no cap" for this run
assert.strictEqual(budgetUsd('0', 2), 0);
// whole cents, and a tiny amount never becomes "no cap"
assert.strictEqual(budgetUsd('0.126', 2), 0.13);
assert.strictEqual(budgetUsd('0.001', 2), 0.01);

assert.deepStrictEqual(spendArgs({ budget: 2, ultracode: false }), ['--max-budget-usd', '2', '--disallowedTools', 'Workflow']);
assert.deepStrictEqual(spendArgs({ budget: 2, ultracode: true }), ['--max-budget-usd', '2']);
assert.deepStrictEqual(spendArgs({ budget: 0, ultracode: false }), ['--disallowedTools', 'Workflow']);
assert.deepStrictEqual(spendArgs({ budget: 0, ultracode: true }), []);

assert.strictEqual(hitBudget({ subtype: 'error_max_budget_usd' }), true);
assert.strictEqual(hitBudget({ subtype: 'success' }), false);
assert.strictEqual(hitBudget(null), false);

console.log('spend.test.js: ok');
