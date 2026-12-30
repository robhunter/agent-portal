const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createServer } = require('../lib/server');
const { chatEnabled } = require('../lib/routes/chat');

const FAKE_CLAUDE = path.join(__dirname, 'helpers', 'fake-claude.js');

let tmpDir, server, config, base;
const openStreams = [];

async function startServer(overrides = {}) {
  config = {
    name: 'Test',
    port: 0,
    agentDir: tmpDir,
    _serverStartTime: Date.now(),
    chat: { command: `${process.execPath} ${FAKE_CLAUDE}` },
    ...overrides,
  };
  const routes = {};
  require('../lib/routes/chat').register(routes, config);
  server = createServer(config, { routes, getHTML: () => '<html>test</html>' });
  await new Promise(resolve => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
}

function send(text) {
  return fetch(`${base}/api/chat/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
}

// Open the event stream and collect what arrives. `until(type)` resolves with
// the first chat event of that type; `hello` is the stream's opening snapshot.
async function openStream(query = '', headers = {}) {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/chat/stream${query}`, { signal: controller.signal, headers });
  const stream = { res, events: [], hello: null, waiters: [], close: () => controller.abort() };
  openStreams.push(stream);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop();
        for (const frame of frames) {
          const field = (name) => {
            const line = frame.split('\n').find(l => l.startsWith(name + ': '));
            return line ? line.slice(name.length + 2) : null;
          };
          const data = field('data');
          if (data === null) continue; // heartbeat comment
          const event = JSON.parse(data);
          if (field('event') === 'hello') {
            stream.hello = event;
          } else {
            assert.equal(Number(field('id')), event.id);
            stream.events.push(event);
          }
          stream.waiters = stream.waiters.filter(w => !w());
        }
      }
    } catch {} // aborted
  })();

  stream.until = (type, timeoutMs = 5000) => new Promise((resolve, reject) => {
    const check = () => {
      const found = type === 'hello' ? stream.hello : stream.events.find(e => e.type === type);
      if (found) { clearTimeout(timer); resolve(found); }
      return !!found;
    };
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), timeoutMs);
    if (!check()) stream.waiters.push(check);
  });
  return stream;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-routes-test-'));
  process.env.FAKE_CLAUDE_DIR = path.join(tmpDir, 'fake');
});

afterEach(async () => {
  for (const stream of openStreams.splice(0)) stream.close();
  if (config && config._chatSession) config._chatSession.close();
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  server = null;
  config = null;
  delete process.env.FAKE_CLAUDE_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('chat routes', () => {
  it('streams a sent message and its reply to a listening client', async () => {
    await startServer();
    const stream = await openStream();
    assert.equal(stream.res.headers.get('content-type'), 'text/event-stream');
    assert.equal((await stream.until('hello')).state, 'stopped');

    const res = await send('hello');
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { ok: true });

    const reply = await stream.until('reply');
    assert.equal(reply.text, 'echo: hello');
    assert.deepEqual(stream.events.map(e => e.type).slice(0, 5), ['user', 'state', 'delta', 'delta', 'reply']);
  });

  it('delivers the reply to every connected client', async () => {
    await startServer();
    const phone = await openStream();
    const laptop = await openStream();
    await Promise.all([phone.until('hello'), laptop.until('hello')]);

    await send('hello');

    assert.equal((await phone.until('reply')).text, 'echo: hello');
    assert.equal((await laptop.until('reply')).text, 'echo: hello');
  });

  it('replays what a client missed when it reconnects with ?after', async () => {
    await startServer();
    const first = await openStream();
    await first.until('hello');
    await send('hello');
    await first.until('delta');
    const lastSeen = first.events.find(e => e.type === 'delta').id;
    first.close();
    // The turn finishes with nobody listening.
    await new Promise(resolve => setTimeout(resolve, 100));

    const second = await openStream(`?after=${lastSeen}`);
    const reply = await second.until('reply');

    assert.equal(reply.text, 'echo: hello');
    assert.ok(second.events.every(e => e.id > lastSeen));
    assert.ok(!second.events.some(e => e.type === 'user'));
  });

  it('honours Last-Event-ID, which EventSource sends on its own reconnects', async () => {
    await startServer();
    await send('hello');
    const all = await openStream('?after=0');
    await all.until('reply');
    const cursor = all.events[1].id;

    const resumed = await openStream('', { 'Last-Event-ID': String(cursor) });
    await resumed.until('reply');

    assert.deepEqual(resumed.events.map(e => e.id), all.events.filter(e => e.id > cursor).map(e => e.id));
  });

  it('sends a new client nothing from finished turns', async () => {
    await startServer();
    const first = await openStream();
    await first.until('hello');
    await send('one');
    await first.until('reply');

    // The past comes from /api/chat/history; replaying it here would show it twice.
    const second = await openStream();
    assert.equal((await second.until('hello')).state, 'idle');
    await send('two');
    await second.until('reply');
    assert.ok(!second.events.some(e => e.text === 'echo: one'));
    assert.equal(second.events[0].type, 'user');
    assert.equal(second.events[0].text, 'two');
  });

  it('sends a new client the reply in flight, without the message that started it', async () => {
    await startServer();
    await send('slow one');

    const stream = await openStream();
    assert.equal((await stream.until('hello')).state, 'busy');
    const reply = await stream.until('reply');

    assert.equal(reply.text, 'echo: slow one');
    assert.deepEqual(stream.events.map(e => e.type), ['state', 'delta', 'delta', 'reply', 'state']);
  });

  it('rejects a bad body, an empty message, and a message sent mid-reply', async () => {
    await startServer();

    const bad = await fetch(`${base}/api/chat/send`, { method: 'POST', body: 'not json' });
    assert.equal(bad.status, 400);
    assert.equal((await send('   ')).status, 400);
    const notString = await fetch(`${base}/api/chat/send`, { method: 'POST', body: JSON.stringify({ text: 42 }) });
    assert.equal(notString.status, 400);

    const stream = await openStream();
    await stream.until('hello');
    assert.equal((await send('slow one')).status, 202);
    const second = await send('impatient');
    assert.equal(second.status, 409);
    await stream.until('reply');

    assert.equal((await send('patient')).status, 202);
  });

  it('serves the transcript, oldest first, limited by ?limit', async () => {
    await startServer();
    const stream = await openStream();
    await stream.until('hello');
    await send('one');
    await stream.until('reply');

    const all = await (await fetch(`${base}/api/chat/history`)).json();
    assert.deepEqual(all.entries.map(e => [e.role, e.text]), [['human', 'one'], ['agent', 'echo: one']]);

    const last = await (await fetch(`${base}/api/chat/history?limit=1`)).json();
    assert.deepEqual(last.entries.map(e => e.text), ['echo: one']);
  });

  it('does not serve history or status from the 10s response cache', async () => {
    await startServer();
    const before = await (await fetch(`${base}/api/chat/history`)).json();
    assert.equal(before.entries.length, 0);
    assert.equal((await (await fetch(`${base}/api/chat/status`)).json()).state, 'stopped');

    const stream = await openStream();
    await stream.until('hello');
    await send('one');
    await stream.until('reply');

    const after = await (await fetch(`${base}/api/chat/history`)).json();
    assert.equal(after.entries.length, 2);
    assert.equal((await (await fetch(`${base}/api/chat/status`)).json()).state, 'idle');
  });

  it('starts a new conversation after reset', async () => {
    await startServer();
    const stream = await openStream();
    await stream.until('hello');
    await send('one');
    await stream.until('reply');
    const before = await (await fetch(`${base}/api/chat/status`)).json();

    const reset = await fetch(`${base}/api/chat/reset`, { method: 'POST' });
    assert.deepEqual(await reset.json(), { ok: true });
    const cleared = await (await fetch(`${base}/api/chat/status`)).json();
    assert.equal(cleared.sessionId, null);
    assert.equal(cleared.state, 'stopped');

    stream.events.length = 0;
    await send('two');
    await stream.until('reply');
    const after = await (await fetch(`${base}/api/chat/status`)).json();
    assert.ok(after.sessionId);
    assert.notEqual(after.sessionId, before.sessionId);
  });

  it('stops listening to the session when a client disconnects', async () => {
    await startServer();
    const stream = await openStream();
    await stream.until('hello');
    assert.equal(config._chatSession.listenerCount('event'), 1);

    stream.close();
    await new Promise(resolve => setTimeout(resolve, 100));

    assert.equal(config._chatSession.listenerCount('event'), 0);
  });

  it('requires the Tailscale identity when auth is configured', async () => {
    await startServer({ auth: { allowedUsers: ['rob@github'] } });

    assert.equal((await send('hello')).status, 401);
    assert.equal((await fetch(`${base}/api/chat/stream`)).status, 401);
    const allowed = await fetch(`${base}/api/chat/status`, { headers: { 'Tailscale-User-Login': 'rob@github' } });
    assert.equal(allowed.status, 200);
  });
});

describe('chat routes when chat is not enabled', () => {
  it('are not registered', async () => {
    await startServer({ chat: undefined });

    assert.equal((await send('hello')).status, 404);
    assert.equal((await fetch(`${base}/api/chat/status`)).status, 404);
    assert.equal(config._chatSession, undefined);
  });

  it('are enabled by a chat key or by the chat tab', () => {
    assert.equal(chatEnabled({}), false);
    assert.equal(chatEnabled({ features: { tabs: ['journal'] } }), false);
    assert.equal(chatEnabled({ chat: {} }), true);
    assert.equal(chatEnabled({ chat: true }), true);
    assert.equal(chatEnabled({ features: { tabs: ['journal', 'chat'] } }), true);
  });
});
