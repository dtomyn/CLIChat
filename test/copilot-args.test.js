// Intent 87: the Copilot permission flags for each access level, with the web on and off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { accessFlags } = require('../providers/copilot-cli');

test('with the web on the flags are the usual ones, with every address allowed', () => {
  for (const access of ['chat', 'read', 'edit']) {
    assert.ok(accessFlags(access).includes('--allow-all-urls'), access);
    assert.deepEqual(accessFlags(access, true), accessFlags(access));
  }
  assert.ok(accessFlags('chat').includes('--available-tools=web_fetch'));
});

test('with the web off no level allows addresses, and both web tools are removed and denied', () => {
  for (const access of ['chat', 'read', 'edit', 'full', 'nonsense']) {
    const flags = accessFlags(access, false);
    assert.equal(flags.includes('--allow-all-urls'), false, `${access}: no --allow-all-urls`);
    assert.equal(flags.includes('--allow-all'), false, `${access}: --allow-all includes every address`);
    assert.ok(flags.includes('--excluded-tools=web_fetch,web_search'), access);
    assert.ok(flags.includes('--deny-tool=web_fetch') && flags.includes('--deny-tool=web_search'), access);
    assert.equal(flags.includes('--available-tools=web_fetch'), false, access);
  }
  assert.ok(accessFlags('chat', false).includes('--available-tools='), '"Just chat" lists no tool');
  // File protections are unchanged
  assert.ok(accessFlags('read', false).includes('--deny-tool=write'));
  assert.ok(accessFlags('edit', false).includes('--deny-tool=shell'));
});
