// Panel rows for the stream-json events that are not assistant text: what loaded, hook results,
// compaction, API retries, tool errors and the run's denied tool calls. Kept free of the editor API
// so it can be tested with plain node (test/events.test.js).
//
// A row is { type, text }: type "warn" for something the person should see (a hook that blocked or
// failed, a failed MCP server, a retry, a denial), "evt" for the rest.

const LEVELS = new Set(['off', 'problems', 'all']);
// the apiChat.showEvents setting: anything unknown counts as "problems"
const eventLevel = (v) => (LEVELS.has(v) ? v : 'problems');
// hooks other than SessionStart are only in the stream when the CLI is asked for them
const eventArgs = (level) => (eventLevel(level) === 'off' ? [] : ['--include-hook-events']);

const clip = (t, n) => { const s = String(t === undefined || t === null ? '' : t).trim(); return s.length > n ? s.slice(0, n) + ' ...' : s; };
const k = (x) => (x >= 1000 ? (x / 1000).toFixed(1) + 'k' : String(x));
const BAD_MCP = new Set(['failed', 'needs-auth']);

// A hook can block with exit code 2, or with exit code 0 and a JSON decision on stdout.
function hookDecision(stdout) {
  let j; try { j = JSON.parse(String(stdout || '').trim()); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  const h = j.hookSpecificOutput || {};
  if (j.decision !== 'block' && j.continue !== false && h.permissionDecision !== 'deny') return null;
  return String(j.reason || j.stopReason || h.permissionDecisionReason || '');
}

function hookRows(ev, all) {
  const decision = hookDecision(ev.stdout);
  // a hook the CLI stopped itself (the run was ending) did not fail and did not block
  if (decision === null && ev.outcome === 'cancelled') return all ? [{ type: 'evt', text: `Hook ${ev.hook_event || ''}: cancelled` }] : [];
  const failed = (ev.outcome && ev.outcome !== 'success') || (typeof ev.exit_code === 'number' && ev.exit_code !== 0);
  if (decision === null && !failed && !all) return [];
  const blocked = decision !== null || ev.outcome === 'blocking';
  const what = blocked ? 'blocked' : failed ? String(ev.outcome || 'failed').replace(/_/g, ' ') : 'ok';
  const exit = failed && typeof ev.exit_code === 'number' ? ` (exit ${ev.exit_code})` : '';
  const name = ev.hook_name && ev.hook_name !== ev.hook_event ? ' · ' + clip(ev.hook_name, 120) : '';
  const out = clip(decision || ev.stderr || ev.output || ev.stdout, blocked || failed ? 2000 : 600);
  return [{ type: blocked || failed ? 'warn' : 'evt', text: `Hook ${ev.hook_event || ''}${name}: ${what}${exit}` + (out ? '\n' + out : '') }];
}

function initRows(ev, all) {
  const servers = Array.isArray(ev.mcp_servers) ? ev.mcp_servers : [];
  const rows = servers.filter((s) => BAD_MCP.has(s.status)).map((s) => ({ type: 'warn', text: `MCP server ${s.name}: ${s.status}` }));
  if (all) {
    const parts = [ev.model, ev.permissionMode && 'mode ' + ev.permissionMode, Array.isArray(ev.tools) && ev.tools.length + ' tools',
      servers.length && 'MCP: ' + servers.map((s) => s.name).join(', '), ev.claude_code_version && 'CLI ' + ev.claude_code_version];
    rows.unshift({ type: 'evt', text: 'Loaded: ' + parts.filter(Boolean).join(' · ') });
  }
  return rows;
}

// text of the failed tool results in a user event
function toolErrors(ev) {
  const c = ev.message && ev.message.content;
  if (!Array.isArray(c)) return [];
  return c.filter((p) => p && p.type === 'tool_result' && p.is_error).map((p) => {
    const t = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? p.content.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : '';
    return { type: 'evt', text: 'Tool error: ' + clip(t, 300) };
  });
}

// Rows for one parsed stream event. Assistant and result events are handled by the caller.
function eventRows(ev, level) {
  const lv = eventLevel(level);
  if (lv === 'off' || !ev || typeof ev !== 'object') return [];
  const all = lv === 'all';
  if (ev.type === 'user') return all ? toolErrors(ev) : [];
  if (ev.type !== 'system') return [];
  switch (ev.subtype) {
    case 'init': return initRows(ev, all);
    case 'hook_response': return hookRows(ev, all);
    case 'hook_started': case 'hook_progress': return [];
    case 'compact_boundary': {
      const m = ev.compact_metadata || ev.compactMetadata || {};
      const pre = Number(m.pre_tokens || m.preTokens) || 0;
      const detail = [m.trigger, pre ? k(pre) + ' tokens before' : ''].filter(Boolean).join(', ');
      return [{ type: 'warn', text: 'Conversation compacted' + (detail ? ` (${detail})` : '') }];
    }
    case 'api_retry': {
      const wait = Number(ev.retry_delay_ms) > 0 ? ` in ${Math.ceil(ev.retry_delay_ms / 1000)}s` : '';
      const why = [ev.error_status, ev.error].filter(Boolean).join(' ');
      return [{ type: 'warn', text: `API retry ${ev.attempt || '?'}/${ev.max_retries || '?'}${wait}` + (why ? ` (${clip(why, 120)})` : '') }];
    }
    default: return all && ev.subtype ? [{ type: 'evt', text: 'System event: ' + clip(ev.subtype, 60) }] : [];
  }
}

// One row naming the tool calls the run was refused, from the final result event. These include
// refusals the panel never showed a card for (a settings rule, a hook, --disallowedTools).
function denialRows(result, level) {
  const list = result && Array.isArray(result.permission_denials) ? result.permission_denials : [];
  if (eventLevel(level) === 'off' || !list.length) return [];
  const count = new Map();
  for (const d of list) { const n = String((d && d.tool_name) || 'unknown'); count.set(n, (count.get(n) || 0) + 1); }
  return [{ type: 'warn', text: 'Denied in this run: ' + [...count].map(([n, c]) => (c > 1 ? `${n} x${c}` : n)).join(', ') }];
}

// Rows for a chunk of the CLI's stderr. The CLI says on every run with an API key that claude.ai
// connectors are off; in this panel that is always so and nothing is wrong, so it is shown only at "all".
const NOTICE = /^.*claude\.ai connectors are disabled because .*$/gm;
function stderrRows(text, level) {
  const s = String(text || '');
  const notices = s.match(NOTICE);
  if (!notices) return [{ type: 'err', text: s }];
  const rows = eventLevel(level) === 'all' ? notices.map((n) => ({ type: 'evt', text: 'CLI notice: ' + clip(n.replace(/^[^A-Za-z]+/, ''), 300) })) : [];
  const rest = s.replace(NOTICE, '').trim();
  if (rest) rows.push({ type: 'err', text: rest });
  return rows;
}

module.exports = { eventLevel, eventArgs, eventRows, denialRows, stderrRows };
