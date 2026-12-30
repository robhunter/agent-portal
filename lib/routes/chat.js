// routes/chat.js — /api/chat/send, /api/chat/stream, /api/chat/history,
// /api/chat/status, /api/chat/reset
// Registered when the config has a `chat` key or lists the `chat` tab.
//
// Sending and receiving are separate requests on purpose. A phone drops its
// connection whenever it sleeps; with the reply on its own stream, the client
// reconnects with the last event id it saw and is replayed what it missed,
// while the turn carries on regardless of who is listening.

const { sendJSON, readBody } = require('../helpers');
const { ChatSession } = require('../chat-session');

// Proxies (tailscale serve among them) close a stream that stays silent.
const HEARTBEAT_MS = 20000;

function chatEnabled(config) {
  const tabs = (config.features && config.features.tabs) || [];
  return !!config.chat || tabs.includes('chat');
}

function register(routes, config) {
  if (!chatEnabled(config)) return;

  const session = new ChatSession(config);
  // Exposed so the owner of the config (index.js, tests) can close it.
  config._chatSession = session;

  // POST /api/chat/send — hand one message to the session. The reply arrives on the stream.
  routes['POST /api/chat/send'] = async (req, res) => {
    let data;
    try {
      data = JSON.parse(await readBody(req));
    } catch {
      return sendJSON(res, 400, { error: 'Invalid JSON' });
    }
    const text = data && typeof data.text === 'string' ? data.text.trim() : '';
    if (!text) {
      return sendJSON(res, 400, { error: 'Text is required' });
    }
    if (session.state === 'busy') {
      return sendJSON(res, 409, { error: 'A reply is already in progress' });
    }
    session.send(text);
    sendJSON(res, 202, { ok: true });
  };

  // GET /api/chat/stream — server-sent events: user, delta, tool, reply, error, state.
  // `?after=<id>` or a Last-Event-ID header replays buffered events newer than <id> first.
  // With neither, the client is new: it reads the past from /api/chat/history, so
  // it is sent only the reply in flight, if there is one.
  routes['GET /api/chat/stream'] = (req, res, url) => {
    const cursor = url.searchParams.get('after') ?? req.headers['last-event-id'];
    let after;
    if (cursor !== undefined && cursor !== null) {
      after = Number(cursor) || 0;
    } else {
      const lastUser = session.eventsAfter(0).filter(e => e.type === 'user').pop();
      after = session.state === 'busy' && lastUser ? lastUser.id : session.status().lastEventId;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const write = (event) => res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);

    // Where things stand right now, so a client need not infer it from the replay.
    res.write(`event: hello\ndata: ${JSON.stringify(session.status())}\n\n`);
    for (const event of session.eventsAfter(after)) write(event);

    session.on('event', write);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      session.removeListener('event', write);
    });
  };

  // GET /api/chat/history?limit=N — the last N transcript entries, oldest first
  routes['GET /api/chat/history'] = (req, res, url) => {
    const requested = parseInt(url.searchParams.get('limit'), 10);
    const limit = Math.min(Math.max(requested || 100, 1), 500);
    sendJSON(res, 200, { entries: session.history(limit) });
  };

  // GET /api/chat/status — { state: stopped | idle | busy, sessionId, startedAt, lastEventId }
  routes['GET /api/chat/status'] = (req, res) => {
    sendJSON(res, 200, session.status());
  };

  // POST /api/chat/reset — forget the conversation; the next message starts a new one
  routes['POST /api/chat/reset'] = (req, res) => {
    session.reset();
    sendJSON(res, 200, { ok: true });
  };
}

module.exports = { register, chatEnabled };
