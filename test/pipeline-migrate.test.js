const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { migratePipelines } = require('../lib/pipeline-migrate');

const DEFAULTS = require('../defaults/pipelines.json');
const ids = (p) => p.stages.map((s) => s.id);
// A pipeline saved by a version before the optional "tests" stage, with a stage the user customised.
const legacy = () => [{ ...DEFAULTS[0], stages: DEFAULTS[0].stages.filter((s) => s.id !== 'tests').map((s) => (s.id === 'stories' ? { ...s, name: 'Our stories', prompt: 'Custom prompt' } : { ...s })) }];

test('a saved pipeline from before the tests stage gets it once, after Stories, without touching other stages', () => {
  const saved = legacy();
  const r = migratePipelines(saved, DEFAULTS);
  assert.equal(r.changed, true);
  assert.deepEqual(r.added, [{ pipelineId: 'aidlc', stageId: 'tests' }]);
  const p = r.pipelines[0];
  assert.deepEqual(ids(p), ['refine', 'functional', 'technical', 'stories', 'tests']);
  assert.equal(p.stages.find((s) => s.id === 'tests').optional, true);
  assert.equal(p.stages.find((s) => s.id === 'stories').name, 'Our stories', 'customised stage kept');
  assert.equal(p.stages.find((s) => s.id === 'stories').prompt, 'Custom prompt');
  assert.deepEqual(p.defaultStagesSeen, ids(DEFAULTS[0]));
  assert.deepEqual(ids(saved[0]), ['refine', 'functional', 'technical', 'stories'], 'input not changed');
  // Idempotent: a second pass changes nothing.
  const again = migratePipelines(r.pipelines, DEFAULTS);
  assert.equal(again.changed, false);
  assert.equal(again.pipelines[0], p);
});

test('a stage the user removed is not added back', () => {
  const once = migratePipelines(legacy(), DEFAULTS).pipelines;
  const removed = [{ ...once[0], stages: once[0].stages.filter((s) => s.id !== 'tests') }];
  const r = migratePipelines(removed, DEFAULTS);
  assert.equal(r.changed, false);
  assert.deepEqual(ids(r.pipelines[0]), ['refine', 'functional', 'technical', 'stories']);
  // A first-release stage removed before the record existed stays removed too.
  const old = [{ ...DEFAULTS[0], stages: DEFAULTS[0].stages.filter((s) => !['technical', 'tests'].includes(s.id)) }];
  const r2 = migratePipelines(old, DEFAULTS);
  assert.deepEqual(ids(r2.pipelines[0]), ['refine', 'functional', 'stories', 'tests']);
});

test('only built-in pipelines are touched, and odd data is tolerated', () => {
  const own = { id: 'mine', name: 'Mine', stages: [{ id: 'a' }] };
  const r = migratePipelines([own, { id: 'aidlc' }, null], DEFAULTS);
  assert.equal(r.changed, false);
  assert.equal(r.pipelines[0], own);
  assert.deepEqual(migratePipelines(undefined, DEFAULTS), { pipelines: [], changed: false, added: [], corrected: [] });
  // A new stage goes before the next built-in stage when its predecessors are gone, and a fresh copy is just stamped.
  const r2 = migratePipelines([{ id: 'p', stages: [{ id: 'c' }] }], [{ id: 'p', stages: [{ id: 'b' }, { id: 'c' }] }]);
  assert.deepEqual(ids(r2.pipelines[0]), ['b', 'c']);
  const fresh = migratePipelines(DEFAULTS, DEFAULTS);
  assert.equal(fresh.changed, true);
  assert.deepEqual(fresh.added, []);
  assert.deepEqual(ids(fresh.pipelines[0]), ids(DEFAULTS[0]));
});

test('the store applies the migration to a saved pipelines file on start-up', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-pipelines-'));
  try {
    fs.writeFileSync(path.join(temp, 'pipelines.json'), JSON.stringify(legacy()));
    process.env.LUMEN_DATA = temp;
    const store = require('../lib/store');
    const p = store.pipelines.get('aidlc');
    assert.deepEqual(ids(p), ['refine', 'functional', 'technical', 'stories', 'tests']);
    assert.equal(p.stages.find((s) => s.id === 'stories').name, 'Our stories');
    assert.deepEqual(p.defaultStagesSeen, ids(DEFAULTS[0]));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('whole workflows are added by the store (seed and removed list), not by the stage migration', () => {
  const r = migratePipelines([DEFAULTS[0]], DEFAULTS);
  assert.deepEqual(r.pipelines.map((p) => p.id), ['aidlc']);
  assert.deepEqual(r.added, []);
});

test('built-in stages that shipped with a definition later corrected are replaced, unless the user changed them', () => {
  const triage = DEFAULTS.find((x) => x.id === 'change-triage');
  // Stories and Runbook as they first shipped (keys in another order: the order doesn't matter).
  const oldStories = { output: '04-stories.md', id: 'stories', name: 'Stories', assistantId: 'story-writer', prompt: 'Write implementable stories with acceptance criteria for the change, using {{prev}}. Keep the change request and impact assessment references on every story.' };
  const oldAssess = { ...triage.stages[0] }; // unchanged since it shipped
  const custom = { ...triage.stages[1], prompt: 'Our own architecture review prompt.' };
  const saved = [{ ...triage, defaultStagesSeen: ids(triage), stages: [oldAssess, custom, { ...triage.stages[2] }, oldStories, { ...triage.stages[4] }] }];
  const r = migratePipelines(saved, DEFAULTS);
  assert.equal(r.changed, true);
  assert.deepEqual(r.corrected, [{ pipelineId: 'change-triage', stageId: 'stories' }]);
  const p = r.pipelines[0];
  assert.deepEqual(p.stages.find((x) => x.id === 'stories').after, ['assess', 'adr']);
  assert.equal(p.stages.find((x) => x.id === 'arch').prompt, 'Our own architecture review prompt.', 'a changed stage is kept');
  assert.equal(p.stages[0], oldAssess, 'an unchanged stage is left as it is');
  assert.equal(migratePipelines(r.pipelines, DEFAULTS).changed, false, 'a second pass changes nothing');
  const release = DEFAULTS.find((x) => x.id === 'release');
  const oldRunbook = { id: 'runbook', name: 'Runbook', assistantId: 'runbook-writer', when: { stage: 'readiness', is: ['Go'] }, output: '03-runbook.md', prompt: 'Write the runbook for the release from the cutover plan in {{prev}}. Give step-by-step operating instructions, who to contact, and what to do if a step fails. Save it with save_draft_document.' };
  const fixed = migratePipelines([{ ...release, defaultStagesSeen: ids(release), stages: release.stages.map((x) => (x.id === 'runbook' ? oldRunbook : x)) }], DEFAULTS);
  assert.doesNotMatch(fixed.pipelines[0].stages.find((x) => x.id === 'runbook').prompt, /Save it with save_draft_document/);
  // Saved in the workflow editor, which gives every stage `wordTemplate: ''`: still the stage as it shipped.
  const edited = migratePipelines([{ ...release, defaultStagesSeen: ids(release), stages: release.stages.map((x) => (x.id === 'runbook' ? { ...oldRunbook, wordTemplate: '' } : { ...x, wordTemplate: '' })) }], DEFAULTS);
  assert.deepEqual(edited.corrected, [{ pipelineId: 'release', stageId: 'runbook' }]);
  assert.doesNotMatch(edited.pipelines[0].stages.find((x) => x.id === 'runbook').prompt, /Save it with save_draft_document/);
  // A Word template the person chose is a change of theirs: the stage is kept.
  const templated = migratePipelines([{ ...release, defaultStagesSeen: ids(release), stages: release.stages.map((x) => (x.id === 'runbook' ? { ...oldRunbook, wordTemplate: 'Templates/runbook.dotx' } : x)) }], DEFAULTS);
  assert.deepEqual(templated.corrected, []);
});

test('no built-in prompt tells the agent to save its output with save_draft_document', () => {
  for (const p of DEFAULTS) for (const st of p.stages) assert.doesNotMatch(st.prompt, /Save (it|them) with save_draft_document/, `${p.id}/${st.id}`);
});

// Plan 32: built-in workflow stages whose agent was merged into another. A saved stage still as it shipped gets the new
// agent; one the user changed keeps theirs, which still runs through the retired-agent alias (lib/retired-agents.js).
const { RETIRED } = require('../lib/retired-agents');
const MERGED_STAGES = [
  ['change-triage', 'adr', 'adr-advisor'], ['architecture', 'adrs', 'adr-advisor'],
  ['release', 'cutover', 'cutover-coordinator'], ['release', 'hypercare', 'hypercare-analyst'],
  ['data-mapping', 'profile', 'data-profiler'], ['data-mapping', 'mapping', 'mapping-analyst'],
].filter(([, , old]) => RETIRED[old]);

test('a saved workflow from before an agent merge gets the new agent, unless the user changed the stage', () => {
  assert.ok(MERGED_STAGES.length, 'at least one merged stage to check');
  for (const [pid, sid, old] of MERGED_STAGES) {
    const shipped = DEFAULTS.find((p) => p.id === pid);
    const now = shipped.stages.find((s) => s.id === sid);
    assert.equal(now.assistantId, RETIRED[old].to, `${pid}/${sid} ships with ${RETIRED[old].to}`);
    const before = { ...shipped, defaultStagesSeen: shipped.stages.map((s) => s.id), stages: shipped.stages.map((s) => (s.id === sid ? { ...s, assistantId: old } : { ...s })) };
    const r = migratePipelines([before], DEFAULTS);
    assert.equal(r.pipelines[0].stages.find((s) => s.id === sid).assistantId, RETIRED[old].to, `${pid}/${sid} as it shipped is upgraded`);
    const asSaved = { ...before, stages: before.stages.map((s) => ({ ...s, wordTemplate: s.wordTemplate || '' })) };
    assert.equal(migratePipelines([asSaved], DEFAULTS).pipelines[0].stages.find((s) => s.id === sid).assistantId, RETIRED[old].to, `${pid}/${sid} saved from the editor is upgraded`);
    const edited = { ...before, stages: before.stages.map((s) => (s.id === sid ? { ...s, prompt: `${s.prompt} Keep it short.` } : s)) };
    assert.equal(migratePipelines([edited], DEFAULTS).pipelines[0].stages.find((s) => s.id === sid).assistantId, old, `${pid}/${sid} changed by the user keeps its agent`);
  }
});
