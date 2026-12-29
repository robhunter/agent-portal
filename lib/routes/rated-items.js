// routes/rated-items.js — User-added content ratings (not tied to Library items)
// Schema: memory/rated-items.yaml -> { items: [{ id, category, title, description, rating, created_at, processed_at }] }
// Registered when features.library is configured.

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { randomUUID } = require('crypto');
const { sendJSON, readBody, dataPath } = require('../helpers');

function register(routes, config) {
  if (!config.features || !config.features.library) return;

  const file = dataPath(config, 'memory', 'rated-items.yaml');

  function read() {
    let content;
    try {
      content = fs.readFileSync(file, 'utf-8');
    } catch (err) {
      if (err.code === 'ENOENT') return { items: [] };
      throw err;
    }
    const data = yaml.load(content);
    if (!data || !Array.isArray(data.items) || data.items.some(item =>
      !item || Object.getPrototypeOf(item) !== Object.prototype
    )) throw new Error('Invalid rated items file');
    return data;
  }

  function write(data) {
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      let mode;
      try { mode = fs.statSync(file).mode & 0o777; } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      fs.writeFileSync(temp, yaml.dump(data, { lineWidth: -1 }), { flag: 'wx', mode });
      if (mode !== undefined) fs.chmodSync(temp, mode);
      fs.renameSync(temp, file);
    } catch (err) {
      try { fs.unlinkSync(temp); } catch {}
      throw err;
    }
  }

  function slugify(s) {
    return String(s).toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item';
  }

  function newId(title) {
    const ts = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 6);
    return `rated-${ts}-${slugify(title)}-${rand}`;
  }

  function validateRating(r) {
    return r === 'up' || r === 'down';
  }

  async function readObject(req, res) {
    const raw = await readBody(req);
    let body;
    try { body = JSON.parse(raw); } catch {
      sendJSON(res, 400, { error: 'Invalid JSON object' });
      return null;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJSON(res, 400, { error: 'Invalid JSON object' });
      return null;
    }
    return body;
  }

  // GET /api/rated-items?category=... — list, optionally filtered. Newest first.
  routes['GET /api/rated-items'] = (req, res, url) => {
    try {
      const { items } = read();
      const category = url && url.searchParams ? url.searchParams.get('category') : null;
      const filtered = category ? items.filter(i => i.category === category) : items;
      const sorted = filtered.slice().sort((a, b) => {
        const ad = a.created_at instanceof Date ? a.created_at.toISOString() : String(a.created_at || '');
        const bd = b.created_at instanceof Date ? b.created_at.toISOString() : String(b.created_at || '');
        const at = Date.parse(ad);
        const bt = Date.parse(bd);
        if (Number.isFinite(at) && Number.isFinite(bt)) return bt - at;
        if (Number.isFinite(at)) return -1;
        if (Number.isFinite(bt)) return 1;
        return bd.localeCompare(ad);
      });
      sendJSON(res, 200, sorted);
    } catch (err) {
      sendJSON(res, 500, { error: err.message });
    }
  };

  // POST /api/rated-items — { category, title, description, rating }
  routes['POST /api/rated-items'] = async (req, res) => {
    try {
      const body = await readObject(req, res);
      if (!body) return;
      if (typeof body.category !== 'string' || !body.category.trim()) {
        return sendJSON(res, 400, { error: 'Category required' });
      }
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return sendJSON(res, 400, { error: 'Title required' });
      }
      if (Object.hasOwn(body, 'description') && typeof body.description !== 'string') {
        return sendJSON(res, 400, { error: 'Description must be a string' });
      }
      if (!validateRating(body.rating)) {
        return sendJSON(res, 400, { error: 'Rating must be "up" or "down"' });
      }
      const data = read();
      const item = {
        id: newId(body.title),
        category: body.category.trim(),
        title: body.title.trim(),
        description: body.description ? body.description.trim() : '',
        rating: body.rating,
        created_at: new Date().toISOString(),
        processed_at: null,
      };
      data.items.push(item);
      write(data);
      sendJSON(res, 200, item);
    } catch (err) {
      sendJSON(res, 500, { error: err.message });
    }
  };

  // PUT /api/rated-items — { id, title?, description?, rating?, category? }
  routes['PUT /api/rated-items'] = async (req, res) => {
    try {
      const body = await readObject(req, res);
      if (!body) return;
      if (!body.id) return sendJSON(res, 400, { error: 'id required' });
      if (Object.hasOwn(body, 'category') && (typeof body.category !== 'string' || !body.category.trim())) {
        return sendJSON(res, 400, { error: 'Category required' });
      }
      if (Object.hasOwn(body, 'title') && (typeof body.title !== 'string' || !body.title.trim())) {
        return sendJSON(res, 400, { error: 'Title cannot be empty' });
      }
      if (Object.hasOwn(body, 'description') && typeof body.description !== 'string') {
        return sendJSON(res, 400, { error: 'Description must be a string' });
      }
      const data = read();
      const { items } = data;
      const idx = items.findIndex(i => i.id === body.id);
      if (idx === -1) return sendJSON(res, 404, { error: 'Not found' });

      const item = items[idx];
      if (Object.hasOwn(body, 'rating') && !validateRating(body.rating)) {
        return sendJSON(res, 400, { error: 'Rating must be "up" or "down"' });
      }
      const changes = {};
      for (const field of ['title', 'description', 'category', 'rating']) {
        if (!Object.hasOwn(body, field)) continue;
        const value = field === 'rating' ? body[field] : body[field].trim();
        if (value !== item[field]) changes[field] = value;
      }
      if (Object.keys(changes).length) {
        Object.assign(item, changes, { processed_at: null });
        write(data);
      }
      sendJSON(res, 200, item);
    } catch (err) {
      sendJSON(res, 500, { error: err.message });
    }
  };

  // DELETE /api/rated-items — { id }
  routes['DELETE /api/rated-items'] = async (req, res) => {
    try {
      const body = await readObject(req, res);
      if (!body) return;
      if (!body.id) return sendJSON(res, 400, { error: 'id required' });
      const data = read();
      const { items } = data;
      const idx = items.findIndex(i => i.id === body.id);
      if (idx === -1) return sendJSON(res, 404, { error: 'Not found' });
      items.splice(idx, 1);
      write(data);
      sendJSON(res, 200, { ok: true });
    } catch (err) {
      sendJSON(res, 500, { error: err.message });
    }
  };
}

module.exports = { register };
