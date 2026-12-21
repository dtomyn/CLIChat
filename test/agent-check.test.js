// Agent builder guidance (public/js/agent-check.js): when a new agent looks like a one-off prompt, and the line that
// says which capabilities "Draft it" switched on. The module is a browser ES module with no imports, so it is loaded as one here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const load = () => import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(ROOT, 'public/js/agent-check.js'), 'utf8'))}`);
const base = { skills: [], access: '', starters: ['', '', ''], instructions: 'Summarize this document in five bullets for my sponsor.' };

test('a bare task with nothing else set looks like a prompt', async () => {
  assert.equal((await load()).looksLikePrompt(base), true);
});

test('leading spaces, "Please" and case do not matter', async () => {
  const { looksLikePrompt } = await load();
  for (const i of ['  summarize the attached notes', 'Please write a status email', 'PLEASE Turn this into a table']) assert.equal(looksLikePrompt({ ...base, instructions: i }), true, i);
});

test('"Please," with a comma, and "help me", read as a task', async () => {
  const { looksLikePrompt } = await load();
  for (const i of ['Please, summarize these notes', 'please,write a status email', 'Help me write a status email', 'help me to plan the release']) assert.equal(looksLikePrompt({ ...base, instructions: i }), true, i);
  assert.equal(looksLikePrompt({ ...base, instructions: 'Helpful reviewer for test plans' }), false);
  assert.equal(looksLikePrompt({ ...base, instructions: 'Help users plan releases' }), false);
});

test('analyze, find, identify and check start a task too', async () => {
  const { looksLikePrompt } = await load();
  for (const i of ['Analyze this budget', 'Analyse the survey results', 'Find the risks in this plan', 'Identify blockers', 'Check this email for tone']) assert.equal(looksLikePrompt({ ...base, instructions: i }), true, i);
});

test('any skill, access choice or real starter makes it an agent', async () => {
  const { looksLikePrompt } = await load();
  assert.equal(looksLikePrompt({ ...base, skills: ['excel'] }), false);
  assert.equal(looksLikePrompt({ ...base, access: 'read' }), false);
  assert.equal(looksLikePrompt({ ...base, starters: ['Review my plan', '', ''] }), false);
});

test('blank-only starters count as none', async () => {
  assert.equal((await load()).looksLikePrompt({ ...base, starters: ['  ', '', ' '] }), true);
});

test('persona-style, long or empty instructions are not a prompt', async () => {
  const { looksLikePrompt } = await load();
  assert.equal(looksLikePrompt({ ...base, instructions: 'You are a QA lead. Write test cases as tables.' }), false);
  assert.equal(looksLikePrompt({ ...base, instructions: 'Write ' + 'x'.repeat(300) }), false);
  assert.equal(looksLikePrompt({ ...base, instructions: '   ' }), false);
  assert.equal(looksLikePrompt({ ...base, instructions: 'Writers block helper' }), false);
});

test('missing fields are tolerated', async () => {
  assert.equal((await load()).looksLikePrompt({ instructions: 'List the risks in this plan' }), true);
});

test('draft note names the skills or says none', async () => {
  const { draftSkillsNote } = await load();
  assert.equal(draftSkillsNote(['Excel workbooks', 'Meeting → RAID log']), 'Lumen switched on: Excel workbooks, Meeting → RAID log. Change them below.');
  assert.equal(draftSkillsNote([]), "Lumen didn't switch any on. Add any it needs below.");
});

const list = [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Zed' }, { id: 'c', title: 'beta' }];

test('switched-on capabilities come first, each part alphabetical', async () => {
  const { orderSkills } = await load();
  assert.deepEqual(orderSkills(list, ['b']).map((s) => s.id), ['b', 'a', 'c']);
  assert.deepEqual(orderSkills(list, []).map((s) => s.id), ['a', 'c', 'b']);
  assert.deepEqual(orderSkills(list, ['c', 'b']).map((s) => s.id), ['c', 'b', 'a']);
});

test('search matches title or description, ignoring case and spaces', async () => {
  const { skillMatches } = await load();
  assert.equal(skillMatches({ title: 'Excel workbooks' }, '  EXCEL '), true);
  assert.equal(skillMatches({ title: 'Release', description: 'Cutover runbooks' }, 'runbook'), true);
  assert.equal(skillMatches({ title: 'X' }, 'zzz'), false);
  assert.equal(skillMatches({ title: 'X' }, '  '), true);
});
