// Spend guard: the CLI arguments that bound what one run can cost. Kept free of the editor API so
// it can be tested with plain node (test/spend.test.js).

const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// The run's budget in USD: the panel's field when it holds a number, else the apiChat.maxBudgetUsd
// setting. 0 means no cap. Anything above 0 is kept to whole cents and never rounds down to "no cap".
function budgetUsd(field, setting) {
  const n = num(field) ?? num(setting) ?? 0;
  return n > 0 ? Math.max(0.01, Math.round(n * 100) / 100) : 0;
}

// --max-budget-usd ends the run once it has spent that much. The Workflow tool (multi-agent
// orchestration, the largest spender) is denied unless the Ultracode box is ticked, so the box is a
// real gate and not only a prompt prefix.
function spendArgs({ budget, ultracode }) {
  const args = [];
  if (budget > 0) args.push('--max-budget-usd', String(budget));
  if (!ultracode) args.push('--disallowedTools', 'Workflow');
  return args;
}

// True when the run reached its budget: the result says so, or the run cost at least the budget.
// The CLI can let the model wrap up after the cap and still report success (seen live: a 0.50 cap,
// 0.68 spent, subtype success), so the cost is checked too.
function hitBudget(result, budget) {
  if (!result) return false;
  if (/budget/i.test(String(result.subtype || ''))) return true;
  return budget > 0 && Number(result.total_cost_usd) >= budget;
}

// The line the panel shows when a run reached its budget.
const budgetLine = (result, budget) => `Reached the $${budget.toFixed(2)} budget for this run (spent $${(Number(result && result.total_cost_usd) || 0).toFixed(2)}). Raise the Budget field (or apiChat.maxBudgetUsd) and send again to continue.`;

module.exports = { budgetUsd, spendArgs, hitBudget, budgetLine };
