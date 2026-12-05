// Run with: node test/events.test.js
const assert = require('assert');
const { eventLevel, eventArgs, eventRows, denialRows, stderrRows } = require('../events.js');

// the setting: unknown values count as "problems"; only "off" drops the CLI flag
assert.strictEqual(eventLevel('all'), 'all');
assert.strictEqual(eventLevel(undefined), 'problems');
assert.strictEqual(eventLevel('loud'), 'problems');
assert.deepStrictEqual(eventArgs('off'), []);
assert.deepStrictEqual(eventArgs('problems'), ['--include-hook-events']);
assert.deepStrictEqual(eventArgs('all'), ['--include-hook-events']);

const hook = (o) => Object.assign({ type: 'system', subtype: 'hook_response', hook_id: 'h1', hook_name: 'Stop:check.py', hook_event: 'Stop', stdout: '', stderr: '', output: '' }, o);

// a quiet, successful hook is shown only at "all"
assert.deepStrictEqual(eventRows(hook({ outcome: 'success', exit_code: 0 }), 'problems'), []);
assert.deepStrictEqual(eventRows(hook({ outcome: 'success', exit_code: 0 }), 'all'), [{ type: 'evt', text: 'Hook Stop · Stop:check.py: ok' }]);
// a hook that blocks with exit code 2 shows its message
assert.deepStrictEqual(eventRows(hook({ outcome: 'blocking', exit_code: 2, stderr: 'Record the ruling first.\n' }), 'problems'),
  [{ type: 'warn', text: 'Hook Stop · Stop:check.py: blocked (exit 2)\nRecord the ruling first.' }]);
// a hook that blocks with exit code 0 and a JSON decision shows the reason, not the JSON
assert.deepStrictEqual(eventRows(hook({ outcome: 'success', exit_code: 0, stdout: '{"decision":"block","reason":"Run the check."}' }), 'problems'),
  [{ type: 'warn', text: 'Hook Stop · Stop:check.py: blocked\nRun the check.' }]);
assert.strictEqual(eventRows(hook({ hook_event: 'PreToolUse', hook_name: 'PreToolUse:Bash', outcome: 'success', stdout: '{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"No pushes."}}' }), 'problems')[0].text,
  'Hook PreToolUse · PreToolUse:Bash: blocked\nNo pushes.');
// ordinary JSON output is not a block
assert.deepStrictEqual(eventRows(hook({ outcome: 'success', stdout: '{"hookSpecificOutput":{"additionalContext":"x"}}' }), 'problems'), []);
// a hook that fails without blocking
assert.strictEqual(eventRows(hook({ outcome: 'non_blocking_error', exit_code: 1, stderr: 'Traceback' }), 'problems')[0].text,
  'Hook Stop · Stop:check.py: non blocking error (exit 1)\nTraceback');
// long output is cut
assert.ok(eventRows(hook({ outcome: 'blocking', exit_code: 2, stderr: 'x'.repeat(5000) }), 'problems')[0].text.length < 2100);
// start and progress events are never rows; "off" shows nothing
assert.deepStrictEqual(eventRows({ type: 'system', subtype: 'hook_started', hook_event: 'Stop' }, 'all'), []);
assert.deepStrictEqual(eventRows(hook({ outcome: 'blocking', exit_code: 2 }), 'off'), []);

// init: failed MCP servers always; the summary of what loaded only at "all"
const init = { type: 'system', subtype: 'init', model: 'claude-haiku-5-5', permissionMode: 'default', tools: ['Read', 'Bash'],
  mcp_servers: [{ name: 'apichat', status: 'connected' }, { name: 'other', status: 'failed' }], claude_code_version: '2.1.336' };
assert.deepStrictEqual(eventRows(init, 'problems'), [{ type: 'warn', text: 'MCP server other: failed' }]);
assert.deepStrictEqual(eventRows(init, 'all'), [
  { type: 'evt', text: 'Loaded: claude-haiku-5-5 · mode default · 2 tools · MCP: apichat, other · CLI 2.1.336' },
  { type: 'warn', text: 'MCP server other: failed' }]);

// compaction and API retries
assert.deepStrictEqual(eventRows({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 182400 } }, 'problems'),
  [{ type: 'warn', text: 'Conversation compacted (auto, 182.4k tokens before)' }]);
assert.deepStrictEqual(eventRows({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 3500, error_status: 529, error: 'overloaded' }, 'problems'),
  [{ type: 'warn', text: 'API retry 2/10 in 4s (529 overloaded)' }]);

// failed tool results and unknown system events only at "all"
const user = { type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: [{ type: 'text', text: 'File not found' }] }, { type: 'tool_result', content: 'fine' }] } };
assert.deepStrictEqual(eventRows(user, 'problems'), []);
assert.deepStrictEqual(eventRows(user, 'all'), [{ type: 'evt', text: 'Tool error: File not found' }]);
assert.deepStrictEqual(eventRows({ type: 'system', subtype: 'status' }, 'problems'), []);
assert.deepStrictEqual(eventRows({ type: 'system', subtype: 'status' }, 'all'), [{ type: 'evt', text: 'System event: status' }]);
// a hook cancelled as the run ends is not a problem (seen live: outcome cancelled, exit 1)
assert.deepStrictEqual(eventRows(hook({ hook_name: 'Stop', outcome: 'cancelled', exit_code: 1 }), 'problems'), []);
assert.deepStrictEqual(eventRows(hook({ hook_name: 'Stop', outcome: 'cancelled', exit_code: 1 }), 'all'), [{ type: 'evt', text: 'Hook Stop: cancelled' }]);
// events that are not ours, or not objects
assert.deepStrictEqual(eventRows({ type: 'assistant', message: { content: [] } }, 'all'), []);
assert.deepStrictEqual(eventRows(null, 'all'), []);

// denied tool calls from the final result, counted by tool
const result = { type: 'result', permission_denials: [{ tool_name: 'Bash' }, { tool_name: 'Workflow' }, { tool_name: 'Bash' }] };
assert.deepStrictEqual(denialRows(result, 'problems'), [{ type: 'warn', text: 'Denied in this run: Bash x2, Workflow' }]);
assert.deepStrictEqual(denialRows(result, 'off'), []);
assert.deepStrictEqual(denialRows({ type: 'result', permission_denials: [] }, 'all'), []);
assert.deepStrictEqual(denialRows(null, 'all'), []);

// stderr: the connector notice is not an error; anything else still is
const notice = '\u26a0 claude.ai connectors are disabled because ANTHROPIC_API_KEY or another auth source is set and takes precedence over your claude.ai login \u00b7 Unset it to load your organization\'s connectors\n';
assert.deepStrictEqual(stderrRows(notice, 'problems'), []);
assert.deepStrictEqual(stderrRows(notice, 'off'), []);
assert.strictEqual(stderrRows(notice, 'all')[0].type, 'evt');
assert.ok(stderrRows(notice, 'all')[0].text.startsWith('CLI notice: claude.ai connectors are disabled'));
assert.deepStrictEqual(stderrRows('Error: boom\n', 'problems'), [{ type: 'err', text: 'Error: boom\n' }]);
assert.deepStrictEqual(stderrRows(notice + 'Error: boom\n', 'problems'), [{ type: 'err', text: 'Error: boom' }]);

console.log('events.test.js: ok');
