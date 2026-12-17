// Find (Ctrl+K): which items match a search and in what order (public/js/find-match.js), on the shipped agents,
// guided tasks, prompts and workflows. The module is a browser ES module with no imports, so it is loaded as one here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const load = () => import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(ROOT, 'public/js/find-match.js'), 'utf8'))}`);
const agents = fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', f), 'utf8')));
const recipes = require('../defaults/recipes.json');
const prompts = require('../defaults/prompts.json');
const pipelines = require('../defaults/pipelines.json');
const day = 86400000;
const convs = [
  { id: 'c1', title: 'Budget questions', preview: 'The Q3 forecast', updatedAt: Date.now() - 3 * day },
  { id: 'c2', title: 'Status for the steering group', preview: 'Here is the draft', updatedAt: Date.now() - 2 * day },
  { id: 'c3', title: 'Release notes', preview: 'Our status this week is amber', updatedAt: Date.now() - day },
  { id: 'c4', title: 'Hello', preview: '', updatedAt: Date.now() },
];
const src = { agents, recipes, prompts, pipelines, convs, pinnedAgents: ['budget-controller', 'no-such-agent'] };
const group = (groups, key) => groups.find((g) => g.key === key);
const names = (g) => (g ? g.rows.map((r) => r.name) : []);

test('"status" lists the guided task, the agent and the chats, each under its own heading', async () => {
  const { findGroups, LIMIT } = await load();
  const groups = findGroups(src, 'status', { expanded: new Set(['tasks', 'agents']) });
  assert.deepEqual(groups.map((g) => g.label).slice(0, 2), ['Agents', 'Guided tasks']);
  assert.ok(names(group(groups, 'tasks')).includes('Weekly executive status'));
  assert.ok(names(group(groups, 'agents')).includes('Program Status Report (Contoso)'));
  // Chats keep newest first, whether the word is in the title or the last message.
  assert.deepEqual(names(group(groups, 'chats')), ['Release notes', 'Status for the steering group']);
  // Cut to five rows until the group is expanded; the total still counts every match.
  const cut = group(findGroups(src, 'status'), 'tasks');
  assert.ok(cut.total > LIMIT);
  assert.equal(cut.rows.length, LIMIT);
});

test('"plan health" finds Project health check: one word in the name, the other in the category', async () => {
  const { findGroups } = await load();
  const tasks = group(findGroups(src, 'plan health'), 'tasks');
  assert.equal(tasks.rows[0].name, 'Project health check');
  assert.equal(tasks.rows[0].sub, 'Project plans');
});

test('rows whose name holds every word come first, then A to Z', async () => {
  const { rank } = await load();
  const rows = [
    { name: 'Zeta report', text: 'zeta report budget' },
    { name: 'Alpha', text: 'alpha the budget report' },
    { name: 'Budget report', text: 'budget report' },
    { name: 'A budget report', text: 'a budget report' },
    { name: 'Other', text: 'nothing' },
  ];
  assert.deepEqual(rank(rows, ['budget', 'report']).map((r) => r.name), ['A budget report', 'Budget report', 'Alpha', 'Zeta report']);
  assert.deepEqual(rank(rows, ['budget'], { keepOrder: true }).map((r) => r.name), ['Zeta report', 'Alpha', 'Budget report', 'A budget report']);
});

test('an empty box starts with "Start a new chat", then three recent chats and the pinned agents', async () => {
  const { findGroups } = await load();
  const groups = findGroups(src, '   ');
  assert.equal(groups[0].rows[0].kind, 'new');
  assert.deepEqual(names(group(groups, 'recent')), ['Hello', 'Release notes', 'Status for the steering group']);
  assert.deepEqual(names(group(groups, 'pinned')), ['Budget Controller']); // an unknown pinned id is skipped
});

test('nothing matching gives no groups; the Go to list matches its labels; lists may be missing', async () => {
  const { findGroups } = await load();
  assert.deepEqual(findGroups(src, 'zzz no such thing'), []);
  assert.deepEqual(names(group(findGroups(src, 'keyboard'), 'go')), ['Keyboard shortcuts']);
  assert.deepEqual(findGroups({}, 'status'), []); // the lists still loading
  // Workflows match a stage name and say how many stages they have.
  const wf = pipelines[0], stage = wf.stages[wf.stages.length - 1].name;
  const hit = group(findGroups(src, stage), 'workflows').rows.find((r) => r.id === wf.id);
  assert.equal(hit.sub, `${wf.stages.length} stages`);
});

test('a guided task carries the Lumen only mark when the helper says so', async () => {
  const { findGroups } = await load();
  const groups = findGroups({ ...src, lumenOnly: (r) => r.access === 'edit' }, 'weekly executive status');
  const row = group(groups, 'tasks').rows.find((r) => r.name === 'Weekly executive status');
  assert.equal(row.badge, true);
});

test('chats found by what was said come after the title matches; one already listed is not repeated unless the match is older', async () => {
  const { findGroups, plainExcerpt } = await load();
  const chatHits = [
    { id: 'c3', title: 'Release notes', messageId: 'm9', excerpt: 'status', more: 0, last: true }, // already listed by its preview
    { id: 'c1', title: 'Budget questions', messageId: 'm2', excerpt: 'a <b>status</b> &amp; &lt;more&gt;', more: 2, last: false },
    { id: 'c9', title: 'Elsewhere', messageId: 'm1', excerpt: 'the <b>status</b>', more: 0, last: true },
  ];
  const rows = group(findGroups({ ...src, chatHits }, 'status', { expanded: new Set(['chats']) }), 'chats').rows;
  assert.deepEqual(rows.map((r) => r.id), ['c3', 'c2', 'c1', 'c9']);
  const older = rows.find((r) => r.id === 'c1');
  assert.equal(older.messageId, 'm2');
  assert.equal(older.sub, 'a status & <more> (+2 more in this chat)');
  assert.equal(plainExcerpt('x <b>y</b>'), 'x y');
});
