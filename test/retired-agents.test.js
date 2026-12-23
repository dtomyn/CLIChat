// Plan 32 / intent 102: built-in agents that were merged into another (or became prompts) keep old chats, workflows,
// schedules and prompts working through an alias map, and a saved copy is removed or kept as the user's own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const { resolveAgentId, agentFor, RETIRED } = require('../lib/retired-agents');
const builtinAgents = require('../lib/builtin-agents');

const fakeStore = (ids) => ({ assistants: { get: (id) => (ids.includes(id) ? { id } : undefined) } });

test('a retired id resolves to the agent that took over its work', () => {
  const map = { 'adr-advisor': { to: 'architecture-reviewer' } };
  assert.equal(resolveAgentId('adr-advisor', fakeStore(['lumen', 'architecture-reviewer']), map), 'architecture-reviewer');
});

test('a saved copy under the old id wins over the alias (D3)', () => {
  const map = { 'adr-advisor': { to: 'architecture-reviewer' } };
  assert.equal(resolveAgentId('adr-advisor', fakeStore(['lumen', 'adr-advisor', 'architecture-reviewer']), map), 'adr-advisor');
});

test('aliases are followed up to three steps; loops and unknown ids give Lumen', () => {
  const s = fakeStore(['lumen', 'c']);
  assert.equal(resolveAgentId('a', s, { a: { to: 'b' }, b: { to: 'c' } }), 'c');
  assert.equal(resolveAgentId('a', s, { a: { to: 'b' }, b: { to: 'a' } }), 'lumen');
  assert.equal(resolveAgentId('a', s, { a: { to: 'b' }, b: { to: 'x' }, x: { to: 'y' }, y: { to: 'c' } }), 'lumen', 'more than three steps');
  assert.equal(resolveAgentId('nobody', s, {}), 'lumen');
  assert.equal(resolveAgentId('', s, {}), 'lumen');
  assert.equal(resolveAgentId(undefined, s, {}), 'lumen');
  assert.equal(resolveAgentId('c', s, {}), 'c');
});

test('every alias names a shipped agent, and no retired id still ships', () => {
  const shipped = new Set(builtinAgents.all().map((a) => a.id));
  for (const [id, r] of Object.entries(RETIRED)) {
    assert.ok(!shipped.has(id), `${id} is retired but still ships`);
    assert.ok(shipped.has(r.to), `${id} points at ${r.to}, which does not ship`);
    assert.ok(['merged', 'prompt'].includes(r.kind), `${id} has kind merged or prompt`);
    assert.ok(typeof r.name === 'string' && r.name, `${id} keeps its old name for the notices`);
    assert.ok(typeof r.category === 'string' && r.category, `${id} keeps its old category, to tell an unchanged copy`);
  }
});

test('every Foundry agent falls back to a regular agent that ships (directly or through an alias)', () => {
  const all = builtinAgents.all();
  const shipped = new Set(all.map((a) => a.id));
  const has = { assistants: { get: (id) => (shipped.has(id) ? { id } : undefined) } };
  for (const a of all.filter((x) => x.foundry?.agent)) {
    assert.ok(a.foundry.fallback, `${a.id} has foundry.fallback`);
    const to = resolveAgentId(a.foundry.fallback, has);
    assert.ok(shipped.has(to) && to !== 'lumen' || a.foundry.fallback === 'lumen', `${a.id} falls back to ${a.foundry.fallback}, which resolves to ${to}`);
    assert.ok(!all.find((x) => x.id === to)?.foundry?.agent, `${a.id} falls back to a regular agent`);
  }
});

test('every Foundry agent is in a category that exists', () => {
  for (const a of builtinAgents.all().filter((x) => x.foundry?.agent)) assert.ok(builtinAgents.CATEGORIES.includes(a.category), `${a.id}: ${a.category}`);
});

// ---- start-up retirement, on a throw-away data folder with a pretend retired agent

const run = (data, code, map) => {
  const r = spawnSync(process.execPath, ['-e', `const MAP = ${JSON.stringify(map)};\n${code}`], { cwd: ROOT, env: { ...process.env, LUMEN_DATA: data }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null;
};
const MAP = { 'old-helper': { to: 'project-partner', since: 'test', kind: 'merged', name: 'Old Helper' }, 'old-coach': { to: 'lumen', since: 'test', kind: 'prompt', name: 'Old Coach' } };
const RETIRE = `
  const store = require('./lib/store');
  const { retire } = require('./lib/retired-agents');
  console.log(JSON.stringify(retire(store, MAP)));
`;
const seed = (data, items, recorded) => {
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  for (const a of items) fs.writeFileSync(path.join(data, 'agents', `${a.id}.json`), JSON.stringify(a));
  if (recorded) fs.writeFileSync(path.join(data, 'builtins.json'), JSON.stringify({ agents: recorded }));
};

test('start-up: an unchanged copy goes, a changed one is kept as the user\'s own, and a second start does nothing', () => {
  const { fingerprint } = require('../lib/builtin-updates');
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retired-')), 'data');
  const helper = { id: 'old-helper', name: 'Old Helper', builtin: true, category: 'Projects', instructions: 'Shipped text' };
  const coach = { id: 'old-coach', name: 'Old Coach', builtin: true, category: 'Analysis', instructions: 'Shipped text', updatedAt: 5 };
  // old-helper was never saved by the user (no updatedAt); old-coach was edited after the shipped one was recorded.
  seed(data, [helper, { ...coach, instructions: 'My own text' }], { 'old-helper': fingerprint(helper), 'old-coach': fingerprint(coach) });
  const first = run(data, RETIRE, MAP);
  assert.deepEqual(first, { removed: ['old-helper'], kept: ['old-coach'] });
  assert.ok(!fs.existsSync(path.join(data, 'agents', 'old-helper.json')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'assistants.removed.json'), 'utf8')), ['old-helper']);
  const kept = JSON.parse(fs.readFileSync(path.join(data, 'agents', 'old-coach.json'), 'utf8'));
  assert.equal(kept.builtin, false);
  assert.equal(kept.category, 'My agents');
  assert.equal(kept.instructions, 'My own text');
  const recorded = JSON.parse(fs.readFileSync(path.join(data, 'builtins.json'), 'utf8'));
  assert.deepEqual(recorded.retiredNotice, ['old-coach']);
  assert.ok(!('old-helper' in recorded.agents) && !('old-coach' in recorded.agents), 'their fingerprints go');
  assert.deepEqual(run(data, RETIRE, MAP), { removed: [], kept: [] });
});

test('start-up: a copy edited back to the shipped text counts as unchanged', () => {
  const { fingerprint } = require('../lib/builtin-updates');
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retired-')), 'data');
  const helper = { id: 'old-helper', name: 'Old Helper', builtin: true, category: 'Projects', instructions: 'Shipped text' };
  seed(data, [{ ...helper, updatedAt: 9 }], { 'old-helper': fingerprint(helper) });
  assert.deepEqual(run(data, RETIRE, MAP), { removed: ['old-helper'], kept: [] });
});

test('a check that needs an agent finds a retired one and refuses an id nobody knows', () => {
  const s = fakeStore(['lumen', 'architecture-reviewer']);
  assert.equal(agentFor('adr-advisor', s).id, 'architecture-reviewer');
  assert.equal(agentFor('lumen', s).id, 'lumen');
  assert.equal(agentFor('no-such-agent', s), undefined);
  assert.equal(agentFor('', s), undefined);
});

test('start-up: a copy edited outside Lumen is kept, and an unchanged one from before categories goes', () => {
  const { fingerprint } = require('../lib/builtin-updates');
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retired-')), 'data');
  const map = { ...MAP, 'old-helper': { ...MAP['old-helper'], category: 'Projects' }, 'old-coach': { ...MAP['old-coach'], category: 'Analysis' } };
  const helper = { id: 'old-helper', name: 'Old Helper', builtin: true, instructions: 'Shipped text' };
  const coach = { id: 'old-coach', name: 'Old Coach', builtin: true, category: 'Analysis', instructions: 'Shipped text' };
  // Neither has an updatedAt. The recorded fingerprints are of the shipped versions, category included.
  seed(data, [helper, { ...coach, instructions: 'Edited in Notepad' }], { 'old-helper': fingerprint({ ...helper, category: 'Projects' }), 'old-coach': fingerprint(coach) });
  assert.deepEqual(run(data, RETIRE, map), { removed: ['old-helper'], kept: ['old-coach'] });
});

test('Restore defaults does not bring back a retired agent, and the store never seeds one', () => {
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retired-')), 'data');
  const ids = run(data, `
    const store = require('./lib/store');
    store.assistants.reset();
    store.assistants.reset({ removeMine: true });
    console.log(JSON.stringify(store.assistants.all().map((a) => a.id)));
  `, {});
  for (const id of Object.keys(RETIRED)) assert.ok(!ids.includes(id), `${id} came back`);
});

test('the notice lists kept copies once, with where their work went, and clears', () => {
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retired-')), 'data');
  seed(data, [{ id: 'old-helper', name: 'Old Helper', builtin: true, instructions: 'Mine', updatedAt: 3 }], {});
  const out = run(data, `
    const store = require('./lib/store');
    const r = require('./lib/retired-agents');
    r.retire(store, MAP);
    const before = r.notice(store, MAP);
    r.clearNotice(store);
    console.log(JSON.stringify({ before, after: r.notice(store, MAP) }));
  `, MAP);
  assert.deepEqual(out.before, [{ id: 'old-helper', name: 'Old Helper', to: 'project-partner', toName: 'Project Partner' }]);
  assert.deepEqual(out.after, []);
});

// ---- shipped content names no retired agent

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('no shipped file other than retired-agents.json names a retired agent', () => {
  const files = ['agents', 'defaults', 'lib', 'public', 'tour'].flatMap((d) => walk(path.join(ROOT, d)))
    .filter((f) => /\.(js|json|html|css)$/.test(f) && path.basename(f) !== 'retired-agents.json');
  for (const id of Object.keys(RETIRED)) {
    const quoted = new RegExp(`["'\`/]${id}["'\`.]`);
    // A Contoso agent's foundry.fallback keeps the id it was given; it resolves through the alias like stored data.
    const text = (f) => fs.readFileSync(f, 'utf8').replace(/"fallback": "[^"]*"/g, '');
    const hits = files.filter((f) => quoted.test(text(f))).map((f) => path.relative(ROOT, f));
    assert.deepEqual(hits, [], `${id} is still named`);
  }
});

test('every shipped prompt, guided task and workflow stage names an agent that ships', () => {
  const shipped = new Set(builtinAgents.all().map((a) => a.id));
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'defaults', f), 'utf8'));
  for (const p of read('prompts.json')) assert.ok(!p.agentId || shipped.has(p.agentId), `prompt ${p.id}: ${p.agentId}`);
  for (const r of read('recipes.json')) assert.ok(!r.assistantId || shipped.has(r.assistantId), `guided task ${r.id}: ${r.assistantId}`);
  for (const w of read('pipelines.json')) {
    for (const s of w.stages || []) assert.ok(!s.assistantId || shipped.has(s.assistantId), `workflow ${w.id} stage ${s.id}: ${s.assistantId}`);
    if (w.gateCheck?.assistantId) assert.ok(shipped.has(w.gateCheck.assistantId), `workflow ${w.id} check: ${w.gateCheck.assistantId}`);
  }
});

test('the prompts that replace the persona agents are there', () => {
  const ids = JSON.parse(fs.readFileSync(path.join(ROOT, 'defaults', 'prompts.json'), 'utf8')).map((p) => p.id);
  for (const id of ['qp-more-confident', 'qp-executive-update', 'qp-polite-follow-up', 'qp-stories-for-a-feature', 'qp-gaps-and-risks', 'qp-map-a-process', 'qp-whats-in-my-spreadsheets', 'qp-outliers']) assert.ok(ids.includes(id), id);
});
