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
    assert.ok(flags.includes('--deny-tool=url'), `${access}: every address denied`);
    assert.equal(flags.includes('--available-tools=web_fetch'), false, access);
  }
  const chatTools = accessFlags('chat', false).filter((f) => f.startsWith('--available-tools'));
  assert.equal(chatTools.length, 1, '"Just chat" keeps an allow-list');
  assert.match(chatTools[0], /^--available-tools=[^,]+$/, 'never empty (an empty list means no limit to Copilot)');
  for (const access of ['chat', 'read', 'edit', 'full']) for (const f of accessFlags(access, false)) assert.notEqual(f, '--available-tools=', access);
  assert.doesNotMatch(chatTools[0], /web_|view|glob|grep|bash|shell/, 'the one name is not a real tool');
  // File protections are unchanged
  assert.ok(accessFlags('read', false).includes('--deny-tool=write'));
  assert.ok(accessFlags('edit', false).includes('--deny-tool=shell'));
});
