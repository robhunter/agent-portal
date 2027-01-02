const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { getClientCore } = require('../lib/ui/client-core');
const { getProjectSidebarJS } = require('../lib/ui/sidebar-projects');

function client(response) {
  const elements = {
    'note-text': { value: 'A draft' },
    'note-tag': { value: 'note' },
    'note-submit': { disabled: false, textContent: 'Add' },
  };
  const alerts = [];
  const calls = [];
  const noop = () => {};
  const context = vm.createContext({
    document: { getElementById: id => elements[id], addEventListener: noop },
    window: {}, localStorage: {}, performance: { now: () => 0 }, PORTAL_CONFIG: { tabs: ['journal'] },
    setInterval: noop, clearInterval: noop, setTimeout: noop,
    alert: message => alerts.push(message),
    fetch: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      if (response instanceof Error) throw response;
      return response;
    },
  });
  vm.runInContext(getClientCore() + '\n' + getProjectSidebarJS(), context);
  vm.runInContext("currentSlug = 'my project'; loadJournal = async () => { globalThis.reloaded = 'journal'; }; selectBobboLog = async () => { globalThis.reloaded = 'log'; }; loadProjectJournal = async () => { globalThis.reloaded = 'project'; };", context);
  return { context, elements, alerts, calls };
}

for (const [action, url, reload] of [
  ['submitNote', '/api/journal', 'journal'],
  ['submitLogNote', '/api/journal', 'log'],
  ['submitProjectNote', '/api/projects/my%20project/journal', 'project'],
]) {
  test(`${action} preserves the draft on save failures`, async () => {
    for (const response of [new Error('offline'), { ok: false }, { ok: true, json: async () => ({ ok: false }) }, { ok: true, json: async () => { throw new Error('bad response'); } }]) {
      const c = client(response);
      await c.context[action]();
      assert.equal(c.calls[0].url, url);
      assert.equal(c.elements['note-text'].value, 'A draft');
      assert.equal(c.elements['note-submit'].disabled, false);
      assert.equal(c.elements['note-submit'].textContent, 'Add');
      assert.equal(c.context.reloaded, undefined);
      assert.equal(c.alerts.length, 1);
    }
  });
  test(`${action} refreshes after a confirmed save`, async () => {
    const c = client({ ok: true, json: async () => ({ ok: true }) });
    await c.context[action]();
    assert.equal(c.calls[0].url, url);
    assert.equal(c.calls[0].body.text, 'A draft');
    assert.equal(c.context.reloaded, reload);
    assert.equal(c.alerts.length, 0);
  });
}
