const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const yaml = require('js-yaml');
const { createServer } = require('../lib/server');

function makeAgentDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rated-items-'));
  fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
  return dir;
}

function createTestSvr(agentDir) {
  const config = {
    name: 'Test',
    port: 0,
    agentDir,
    cronFile: '/nonexistent/cron',
    lockFile: '/tmp/test-ri-lock',
    _serverStartTime: Date.now(),
    features: { library: { dataDir: 'content/items' } },
  };
  const routes = {};
  require('../lib/routes/rated-items').register(routes, config);
  return createServer(config, { routes, getHTML: () => '<html>test</html>' });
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

async function startServer(agentDir) {
  const server = createTestSvr(agentDir);
  await new Promise(r => server.listen(0, r));
  return { server, port: server.address().port };
}

it('rejects malformed saved entries without changing the file and accepts a repaired list', async () => {
  const dir = makeAgentDir();
  const file = path.join(dir, 'memory', 'rated-items.yaml');
  const { server, port } = await startServer(dir);
  try {
    for (const entry of [null, 'bad', 42, [], true, new Date('2026-01-01T00:00:00Z')]) {
      const original = yaml.dump({ items: [entry, { id: 'saved' }] });
      fs.writeFileSync(file, original);
      for (const [method, body] of [
        ['GET', undefined],
        ['POST', { category: 'books', title: 'New', rating: 'up' }],
        ['PUT', { id: 'saved', title: 'Updated' }],
        ['DELETE', { id: 'saved' }],
      ]) {
        const result = await fetchJSON(port, '/api/rated-items?category=books', {
          method, body: body && JSON.stringify(body),
        });
        assert.equal(result.status, 500, `${method} ${JSON.stringify(entry)}`);
        assert.equal(fs.readFileSync(file, 'utf8'), original);
      }
    }
    fs.writeFileSync(file, yaml.dump({ items: [{ id: 'saved', title: 'Saved' }] }));
    assert.equal((await fetchJSON(port, '/api/rated-items', {
      method: 'PUT', body: JSON.stringify({ id: 'saved', title: 'Updated' }),
    })).status, 200);
  } finally { server.close(); }
});

it('rejects invalid mutation bodies without changing saved ratings', async () => {
  const dir = makeAgentDir();
  const file = path.join(dir, 'memory', 'rated-items.yaml');
  const original = yaml.dump({ items: [{ id: 'x', title: 'Saved', processed_at: '2026-01-01' }] });
  fs.writeFileSync(file, original);
  const { server, port } = await startServer(dir);
  try {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      for (const body of ['{', 'null', '[]', '"text"', '42']) {
        const response = await fetchJSON(port, '/api/rated-items', { method, body });
        assert.equal(response.status, 400, `${method} ${body}`);
        assert.equal(fs.readFileSync(file, 'utf8'), original);
      }
    }
    assert.equal((await fetchJSON(port, '/api/rated-items', {
      method: 'PUT', body: JSON.stringify({ id: 'x', title: 'Updated' }),
    })).status, 200);
  } finally { server.close(); }
});

describe('GET /api/rated-items', () => {
  it('lists numeric and unparseable dates after valid timestamps', async () => {
    const dir = makeAgentDir();
    fs.writeFileSync(path.join(dir, 'memory', 'rated-items.yaml'), yaml.dump({ items: [
      { id: 'numeric', created_at: 1234567890 },
      { id: 'invalid', created_at: 'unknown' },
      { id: 'valid', created_at: '2026-01-01T00:00:00Z' },
    ] }));
    const { server, port } = await startServer(dir);
    try {
      const result = await fetchJSON(port, '/api/rated-items');
      assert.equal(result.status, 200);
      assert.deepEqual(result.data.map(item => item.id), ['valid', 'invalid', 'numeric']);
    } finally { server.close(); }
  });

  it('sorts unquoted YAML timestamps alongside quoted timestamps', async () => {
    const dir = makeAgentDir();
    fs.writeFileSync(path.join(dir, 'memory', 'rated-items.yaml'), `items:
  - id: older
    category: movies
    created_at: 2026-01-01T00:00:00Z
  - id: newer
    category: movies
    created_at: '2026-01-01T20:00:00-05:00'
`);
    const { server, port } = await startServer(dir);
    try {
      const result = await fetchJSON(port, '/api/rated-items?category=movies');
      assert.equal(result.status, 200);
      assert.deepEqual(result.data.map(item => item.id), ['newer', 'older']);
    } finally { server.close(); }
  });

  it('returns empty list when no items', async () => {
    const dir = makeAgentDir();
    const { server, port } = await startServer(dir);
    const { status, data } = await fetchJSON(port, '/api/rated-items');
    assert.equal(status, 200);
    assert.deepEqual(data, []);
    server.close();
  });

  it('filters by category and sorts newest first', async () => {
    const dir = makeAgentDir();
    fs.writeFileSync(path.join(dir, 'memory', 'rated-items.yaml'), yaml.dump({
      items: [
        { id: 'a', category: 'movies', title: 'A', rating: 'up', created_at: '2026-01-01T00:00:00Z' },
        { id: 'b', category: 'comics', title: 'B', rating: 'up', created_at: '2026-01-02T00:00:00Z' },
        { id: 'c', category: 'movies', title: 'C', rating: 'down', created_at: '2026-01-03T00:00:00Z' },
      ],
    }));
    const { server, port } = await startServer(dir);
    const { data } = await fetchJSON(port, '/api/rated-items?category=movies');
    assert.equal(data.length, 2);
    assert.equal(data[0].id, 'c');
    assert.equal(data[1].id, 'a');
    server.close();
  });
});

it('preserves other document fields through creation, editing, and deletion', async () => {
  const dir = makeAgentDir();
  const file = path.join(dir, 'memory', 'rated-items.yaml');
  const metadata = { version: 2, source: { name: 'import', tags: ['a', 'b'] } };
  fs.writeFileSync(file, yaml.dump({ ...metadata, items: [] }));
  const { server, port } = await startServer(dir);
  try {
    const created = await fetchJSON(port, '/api/rated-items', {
      method: 'POST', body: JSON.stringify({ category: 'books', title: 'A', rating: 'up' }),
    });
    assert.equal(created.status, 200);
    for (const [method, body] of [
      ['PUT', { id: created.data.id, title: 'B' }],
      ['DELETE', { id: created.data.id }],
    ]) {
      let saved = yaml.load(fs.readFileSync(file, 'utf8'));
      assert.deepEqual({ version: saved.version, source: saved.source }, metadata);
      assert.equal((await fetchJSON(port, '/api/rated-items', { method, body: JSON.stringify(body) })).status, 200);
    }
    const saved = yaml.load(fs.readFileSync(file, 'utf8'));
    assert.deepEqual({ version: saved.version, source: saved.source }, metadata);
    assert.deepEqual(saved.items, []);
  } finally { server.close(); }
});

describe('POST /api/rated-items', () => {
  it('rejects non-string text without changing saved ratings and allows a retry', async () => {
    const dir = makeAgentDir();
    const file = path.join(dir, 'memory', 'rated-items.yaml');
    const original = yaml.dump({ items: [{ id: 'existing', category: 'movies', title: 'Saved' }] });
    fs.writeFileSync(file, original);
    const { server, port } = await startServer(dir);
    try {
      for (const field of ['title', 'description']) {
        for (const value of [null, 42, {}, []]) {
          const body = JSON.stringify({ category: 'movies', title: 'New', rating: 'up', [field]: value });
          assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'POST', body })).status, 400);
          assert.equal(fs.readFileSync(file, 'utf8'), original);
        }
      }
      const body = JSON.stringify({ category: 'movies', title: ' New ', description: '', rating: 'up' });
      const result = await fetchJSON(port, '/api/rated-items', { method: 'POST', body });
      assert.equal(result.status, 200);
      assert.equal(result.data.title, 'New');
      assert.equal(result.data.description, '');
      assert.equal(yaml.load(fs.readFileSync(file, 'utf8')).items.length, 2);
    } finally { server.close(); }
  });

  it('rejects a blank category without changing saved ratings and allows a retry', async () => {
    const dir = makeAgentDir();
    const file = path.join(dir, 'memory', 'rated-items.yaml');
    const original = yaml.dump({ items: [{ id: 'existing', category: 'movies', title: 'Saved' }] });
    fs.writeFileSync(file, original);
    const { server, port } = await startServer(dir);
    try {
      const body = JSON.stringify({ category: '  \t ', title: 'New', rating: 'up' });
      assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'POST', body })).status, 400);
      assert.equal(fs.readFileSync(file, 'utf8'), original);
      const retry = JSON.stringify({ category: ' movies ', title: 'New', rating: 'up' });
      const result = await fetchJSON(port, '/api/rated-items', { method: 'POST', body: retry });
      assert.equal(result.status, 200);
      assert.equal(result.data.category, 'movies');
      assert.equal((await fetchJSON(port, '/api/rated-items?category=movies')).data.length, 2);
    } finally { server.close(); }
  });

  for (const content of ['items: [broken', 'items: { unexpected: value }']) {
    it('preserves an existing invalid file and reports the error', async () => {
      const dir = makeAgentDir();
      const file = path.join(dir, 'memory', 'rated-items.yaml');
      fs.writeFileSync(file, content);
      const { server, port } = await startServer(dir);
      try {
        const body = JSON.stringify({ category: 'movies', title: 'X', rating: 'up' });
        assert.equal((await fetchJSON(port, '/api/rated-items')).status, 500);
        assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'POST', body })).status, 500);
        assert.equal(fs.readFileSync(file, 'utf8'), content);
      } finally { server.close(); }
    });
  }

  it('preserves saved ratings on a failed replacement and allows retry', async () => {
    const dir = makeAgentDir();
    const file = path.join(dir, 'memory', 'rated-items.yaml');
    const original = yaml.dump({ items: [{ id: 'existing', created_at: '2026-01-01' }] });
    fs.writeFileSync(file, original, { mode: 0o600 });
    const { server, port } = await startServer(dir);
    const rename = fs.renameSync;
    const body = JSON.stringify({ category: 'movies', title: 'X', rating: 'up' });
    try {
      fs.renameSync = (from, to) => { if (to === file) throw new Error('replacement failed'); return rename(from, to); };
      assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'POST', body })).status, 500);
      assert.equal(fs.readFileSync(file, 'utf8'), original);
      assert.deepEqual(fs.readdirSync(path.dirname(file)), ['rated-items.yaml']);
      fs.renameSync = rename;
      assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'POST', body })).status, 200);
      assert.equal(yaml.load(fs.readFileSync(file, 'utf8')).items.length, 2);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    } finally { fs.renameSync = rename; server.close(); }
  });

  it('creates an item with generated id and timestamp', async () => {
    const dir = makeAgentDir();
    const { server, port } = await startServer(dir);
    const body = JSON.stringify({ category: 'movies', title: 'The Godfather', description: '1972, Pacino', rating: 'up' });
    const { status, data } = await fetchJSON(port, '/api/rated-items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(status, 200);
    assert.ok(data.id.startsWith('rated-'));
    assert.equal(data.title, 'The Godfather');
    assert.equal(data.rating, 'up');
    assert.equal(data.processed_at, null);
    assert.ok(data.created_at);

    const persisted = yaml.load(fs.readFileSync(path.join(dir, 'memory', 'rated-items.yaml'), 'utf-8'));
    assert.equal(persisted.items.length, 1);
    server.close();
  });

  it('rejects missing title', async () => {
    const dir = makeAgentDir();
    const { server, port } = await startServer(dir);
    const body = JSON.stringify({ category: 'movies', rating: 'up' });
    const { status } = await fetchJSON(port, '/api/rated-items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(status, 400);
    server.close();
  });

  it('rejects invalid rating', async () => {
    const dir = makeAgentDir();
    const { server, port } = await startServer(dir);
    const body = JSON.stringify({ category: 'movies', title: 'X', rating: 'maybe' });
    const { status } = await fetchJSON(port, '/api/rated-items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(status, 400);
    server.close();
  });
});

describe('PUT /api/rated-items', () => {
  it('preserves processing state on unchanged saves and resets it for each changed field', async () => {
    const dir = makeAgentDir();
    const file = path.join(dir, 'memory', 'rated-items.yaml');
    const item = { id: 'x', category: 'movies', title: 'Title', description: 'Description', rating: 'up', processed_at: '2026-01-02T00:00:00Z' };
    const original = yaml.dump({ items: [item] });
    fs.writeFileSync(file, original);
    const { server, port } = await startServer(dir);
    try {
      for (const update of [{}, { category: ' movies ', title: ' Title ', description: ' Description ', rating: 'up' }]) {
        const result = await fetchJSON(port, '/api/rated-items', { method: 'PUT', body: JSON.stringify({ id: 'x', ...update }) });
        assert.equal(result.status, 200);
        assert.equal(result.data.processed_at, item.processed_at);
        assert.equal(fs.readFileSync(file, 'utf8'), original);
      }
      for (const update of [{ category: 'books' }, { title: 'New' }, { description: '' }, { rating: 'down' }]) {
        fs.writeFileSync(file, original);
        const result = await fetchJSON(port, '/api/rated-items', { method: 'PUT', body: JSON.stringify({ id: 'x', ...update }) });
        assert.equal(result.status, 200);
        assert.equal(result.data.processed_at, null);
        assert.equal(yaml.load(fs.readFileSync(file, 'utf8')).items[0].processed_at, null);
      }
    } finally { server.close(); }
  });

  it('rejects invalid text fields without changing saved ratings and allows a retry', async () => {
    const dir = makeAgentDir();
    const file = path.join(dir, 'memory', 'rated-items.yaml');
    const original = yaml.dump({ items: [{ id: 'x', category: 'movies', title: 'Old', description: 'Saved', rating: 'up', processed_at: '2026-01-02' }] });
    fs.writeFileSync(file, original);
    const { server, port } = await startServer(dir);
    try {
      for (const field of ['title', 'description']) {
        for (const value of [null, 42, {}, []]) {
          const body = JSON.stringify({ id: 'x', [field]: value, rating: 'down' });
          assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'PUT', body })).status, 400);
          assert.equal(fs.readFileSync(file, 'utf8'), original);
        }
      }
      const body = JSON.stringify({ id: 'x', title: ' New ', description: '' });
      const result = await fetchJSON(port, '/api/rated-items', { method: 'PUT', body });
      assert.equal(result.status, 200);
      assert.equal(result.data.title, 'New');
      assert.equal(result.data.description, '');
      assert.equal(result.data.processed_at, null);
    } finally { server.close(); }
  });

  it('rejects invalid supplied categories without changing saved ratings and allows a retry', async () => {
    const dir = makeAgentDir();
    const file = path.join(dir, 'memory', 'rated-items.yaml');
    const original = yaml.dump({ items: [{ id: 'x', category: 'movies', title: 'Old', rating: 'up', processed_at: '2026-01-02' }] });
    fs.writeFileSync(file, original);
    const { server, port } = await startServer(dir);
    try {
      for (const category of ['', '  ', null, 42, {}]) {
        const body = JSON.stringify({ id: 'x', category, title: 'New' });
        assert.equal((await fetchJSON(port, '/api/rated-items', { method: 'PUT', body })).status, 400);
        assert.equal(fs.readFileSync(file, 'utf8'), original);
      }
      const body = JSON.stringify({ id: 'x', category: ' books ' });
      const result = await fetchJSON(port, '/api/rated-items', { method: 'PUT', body });
      assert.equal(result.status, 200);
      assert.equal(result.data.category, 'books');
      assert.equal(result.data.processed_at, null);
    } finally { server.close(); }
  });

  it('updates fields and resets processed_at', async () => {
    const dir = makeAgentDir();
    fs.writeFileSync(path.join(dir, 'memory', 'rated-items.yaml'), yaml.dump({
      items: [{ id: 'x', category: 'movies', title: 'Old', description: '', rating: 'up', created_at: '2026-01-01T00:00:00Z', processed_at: '2026-01-02T00:00:00Z' }],
    }));
    const { server, port } = await startServer(dir);
    const body = JSON.stringify({ id: 'x', title: 'New', rating: 'down' });
    const { status, data } = await fetchJSON(port, '/api/rated-items', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(status, 200);
    assert.equal(data.title, 'New');
    assert.equal(data.rating, 'down');
    assert.equal(data.processed_at, null);
    server.close();
  });

  it('returns 404 for unknown id', async () => {
    const dir = makeAgentDir();
    const { server, port } = await startServer(dir);
    const body = JSON.stringify({ id: 'nope', title: 'x' });
    const { status } = await fetchJSON(port, '/api/rated-items', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(status, 404);
    server.close();
  });
});

describe('DELETE /api/rated-items', () => {
  it('removes the item', async () => {
    const dir = makeAgentDir();
    fs.writeFileSync(path.join(dir, 'memory', 'rated-items.yaml'), yaml.dump({
      items: [{ id: 'x', category: 'movies', title: 'X', rating: 'up', created_at: '2026-01-01T00:00:00Z' }],
    }));
    const { server, port } = await startServer(dir);
    const body = JSON.stringify({ id: 'x' });
    const { status } = await fetchJSON(port, '/api/rated-items', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(status, 200);
    const persisted = yaml.load(fs.readFileSync(path.join(dir, 'memory', 'rated-items.yaml'), 'utf-8'));
    assert.equal(persisted.items.length, 0);
    server.close();
  });
});
