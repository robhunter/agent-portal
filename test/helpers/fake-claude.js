#!/usr/bin/env node
// fake-claude.js — Stands in for `claude --print --input-format stream-json`
// in chat tests. Speaks the same line protocol as the real CLI (2.1.x): an init
// line, stream events while a reply is written, an assistant message, a result.
//
// State lives in $FAKE_CLAUDE_DIR:
//   launches.jsonl   one line per start, with the argv it was given
//   sessions/<id>    a session this "CLI" knows; --resume of any other id fails
//                    the way the real one does (error result, exit 1, no init)
//
// A message's text picks the behaviour:
//   crash            exit 3 mid-turn without replying
//   tool ...         write some text, call a tool, then reply
//   subagent ...     emit subagent output before the reply
//   fail ...         end the turn with an error result
//   slow ...         wait 300ms before replying
//   anything else    reply "echo: <text>"

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const dir = process.env.FAKE_CLAUDE_DIR;
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
fs.appendFileSync(path.join(dir, 'launches.jsonl'), JSON.stringify({ pid: process.pid, args }) + '\n');

const resumeId = flag('--resume');
const sessionId = resumeId || flag('--session-id');
const sessionFile = path.join(dir, 'sessions', sessionId);

if (resumeId && !fs.existsSync(sessionFile)) {
  process.stdout.write(`No conversation found with session ID: ${resumeId}\n`);
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, session_id: resumeId });
  process.exit(1);
}
fs.writeFileSync(sessionFile, '');

out({ type: 'system', subtype: 'init', session_id: sessionId });

const delta = (text, parent = null) => out({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  parent_tool_use_id: parent,
});
const assistantText = (text, parent = null) => out({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'text', text }] },
  parent_tool_use_id: parent,
});

function reply(text) {
  const half = Math.ceil(text.length / 2);
  delta(text.slice(0, half));
  delta(text.slice(half));
  assistantText(text);
  out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sessionId });
}

function onMessage(text) {
  if (text === 'crash') process.exit(3);

  if (text.startsWith('fail')) {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'model overloaded', session_id: sessionId });
    return;
  }

  if (text.startsWith('tool')) {
    delta('Checking.');
    assistantText('Checking.');
    out({
      type: 'stream_event',
      event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} } },
      parent_tool_use_id: null,
    });
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] } });
  }

  if (text.startsWith('subagent')) {
    delta('subagent thinking aloud', 'toolu_parent');
    assistantText('subagent thinking aloud', 'toolu_parent');
  }

  if (text.startsWith('slow')) {
    setTimeout(() => reply(`echo: ${text}`), 300);
    return;
  }
  reply(`echo: ${text}`);
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  fs.appendFileSync(sessionFile, msg.message.content + '\n');
  onMessage(msg.message.content);
});
rl.on('close', () => process.exit(0));
