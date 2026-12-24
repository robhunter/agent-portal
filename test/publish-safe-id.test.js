const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const cli = path.resolve(__dirname, '../scripts/publish-content.js');

function fixture(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-id-'));
  try {
    fs.mkdirSync(path.join(dir, 'config'));
    fs.writeFileSync(path.join(dir, 'config/sources.yaml'), 'sources:\n  - id: source\n    status: approved\n    url: https://example.com\n');
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function run(dir, item, extra = []) {
  const draft = path.join(dir, 'draft.yaml');
  fs.writeFileSync(draft, yaml.dump(item));
  const result = spawnSync(process.execPath, [cli, draft, '--agent-dir', dir, '--skip-fetch', '--skip-extraction', '--json', ...extra], { encoding: 'utf8' });
  return { ...result, draft };
}

const valid = { id: 'valid-item', title: 'Title', category: 'books', source: 'source', source_url: 'https://example.com/item', status: 'linked' };

test('malformed tags are quarantined and valid tags publish', () => fixture(dir => {
  for (const tags of ['fiction', null, {}, [42], ['fiction', false]]) {
    const result = run(dir, { ...valid, metadata: { tags } });
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.ok(output.errors.some(e => e.field.startsWith('metadata.tags')));
    assert.equal(fs.existsSync(path.join(dir, 'content/items/valid-item.yaml')), false);
  }
  const result = run(dir, { ...valid, metadata: { tags: ['fiction', 'mystery'] } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(yaml.load(fs.readFileSync(JSON.parse(result.stdout).path, 'utf8')).metadata.tags, ['fiction', 'mystery']);
}));

test('invalid titles are quarantined and corrected titles publish', () => fixture(dir => {
  for (const title of [42, false, true, [], {}, '  ', '', null]) {
    const result = run(dir, { ...valid, title });
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.ok(output.errors.some(e => e.field === 'title'));
    const rejected = yaml.load(fs.readFileSync(output.path, 'utf8'));
    assert.deepEqual(rejected.title, title);
    assert.ok(rejected._validation.errors.some(e => e.field === 'title'));
    assert.equal(fs.existsSync(path.join(dir, 'content/items/valid-item.yaml')), false);
  }
  const result = run(dir, { ...valid, title: 'A valid title' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(yaml.load(fs.readFileSync(JSON.parse(result.stdout).path, 'utf8')).title, 'A valid title');
}));

test('invalid primary URLs are quarantined instead of published', () => fixture(dir => {
  for (const source_url of [false, 0, true, 42, [], {}, '  ']) {
    const result = run(dir, { ...valid, source_url });
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.ok(output.errors.some(e => e.field === 'source_url'));
    assert.ok(yaml.load(fs.readFileSync(output.path, 'utf8'))._validation.errors.some(e => e.field === 'source_url'));
    assert.equal(fs.existsSync(path.join(dir, 'content/items/valid-item.yaml')), false);
  }
}));

test('invalid IDs cannot select the publish or quarantine path', () => fixture(dir => {
  for (const id of ['../escaped', '../../escaped', 'nested/item', 'nested\\item', 'a..b', 'bad\0id', 42, ['item']]) {
    for (const source_url of [valid.source_url, 'https://unapproved.example/item']) {
      const result = run(dir, { ...valid, id, source_url });
      assert.equal(result.status, 1, result.stderr);
      const output = JSON.parse(result.stdout);
      assert.ok(output.errors.some(e => e.field === 'id'));
      assert.equal(path.dirname(output.path), path.join(dir, 'content/rejected'));
      assert.match(path.basename(output.path), /^unknown-[0-9a-f-]+\.yaml$/);
      const rejected = yaml.load(fs.readFileSync(output.path, 'utf8'));
      assert.deepEqual(rejected.id, id);
      assert.ok(rejected._validation.errors.some(e => e.field === 'id'));
      assert.equal(fs.existsSync(result.draft), false);
    }
  }
  assert.equal(fs.existsSync(path.join(dir, 'content/escaped.yaml')), false);
  assert.equal(fs.existsSync(path.join(dir, 'content/items')), false);
}));

test('valid IDs retain publication and rejection names, and dry runs leave the draft', () => fixture(dir => {
  let result = run(dir, valid, ['--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(result.draft), true);
  result = run(dir, valid);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).path, path.join(dir, 'content/items/valid-item.yaml'));
  result = run(dir, { ...valid, source_url: 'https://unapproved.example/item' });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).path, path.join(dir, 'content/rejected/valid-item.yaml'));
}));

test('publishes to the configured library directory under the data root', () => fixture(dir => {
  fs.mkdirSync(path.join(dir, 'data'));
  fs.renameSync(path.join(dir, 'config'), path.join(dir, 'data/config'));
  fs.writeFileSync(path.join(dir, 'portal.config.json'), JSON.stringify({
    dataDir: 'data', features: { library: { dataDir: 'reading/items' } },
  }));
  const result = run(dir, valid);
  assert.equal(result.status, 0, result.stderr);
  const destination = path.join(dir, 'data/reading/items/valid-item.yaml');
  assert.equal(JSON.parse(result.stdout).path, destination);
  assert.deepEqual(yaml.load(fs.readFileSync(destination, 'utf8')), valid);
  assert.equal(fs.existsSync(path.join(dir, 'data/content/items/valid-item.yaml')), false);
  assert.equal(fs.existsSync(result.draft), false);
}));

test('a quarantine write failure preserves the draft', () => fixture(dir => {
  fs.mkdirSync(path.join(dir, 'content'));
  fs.writeFileSync(path.join(dir, 'content/rejected'), 'not a directory');
  const result = run(dir, { ...valid, id: '../escaped' });
  assert.equal(result.status, 2);
  assert.deepEqual(yaml.load(fs.readFileSync(result.draft, 'utf8')).id, '../escaped');
}));

test('corrected quarantine retries publish without stale rejection diagnostics', () => fixture(dir => {
  const rejected = run(dir, { ...valid, source_url: 'https://unapproved.example/item' });
  assert.equal(rejected.status, 1, rejected.stderr);
  const rejectedPath = JSON.parse(rejected.stdout).path;
  const item = yaml.load(fs.readFileSync(rejectedPath, 'utf8'));
  assert.ok(item._validation.errors.length);
  item.source_url = valid.source_url;
  fs.writeFileSync(rejectedPath, yaml.dump(item));

  const retry = spawnSync(process.execPath, [cli, rejectedPath, '--agent-dir', dir, '--skip-fetch', '--skip-extraction', '--json'], { encoding: 'utf8' });
  assert.equal(retry.status, 0, retry.stderr);
  const published = yaml.load(fs.readFileSync(JSON.parse(retry.stdout).path, 'utf8'));
  assert.deepEqual(published, valid);
  assert.equal(fs.existsSync(rejectedPath), false);
}));

test('malformed URL collections are quarantined with field-specific errors', () => fixture(dir => {
  for (const field of ['sources', 'references']) {
    for (const [value, errorField] of [
      ['broken', field], [null, field], [[null], `${field}[0].url`],
      [[{ name: 'Missing' }], `${field}[0].url`],
      [[{ url: 42 }], `${field}[0].url`], [[{ url: '  ' }], `${field}[0].url`],
    ]) {
      const result = run(dir, { ...valid, [field]: value });
      assert.equal(result.status, 1, result.stderr);
      const output = JSON.parse(result.stdout);
      assert.ok(output.errors.some(e => e.field === errorField));
      assert.ok(yaml.load(fs.readFileSync(output.path, 'utf8'))._validation.errors.some(e => e.field === errorField));
      assert.equal(fs.existsSync(path.join(dir, 'content/items/valid-item.yaml')), false);
    }
  }
  const result = run(dir, { ...valid, sources: [{ name: 'Source', url: valid.source_url }], references: [] });
  assert.equal(result.status, 0, result.stderr);
}));
