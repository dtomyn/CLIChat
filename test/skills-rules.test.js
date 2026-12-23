// Plan 32 phase 2: a tool's rules live in the skill, so they apply to every agent with that skill (Lumen and the user's
// own agents included), not only to the agent that used to carry them.
const test = require('node:test');
const assert = require('node:assert/strict');
const skills = require('../lib/skills');
const builtinAgents = require('../lib/builtin-agents');

const MOVED = {
  'ms-project': ['## query_plan rules'],
  'release-cutover': ['## cutover_status rules', '## save_draft_document rules for runbooks', '## hypercare_trends rules'],
  'security-saa': ['## analyze_controls rules for evidence (CAE)', '## save_draft_document rules for the Security Design Document'],
  'data-engineering': ['## profile_data rules', '## write_sttm rules'],
  architecture: ['## index_adrs rules', '## propose_inventory_updates rules'],
  'integration-design': ['## write_openapi rules'],
};
const skill = (id) => skills.all().find((s) => s.id === id);

test('each skill carries the tool rules moved into it', () => {
  for (const [id, headings] of Object.entries(MOVED)) {
    const s = skill(id);
    assert.ok(s, `${id} exists`);
    for (const h of headings) assert.ok(s.body.includes(h), `${id} has "${h}"`);
  }
});

test('the rules reach the prompt of any agent with the skill, Lumen included', () => {
  const lumen = builtinAgents.all().find((a) => a.id === 'lumen');
  const prompt = skills.promptFor(skills.resolve(lumen.skills, []), 'read');
  assert.ok(prompt.includes('## query_plan rules'), 'Lumen has ms-project, so it gets the query_plan rules');
  assert.ok(prompt.includes('Never estimate or round dates or counts'));
  // A user's own agent with just one of the skills.
  for (const [id, headings] of Object.entries(MOVED)) {
    const p = skills.promptFor(skills.resolve([id], []), 'read');
    for (const h of headings) assert.ok(p.includes(h), `an agent with ${id} gets "${h}"`);
  }
});

test('the plan question rules do not take over what the other plan tools are for', () => {
  const rules = skill('ms-project').body.split('## query_plan rules')[1];
  assert.doesNotMatch(rules, /For every question/);
  for (const tool of ['analyze_project_plan', 'model_scenario', 'analyze_capacity', 'plan_lookahead']) assert.ok(rules.includes(tool), `${tool} keeps its own questions`);
});
