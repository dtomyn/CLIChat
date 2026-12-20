'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { idsIn, canon, familyOf, FAMILIES } = require('../tools/ids');

test('canonicalises', () => {
  assert.equal(canon('fd-12'), 'FD-12'); assert.equal(canon('MPP 42'), 'TASK-42');
  assert.equal(canon('task #42'), 'TASK-42'); assert.equal(canon('ADR 7'), 'ADR-007'); assert.equal(canon('AB#1234'), 'ADO-1234');
});
test('familyByContext', () => {
  assert.deepEqual(idsIn('See AC-2(1) and A-2', { families: ['CTRL'] }).map((x) => x.id), ['AC-2(1)']);
  assert.deepEqual(idsIn('See AC-2 and A-2', { families: ['RAID'] }).map((x) => x.id), ['A-2']);
});
test('finds every family in text', () => {
  const ids = idsIn('BR-1.2 → FD-012, US-31, TC-007, ADR-3, DEC-4, MPP-9').map((x) => x.id);
  assert.deepEqual(ids, ['BR-1.2', 'FD-012', 'US-31', 'TC-007', 'ADR-003', 'DEC-4', 'TASK-9']);
});
test('familyOf and table', () => {
  assert.equal(familyOf('TASK-9'), 'TASK'); assert.equal(familyOf('ADO-5'), 'ADO');
  assert.equal(familyOf('AC-2(1)'), 'CTRL'); assert.equal(familyOf('A-2'), 'RAID');
  assert.equal(familyOf('API:getUser'), 'API'); assert.equal(familyOf('nope'), null);
  assert.ok(FAMILIES.find((f) => f.family === 'ADO').external);
});
test('index and raw are reported', () => {
  const [x] = idsIn('see fd-12 now');
  assert.deepEqual(x, { id: 'FD-12', family: 'FD', index: 4, raw: 'fd-12' });
});
