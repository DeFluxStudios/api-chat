// Fewer permission cards without letting through what the person would not approve.
// - "Allow everything": a per-folder switch. The CLI runs in bypassPermissions mode and the
//   bridge answers every request "allow" (PreToolUse hooks and --disallowedTools still apply).
// - Shell prefix rules: a saved prefix covers a chained command only when every part of the
//   chain matches a saved prefix on its own; script launchers get a script-level prefix.
// Kept free of the editor API so it can be tested with plain node (test/permit.test.js).
const path = require('path');

// Permission modes offered in the panel. "auto" lets the CLI's own safety check decide each step.
const MODES = new Set(['default', 'acceptEdits', 'plan', 'auto']);

// The --permission-mode to launch with. Allow everything wins over every mode except Plan only,
// which is a choice not to change anything (the bridge still allows whatever plan mode asks).
function cliMode(mode, allowAll) {
  const m = MODES.has(mode) ? mode : 'default';
  return allowAll && m !== 'plan' ? 'bypassPermissions' : m;
}

// One key per folder, however it was typed (case-insensitive on Windows).
const folderKey = (cwd) => {
  const p = path.resolve(String(cwd || ''));
  return process.platform === 'win32' ? p.toLowerCase() : p;
};
// store is { [folderKey]: true } for the folders where Allow everything is on
const allowAllOn = (store, cwd) => !!cwd && (store || {})[folderKey(cwd)] === true;
function setAllowAll(store, cwd, on) {
  const next = Object.assign({}, store);
  if (on) next[folderKey(cwd)] = true; else delete next[folderKey(cwd)];
  return next;
}

// true when p resolves inside one of roots (case-insensitive on Windows, no ".." escapes)
function insideRoots(p, roots) {
  const norm = (x) => { const r = path.resolve(x); return process.platform === 'win32' ? r.toLowerCase() : r; };
  const t = norm(p);
  return roots.some((r) => { const b = norm(r); return t === b || t.startsWith(b.endsWith(path.sep) ? b : b + path.sep); });
}

// Words that run whatever follows them. Never saved as the start of a prefix on their own.
const LAUNCHERS = new Set(['bash', 'sh', 'zsh', 'cmd', 'powershell', 'pwsh', 'node',
  'python', 'python3', 'py', 'perl', 'ruby', 'iex', 'invoke-expression', 'invoke-command', 'icm', 'env', 'xargs',
  'sudo', 'doas', 'runas', 'start', 'start-process', 'wsl', 'git-bash', 'eval', 'exec', 'source', '.', 'command', 'builtin', 'nohup',
  'nice', 'timeout', 'time', 'watch', 'call']);
// Launchers that may get a script-level prefix ("python tools/x.py"): the script file must be inside
// the working folders, carry one of these extensions, and only these harmless flags may come first.
// Anything else before the script (-c, -e, -m, -r, -i, --eval, ...) means no prefix.
const PY = { ext: ['.py'], flags: ['-u', '-B', '-O', '-OO', '-I', '-E', '-s', '-S'] };
const SCRIPT_LAUNCHERS = {
  python: PY, python3: PY, py: PY,
  node: { ext: ['.js', '.mjs', '.cjs'], flags: [] },
  bash: { ext: ['.sh'], flags: [] }, sh: { ext: ['.sh'], flags: [] }, zsh: { ext: ['.sh', '.zsh'], flags: [] },
  perl: { ext: ['.pl'], flags: [] }, ruby: { ext: ['.rb'], flags: [] },
};
// Commands that move the shell elsewhere: a chain that does this and then more is not split,
// because a relative script path after it would name a different file.
const MOVES = new Set(['cd', 'pushd', 'popd', 'chdir', 'set-location', 'sl', 'push-location', 'pop-location']);
// a command word by its program name: "C:\Python\python.exe" and "/usr/bin/python" are both "python"
const progName = (w) => path.posix.basename(String(w).replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
const isLauncher = (w) => LAUNCHERS.has(progName(w));
// FOO=1 cmd: a variable set for one command can change what it runs (PATH, PYTHONPATH, NODE_OPTIONS)
const isAssignment = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(String(w));
const NULL_TARGETS = new Set(['/dev/null', 'nul', 'nul:']);

// Splits one command line into its parts on && || ; and |, outside quotes. Returns
// [{ words, redirects }] or null whenever it cannot be split with confidence: more than one line,
// any $ or backtick (variables, substitution, PowerShell escapes), ( ) { } @ < outside quotes
// (subshells, blocks, splatting, input redirection, process substitution), a lone & (background
// or the PowerShell call operator), an unclosed quote, an empty part, or a backslash before
// anything but a path character.
function split(cmd) {
  if (typeof cmd !== 'string' || /[\r\n]/.test(cmd.trim()) || /[$`]/.test(cmd)) return null;
  const s = cmd.trim();
  const parts = [];
  let words = [], redirects = [], cur = '', has = false, quote = null;
  const endWord = () => { if (has) words.push(cur); cur = ''; has = false; };
  const endPart = () => { endWord(); if (!words.length) return false; parts.push({ words, redirects }); words = []; redirects = []; return true; };
  const pathChar = (c) => c !== undefined && /[A-Za-z0-9._\-/\\:]/.test(c);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && !pathChar(s[i + 1])) return null;
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (/\s/.test(c)) { endWord(); continue; }
    if (c === '\\') { if (!pathChar(s[i + 1])) return null; cur += c; has = true; continue; }
    if ('(){}@<'.includes(c)) return null;
    if (c === ';') { if (!endPart()) return null; continue; }
    if (c === '|') { if (s[i + 1] === '|') i++; if (!endPart()) return null; continue; }
    if (c === '&' && s[i + 1] === '&') { i++; if (!endPart()) return null; continue; }
    if (c === '>' || (c === '&' && s[i + 1] === '>')) {
      // output redirection: [1|2|&]>[>] target, or 2>&1 / 1>&2
      if (c === '&') i++;
      else if (has && (cur === '1' || cur === '2')) { cur = ''; has = false; }
      endWord();
      if (s[i + 1] === '>') i++;
      if (s[i + 1] === '&') { if (!'12'.includes(s[i + 2] || '')) return null; i += 2; continue; }
      let j = i + 1;
      while (j < s.length && /[ \t]/.test(s[j])) j++;
      let t = '';
      while (j < s.length && !/[\s;|&<>"'()]/.test(s[j])) t += s[j++];
      if (!t) return null;
      redirects.push(t); i = j - 1; continue;
    }
    if (c === '&') return null;
    cur += c; has = true;
  }
  if (quote || !endPart()) return null;
  // a move to another folder may only be the last part
  for (let k = 0; k < parts.length - 1; k++) if (MOVES.has(parts[k].words[0].toLowerCase())) return null;
  return parts;
}

// A redirect target is fine when it discards output or names a file inside the working folders.
// A leading ~ is the home folder to the shell, so it never counts as inside. On macOS and Linux a
// Windows drive-letter (C:...) or UNC (\\server) path never counts either: path.resolve there would
// read it as a relative path inside the folder. On Windows path.resolve reads both correctly.
const windowsOnlyPath = (f) => process.platform !== 'win32' && /^[A-Za-z]:|^\\\\/.test(f);
const inFolder = (f, roots) => roots.length > 0 && !f.startsWith('~') && !windowsOnlyPath(f)
  && insideRoots(path.resolve(roots[0], f), roots);
const safeTarget = (t, roots) => NULL_TARGETS.has(t.toLowerCase()) || inFolder(t, roots);

// The prefix one part of a command may be saved as, or null. Two words for ordinary commands
// ("git status"); for a script launcher, the launcher, its harmless flags and the script file.
function partPrefix(words, roots) {
  if (words.length < 2 || isAssignment(words[0])) return null;
  let n = 2;
  if (isLauncher(words[0])) {
    const spec = SCRIPT_LAUNCHERS[progName(words[0])];
    if (!spec || !roots.length) return null;
    let i = 1;
    while (i < words.length && words[i].startsWith('-')) { if (!spec.flags.includes(words[i])) return null; i++; }
    const script = words[i];
    if (!script || !spec.ext.includes(path.extname(script).toLowerCase())) return null;
    if (!inFolder(script, roots)) return null;
    n = i + 1;
  }
  const p = words.slice(0, n);
  return p.some((x) => !x || /\s/.test(x)) ? null : p.join(' ');
}

// Does one part match a saved prefix? A launcher prefix must still name a script inside the
// working folders, read again now, and the part must start with exactly that prefix.
function partMatches(words, prefix, roots) {
  const p = String(prefix || '').split(' ');
  if (p.length < 2 || isAssignment(p[0]) || words.length < p.length || !p.every((x, i) => words[i] === x)) return false;
  if (!isLauncher(p[0])) return true;
  return partPrefix(words, roots) === prefix;
}

// The prefixes an "Always" on this command would save (one per part, without repeats), or null
// when any part has none or a redirect leaves the working folders.
function shellPrefixes(cmd, roots) {
  const parts = split(cmd); if (!parts) return null;
  const out = [];
  for (const { words, redirects } of parts) {
    if (!redirects.every((t) => safeTarget(t, roots))) return null;
    const p = partPrefix(words, roots); if (!p) return null;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

// Is the command covered by the saved prefixes? Every part must match one on its own.
function commandCovered(cmd, prefixes, roots) {
  const list = [...(prefixes || [])];
  const parts = split(cmd); if (!parts || !list.length) return false;
  return parts.every(({ words, redirects }) => redirects.every((t) => safeTarget(t, roots)) && list.some((p) => partMatches(words, p, roots)));
}

module.exports = { MODES, cliMode, folderKey, allowAllOn, setAllowAll, insideRoots, LAUNCHERS, isLauncher, split, partPrefix, shellPrefixes, commandCovered };
