// "Always allow" rules, kept per working folder so they outlive one conversation and a restart.
// Kept free of the editor API so it can be tested with plain node (test/allows.test.js).
const path = require('path');

// Tools that never get an "Always": one click would let any later conversation in the folder start
// subagents or workflows, or call an outside service, without asking.
const neverAlways = (name) => name === 'Agent' || name === 'Task' || name === 'Workflow' || String(name).startsWith('mcp__');

// One key per folder, however it was typed (case-insensitive on Windows).
const folderKey = (cwd) => {
  const p = path.resolve(String(cwd || ''));
  return process.platform === 'win32' ? p.toLowerCase() : p;
};

// store is { [folderKey]: { tools: [...], prefixes: [...] } }
function load(store, cwd) {
  const e = (store || {})[folderKey(cwd)] || {};
  return { tools: new Set((e.tools || []).filter((t) => !neverAlways(t))), prefixes: new Set(e.prefixes || []) };
}

// Returns a new store with the folder's rules replaced; a folder with no rules is dropped.
function save(store, cwd, tools, prefixes) {
  const next = Object.assign({}, store);
  const k = folderKey(cwd);
  if (tools.size || prefixes.size) next[k] = { tools: [...tools], prefixes: [...prefixes] };
  else delete next[k];
  return next;
}

// Returns a new store with one change applied to the folder's saved rules. Every change goes through
// here, read from the store and not from a panel's own copy, so a second panel open on the same
// folder cannot put back a rule that was removed in the first.
function change(store, cwd, edit) {
  const { tools, prefixes } = load(store, cwd);
  for (const t of edit.addTools || []) if (!neverAlways(t)) tools.add(t);
  for (const p of edit.addPrefixes || []) prefixes.add(p);
  for (const t of edit.removeTools || []) tools.delete(t);
  for (const p of edit.removePrefixes || []) prefixes.delete(p);
  return save(store, cwd, tools, prefixes);
}

module.exports = { neverAlways, folderKey, load, save, change };
