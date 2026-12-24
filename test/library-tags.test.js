const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { getLibraryTabJS } = require('../lib/ui/tabs/library');

test('library detail renders valid tags and tolerates malformed saved tags', async () => {
  for (const [tags, expected] of [['fiction', []], [null, []], [['fiction', 42, '<mystery>'], ['fiction', '&lt;mystery&gt;']]]) {
    const content = { innerHTML: '' };
    const item = { title: 'Example', category: 'books', metadata: { tags } };
    const context = vm.createContext({
      document: { getElementById: () => content },
      fetch: async () => ({ status: 200, json: async () => item }),
      escapeHtml: s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    });
    vm.runInContext(getLibraryTabJS(), context);
    await context.viewLibraryItem('example');
    assert.match(content.innerHTML, /Example/);
    assert.doesNotMatch(content.innerHTML, /Failed to load item/);
    for (const tag of expected) assert.ok(content.innerHTML.includes(tag));
  }
});
