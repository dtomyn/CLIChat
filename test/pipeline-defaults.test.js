const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-pipeline-defaults-'));
process.env.LUMEN_DATA = temp;
const DEFAULTS = require('../defaults/pipelines.json');
const store = require('../lib/store');
const { validatePipeline, applyConditions } = require('../lib/server/lifecycle');
const NEW = ['change-triage', 'release', 'architecture', 'data-mapping', 'change-training'];

test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

test('a fresh install lists all six built-in workflows', () => {
  assert.deepEqual(DEFAULTS.map((p) => p.id), ['aidlc', ...NEW]);
  assert.deepEqual(store.pipelines.all().map((p) => p.id), ['aidlc', ...NEW]);
});

test('every built-in workflow passes validation and names agents that exist', () => {
  for (const p of DEFAULTS) {
    const r = validatePipeline(p, p.id);
    assert.ok(!r.error, `${p.id}: ${r.error}`);
    for (const s of p.stages) assert.ok(store.assistants.get(s.assistantId), `${p.id}/${s.id}: no agent ${s.assistantId}`);
    if (p.gateCheck) assert.ok(store.assistants.get(p.gateCheck.assistantId));
    assert.equal(r.pipeline.stages.length, p.stages.length);
  }
});

test('the new workflows show their features: decisions, conditions, side-by-side and optional stages', () => {
  const by = (id) => DEFAULTS.find((p) => p.id === id);
  assert.deepEqual(by('change-triage').stages[0].choices, ['Minor', 'Major']);
  assert.deepEqual(by('release').stages[0].choices, ['Go', 'No go']);
  assert.ok(by('change-triage').stages.at(-1).optional);
  assert.ok(by('change-training').stages.at(-1).optional);
  const arch = validatePipeline(by('architecture'), 'architecture').pipeline.stages;
  assert.deepEqual(arch.find((s) => s.id === 'controls').after, []);
  assert.deepEqual(arch.find((s) => s.id === 'adrs').after, ['review', 'controls']);
});

test('in change-triage, approving Minor skips the architecture review and the decision record', () => {
  const defs = validatePipeline(DEFAULTS.find((p) => p.id === 'change-triage'), 'change-triage').pipeline.stages;
  const run = { stages: defs.map((d) => ({ id: d.id, status: 'pending' })) };
  Object.assign(run.stages[0], { status: 'approved', decision: 'Minor' });
  applyConditions(run, defs);
  const st = (id) => run.stages.find((s) => s.id === id).status;
  assert.equal(st('arch'), 'skipped');
  assert.equal(st('adr'), 'skipped');
  assert.equal(st('stories'), 'pending');
  run.stages[0].decision = 'Major';
  applyConditions(run, defs);
  assert.equal(st('arch'), 'pending');
  assert.equal(st('adr'), 'pending');
});

test('an existing install gains the new workflows once, and a deleted one is not brought back', () => {
  const reload = () => { delete require.cache[require.resolve('../lib/store')]; return require('../lib/store'); };
  fs.writeFileSync(path.join(temp, 'pipelines.json'), JSON.stringify([DEFAULTS[0]]));
  fs.rmSync(path.join(temp, 'pipelines.removed.json'), { force: true });
  let s = reload();
  assert.deepEqual(s.pipelines.all().map((p) => p.id), ['aidlc', ...NEW]);
  s.pipelines.remove('release');
  s = reload();
  assert.deepEqual(s.pipelines.all().map((p) => p.id), ['aidlc', 'change-triage', 'architecture', 'data-mapping', 'change-training']);
  s = reload();
  assert.equal(s.pipelines.all().length, 5, 'a second start adds nothing');
});
