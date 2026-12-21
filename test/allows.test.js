// Run with: node test/allows.test.js
const assert = require('assert');
const path = require('path');
const { neverAlways, folderKey, load, save, change } = require('../allows.js');

for (const t of ['Agent', 'Task', 'Workflow', 'mcp__meshy__meshy_text_to_3d']) assert.strictEqual(neverAlways(t), true, t);
for (const t of ['Skill', 'TodoWrite', 'Bash']) assert.strictEqual(neverAlways(t), false, t);

// the same folder typed two ways is one key
const a = path.join(__dirname, 'x'), b = path.join(__dirname, 'y', '..', 'x');
assert.strictEqual(folderKey(a), folderKey(b));
if (process.platform === 'win32') assert.strictEqual(folderKey(a.toUpperCase()), folderKey(a.toLowerCase()));

// save then load round-trips, and folders do not see each other's rules
let store = save({}, a, new Set(['Skill']), new Set(['git status']));
store = save(store, path.join(__dirname, 'other'), new Set(), new Set(['npm test']));
assert.deepStrictEqual([...load(store, b).tools], ['Skill']);
assert.deepStrictEqual([...load(store, b).prefixes], ['git status']);
assert.deepStrictEqual([...load(store, path.join(__dirname, 'other')).prefixes], ['npm test']);
assert.deepStrictEqual([...load(store, path.join(__dirname, 'none')).tools], []);
assert.deepStrictEqual([...load(undefined, a).prefixes], []);

// a folder with nothing left is dropped, and save does not change the store it was given
const before = JSON.stringify(store);
const emptied = save(store, a, new Set(), new Set());
assert.strictEqual(folderKey(a) in emptied, false);
assert.strictEqual(JSON.stringify(store), before);

// a rule for a never-always tool that reached the store some other way is ignored on load
assert.deepStrictEqual([...load({ [folderKey(a)]: { tools: ['Workflow', 'Skill'] } }, a).tools], ['Skill']);

// change applies one edit to what is saved and leaves the store it was given alone
let s2 = change({}, a, { addTools: ['Skill', 'Workflow'], addPrefixes: ['git status'] });
assert.deepStrictEqual([...load(s2, a).tools], ['Skill']);
assert.deepStrictEqual([...load(s2, a).prefixes], ['git status']);
const s2before = JSON.stringify(s2);
assert.strictEqual(folderKey(a) in change(s2, a, { removeTools: ['Skill'], removePrefixes: ['git status'] }), false);
assert.strictEqual(JSON.stringify(s2), s2before);
// two panels on one folder: panel 1 removes a rule, then panel 2 (which still shows it) adds another.
// The removed rule stays removed, because panel 2's change starts from the store, not from its own list.
s2 = change(s2, a, { removePrefixes: ['git status'] });
s2 = change(s2, a, { addPrefixes: ['npm test'] });
assert.deepStrictEqual([...load(s2, a).prefixes], ['npm test']);

console.log('allows.test.js: ok');
