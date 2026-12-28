const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { getPreferencesTabJS } = require('../lib/ui/tabs/preferences');

function client(responses) {
  const alerts = [];
  const elements = {
    'new-cat-name': { value: 'Books' },
    'new-cat-context': { value: 'Mystery' },
    'pref-add-books-likes': { value: 'Mystery' },
    'rated-items-books': { innerHTML: '' },
    'rated-add-title-books': { value: 'A book' },
    'rated-add-desc-books': { value: 'Details' },
    'rated-edit-title-id': { value: 'Edited title' },
    'rated-edit-desc-id': { value: 'Edited details' },
    'rated-edit-rating-id': { value: 'up' },
  };
  let calls = 0;
  const ctx = { document: { getElementById: id => elements[id] }, alert: message => alerts.push(message),
    confirm: () => true, prompt: () => 'Edited',
    fetch: async () => { const response = responses[calls++]; if (response instanceof Error) throw response; return response; } };
  vm.createContext(ctx);
  vm.runInContext(getPreferencesTabJS(), ctx);
  ctx.prefsData = { books: { likes: [{ text: 'Original' }], dislikes: [] } };
  ctx.renderCategoryPrefs = () => { ctx.rendered = true; };
  return { ctx, alerts, elements, get calls() { return calls; } };
}

test('rated content load failures show an error instead of an empty list', async () => {
  for (const failure of [{ ok: false, json: async () => ({ error: 'failed' }) }, new Error('offline'), { ok: true, json: async () => ({}) }]) {
    const c = client([failure]);
    await c.ctx.loadRatedItems('books');
    assert.match(c.elements['rated-items-books'].innerHTML, /Could not load/);
    assert.doesNotMatch(c.elements['rated-items-books'].innerHTML, /No rated items/);
  }
});

test('failed rated content mutations keep input and report errors', async () => {
  for (const [action, args] of [['addRatedItem', ['books', 'up']], ['saveRatedItem', ['id']], ['deleteRatedItem', ['id']]]) {
    const c = client([{ ok: false }]);
    c.ctx.prefsActiveCategory = 'books';
    c.ctx.editingRatedItem = 'id';
    await c.ctx[action](...args);
    assert.equal(c.calls, 1);
    assert.equal(c.elements['rated-add-title-books'].value, 'A book');
    assert.equal(c.elements['rated-edit-title-id'].value, 'Edited title');
    assert.equal(c.ctx.editingRatedItem, 'id');
    assert.equal(c.alerts.length, 1);
  }
});

test('successful rated content mutations refresh the list', async () => {
  for (const [action, args] of [['addRatedItem', ['books', 'up']], ['saveRatedItem', ['id']], ['deleteRatedItem', ['id']]]) {
    const c = client([{ ok: true }, { ok: true, json: async () => [] }]);
    c.ctx.escapeHtml = value => String(value);
    c.ctx.prefsActiveCategory = 'books';
    c.ctx.editingRatedItem = 'id';
    await c.ctx[action](...args);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(c.calls, 2);
    assert.match(c.elements['rated-items-books'].innerHTML, /No rated items/);
    assert.equal(c.alerts.length, 0);
    if (action === 'addRatedItem') assert.equal(c.elements['rated-add-title-books'].value, '');
    if (action === 'saveRatedItem') assert.equal(c.ctx.editingRatedItem, null);
  }
});

test('failed category request keeps the form and does not invent a category', async () => {
  const c = client([{ ok: false }]);
  c.ctx.showingCategoryForm = true;
  delete c.ctx.prefsData.books;
  await c.ctx.submitNewCategory();
  assert.equal(c.ctx.showingCategoryForm, true);
  assert.equal(c.ctx.prefsData.books, undefined);
  assert.equal(c.ctx.rendered, undefined);
  assert.equal(c.alerts.length, 1);
});

test('failed preference mutations report errors without refreshing or changing the model', async () => {
  for (const [action, args] of [['addPref', ['books', 'likes']], ['editPref', ['books', 'likes', 0]], ['deletePref', ['books', 'likes', 0]]]) {
    const c = client([{ ok: false }]);
    await c.ctx[action](...args);
    assert.equal(c.calls, 1);
    assert.equal(c.ctx.prefsData.books.likes[0].text, 'Original');
    assert.equal(c.ctx.rendered, undefined);
    assert.equal(c.alerts.length, 1);
  }
});

test('successful save followed by a failed refresh reports that the save succeeded', async () => {
  for (const failure of [{ ok: false }, new Error('offline'), { ok: true, json: async () => { throw new Error('bad JSON'); } }]) {
    const c = client([{ ok: true }, failure]);
    await c.ctx.addPref('books', 'likes');
    assert.match(c.alerts[0], /Saved, but could not refresh/);
    assert.equal(c.ctx.prefsData.books.likes[0].text, 'Original');
    assert.equal(c.ctx.rendered, undefined);
  }
});

test('successful mutation refreshes the model', async () => {
  const c = client([{ ok: true }, { ok: true, json: async () => ({ books: { likes: [{ text: 'New' }] } }) }]);
  await c.ctx.addPref('books', 'likes');
  assert.equal(c.ctx.prefsData.books.likes[0].text, 'New');
  assert.equal(c.ctx.rendered, true);
  assert.equal(c.alerts.length, 0);
});
