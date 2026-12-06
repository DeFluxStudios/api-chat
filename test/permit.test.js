// Run with: node test/permit.test.js
const assert = require('assert');
const path = require('path');
const { cliMode, folderKey, allowAllOn, setAllowAll, split, shellPrefixes, commandCovered } = require('../permit.js');

const ws = path.join(__dirname, 'ws');
const roots = [ws];
const covered = (cmd, prefixes) => commandCovered(cmd, prefixes, roots);
const prefixesOf = (cmd) => shellPrefixes(cmd, roots);

// --- Allow everything -------------------------------------------------------------------------
// it launches the CLI in bypassPermissions mode from every mode but Plan only
for (const m of ['default', 'acceptEdits', 'auto', 'nonsense', undefined]) assert.strictEqual(cliMode(m, true), 'bypassPermissions', String(m));
assert.strictEqual(cliMode('plan', true), 'plan');
// off, the chosen mode is used; auto is a mode the menu offers; anything else falls back to default
for (const m of ['default', 'acceptEdits', 'plan', 'auto']) assert.strictEqual(cliMode(m, false), m);
assert.strictEqual(cliMode('bypassPermissions', false), 'default');
assert.strictEqual(cliMode('dontAsk', false), 'default');
// remembered per folder, however the folder was typed; folders do not see each other's switch
let st = setAllowAll({}, ws, true);
assert.strictEqual(allowAllOn(st, path.join(ws, 'sub', '..')), true);
if (process.platform === 'win32') assert.strictEqual(allowAllOn(st, ws.toUpperCase()), true);
assert.strictEqual(allowAllOn(st, path.join(__dirname, 'other')), false);
assert.strictEqual(allowAllOn(st, ''), false);
assert.strictEqual(allowAllOn(undefined, ws), false);
const before = JSON.stringify(st);
const off = setAllowAll(st, ws, false);
assert.strictEqual(folderKey(ws) in off, false);
assert.strictEqual(JSON.stringify(st), before, 'setAllowAll leaves the store it was given alone');

// --- Splitting ---------------------------------------------------------------------------------
assert.deepStrictEqual(split('git status && npm test').map((p) => p.words), [['git', 'status'], ['npm', 'test']]);
assert.deepStrictEqual(split('a x || b y ; c z | d w').map((p) => p.words[0]), ['a', 'b', 'c', 'd']);
// separators inside quotes are text, and quotes come off the words
assert.deepStrictEqual(split('git commit -m "fix: a; b && c | d"').map((p) => p.words), [['git', 'commit', '-m', 'fix: a; b && c | d']]);
assert.deepStrictEqual(split("git log --grep 'x (y)'")[0].words, ['git', 'log', '--grep', 'x (y)']);
// Windows paths keep their backslashes
assert.deepStrictEqual(split('python tools\\x.py --json')[0].words, ['python', 'tools\\x.py', '--json']);
// redirects come off the words and are kept to check
assert.deepStrictEqual(split('npm test > out.txt 2>&1')[0], { words: ['npm', 'test'], redirects: ['out.txt'] });
assert.deepStrictEqual(split('npm test 2>/dev/null')[0], { words: ['npm', 'test'], redirects: ['/dev/null'] });
// anything that cannot be split with confidence is refused
for (const bad of ['echo $(rm -rf x)', 'echo `rm -rf x`', 'echo $HOME', 'git status &', '(git status)', '{ git status; }',
  'cat < a', 'diff <(ls) b', 'git status\nrm -rf x', 'echo "open', 'git status ;; npm test', '&& git status', 'git status |',
  'Get-ChildItem @args', 'echo "a\\"b"', 'rm a\\ b', 'cd .. && python tools/x.py', 'echo hi > "out.txt"', 'npm test >&x'])
  assert.strictEqual(split(bad), null, JSON.stringify(bad));
// a move to another folder is fine as the only or last part
assert.ok(split('cd sub'));
assert.ok(split('git status && cd sub'));

// --- Script launchers ----------------------------------------------------------------------------
assert.deepStrictEqual(prefixesOf('python tools/foo.py --json'), ['python tools/foo.py']);
assert.deepStrictEqual(prefixesOf('python -u tools/foo.py'), ['python -u tools/foo.py']);
assert.deepStrictEqual(prefixesOf('node scripts/build.mjs'), ['node scripts/build.mjs']);
assert.deepStrictEqual(prefixesOf('bash run.sh'), ['bash run.sh']);
assert.deepStrictEqual(prefixesOf('C:\\Python\\python.exe tools/foo.py'), ['C:\\Python\\python.exe tools/foo.py']);
// never a bare launcher, never inline code or a module, never a script outside the folder
for (const no of ['python', 'python -c "import os"', 'python -c print(1)', 'node -e "1"', 'node --eval x', 'python -m pip install x',
  'node -r ./evil.js app.js', 'python -i tools/foo.py', 'python ../outside.py', 'python ~/x.py', 'python C:/elsewhere/x.py', 'python tools/foo.txt',
  'bash -c "rm -rf x"', 'sh', 'bash', 'pwsh -File x.ps1', 'cmd /c del x', 'env python tools/foo.py', 'xargs rm', 'sudo rm -rf x',
  'eval x y', 'timeout 10 rm', '/usr/bin/python -c x', 'PYTHONPATH=x python tools/foo.py', 'FOO=1 git status'])
  assert.strictEqual(prefixesOf(no), null, no);
// a saved script prefix covers that script with any arguments, and nothing else
const py = ['python tools/foo.py'];
assert.strictEqual(covered('python tools/foo.py', py), true);
assert.strictEqual(covered('python tools/foo.py --write "a b"', py), true);
assert.strictEqual(covered('python tools/foo.py.bak', py), false);
assert.strictEqual(covered('python tools/other.py', py), false);
assert.strictEqual(covered('python -c "import os"', py), false);
assert.strictEqual(covered('python -u tools/foo.py', py), false);
// a bare launcher prefix that reached the store some other way covers nothing
assert.strictEqual(covered('python -c x', ['python -c']), false);
assert.strictEqual(covered('bash -c x', ['bash -c']), false);
// a launcher prefix only counts while its script is inside the working folders
const abs = 'python ' + path.join(ws, 'tools', 'foo.py');
assert.deepStrictEqual(shellPrefixes(abs, roots), [abs]);
assert.strictEqual(commandCovered(abs, [abs], roots), true);
assert.strictEqual(commandCovered(abs, [abs], [path.join(__dirname, 'elsewhere')]), false);
assert.strictEqual(commandCovered('python ../x.py', ['python ../x.py'], roots), false);

// --- Chains --------------------------------------------------------------------------------------
const saved = ['git status', 'npm test', 'git diff', 'python tools/foo.py'];
assert.strictEqual(covered('git status', saved), true);
assert.strictEqual(covered('git status --short && npm test', saved), true);
assert.strictEqual(covered('git diff | python tools/foo.py --stdin', saved), true);
assert.strictEqual(covered('npm test; git status', saved), true);
assert.strictEqual(covered('npm test > out.txt 2>&1', saved), true);
assert.strictEqual(covered('npm test 2>/dev/null || git status', saved), true);
// every part must match on its own
assert.strictEqual(covered('git status; rm -rf x', saved), false);
assert.strictEqual(covered('git status && rm -rf x', saved), false);
assert.strictEqual(covered('cat a | sh', [...saved, 'cat a']), false);
assert.strictEqual(covered('git diff | bash', saved), false);
assert.strictEqual(covered('git status | python -c "import os"', saved), false);
// redirects must stay inside the working folders
assert.strictEqual(covered('npm test > ../out.txt', saved), false);
assert.strictEqual(covered('npm test > C:/Windows/x.txt', saved), false);
assert.strictEqual(covered('npm test >> ~/.bashrc', saved), false);
// substitution and the rest still ask
for (const cmd of ['git status && echo $(rm -rf x)', 'git status `rm x`', 'git status & rm x', 'git status\nnpm test'])
  assert.strictEqual(covered(cmd, saved), false, JSON.stringify(cmd));
assert.strictEqual(covered('git status', []), false);
// the Always button on a chain offers one prefix per part
assert.deepStrictEqual(prefixesOf('git status && npm test && git status -s'), ['git status', 'npm test']);
assert.deepStrictEqual(prefixesOf('git log --oneline | python tools/foo.py'), ['git log', 'python tools/foo.py']);
assert.strictEqual(prefixesOf('git status | sh'), null);
assert.strictEqual(prefixesOf('git status > ../x'), null);
assert.strictEqual(prefixesOf('ls'), null);
// simple commands keep working as before
assert.deepStrictEqual(prefixesOf('git commit -m "x y"'), ['git commit']);
assert.strictEqual(covered('git commit -m "x; rm -rf y"', ['git commit']), true);

console.log('permit.test.js: ok');
