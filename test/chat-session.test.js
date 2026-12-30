const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { ChatSession, readChatPrompt } = require('../lib/chat-session');

const FAKE_CLAUDE = path.join(__dirname, 'helpers', 'fake-claude.js');

let tmpDir;
let session;

function makeSession(chat = {}, extra = {}) {
  const config = {
    agentDir: tmpDir,
    chat: { command: `${process.execPath} ${FAKE_CLAUDE}`, ...chat },
    ...extra,
  };
  session = new ChatSession(config);
  return session;
}

function launches() {
  try {
    return fs.readFileSync(path.join(tmpDir, 'fake', 'launches.jsonl'), 'utf-8')
      .split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch {
    return [];
  }
}

function argAfter(launch, flag) {
  const i = launch.args.indexOf(flag);
  return i === -1 ? null : launch.args[i + 1];
}

// Resolve with the first event matching `match`, from now on.
function nextEvent(s, match, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.removeListener('event', onEvent);
      reject(new Error('Timed out waiting for chat event'));
    }, timeoutMs);
    function onEvent(event) {
      if (!match(event)) return;
      clearTimeout(timer);
      s.removeListener('event', onEvent);
      resolve(event);
    }
    s.on('event', onEvent);
  });
}

const isType = (type) => (e) => e.type === type;
const isState = (state) => (e) => e.type === 'state' && e.state === state;

async function ask(s, text) {
  const reply = nextEvent(s, e => e.type === 'reply' || e.type === 'error');
  s.send(text);
  return reply;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-session-test-'));
  process.env.FAKE_CLAUDE_DIR = path.join(tmpDir, 'fake');
});

afterEach(() => {
  if (session) session.close();
  session = null;
  delete process.env.FAKE_CLAUDE_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('ChatSession', () => {
  it('streams a reply and records both sides of the turn', async () => {
    const s = makeSession();
    const seen = [];
    s.on('event', e => seen.push(e));

    const reply = await ask(s, 'hello');

    assert.equal(reply.text, 'echo: hello');
    assert.deepEqual(seen.map(e => e.type), ['user', 'state', 'delta', 'delta', 'reply', 'state']);
    assert.equal(seen.filter(e => e.type === 'delta').map(e => e.text).join(''), 'echo: hello');
    assert.equal(seen[1].state, 'busy');
    assert.equal(seen[5].state, 'idle');
    // Ids are what a reconnecting client resumes from, so they must only go up.
    const firstId = seen[0].id;
    assert.deepEqual(seen.map(e => e.id), [0, 1, 2, 3, 4, 5].map(n => firstId + n));

    assert.deepEqual(s.history().map(h => [h.role, h.text]), [
      ['human', 'hello'],
      ['agent', 'echo: hello'],
    ]);
  });

  it('starts claude as a streaming session with the chat prompt and settings', async () => {
    const s = makeSession({ model: 'sonnet', effort: 'low', allowedTools: ['Read', 'Grep'] });
    await ask(s, 'hello');

    const [launch] = launches();
    assert.ok(launch.args.includes('--print'));
    assert.equal(argAfter(launch, '--input-format'), 'stream-json');
    assert.equal(argAfter(launch, '--output-format'), 'stream-json');
    assert.ok(launch.args.includes('--include-partial-messages'));
    assert.equal(argAfter(launch, '--model'), 'sonnet');
    assert.equal(argAfter(launch, '--effort'), 'low');
    assert.equal(argAfter(launch, '--allowedTools'), 'Read');
    assert.match(argAfter(launch, '--append-system-prompt'), /live chat with your human/);
    assert.equal(argAfter(launch, '--session-id'), s.status().sessionId);
    assert.equal(argAfter(launch, '--resume'), null);
  });

  it('keeps one process across turns', async () => {
    const s = makeSession();
    await ask(s, 'one');
    await ask(s, 'two');
    const reply = await ask(s, 'three');

    assert.equal(reply.text, 'echo: three');
    assert.equal(launches().length, 1);
    assert.equal(s.state, 'idle');
  });

  it('resumes the saved session after the process is stopped', async () => {
    const s = makeSession();
    await ask(s, 'before');
    const sessionId = s.status().sessionId;

    s.stop();
    assert.equal(s.state, 'stopped');
    const reply = await ask(s, 'after');

    assert.equal(reply.text, 'echo: after');
    const [, second] = launches();
    assert.equal(argAfter(second, '--resume'), sessionId);
    assert.equal(s.status().sessionId, sessionId);
  });

  it('resumes the saved session from a new portal process', async () => {
    await ask(makeSession(), 'before');
    const sessionId = session.status().sessionId;
    session.close();

    const reply = await ask(makeSession(), 'after');

    assert.equal(reply.text, 'echo: after');
    assert.equal(argAfter(launches()[1], '--resume'), sessionId);
  });

  it('starts a fresh session, and still answers, when the saved one is gone', async () => {
    const stateFile = path.join(tmpDir, 'state', 'chat-session.json');
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ sessionId: 'no-such-session', startedAt: new Date().toISOString() }));

    const s = makeSession();
    const seen = [];
    s.on('event', e => seen.push(e));
    const reply = await ask(s, 'still there?');

    assert.equal(reply.text, 'echo: still there?');
    // The failed resume's own error must not reach the user.
    assert.equal(seen.filter(e => e.type === 'error').length, 0);
    const [first, second] = launches();
    assert.equal(argAfter(first, '--resume'), 'no-such-session');
    assert.equal(argAfter(second, '--session-id'), s.status().sessionId);
    assert.notEqual(s.status().sessionId, 'no-such-session');
  });

  it('starts a new session once the saved one is older than sessionMaxAgeHours', async () => {
    const s = makeSession({ sessionMaxAgeHours: 24 });
    await ask(s, 'yesterday');
    const oldId = s.status().sessionId;
    s.stop();

    const stateFile = path.join(tmpDir, 'state', 'chat-session.json');
    const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    fs.writeFileSync(stateFile, JSON.stringify({ sessionId: oldId, startedAt: twoDaysAgo }));

    await ask(s, 'today');

    assert.notEqual(s.status().sessionId, oldId);
    assert.equal(argAfter(launches()[1], '--resume'), null);
  });

  it('starts a new session after reset()', async () => {
    const s = makeSession();
    await ask(s, 'one');
    const oldId = s.status().sessionId;

    s.reset();
    assert.equal(s.status().sessionId, null);
    await ask(s, 'two');

    assert.notEqual(s.status().sessionId, oldId);
    assert.equal(argAfter(launches()[1], '--resume'), null);
  });

  it('stops an idle process and resumes it on the next message', async () => {
    const s = makeSession({ idleTimeoutMinutes: 0.002 }); // 120ms
    await ask(s, 'one');
    const sessionId = s.status().sessionId;

    await nextEvent(s, isState('stopped'));
    assert.equal(s.state, 'stopped');

    const reply = await ask(s, 'two');
    assert.equal(reply.text, 'echo: two');
    assert.equal(argAfter(launches()[1], '--resume'), sessionId);
  });

  it('does not stop a process for being idle while a reply is in flight', async () => {
    const s = makeSession({ idleTimeoutMinutes: 0.002 }); // 120ms, shorter than the slow reply
    await ask(s, 'one');
    const reply = await ask(s, 'slow reply');

    assert.equal(reply.type, 'reply');
    assert.equal(launches().length, 1);
  });

  it('reports a process that dies mid-turn and recovers on the next message', async () => {
    const s = makeSession();
    await ask(s, 'one');

    const failure = await ask(s, 'crash');
    assert.equal(failure.type, 'error');
    assert.match(failure.message, /exited with code 3/);
    assert.equal(s.state, 'stopped');

    const reply = await ask(s, 'two');
    assert.equal(reply.text, 'echo: two');
  });

  it('reports a turn the CLI ends with an error, and stays usable', async () => {
    const s = makeSession();
    const failure = await ask(s, 'fail please');

    assert.equal(failure.type, 'error');
    assert.equal(failure.message, 'model overloaded');
    assert.equal(s.state, 'idle');
    // A failed turn has no reply to record.
    assert.deepEqual(s.history().map(h => h.role), ['human']);

    assert.equal((await ask(s, 'again')).text, 'echo: again');
  });

  it('reports a missing claude binary instead of hanging', async () => {
    const s = makeSession({ command: '/nonexistent/claude-binary' });
    const failure = await ask(s, 'hello');

    assert.equal(failure.type, 'error');
    assert.match(failure.message, /ENOENT/);
    assert.equal(s.state, 'stopped');
  });

  it('includes text written before a tool call in the reply, and announces the tool', async () => {
    const s = makeSession();
    const tool = nextEvent(s, isType('tool'));
    const reply = await ask(s, 'tool time');

    assert.equal((await tool).name, 'Read');
    assert.equal(reply.text, 'Checking.\n\necho: tool time');
  });

  it('keeps subagent output out of the reply', async () => {
    const s = makeSession();
    const seen = [];
    s.on('event', e => seen.push(e));
    const reply = await ask(s, 'subagent run');

    assert.equal(reply.text, 'echo: subagent run');
    assert.ok(!seen.some(e => e.type === 'delta' && e.text.includes('subagent thinking')));
  });

  it('rejects an empty message and a message sent mid-reply', async () => {
    const s = makeSession();
    assert.throws(() => s.send('   '), /Text is required/);

    const reply = nextEvent(s, isType('reply'));
    s.send('slow one');
    assert.throws(() => s.send('impatient'), /already in progress/);
    await reply;

    assert.deepEqual(s.history().map(h => h.text), ['slow one', 'echo: slow one']);
  });

  it('replays buffered events after a given id', async () => {
    const s = makeSession();
    await ask(s, 'hello');

    const all = s.eventsAfter(0);
    assert.equal(all.length, 6);
    assert.equal(all[5].id, s.status().lastEventId);
    const tail = s.eventsAfter(all[2].id);
    assert.deepEqual(tail.map(e => e.id), all.slice(3).map(e => e.id));
  });

  it('writes state and transcript under dataDir', async () => {
    const s = makeSession({}, { dataDir: 'data' });
    await ask(s, 'hello');

    assert.ok(fs.existsSync(path.join(tmpDir, 'data', 'state', 'chat-session.json')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'data', 'logs', 'chat.jsonl')));
  });
});

describe('ChatSession event ids', () => {
  it('keep rising across a portal restart', async () => {
    await ask(makeSession(), 'before');
    const lastSeen = session.status().lastEventId;
    session.close();

    const restarted = makeSession();
    await ask(restarted, 'after');

    assert.equal(restarted.eventsAfter(lastSeen).length, 6);
  });
});

describe('readChatPrompt', () => {
  it('uses the framework default when agent.yaml sets none', () => {
    fs.writeFileSync(path.join(tmpDir, 'agent.yaml'), 'name: test-agent\n');
    assert.match(readChatPrompt({ agentDir: tmpDir }), /live chat with your human/);
  });

  it('uses the default when there is no agent.yaml', () => {
    assert.match(readChatPrompt({ agentDir: tmpDir }), /live chat with your human/);
  });

  it("prefers the agent's own chat-prompt", () => {
    fs.writeFileSync(path.join(tmpDir, 'agent.yaml'), 'name: test-agent\nchat-prompt: |\n  Answer in haiku.\n');
    assert.equal(readChatPrompt({ agentDir: tmpDir }), 'Answer in haiku.');
  });
});
