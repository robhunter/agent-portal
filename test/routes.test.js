const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const yaml = require('js-yaml');
const { createServer } = require('../lib/server');

// Create a test server with fixtures
function createTestServer(configOverrides = {}) {
  const fixturesDir = path.join(__dirname, 'fixtures');
  const config = {
    name: 'Test',
    port: 0,
    agentDir: fixturesDir,
    cronFile: '/nonexistent/cron',
    lockFile: '/tmp/test-portal-lock-nonexistent',
    _serverStartTime: Date.now(),
    authors: { rob: { color: '#1565c0', bg: '#e3f2fd' }, coder: { color: '#4527a0', bg: '#ede7f6' } },
    features: {},
    ...configOverrides,
  };

  const routes = {};
  require('../lib/routes/status').register(routes, config);
  require('../lib/routes/journal').register(routes, config);
  require('../lib/routes/events').register(routes, config);
  require('../lib/routes/github').register(routes, config);
  require('../lib/routes/cycle').register(routes, config);
  require('../lib/routes/roadmap').register(routes, config);
  require('../lib/routes/health').register(routes, config);
  require('../lib/routes/requests').register(routes, config);
  require('../lib/routes/projects').register(routes, config);
  require('../lib/routes/outputs').register(routes, config);
  require('../lib/routes/deploy').register(routes, config);
  require('../lib/routes/harness').register(routes, config);
  require('../lib/routes/uploads').register(routes, config);

  return { server: createServer(config, { routes, getHTML: () => '<html>test</html>' }), config };
}

async function fetchJSON(port, path, options = {}) {
  const res = await fetch(`http://localhost:${port}${path}`, options);
  const data = await res.json();
  return { status: res.status, data };
}

describe('GET /api/status', () => {
  let server, port;

  before(async () => {
    const result = createTestServer();
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns services, git, and serverTime', async () => {
    const { status, data } = await fetchJSON(port, '/api/status');
    assert.equal(status, 200);
    assert.ok(data.services);
    assert.ok(data.services['portal-server']);
    assert.equal(data.services['portal-server'].alive, true);
    assert.ok(data.git);
    assert.ok(data.serverTime);
  });

  it('returns lastWake from events.jsonl', async () => {
    const { data } = await fetchJSON(port, '/api/status');
    assert.ok(data.lastWake);
    assert.equal(data.lastWake.type, 'cycle_end');
  });
});

describe('GET /api/next-run', () => {
  let server, port;

  before(async () => {
    const result = createTestServer();
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns cron info (error for nonexistent file is acceptable)', async () => {
    const { status, data } = await fetchJSON(port, '/api/next-run');
    assert.equal(status, 200);
    assert.ok('installed' in data);
  });
});

describe('GET /api/today', () => {
  let server, port;

  before(async () => {
    const result = createTestServer();
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns today.md content', async () => {
    const { status, data } = await fetchJSON(port, '/api/today');
    assert.equal(status, 200);
    assert.ok(data.content.includes("Today's Priorities"));
  });
});

describe('GET /api/journal', () => {
  let server, port;

  before(async () => {
    const result = createTestServer();
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns parsed entries sorted by timestamp', async () => {
    const { status, data } = await fetchJSON(port, '/api/journal');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.entries));
    assert.equal(data.entries.length, 5);
    // Verify sorted
    for (let i = 1; i < data.entries.length; i++) {
      assert.ok(data.entries[i].ts >= data.entries[i - 1].ts);
    }
  });

  it('supports limit parameter for pagination', async () => {
    const { status, data } = await fetchJSON(port, '/api/journal?limit=2');
    assert.equal(status, 200);
    assert.equal(data.entries.length, 2);
    assert.equal(data.hasMore, true);
    // Should return the last 2 entries (newest)
    const all = (await fetchJSON(port, '/api/journal')).data;
    assert.equal(data.entries[1].ts, all.entries[all.entries.length - 1].ts);
  });

  it('supports before parameter for cursor pagination', async () => {
    const all = (await fetchJSON(port, '/api/journal')).data;
    const midTs = all.entries[2].ts;
    const { data } = await fetchJSON(port, '/api/journal?limit=10&before=' + encodeURIComponent(midTs));
    assert.ok(data.entries.every(e => e.ts < midTs));
    assert.equal(data.hasMore, false);
  });
});

describe('POST /api/journal', () => {
  let server, port, tmpDir;

  before(async () => {
    // Create temp directory with journals subdir
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-journal-test-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));

    const result = createTestServer({ agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('creates journal entry with correct format', async () => {
    const { status, data } = await fetchJSON(port, '/api/journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Test entry content', tag: 'note' }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.tag, 'note');
    assert.ok(data.ts);

    // Verify file was created
    const now = new Date();
    const filename = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}.md`;
    const content = fs.readFileSync(path.join(tmpDir, 'journals', filename), 'utf-8');
    assert.ok(content.includes('### '));
    assert.ok(content.includes('| rob | note'));
    assert.ok(content.includes('Test entry content'));
  });

  it('rejects empty text', async () => {
    const { status, data } = await fetchJSON(port, '/api/journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', tag: 'note' }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('required'));
  });

  it('rejects invalid tag', async () => {
    const { status, data } = await fetchJSON(port, '/api/journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Some text', tag: 'invalid' }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Invalid tag'));
  });

  it('rejects invalid JSON', async () => {
    const { status, data } = await fetchJSON(port, '/api/journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Invalid JSON'));
  });
});

describe('PUT /api/journal monthly file selection', () => {
  let server, port, tmpDir, journalsDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-journal-edit-'));
    journalsDir = path.join(tmpDir, 'data', 'journals');
    fs.mkdirSync(journalsDir, { recursive: true });
    server = createTestServer({ agentDir: tmpDir, dataDir: 'data' }).server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => { server.close(); fs.rmSync(tmpDir, { recursive: true }); });

  const put = (port, ts) => fetchJSON(port, '/api/journal', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ts, text: 'updated', tag: 'feedback' }),
  });

  it('edits the file holding the entry rather than the UTC month', async () => {
    const ts = '2027-01-01T00:30:00.000Z';
    const dec = path.join(journalsDir, '2026-12.md');
    const jan = path.join(journalsDir, '2027-01.md');
    fs.writeFileSync(dec, `preamble\n### ${ts} | rob | note\nold\n`);
    fs.writeFileSync(jan, 'unrelated\n');
    const { data: listed } = await fetchJSON(port, '/api/journal?limit=20');
    assert.ok(listed.entries.some(e => e.ts === ts));
    const { status } = await put(port, ts);
    assert.equal(status, 200);
    assert.equal(fs.readFileSync(dec, 'utf8'), `preamble\n### ${ts} | rob | feedback\nupdated\n`);
    assert.equal(fs.readFileSync(jan, 'utf8'), 'unrelated\n');
  });

  it('rejects a timestamp shared by entries without changing either', async () => {
    const ts = '2026-12-31T16:30:00-08:00';
    const dec = path.join(journalsDir, '2026-12.md');
    const jan = path.join(journalsDir, '2027-01.md');
    const first = `### ${ts} | rob | note\nfirst\n`;
    const second = `### ${ts} | rob | note\nsecond\n`;
    fs.writeFileSync(dec, first); fs.writeFileSync(jan, second);
    const { status } = await put(port, ts);
    assert.equal(status, 409);
    assert.equal(fs.readFileSync(dec, 'utf8'), first);
    assert.equal(fs.readFileSync(jan, 'utf8'), second);
  });

  it('rejects duplicate timestamps within one file', async () => {
    const ts = '2026-11-30T23:30:00-08:00';
    const file = path.join(journalsDir, '2026-11.md');
    const original = `### ${ts} | rob | note\nfirst\n### ${ts} | rob | note\nsecond\n`;
    fs.writeFileSync(file, original);
    const { status } = await put(port, ts);
    assert.equal(status, 409);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  });

  it('finds an offset timestamp in its local-month file', async () => {
    const ts = '2026-10-31T23:30:00-07:00';
    const file = path.join(journalsDir, '2026-10.md');
    fs.writeFileSync(file, `### ${ts} | rob | note\nold\n`);
    const { status } = await put(port, ts);
    assert.equal(status, 200);
    assert.equal(fs.readFileSync(file, 'utf8'), `### ${ts} | rob | feedback\nupdated\n`);
  });
});

describe('GET /api/events', () => {
  let server, port;

  before(async () => {
    const result = createTestServer();
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns parsed JSONL entries', async () => {
    const { status, data } = await fetchJSON(port, '/api/events');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 3);
    assert.equal(data[0].type, 'cycle_start');
  });
});

describe('GET /api/events/timeseries', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-ts-'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const events = [
      `{"ts":"${yesterday}T08:00:00Z","type":"cycle_start","summary":"Scheduled wake"}`,
      `{"ts":"${yesterday}T08:10:00Z","type":"work","summary":"Shipped PR","project":"test"}`,
      `{"ts":"${yesterday}T08:15:00Z","type":"cycle_end","summary":"Done","duration_s":900,"duration_m":15}`,
      `{"ts":"${today}T08:00:00Z","type":"cycle_start","summary":"Scheduled wake"}`,
      `{"ts":"${today}T08:05:00Z","type":"error","summary":"Test failed"}`,
      `{"ts":"${today}T08:10:00Z","type":"cycle_end","summary":"Done","duration_s":600,"duration_m":10}`,
      `{"ts":"${today}T10:00:00Z","type":"cycle_start","summary":"Scheduled wake"}`,
      `{"ts":"${today}T10:05:00Z","type":"idle","summary":"No issues"}`,
      `{"ts":"${today}T10:06:00Z","type":"cycle_end","summary":"Done","duration_s":360,"duration_m":6}`,
    ];
    fs.writeFileSync(path.join(tmpDir, 'logs', 'events.jsonl'), events.join('\n') + '\n');
    const result = createTestServer({ agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => { server.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });

  it('returns 30-day series with correct structure', async () => {
    const { status, data } = await fetchJSON(port, '/api/events/timeseries');
    assert.equal(status, 200);
    assert.equal(data.days, 30);
    assert.ok(Array.isArray(data.series));
    assert.equal(data.series.length, 30);
    // Each entry has expected fields
    const entry = data.series[0];
    assert.ok('date' in entry);
    assert.ok('cycles' in entry);
    assert.ok('work' in entry);
    assert.ok('errors' in entry);
    assert.ok('avgDuration' in entry);
  });

  it('aggregates events correctly by day', async () => {
    const { data } = await fetchJSON(port, '/api/events/timeseries');
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const todayEntry = data.series.find(d => d.date === today);
    const yesterdayEntry = data.series.find(d => d.date === yesterday);
    assert.equal(todayEntry.cycles, 2);
    assert.equal(todayEntry.errors, 1);
    assert.equal(todayEntry.idle, 1);
    assert.equal(todayEntry.avgDuration, 8); // (10+6)/2
    assert.equal(yesterdayEntry.cycles, 1);
    assert.equal(yesterdayEntry.work, 1);
    assert.equal(yesterdayEntry.avgDuration, 15);
  });

  it('returns zeros for days with no events', async () => {
    const { data } = await fetchJSON(port, '/api/events/timeseries');
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    const entry = data.series.find(d => d.date === twoDaysAgo);
    assert.equal(entry.cycles, 0);
    assert.equal(entry.work, 0);
    assert.equal(entry.errors, 0);
    assert.equal(entry.avgDuration, 0);
  });
});

describe('GET /api/wins', () => {
  let server, port;

  before(async () => {
    const result = createTestServer();
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns wins from last 30 days', async () => {
    const { status, data } = await fetchJSON(port, '/api/wins');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    // Fixture win is from 2026-02-01 which may or may not be within 30 days
    // depending on when tests run — just verify it's an array
  });
});

describe('GET /api/wins — instant-based 30-day filtering (mixed ts formats)', () => {
  // Regression guard: wins.jsonl timestamps arrive in mixed ISO representations
  // (shell `date` -> local numeric offset like -07:00; Python isoformat ->
  // +00:00 with microseconds). The cutoff must be compared by absolute INSTANT,
  // not by raw string >=, or a within-window win logged in local evening sorts
  // lexicographically before a UTC-"Z" cutoff and is silently dropped.
  let server, port, tmpDir;

  // Express an instant as an ISO string in UTC-07:00 (shell `date` style: no fraction).
  function fmtLocalMinus7(instantMs) {
    return new Date(instantMs - 7 * 3600 * 1000).toISOString().slice(0, 19) + '-07:00';
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-wins-'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const now = Date.now();
    const cutoffMs = now - 30 * 24 * 3600 * 1000;
    const wins = [
      // Boundary win: instant 6h INSIDE the window, but written in -07:00 form so
      // its local wall-clock string sorts before the UTC-"Z" cutoff. The old
      // lexicographic filter drops this; the instant filter keeps it.
      `{"ts":"${fmtLocalMinus7(cutoffMs + 6 * 3600 * 1000)}","description":"BOUNDARY_LOCAL_OFFSET","project":"agent-portal"}`,
      // Clearly recent (5 days ago), plain UTC "Z" — must stay included.
      `{"ts":"${new Date(now - 5 * 24 * 3600 * 1000).toISOString()}","description":"RECENT_UTC_Z","project":"agent-portal"}`,
      // Recent (3 days ago) in Python isoformat +00:00 with microseconds — must parse and stay included.
      `{"ts":"${new Date(now - 3 * 24 * 3600 * 1000).toISOString().replace('Z', '000+00:00')}","description":"RECENT_PY_MICROS","project":"agent-portal"}`,
      // Clearly old (40 days ago) — must be excluded.
      `{"ts":"${new Date(now - 40 * 24 * 3600 * 1000).toISOString()}","description":"OLD_FORTY_DAYS","project":"agent-portal"}`,
    ];
    fs.writeFileSync(path.join(tmpDir, 'logs', 'wins.jsonl'), wins.join('\n') + '\n');

    const result = createTestServer({ agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => { server.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });

  it('keeps a within-window win written in a local numeric offset (the bug)', async () => {
    const { status, data } = await fetchJSON(port, '/api/wins');
    assert.equal(status, 200);
    const descs = data.map(w => w.description);
    assert.ok(descs.includes('BOUNDARY_LOCAL_OFFSET'),
      'within-window -07:00 win was dropped by lexicographic comparison');
  });

  it('keeps recent wins in UTC-Z and Python-microsecond formats', async () => {
    const { data } = await fetchJSON(port, '/api/wins');
    const descs = data.map(w => w.description);
    assert.ok(descs.includes('RECENT_UTC_Z'));
    assert.ok(descs.includes('RECENT_PY_MICROS'));
  });

  it('excludes wins older than 30 days', async () => {
    const { data } = await fetchJSON(port, '/api/wins');
    const descs = data.map(w => w.description);
    assert.ok(!descs.includes('OLD_FORTY_DAYS'), 'a 40-day-old win leaked into the 30-day view');
  });
});

describe('GET /api/github/* (no repos configured)', () => {
  let server, port;

  before(async () => {
    const result = createTestServer(); // features: {} means no github
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns empty items for /api/github/issues', async () => {
    const { status, data } = await fetchJSON(port, '/api/github/issues');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.items));
    assert.equal(data.items.length, 0);
  });

  it('returns empty items for /api/github/prs', async () => {
    const { status, data } = await fetchJSON(port, '/api/github/prs');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.items));
    assert.equal(data.items.length, 0);
  });
});

describe('POST /api/cron/toggle', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-cron-test-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const cronFile = path.join(tmpDir, 'test-cron');
    fs.writeFileSync(cronFile, '# cron test\n0 */2 * * * root bash /root/scripts/wake.sh\n');

    const result = createTestServer({ agentDir: tmpDir, cronFile });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('disables cron by commenting wake.sh line', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/toggle', {
      method: 'POST',
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.enabled, false);
  });

  it('enables cron by uncommenting wake.sh line', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/toggle', {
      method: 'POST',
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.enabled, true);
  });
});

describe('GET /api/cron/schedule', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-cron-sched-get-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const cronFile = path.join(tmpDir, 'test-cron');
    fs.writeFileSync(cronFile, '0 0,2,4,6,8,10,12,14,16,18,20,22 * * * root bash /tmp/wake.sh\n');
    const result = createTestServer({ agentDir: tmpDir, cronFile });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns the parsed interval and validIntervals list', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/schedule');
    assert.equal(status, 200);
    assert.deepEqual(data.validIntervals, [1, 2, 3, 4, 6, 8, 12, 24]);
    assert.equal(data.cron, '0 0,2,4,6,8,10,12,14,16,18,20,22 * * *');
    if (data.interval) {
      assert.equal(data.interval.intervalHours, 2);
      assert.equal(data.interval.anchorHour, 0);
      assert.equal(data.interval.anchorMinute, 0);
    }
  });
});

describe('POST /api/cron/schedule', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-cron-sched-post-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const cronFile = path.join(tmpDir, 'test-cron');
    fs.writeFileSync(cronFile, '0 0,2,4,6,8,10,12,14,16,18,20,22 * * * root bash /tmp/wake.sh\n');
    const agentYaml = path.join(tmpDir, 'agent.yaml');
    fs.writeFileSync(agentYaml,
      'name: testagent\n' +
      'port: 9000\n' +
      `lock-file: /tmp/test-lock\n` +
      `cron-file: ${cronFile}\n` +
      `cron-schedule: "0 0,2,4,6,8,10,12,14,16,18,20,22 * * *"\n` +
      'timezone: UTC\n'
    );
    const result = createTestServer({ agentDir: tmpDir, cronFile });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects invalid intervalHours', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intervalHours: 5, anchorHour: 0, anchorMinute: 0 }),
    });
    assert.equal(status, 400);
    assert.match(data.error, /intervalHours must be one of/);
  });

  it('rejects out-of-range anchor hour', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intervalHours: 2, anchorHour: 25, anchorMinute: 0 }),
    });
    assert.equal(status, 400);
    assert.match(data.error, /anchorHour must be 0-23/);
  });

  it('rejects malformed JSON body', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    assert.equal(status, 400);
    assert.match(data.error, /Invalid JSON body/);
  });

  it('updates agent.yaml and reinstalls cron on valid input', async () => {
    const { status, data } = await fetchJSON(port, '/api/cron/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intervalHours: 4, anchorHour: 11, anchorMinute: 0 }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.cron, '0 3,7,11,15,19,23 * * *');

    const yamlContent = fs.readFileSync(path.join(tmpDir, 'agent.yaml'), 'utf-8');
    assert.match(yamlContent, /cron-schedule:\s*"?0 3,7,11,15,19,23 \* \* \*"?/);

    const cronContent = fs.readFileSync(path.join(tmpDir, 'test-cron'), 'utf-8');
    assert.match(cronContent, /^0 3,7,11,15,19,23 \* \* \* root /m);
  });
});

describe('POST /api/cycle/run', () => {
  let server, port, tmpDir;
  const lockFile = '/tmp/test-portal-lock-nonexistent-cycle';

  before(async () => {
    // Use a lock file that won't exist (so lock check says "not running")
    // Clean up stale markers from previous runs
    try { fs.unlinkSync(lockFile + '.starting'); } catch {}
    // Use a tmpdir as agentDir so wake.sh writes its step log there, not in test/fixtures
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-cycle-run-'));
    const result = createTestServer({ lockFile, agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    try { fs.unlinkSync(lockFile + '.starting'); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('returns 200 when no cycle is running (wake.sh may not exist but spawn succeeds)', async () => {
    const { status, data } = await fetchJSON(port, '/api/cycle/run', {
      method: 'POST',
    });
    // Should return 200 OK (spawn will succeed even if script doesn't exist)
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });
});

describe('POST /api/cycle/respond', () => {
  let server, port, tmpDir;
  const lockFile = '/tmp/test-portal-lock-nonexistent-respond';

  before(async () => {
    // Clean up stale markers from previous runs
    try { fs.unlinkSync(lockFile + '.starting'); } catch {}
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-cycle-respond-'));
    const result = createTestServer({ lockFile, agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    try { fs.unlinkSync(lockFile + '.starting'); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('returns 200 when no cycle is running (respond.sh resolved from framework)', async () => {
    const { status, data } = await fetchJSON(port, '/api/cycle/respond', {
      method: 'POST',
    });
    // Should return 200 OK — respond.sh is now resolved from the framework dir
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });
});

describe('GET /api/roadmap', () => {
  it('returns roadmap.md content when feature enabled', async () => {
    const result = createTestServer({ features: { roadmap: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/roadmap');
    assert.equal(status, 200);
    assert.ok(data.content.includes('Product Roadmap'));
    assert.ok(data.content.includes('Launch agent portal'));

    server.close();
  });

  it('returns 404 when feature disabled', async () => {
    const result = createTestServer({ features: {} });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/roadmap');
    assert.equal(status, 404);

    server.close();
  });

  it('returns fallback content when roadmap.md missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-roadmap-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));

    const result = createTestServer({ agentDir: tmpDir, features: { roadmap: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/roadmap');
    assert.equal(status, 200);
    assert.ok(data.content.includes('No roadmap.md found'));

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('GET /api/health', () => {
  it('returns health entries when feature enabled', async () => {
    const result = createTestServer({ features: { health: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/health');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 3);
    assert.equal(data[0].project, 'agentdeals');
    assert.equal(data[0].ok, true);
    assert.equal(data[2].ok, false);
    assert.equal(data[2].status, 500);

    server.close();
  });

  it('returns 404 when feature disabled', async () => {
    const result = createTestServer({ features: {} });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/health');
    assert.equal(status, 404);

    server.close();
  });

  it('returns empty array when health.jsonl missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-health-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));

    const result = createTestServer({ agentDir: tmpDir, features: { health: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/health');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 0);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('GET /api/requests', () => {
  it('returns request files with metadata when feature enabled', async () => {
    const result = createTestServer({ features: { requests: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/requests');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.items));
    assert.equal(data.items.length, 3);
    // Sorted alphabetically by filename
    assert.equal(data.items[0].file, 'add-logging.md');
    assert.equal(data.items[0].status, 'pending');
    assert.ok(data.items[0].title.includes('Add structured logging'));
    assert.equal(data.items[1].file, 'deploy-automation.md');
    assert.equal(data.items[1].status, 'completed');
    assert.equal(data.items[2].file, 'improve-tests.md');
    assert.equal(data.items[2].status, 'approved');

    server.close();
  });

  it('returns 404 when feature disabled', async () => {
    const result = createTestServer({ features: {} });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/requests');
    assert.equal(status, 404);

    server.close();
  });

  it('returns empty items when requests dir missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-requests-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));

    const result = createTestServer({ agentDir: tmpDir, features: { requests: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/requests');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.items));
    assert.equal(data.items.length, 0);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('POST /api/requests/reply', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-reply-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    fs.mkdirSync(path.join(tmpDir, 'requests'));
    fs.writeFileSync(path.join(tmpDir, 'requests', 'test-request.md'),
      '# Request: Test feature\n\n**Status:** pending\n**Filed:** 2026-02-20\n\nPlease add test feature.\n');

    const result = createTestServer({ agentDir: tmpDir, features: { requests: true } });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('appends reply to request file and cross-posts to journal', async () => {
    const { status, data } = await fetchJSON(port, '/api/requests/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: 'test-request.md', comment: 'Approved, proceed.' }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.ok(data.ts);

    // Verify reply appended to request file
    const reqContent = fs.readFileSync(path.join(tmpDir, 'requests', 'test-request.md'), 'utf-8');
    assert.ok(reqContent.includes('## Response'));
    assert.ok(reqContent.includes('Approved, proceed.'));

    // Verify cross-post to journal
    const now = new Date();
    const journalFile = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}.md`;
    const journalContent = fs.readFileSync(path.join(tmpDir, 'journals', journalFile), 'utf-8');
    assert.ok(journalContent.includes('rob | direction'));
    assert.ok(journalContent.includes('Re: Test feature'));
    assert.ok(journalContent.includes('Approved, proceed.'));
  });

  it('rejects missing file field', async () => {
    const { status, data } = await fetchJSON(port, '/api/requests/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment: 'Hello' }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('required'));
  });

  it('rejects path traversal', async () => {
    const { status, data } = await fetchJSON(port, '/api/requests/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: '../../../etc/passwd', comment: 'attack' }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Invalid filename'));
  });

  it('returns 404 for nonexistent request file', async () => {
    const { status, data } = await fetchJSON(port, '/api/requests/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: 'nonexistent.md', comment: 'Hello' }),
    });
    assert.equal(status, 404);
    assert.ok(data.error.includes('not found'));
  });
});

// --- Project routes ---

describe('GET /api/projects', () => {
  it('returns project list sorted by priority when sidebar.type is projects', async () => {
    const result = createTestServer({
      sidebar: { type: 'projects', projectsDir: 'projects' },
    });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/projects');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 3);
    // Sorted: high, medium, low
    assert.equal(data[0].priority, 'high');
    assert.equal(data[0].slug, 'alpha-feature');
    assert.equal(data[0].title, 'Alpha Feature');
    assert.equal(data[0].entryCount, 3);
    assert.ok(data[0].lastActivity);
    assert.equal(data[1].priority, 'medium');
    assert.equal(data[1].slug, 'beta-cleanup');
    assert.equal(data[2].priority, 'low');
    assert.equal(data[2].slug, 'gamma-docs');

    server.close();
  });

  it('returns 404 when sidebar.type is not projects', async () => {
    const result = createTestServer({ features: {} });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/projects');
    assert.equal(status, 404);

    server.close();
  });

  it('parses frontmatter tags as arrays', async () => {
    const result = createTestServer({
      sidebar: { type: 'projects', projectsDir: 'projects' },
    });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { data } = await fetchJSON(port, '/api/projects');
    const alpha = data.find(p => p.slug === 'alpha-feature');
    assert.ok(Array.isArray(alpha.tags));
    assert.deepEqual(alpha.tags, ['backend', 'api']);

    server.close();
  });
});

describe('GET /api/projects/:slug/journal', () => {
  let server, port;

  before(async () => {
    const result = createTestServer({
      sidebar: { type: 'projects', projectsDir: 'projects' },
    });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns per-project journal entries', async () => {
    const { status, data } = await fetchJSON(port, '/api/projects/alpha-feature/journal');
    assert.equal(status, 200);
    assert.equal(data.slug, 'alpha-feature');
    assert.ok(Array.isArray(data.entries));
    assert.equal(data.entries.length, 3);
    assert.equal(data.entries[0].author, 'bobbo');
    assert.equal(data.entries[0].tag, 'output');
  });

  it('returns empty entries for project with no journal', async () => {
    const { status, data } = await fetchJSON(port, '/api/projects/gamma-docs/journal');
    assert.equal(status, 200);
    assert.equal(data.slug, 'gamma-docs');
    assert.deepEqual(data.entries, []);
  });
});

describe('POST /api/projects/:slug/journal', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-proj-journal-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    fs.mkdirSync(path.join(tmpDir, 'projects'));
    fs.writeFileSync(path.join(tmpDir, 'projects', 'test-proj.md'), '---\nstatus: active\npriority: high\n---\n\n# Test Proj\n');

    const result = createTestServer({
      agentDir: tmpDir,
      sidebar: { type: 'projects', projectsDir: 'projects' },
    });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('creates per-project journal entry', async () => {
    const { status, data } = await fetchJSON(port, '/api/projects/test-proj/journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Project journal test', tag: 'note' }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.tag, 'note');

    const content = fs.readFileSync(path.join(tmpDir, 'journals', 'test-proj.md'), 'utf-8');
    assert.ok(content.includes('Test Proj — Journal'));
    assert.ok(content.includes('rob | note'));
    assert.ok(content.includes('Project journal test'));
  });

  it('rejects invalid tag', async () => {
    const { status, data } = await fetchJSON(port, '/api/projects/test-proj/journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Something', tag: 'bad' }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Invalid tag'));
  });
});

describe('PUT /api/projects/:slug/journal with duplicate timestamps', () => {
  let server, port, tmpDir, file;
  const ts = '2027-01-01T00:00:00Z';
  const put = () => fetchJSON(port, '/api/projects/test-proj/journal', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ts, text: 'updated', tag: 'feedback' }),
  });

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-project-edit-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    file = path.join(tmpDir, 'journals', 'test-proj.md');
    server = createTestServer({ agentDir: tmpDir, sidebar: { type: 'projects', projectsDir: 'projects' } }).server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });
  after(() => { server.close(); fs.rmSync(tmpDir, { recursive: true }); });

  it('rejects ambiguous edits without changing the file', async () => {
    const original = `### ${ts} | rob | note\nfirst\n### ${ts} | coder | note\nsecond\n`;
    fs.writeFileSync(file, original);
    const { status } = await put();
    assert.equal(status, 409);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  });

  it('still edits a unique entry', async () => {
    fs.writeFileSync(file, `### ${ts} | rob | note\nold\n`);
    const { status } = await put();
    assert.equal(status, 200);
    assert.equal(fs.readFileSync(file, 'utf8'), `### ${ts} | rob | feedback\nupdated\n`);
  });
});

describe('GET /api/projects/:slug/file', () => {
  let server, port;

  before(async () => {
    const result = createTestServer({
      sidebar: { type: 'projects', projectsDir: 'projects' },
    });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns raw project file content', async () => {
    const { status, data } = await fetchJSON(port, '/api/projects/alpha-feature/file');
    assert.equal(status, 200);
    assert.equal(data.slug, 'alpha-feature');
    assert.ok(data.content.includes('# Alpha Feature'));
    assert.ok(data.content.includes('priority: high'));
  });

  it('returns 404 for nonexistent project', async () => {
    const { status, data } = await fetchJSON(port, '/api/projects/nonexistent/file');
    assert.equal(status, 404);
    assert.ok(data.error.includes('not found'));
  });
});

// --- Output routes ---

describe('GET /api/outputs', () => {
  it('returns output files with review status when feature enabled', async () => {
    const result = createTestServer({ features: { outputs: true, feedback: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/outputs');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 3);
    // Should be sorted by modification date (newest first)
    assert.ok(data.every(o => o.filename.endsWith('.md')));
    // alpha-feature-api-endpoints has feedback
    const reviewed = data.find(o => o.filename === 'alpha-feature-api-endpoints.md');
    assert.ok(reviewed);
    assert.equal(reviewed.reviewed, true);
    assert.equal(reviewed.rating, 'up');
    // beta-cleanup has no feedback
    const unreviewed = data.find(o => o.filename === 'beta-cleanup-deprecated.md');
    assert.ok(unreviewed);
    assert.equal(unreviewed.reviewed, false);

    server.close();
  });

  it('returns 404 when feature disabled', async () => {
    const result = createTestServer({ features: {} });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/outputs');
    assert.equal(status, 404);

    server.close();
  });
});

describe('GET /api/output/:filename', () => {
  let server, port;

  before(async () => {
    const result = createTestServer({ features: { outputs: true } });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('returns output file content', async () => {
    const { status, data } = await fetchJSON(port, '/api/output/alpha-feature-api-endpoints.md');
    assert.equal(status, 200);
    assert.equal(data.filename, 'alpha-feature-api-endpoints.md');
    assert.ok(data.content.includes('API Endpoints'));
  });

  it('returns 404 for nonexistent output', async () => {
    const { status } = await fetchJSON(port, '/api/output/nonexistent.md');
    assert.equal(status, 404);
  });

  it('rejects path traversal', async () => {
    const { status, data } = await fetchJSON(port, '/api/output/..%2F..%2Fetc%2Fpasswd');
    assert.equal(status, 400);
    assert.ok(data.error.includes('Invalid filename'));
  });
});

describe('DELETE /api/output/:filename', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-output-del-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    fs.mkdirSync(path.join(tmpDir, 'output'));
    fs.mkdirSync(path.join(tmpDir, 'input', 'feedback'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'output', 'delete-me.md'), '# To delete');
    fs.writeFileSync(path.join(tmpDir, 'input', 'feedback', 'delete-me.feedback.yaml'), 'rating: up\n');

    const result = createTestServer({ agentDir: tmpDir, features: { outputs: true } });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('deletes output and associated feedback', async () => {
    const { status, data } = await fetchJSON(port, '/api/output/delete-me.md', { method: 'DELETE' });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.deleted, 'delete-me.md');
    // Verify both files removed
    assert.ok(!fs.existsSync(path.join(tmpDir, 'output', 'delete-me.md')));
    assert.ok(!fs.existsSync(path.join(tmpDir, 'input', 'feedback', 'delete-me.feedback.yaml')));
  });

  it('removes processed feedback so a replacement starts unreviewed', async () => {
    const outputPath = path.join(tmpDir, 'output', 'replacement.md');
    const feedbackDir = path.join(tmpDir, 'input', 'feedback');
    const processedDir = path.join(feedbackDir, 'processed');
    fs.mkdirSync(processedDir, { recursive: true });
    fs.writeFileSync(outputPath, 'Original');
    fs.writeFileSync(path.join(feedbackDir, 'replacement.feedback.yaml'), 'rating: up\n');
    fs.writeFileSync(path.join(processedDir, 'replacement.feedback.yaml'), 'rating: down\n');

    const deleted = await fetchJSON(port, '/api/output/replacement.md', { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    fs.writeFileSync(outputPath, 'Replacement');
    const list = await fetchJSON(port, '/api/outputs');
    const replacement = list.data.find(item => item.filename === 'replacement.md');
    assert.equal(replacement.reviewed, false);
    assert.equal(replacement.rating, null);
    assert.equal((await fetchJSON(port, '/api/feedback/replacement.md')).status, 404);
  });

  it('keeps the output available for retry if processed feedback cannot be removed', async () => {
    const outputPath = path.join(tmpDir, 'output', 'retry.md');
    const feedbackDir = path.join(tmpDir, 'input', 'feedback');
    const processedPath = path.join(feedbackDir, 'processed', 'retry.feedback.yaml');
    fs.mkdirSync(path.dirname(processedPath), { recursive: true });
    fs.writeFileSync(outputPath, 'Report');
    fs.writeFileSync(processedPath, 'rating: down\n');
    const unlink = fs.unlinkSync;
    try {
      fs.unlinkSync = function (file, ...args) {
        if (file === processedPath) throw new Error('blocked');
        return unlink.call(this, file, ...args);
      };
      const failed = await fetchJSON(port, '/api/output/retry.md', { method: 'DELETE' });
      assert.equal(failed.status, 500);
      assert.equal(fs.readFileSync(outputPath, 'utf8'), 'Report');
    } finally {
      fs.unlinkSync = unlink;
    }
    assert.equal((await fetchJSON(port, '/api/output/retry.md', { method: 'DELETE' })).status, 200);
    assert.equal(fs.existsSync(processedPath), false);
  });
});

// --- Feedback routes ---

describe('POST /api/feedback/:filename', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-feedback-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    fs.mkdirSync(path.join(tmpDir, 'input', 'feedback'), { recursive: true });

    const result = createTestServer({ agentDir: tmpDir, features: { feedback: true } });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('creates feedback YAML file with thumbs up', async () => {
    const { status, data } = await fetchJSON(port, '/api/feedback/test-output.md', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 2, notes: 'Great work' }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.file, 'test-output.feedback.yaml');

    const content = fs.readFileSync(path.join(tmpDir, 'input', 'feedback', 'test-output.feedback.yaml'), 'utf-8');
    assert.ok(content.includes('rating: up'));
    assert.ok(content.includes('Great work'));
  });

  it('creates feedback with thumbs down', async () => {
    const { status, data } = await fetchJSON(port, '/api/feedback/bad-output.md', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 1 }),
    });
    assert.equal(status, 200);
    const content = fs.readFileSync(path.join(tmpDir, 'input', 'feedback', 'bad-output.feedback.yaml'), 'utf-8');
    assert.ok(content.includes('rating: down'));
  });

  it('preserves YAML-sensitive output filenames in feedback', async () => {
    for (const filename of ['draft: notes.md', 'draft #1.md']) {
      const notes = 'First line\nSecond: line';
      const { status } = await fetchJSON(port, `/api/feedback/${encodeURIComponent(filename)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: 2, notes }),
      });
      assert.equal(status, 200);
      const feedbackFile = filename.replace('.md', '.feedback.yaml');
      const feedback = yaml.load(fs.readFileSync(path.join(tmpDir, 'input', 'feedback', feedbackFile), 'utf8'));
      assert.equal(feedback.output, filename);
      assert.equal(feedback.rating, 'up');
      assert.equal(feedback.notes.trimEnd(), notes);
    }
  });

  it('creates feedback with notes only (no rating)', async () => {
    const { status, data } = await fetchJSON(port, '/api/feedback/notes-only.md', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'Just a comment' }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    const content = fs.readFileSync(path.join(tmpDir, 'input', 'feedback', 'notes-only.feedback.yaml'), 'utf-8');
    assert.ok(!content.includes('rating:'));
    assert.ok(content.includes('Just a comment'));
  });

  it('preserves existing feedback when replacement fails and permits retry', async () => {
    const feedbackPath = path.join(tmpDir, 'input', 'feedback', 'retry.feedback.yaml');
    fs.writeFileSync(feedbackPath, 'original feedback\n');
    const originalWrite = fs.writeFileSync;
    fs.writeFileSync = function (filename, ...args) {
      if (String(filename).startsWith(feedbackPath + '.') && String(filename).endsWith('.tmp')) {
        originalWrite.call(fs, filename, 'partial');
        throw new Error('simulated write failure');
      }
      return originalWrite.call(fs, filename, ...args);
    };
    const request = () => fetchJSON(port, '/api/feedback/retry.md', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 2 }),
    });
    try {
      const failed = await request();
      assert.equal(failed.status, 500);
      assert.equal(failed.data.error, 'Failed to store feedback');
      assert.equal(fs.readFileSync(feedbackPath, 'utf8'), 'original feedback\n');
      assert.deepEqual(fs.readdirSync(path.dirname(feedbackPath)).filter(f => f.startsWith('retry.feedback.yaml.')), []);
    } finally {
      fs.writeFileSync = originalWrite;
    }
    const retry = await request();
    assert.equal(retry.status, 200);
    assert.equal(yaml.load(fs.readFileSync(feedbackPath, 'utf8')).rating, 'up');
  });

  it('reports a blocked feedback destination as a storage error', async () => {
    fs.mkdirSync(path.join(tmpDir, 'input', 'feedback', 'blocked.feedback.yaml'));
    const result = await fetchJSON(port, '/api/feedback/blocked.md', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 2 }),
    });
    assert.equal(result.status, 500);
    assert.equal(result.data.error, 'Failed to store feedback');
  });

  it('rejects invalid rating', async () => {
    const { status, data } = await fetchJSON(port, '/api/feedback/test.md', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 5 }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Rating must be'));
  });

  it('rejects malformed ratings without replacing feedback and accepts string votes', async () => {
    const feedbackPath = path.join(tmpDir, 'input', 'feedback', 'strict.feedback.yaml');
    fs.writeFileSync(feedbackPath, 'original feedback\n');
    for (const rating of ['2junk', '1.5', 'no', 0, false, [], {}]) {
      const result = await fetchJSON(port, '/api/feedback/strict.md', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, notes: 'keep this' }),
      });
      assert.equal(result.status, 400);
      assert.equal(fs.readFileSync(feedbackPath, 'utf8'), 'original feedback\n');
    }
    const valid = await fetchJSON(port, '/api/feedback/strict.md', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: '2' }),
    });
    assert.equal(valid.status, 200);
    assert.equal(yaml.load(fs.readFileSync(feedbackPath, 'utf8')).rating, 'up');
  });

  it('rejects empty feedback', async () => {
    const { status, data } = await fetchJSON(port, '/api/feedback/test.md', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Provide a rating'));
  });
});

describe('GET /api/feedback/:filename', () => {
  it('reads processed feedback and prefers a newer active review', async () => {
    const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'output-feedback-'));
    const feedbackDir = path.join(agentDir, 'input', 'feedback');
    const processedDir = path.join(feedbackDir, 'processed');
    fs.mkdirSync(processedDir, { recursive: true });
    fs.mkdirSync(path.join(agentDir, 'output'));
    fs.writeFileSync(path.join(agentDir, 'output', 'report.md'), 'Report');
    fs.writeFileSync(path.join(processedDir, 'report.feedback.yaml'), 'rating: down\nnotes: Earlier review\n');
    const { server } = createTestServer({ agentDir, features: { outputs: true, feedback: true } });
    await new Promise(resolve => server.listen(0, resolve));
    try {
      const port = server.address().port;
      const list = await fetchJSON(port, '/api/outputs');
      assert.equal(list.data[0].reviewed, true);
      assert.equal(list.data[0].rating, 'down');
      const processed = await fetchJSON(port, '/api/feedback/report.md');
      assert.equal(processed.status, 200);
      assert.match(processed.data.content, /Earlier review/);
      const posted = await fetchJSON(port, '/api/feedback/report.md', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: 2, notes: 'New review' }),
      });
      assert.equal(posted.status, 200);
      const active = await fetchJSON(port, '/api/feedback/report.md');
      assert.equal(active.status, 200);
      assert.match(active.data.content, /New review/);
    } finally {
      server.close();
      fs.rmSync(agentDir, { recursive: true, force: true });
    }
  });

  it('returns existing feedback', async () => {
    const result = createTestServer({ features: { feedback: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/feedback/alpha-feature-api-endpoints.md');
    assert.equal(status, 200);
    assert.ok(data.content.includes('rating: up'));

    server.close();
  });

  it('returns 404 for missing feedback', async () => {
    const result = createTestServer({ features: { feedback: true } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/feedback/no-feedback.md');
    assert.equal(status, 404);

    server.close();
  });
});

// --- Deploy routes ---

describe('POST /api/deploy', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-deploy-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));

    const result = createTestServer({
      agentDir: tmpDir,
      name: 'TestAgent',
      features: { deploy: true, deploySignalFile: path.join(tmpDir, 'deploy-signal') },
    });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('writes deploy signal file', async () => {
    const { status, data } = await fetchJSON(port, '/api/deploy', { method: 'POST' });
    assert.equal(status, 202);
    assert.equal(data.ok, true);
    assert.ok(data.message.includes('Deploy requested'));
    // Verify signal file was written
    const content = fs.readFileSync(path.join(tmpDir, 'deploy-signal'), 'utf-8');
    assert.ok(content.match(/^\d{4}-/)); // ISO timestamp
  });

  it('returns 404 when feature disabled', async () => {
    const result = createTestServer({ features: {} });
    const server2 = result.server;
    await new Promise(resolve => server2.listen(0, resolve));
    const port2 = server2.address().port;

    const { status } = await fetchJSON(port2, '/api/deploy', { method: 'POST' });
    assert.equal(status, 404);

    server2.close();
  });
});

describe('POST /api/services/:name/restart', () => {
  let server, port;

  before(async () => {
    const result = createTestServer({
      features: { serviceRestart: ['review-server', 'telegram-poller'] },
    });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => server.close());

  it('accepts valid service name', async () => {
    // telegram-poller won't actually restart (no PID file), but route accepts it
    const { status, data } = await fetchJSON(port, '/api/services/telegram-poller/restart', { method: 'POST' });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  it('rejects unknown service name', async () => {
    const { status, data } = await fetchJSON(port, '/api/services/unknown-service/restart', { method: 'POST' });
    assert.equal(status, 400);
    assert.ok(data.error.includes('Unknown service'));
    assert.ok(data.error.includes('review-server'));
  });

  it('returns 404 when feature disabled', async () => {
    const result = createTestServer({ features: {} });
    const server2 = result.server;
    await new Promise(resolve => server2.listen(0, resolve));
    const port2 = server2.address().port;

    const { status } = await fetchJSON(port2, '/api/services/anything/restart', { method: 'POST' });
    assert.equal(status, 404);

    server2.close();
  });
});

// --- Harness status route ---

describe('GET /api/harness/status', () => {
  it('returns a response with loggedIn field (default claude-code)', async () => {
    const result = createTestServer();
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/harness/status');
    assert.equal(status, 200);
    assert.equal(typeof data.loggedIn, 'boolean');

    server.close();
  });

  it('backward compat: /api/claude/status still works', async () => {
    const result = createTestServer();
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/claude/status');
    assert.equal(status, 200);
    assert.equal(typeof data.loggedIn, 'boolean');

    server.close();
  });

  it('returns loggedIn true for script harness type', async () => {
    const result = createTestServer({ harness: { type: 'script', command: 'echo' } });
    const server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/harness/status');
    assert.equal(status, 200);
    assert.equal(data.loggedIn, true);
    assert.equal(data.harnessType, 'script');

    server.close();
  });

  async function multiHarnessStatus(codexHome) {
    const prev = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexHome;
    try {
      const { server } = createTestServer({ harness: { type: 'codex', types: ['codex', 'script'], command: 'echo' } });
      await new Promise(resolve => server.listen(0, resolve));
      const out = await fetchJSON(server.address().port, '/api/harness/status');
      server.close();
      return out;
    } finally {
      if (prev === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = prev;
    }
  }

  it('reports each harness in harness.types', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'));
    fs.writeFileSync(path.join(home, 'auth.json'), '{"tokens":{}}');
    const { status, data } = await multiHarnessStatus(home);
    fs.rmSync(home, { recursive: true, force: true });
    assert.equal(status, 200);
    assert.equal(data.loggedIn, true);
    assert.equal(data.harnessType, 'multi');
    assert.deepEqual(data.harnesses, [{ type: 'codex', loggedIn: true }, { type: 'script', loggedIn: true }]);
    // A wrapper `command` owns harness choice, so the override does not apply.
    assert.equal(data.selected, 'codex');
    assert.equal(data.switchable, false);
  });

  it('a missing codex login fails the combined status', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'));
    const { data } = await multiHarnessStatus(home);
    fs.rmSync(home, { recursive: true, force: true });
    assert.equal(data.loggedIn, false);
    assert.deepEqual(data.harnesses, [{ type: 'codex', loggedIn: false }, { type: 'script', loggedIn: true }]);
  });
});

describe('GET /api/harness/status — selection', () => {
  let agentDir;
  before(() => { agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-select-')); });
  after(() => fs.rmSync(agentDir, { recursive: true, force: true }));

  async function status() {
    const { server } = createTestServer({ agentDir, harness: { type: 'claude-code', types: ['claude-code', 'script'] } });
    await new Promise(resolve => server.listen(0, resolve));
    const out = await fetchJSON(server.address().port, '/api/harness/status');
    server.close();
    return out.data;
  }

  it('reports the default type with no override', async () => {
    fs.rmSync(path.join(agentDir, '.harness-override'), { force: true });
    const data = await status();
    assert.equal(data.selected, 'claude-code');
    assert.equal(data.defaultType, 'claude-code');
    assert.equal(data.switchable, true);
  });

  it('reports the override when it names a listed type', async () => {
    fs.writeFileSync(path.join(agentDir, '.harness-override'), 'script\n');
    assert.equal((await status()).selected, 'script');
  });

  it('ignores an override that is not listed', async () => {
    fs.writeFileSync(path.join(agentDir, '.harness-override'), 'goose');
    assert.equal((await status()).selected, 'claude-code');
  });
});

describe('POST /api/upload', () => {
  let server, port, tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-upload-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const result = createTestServer({ agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });

  after(() => { server.close(); fs.rmSync(tmpDir, { recursive: true }); });

  it('uploads a file and returns URL', async () => {
    const content = Buffer.from('fake PNG data').toString('base64');
    const { status, data } = await fetchJSON(port, '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'test.png', data: content }),
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.ok(data.filename.endsWith('_test.png'));
    assert.ok(data.url.startsWith('/api/uploads/'));

    // Verify file exists on disk
    const uploadedPath = path.join(tmpDir, 'uploads', data.filename);
    assert.ok(fs.existsSync(uploadedPath));
    assert.equal(fs.readFileSync(uploadedPath, 'utf-8'), 'fake PNG data');
  });

  it('rejects missing filename', async () => {
    const { status, data } = await fetchJSON(port, '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: 'abc' }),
    });
    assert.equal(status, 400);
    assert.ok(data.error);
  });

  it('rejects files over 50MB', async () => {
    const bigData = Buffer.alloc(51 * 1024 * 1024).toString('base64');
    const { status, data } = await fetchJSON(port, '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'huge.png', data: bigData }),
    });
    assert.equal(status, 400);
    assert.ok(data.error.includes('50MB'));
  });
});

describe('GET /api/uploads/:filename', () => {
  let server, port, tmpDir, uploadedFilename;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-upload-get-'));
    fs.mkdirSync(path.join(tmpDir, 'journals'));
    fs.mkdirSync(path.join(tmpDir, 'logs'));
    const result = createTestServer({ agentDir: tmpDir });
    server = result.server;
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;

    // Upload a file first
    const content = Buffer.from('test image data').toString('base64');
    const { data } = await fetchJSON(port, '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'screenshot.png', data: content }),
    });
    uploadedFilename = data.filename;
  });

  after(() => { server.close(); fs.rmSync(tmpDir, { recursive: true }); });

  it('serves uploaded file with correct content type', async () => {
    const res = await fetch(`http://localhost:${port}/api/uploads/${uploadedFilename}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    const body = await res.text();
    assert.equal(body, 'test image data');
  });

  it('returns 404 for nonexistent file', async () => {
    const { status } = await fetchJSON(port, '/api/uploads/nonexistent.png');
    assert.equal(status, 404);
  });

  it('rejects path traversal', async () => {
    const { status } = await fetchJSON(port, '/api/uploads/..%2F..%2Fetc%2Fpasswd');
    assert.equal(status, 400);
  });
});
