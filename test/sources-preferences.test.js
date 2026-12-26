const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const yaml = require('js-yaml');
const { createServer } = require('../lib/server');

const fixturesDir = path.join(__dirname, 'fixtures');

function createTestSvr(agentDir, configOverrides = {}) {
  const config = {
    name: 'Test',
    port: 0,
    agentDir,
    cronFile: '/nonexistent/cron',
    lockFile: '/tmp/test-sp-lock',
    _serverStartTime: Date.now(),
    features: { library: { dataDir: 'content/items' } },
    ...configOverrides,
  };
  const routes = {};
  require('../lib/routes/sources').register(routes, config);
  require('../lib/routes/preferences').register(routes, config);
  return { server: createServer(config, { routes, getHTML: () => '<html>test</html>' }), config };
}

function fetchJSON(port, urlPath, options = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Length']) {
      headers['Content-Length'] = Buffer.byteLength(options.body);
    }
    const opts = { hostname: '127.0.0.1', port, path: urlPath, method: options.method || 'GET', headers };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, data }); }
      });
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// --- Sources ---

describe('GET /api/sources', () => {
  it('returns sources from config/sources.yaml', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/sources');
    assert.equal(status, 200);
    assert.ok(Array.isArray(data));
    assert.ok(data.length >= 5);
    const archiveOrg = data.find(s => s.id === 'archive-org');
    assert.ok(archiveOrg);
    assert.equal(archiveOrg.status, 'approved');
    assert.equal(archiveOrg.type, 'downloadable');

    server.close();
  });

  it('includes pending sources', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { data } = await fetchJSON(port, '/api/sources');
    const pending = data.find(s => s.id === 'shady-torrents');
    assert.ok(pending);
    assert.equal(pending.status, 'pending');

    server.close();
  });
});

describe('POST /api/sources/:id/approve', () => {
  it('sets source status to approved', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-test-'));
    const configDir = path.join(tmpDir, 'config');
    fs.mkdirSync(configDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'config', 'sources.yaml'), path.join(configDir, 'sources.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/sources/shady-torrents/approve', { method: 'POST' });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.status, 'approved');

    // Verify written to file
    const { data: sources } = await fetchJSON(port, '/api/sources');
    const updated = sources.find(s => s.id === 'shady-torrents');
    assert.equal(updated.status, 'approved');

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('returns 404 for unknown source', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/sources/nonexistent/approve', { method: 'POST' });
    assert.equal(status, 404);

    server.close();
  });
});

describe('POST /api/sources/:id/deny', () => {
  it('sets source status to denied', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-deny-'));
    const configDir = path.join(tmpDir, 'config');
    fs.mkdirSync(configDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'config', 'sources.yaml'), path.join(configDir, 'sources.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/sources/shady-torrents/deny', { method: 'POST' });
    assert.equal(status, 200);
    assert.equal(data.status, 'denied');

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('PATCH /api/sources/:id (notes)', () => {
  function setup() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-patch-'));
    const configDir = path.join(tmpDir, 'config');
    fs.mkdirSync(configDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'config', 'sources.yaml'), path.join(configDir, 'sources.yaml'));
    return tmpDir;
  }

  it('writes notes to sources.yaml', async () => {
    const tmpDir = setup();
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/sources/shady-torrents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'only recommend from approved torrent uploaders' }),
    });
    assert.equal(status, 200);
    assert.match(data.notes, /approved torrent uploaders/);

    // Verify persisted
    const yaml = require('js-yaml');
    const written = yaml.load(fs.readFileSync(path.join(tmpDir, 'config', 'sources.yaml'), 'utf-8'));
    const updated = written.sources.find(s => s.id === 'shady-torrents');
    assert.match(updated.notes, /approved torrent uploaders/);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('clears notes when given empty string', async () => {
    const tmpDir = setup();
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    // First set
    await fetchJSON(port, '/api/sources/shady-torrents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'something' }),
    });
    // Then clear
    const { status, data } = await fetchJSON(port, '/api/sources/shady-torrents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: '   ' }),
    });
    assert.equal(status, 200);
    assert.equal(data.notes, null);

    const yaml = require('js-yaml');
    const written = yaml.load(fs.readFileSync(path.join(tmpDir, 'config', 'sources.yaml'), 'utf-8'));
    const updated = written.sources.find(s => s.id === 'shady-torrents');
    assert.equal(updated.notes, undefined, 'notes should be removed from the YAML when blank');

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('returns 404 for unknown source id', async () => {
    const tmpDir = setup();
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/sources/nonexistent', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'x' }),
    });
    assert.equal(status, 404);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('rejects invalid JSON body', async () => {
    const tmpDir = setup();
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/sources/shady-torrents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json-{',
    });
    assert.equal(status, 400);
    assert.match(data.error, /Invalid JSON/);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('rejects non-string notes value', async () => {
    const tmpDir = setup();
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/sources/shady-torrents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 42 }),
    });
    assert.equal(status, 400);
    assert.match(data.error, /must be a string/);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('GET /api/sources surfaces the saved notes', async () => {
    const tmpDir = setup();
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    await fetchJSON(port, '/api/sources/shady-torrents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'only the $4.99 shelf' }),
    });
    const { status, data } = await fetchJSON(port, '/api/sources');
    assert.equal(status, 200);
    const updated = data.find(s => s.id === 'shady-torrents');
    assert.match(updated.notes, /\$4\.99 shelf/);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

// --- Preferences (per-category) ---

describe('GET /api/preferences', () => {
  it('preserves unreadable preferences across reads and writes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-bad-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    const prefsFile = path.join(memDir, 'preferences.yaml');
    const original = 'preferences: [unterminated\n';
    fs.writeFileSync(prefsFile, original);
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;
    try {
      const read = await fetchJSON(port, '/api/preferences');
      assert.equal(read.status, 500);
      const add = await fetchJSON(port, '/api/preferences', {
        method: 'POST', body: JSON.stringify({ category: 'books', section: 'likes', text: 'new' }),
      });
      assert.equal(add.status, 500);
      for (const method of ['PUT', 'DELETE']) {
        const response = await fetchJSON(port, '/api/preferences', {
          method, body: JSON.stringify({ category: 'books', section: 'likes', index: 0, text: 'new' }),
        });
        assert.equal(response.status, 500);
      }
      const request = await fetchJSON(port, '/api/preferences/category-request', {
        method: 'POST', body: JSON.stringify({ category: 'movies', context: 'new' }),
      });
      assert.equal(request.status, 500);
      assert.equal(fs.readFileSync(prefsFile, 'utf8'), original);
      assert.equal(fs.existsSync(path.join(tmpDir, 'input', 'feedback', 'category-movies.feedback.yaml')), false);
      fs.writeFileSync(prefsFile, 'preferences: {}\n');
      const retry = await fetchJSON(port, '/api/preferences/category-request', {
        method: 'POST', body: JSON.stringify({ category: 'movies', context: 'new' }),
      });
      assert.equal(retry.status, 200);
      assert.ok(yaml.load(fs.readFileSync(prefsFile, 'utf8')).preferences.movies);
    } finally {
      await new Promise(r => server.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('reports filesystem read errors rather than treating them as missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-unreadable-'));
    fs.mkdirSync(path.join(tmpDir, 'memory', 'preferences.yaml'), { recursive: true });
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    try {
      const response = await fetchJSON(server.address().port, '/api/preferences');
      assert.equal(response.status, 500);
    } finally {
      await new Promise(r => server.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns per-category preference model', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/preferences');
    assert.equal(status, 200);
    assert.ok(data.books, 'should have books category');
    assert.ok(data.audiobooks, 'should have audiobooks category');
    assert.ok(Array.isArray(data.books.likes));
    assert.ok(Array.isArray(data.books.dislikes));
    assert.ok(data.books.likes.length >= 1);
    assert.equal(data.books.likes[0].source, 'agent');

    server.close();
  });

  it('returns empty model when file missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-empty-'));
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/preferences');
    assert.equal(status, 200);
    assert.deepEqual(data, {});

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('POST /api/preferences', () => {
  it('preserves saved preferences when a replacement write fails and allows retry', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-write-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir);
    const prefsFile = path.join(memDir, 'preferences.yaml');
    const original = 'preferences:\n  books:\n    likes: []\n    dislikes: []\n';
    fs.writeFileSync(prefsFile, original, { mode: 0o600 });
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;
    const write = fs.writeFileSync;
    const rename = fs.renameSync;
    const request = () => fetchJSON(port, '/api/preferences', {
      method: 'POST', body: JSON.stringify({ category: 'books', section: 'likes', text: 'A new preference' }),
    });
    try {
      fs.writeFileSync = function (file, ...args) {
        if (String(file).startsWith(prefsFile + '.') && String(file).endsWith('.tmp')) {
          write.call(fs, file, 'partial', ...args.slice(1));
          throw new Error('simulated write failure');
        }
        return write.call(fs, file, ...args);
      };
      assert.equal((await request()).status, 500);
      assert.equal(fs.readFileSync(prefsFile, 'utf8'), original);
      assert.deepEqual(fs.readdirSync(memDir), ['preferences.yaml']);
      fs.writeFileSync = write;
      fs.renameSync = function (from, to) {
        if (to === prefsFile) throw new Error('simulated rename failure');
        return rename.call(fs, from, to);
      };
      assert.equal((await request()).status, 500);
      assert.equal(fs.readFileSync(prefsFile, 'utf8'), original);
      assert.deepEqual(fs.readdirSync(memDir), ['preferences.yaml']);
      fs.renameSync = rename;
      assert.equal((await request()).status, 200);
      assert.equal(yaml.load(fs.readFileSync(prefsFile, 'utf8')).preferences.books.likes[0].text, 'A new preference');
      assert.equal(fs.statSync(prefsFile).mode & 0o777, 0o600);
    } finally {
      fs.writeFileSync = write;
      fs.renameSync = rename;
      await new Promise(r => server.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('adds entry to a category with source: user', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-add-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'memory', 'preferences.yaml'), path.join(memDir, 'preferences.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'books', section: 'likes', text: 'Space opera with fleet battles' }),
    });
    assert.equal(status, 200);

    const { data } = await fetchJSON(port, '/api/preferences');
    const added = data.books.likes[data.books.likes.length - 1];
    assert.equal(added.text, 'Space opera with fleet battles');
    assert.equal(added.source, 'user');

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('creates new category on first add', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-newcat-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'memory', 'preferences.yaml'), path.join(memDir, 'preferences.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'movies', section: 'likes', text: 'Harrison Ford' }),
    });
    assert.equal(status, 200);

    const { data } = await fetchJSON(port, '/api/preferences');
    assert.ok(data.movies, 'movies category should exist');
    assert.equal(data.movies.likes[0].text, 'Harrison Ford');

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('rejects missing category', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'likes', text: 'test' }),
    });
    assert.equal(status, 400);

    server.close();
  });

  it('rejects invalid section', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'books', section: 'notes', text: 'test' }),
    });
    assert.equal(status, 400);

    server.close();
  });
});

describe('PUT /api/preferences', () => {
  it('rejects fractional indices without changing preferences', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-index-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    const prefsFile = path.join(memDir, 'preferences.yaml');
    fs.copyFileSync(path.join(fixturesDir, 'memory', 'preferences.yaml'), prefsFile);
    const original = fs.readFileSync(prefsFile, 'utf8');
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    try {
      for (const method of ['PUT', 'DELETE']) {
        const response = await fetchJSON(server.address().port, '/api/preferences', {
          method,
          body: JSON.stringify({ category: 'books', section: 'likes', index: 0.5, text: 'replacement' }),
        });
        assert.equal(response.status, 400);
        assert.equal(fs.readFileSync(prefsFile, 'utf8'), original);
      }
    } finally {
      await new Promise(r => server.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('updates entry by category + section + index', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-put-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'memory', 'preferences.yaml'), path.join(memDir, 'preferences.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'books', section: 'likes', index: 0, text: 'Updated preference' }),
    });
    assert.equal(status, 200);

    const { data } = await fetchJSON(port, '/api/preferences');
    assert.equal(data.books.likes[0].text, 'Updated preference');

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('rejects invalid index', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'books', section: 'likes', index: 999, text: 'test' }),
    });
    assert.equal(status, 400);

    server.close();
  });
});

describe('DELETE /api/preferences', () => {
  it('removes entry by category + section + index', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-del-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'memory', 'preferences.yaml'), path.join(memDir, 'preferences.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { data: before } = await fetchJSON(port, '/api/preferences');
    const countBefore = before.books.dislikes.length;

    const { status } = await fetchJSON(port, '/api/preferences', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'books', section: 'dislikes', index: 0 }),
    });
    assert.equal(status, 200);

    const { data: after } = await fetchJSON(port, '/api/preferences');
    assert.equal(after.books.dislikes.length, countBefore - 1);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe('POST /api/preferences/category-request', () => {
  it('rejects path separators and preserves YAML-sensitive category text', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-req-safe-'));
    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;
    try {
      for (const category of ['x/../../escaped', 'x\\..\\escaped', '   ']) {
        const res = await fetchJSON(port, '/api/preferences/category-request', {
          method: 'POST', body: JSON.stringify({ category, context: 'context' }),
        });
        assert.equal(res.status, 400);
      }
      assert.equal(fs.existsSync(path.join(tmpDir, 'escaped.feedback.yaml')), false);
      const category = 'Books: #1';
      const context = 'First line\n  second line';
      const res = await fetchJSON(port, '/api/preferences/category-request', {
        method: 'POST', body: JSON.stringify({ category, context }),
      });
      assert.equal(res.status, 200);
      const saved = yaml.load(fs.readFileSync(path.join(tmpDir, 'input', 'feedback', 'category-books:-#1.feedback.yaml'), 'utf8'));
      assert.equal(saved.category, 'books:-#1');
      assert.equal(saved.context, context);
      const prefs = yaml.load(fs.readFileSync(path.join(tmpDir, 'memory', 'preferences.yaml'), 'utf8'));
      assert.deepEqual(prefs.preferences['books:-#1'], { likes: [], dislikes: [] });
      const inherited = await fetchJSON(port, '/api/preferences/category-request', {
        method: 'POST', body: JSON.stringify({ category: '__proto__', context: 'context' }),
      });
      assert.equal(inherited.status, 200);
      const updatedPrefs = yaml.load(fs.readFileSync(path.join(tmpDir, 'memory', 'preferences.yaml'), 'utf8'));
      assert.ok(Object.hasOwn(updatedPrefs.preferences, '__proto__'));
      assert.deepEqual(updatedPrefs.preferences.__proto__, { likes: [], dislikes: [] });
    } finally {
      await new Promise(r => server.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('writes feedback file and creates empty category', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-req-'));
    const memDir = path.join(tmpDir, 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.copyFileSync(path.join(fixturesDir, 'memory', 'preferences.yaml'), path.join(memDir, 'preferences.yaml'));

    const { server } = createTestSvr(tmpDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status, data } = await fetchJSON(port, '/api/preferences/category-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'movies', context: 'I like Harrison Ford. Action sci-fi. No horror.' }),
    });
    assert.equal(status, 200);
    assert.equal(data.category, 'movies');

    // Verify feedback file was written
    const fbPath = path.join(tmpDir, 'input', 'feedback', 'category-movies.feedback.yaml');
    assert.ok(fs.existsSync(fbPath), 'Feedback file should exist');
    const fbContent = fs.readFileSync(fbPath, 'utf-8');
    assert.ok(fbContent.includes('type: category-request'));
    assert.ok(fbContent.includes('category: movies'));
    assert.ok(fbContent.includes('Harrison Ford'));

    // Verify category was added to preferences
    const { data: prefs } = await fetchJSON(port, '/api/preferences');
    assert.ok(prefs.movies, 'movies category should exist');
    assert.deepEqual(prefs.movies.likes, []);
    assert.deepEqual(prefs.movies.dislikes, []);

    server.close();
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('rejects missing context', async () => {
    const { server } = createTestSvr(fixturesDir);
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const { status } = await fetchJSON(port, '/api/preferences/category-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'movies' }),
    });
    assert.equal(status, 400);

    server.close();
  });
});
