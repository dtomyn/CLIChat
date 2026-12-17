// Conditions and gates from facts Lumen counts in stage outputs (plan 20).
// The stand-in engine writes a placeholder for each stage; the specs then write the outputs they need and click
// "Count again", so the counting, the Facts box, the blocked gate and the editor rows are real.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');
const stage = (id, extra = {}) => ({ id, name: extra.name || id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
const UNCOVERED = { fact: 'uncoveredIds', of: 'design', op: '>', value: 0 };

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'facts-brief.md'), '# Brief\n');
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah' } })).ok()).toBeTruthy();
});

// Requirements (approved, REQ-01..03), then a design in review that covers only REQ-01 and REQ-02.
async function countedRun(request, name) {
  const created = await request.post('/api/pipelines', { data: { name, stages: [
    stage('reqs', { name: 'Requirements' }),
    stage('design', { name: 'Design' }),
    stage('fix', { name: 'Close gaps', when: UNCOVERED }),
  ], gateCheck: { blockOn: [UNCOVERED] } } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const run = await (await request.post('/api/runs', { data: { pipelineId: (await created.json()).id, name: `${name} ${Date.now()}`, workspace: PROJECT, sources: ['facts-brief.md'] } })).json();
  const get = async () => (await (await request.get(`/api/runs/${run.id}`)).json());
  const finish = async (id, text) => {
    expect((await request.post(`/api/runs/${run.id}/stages/${id}/start`, { data: {} })).ok()).toBeTruthy();
    await expect.poll(async () => (await get()).stages.find((s) => s.id === id).status, { timeout: 15_000 }).toBe('review');
    fs.writeFileSync(run.stages.find((s) => s.id === id).outputPath, text);
  };
  await finish('reqs', '# Requirements\n\n- REQ-01 Renew online\n- REQ-02 Pay by card\n- REQ-03 Confirmation email\n');
  expect((await request.post(`/api/runs/${run.id}/stages/reqs/approve`, { data: {} })).ok()).toBeTruthy();
  await finish('design', '# Design\n\n| ID | Element | Traces to |\n| --- | --- | --- |\n| FD-01 | Renewal form | REQ-01 |\n| FD-02 | Payment | REQ-02 |\n\n## Open questions\n\n- Who signs off the wording?\n');
  return { run, get };
}

test('the Facts box names the uncovered ID and its line, and a blocked gate needs a reason', async ({ page, request }) => {
  const { run, get } = await countedRun(request, 'Counted design');
  await page.goto(`/#run/${run.id}`);
  await page.locator('.flow-node', { hasText: 'Design' }).first().click();
  await expect(page.locator('#view h2')).toHaveText('Design');
  await page.getByRole('button', { name: 'Count again' }).click();
  const facts = page.locator('.run-facts');
  await expect(facts).toContainText('1 ID from the inputs not mentioned in the output');
  await expect(facts.locator('.fact-ref', { hasText: 'REQ-03' })).toBeVisible();
  // The approved requirements start with the two-line stamp, so REQ-03 is on line 7 of reqs.md.
  await expect(facts).toContainText('reqs.md:7');
  await expect(facts).toContainText('1 open question');
  await expect(page.locator('.run-blocked')).toContainText('more than 0 IDs from the inputs that the output never mentions (now 1)');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-facts-blocked.png') });

  await page.getByRole('button', { name: 'Approve anyway…' }).click();
  const dialog = page.locator('.modal');
  await expect(dialog.locator('.modal-head h2')).toHaveText('Approve anyway?');
  await dialog.getByRole('button', { name: 'Approve anyway' }).click();
  await expect(dialog).toHaveCount(1); // no reason, no approval
  await dialog.locator('#overrideReason').fill('REQ-03 moves to the next release.');
  await dialog.getByRole('button', { name: 'Approve anyway' }).click();
  await expect(page.locator('.run-override')).toContainText('Approved anyway by Priya Shah');
  await expect(page.locator('.run-override')).toContainText('REQ-03 moves to the next release.');
  const design = (await get()).stages.find((s) => s.id === 'design');
  expect(design.status).toBe('approved');
  expect(design.gateOverride).toMatchObject({ by: 'Priya Shah', reason: 'REQ-03 moves to the next release.' });
  // The design left a requirement uncovered, so "Close gaps" is still needed.
  expect((await get()).stages.find((s) => s.id === 'fix').status).toBe('pending');
});

test('the editor shows fact conditions and blocking checks, and saves a combined condition', async ({ page, request }) => {
  await countedRun(request, 'Counted editor');
  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: 'Counted editor' }).getByRole('button', { name: 'Customize' }).click();
  const editor = page.locator('.pipeline-editor');
  const fix = editor.locator('.pipeline-stage', { hasText: 'Close gaps' });
  await fix.locator('[data-toggle-stage]').click();
  // Conditions are under the stage's "More options" (intent 77), which says how many are in use.
  await expect(fix.locator('[data-more] > summary')).toHaveText('More options · 1 in use');
  await fix.locator('[data-more] > summary').click();
  const when = fix.locator('.pipeline-when');
  await expect(when.locator('[data-cond-source]')).toHaveValue('f:design');
  await expect(when.locator('[data-cond-fact]')).toHaveValue('uncoveredIds');
  await expect(when.locator('[data-cond-op]')).toHaveValue('>');
  await expect(editor.locator('[data-block-row] [data-cond-fact]')).toHaveValue('uncoveredIds');
  await expect(editor.locator('[data-block-row] [data-block-of]')).toHaveValue('design');
  // A second condition: Requirements has more than 2 open questions; either may hold.
  await when.getByRole('button', { name: 'Add another condition' }).click();
  const rows = fix.locator('[data-cond-row]');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).locator('[data-cond-source]').selectOption('f:reqs');
  await rows.nth(1).locator('[data-cond-fact]').selectOption('openQuestions');
  await rows.nth(1).locator('[data-cond-value]').fill('2');
  await fix.locator('[data-when-combine]').selectOption('any');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-facts-editor.png') });
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === 'Counted editor');
  expect(saved.stages[2].when).toEqual({ any: [UNCOVERED, { fact: 'openQuestions', of: 'reqs', op: '>', value: 2 }] });
  expect(saved.gateCheck).toEqual({ blockOn: [UNCOVERED] });
});

test('decision conditions still edit as before, and a stage can take the "anything else" route', async ({ page, request }) => {
  const created = await request.post('/api/pipelines', { data: { name: 'Routed editor', stages: [
    stage('triage', { name: 'Triage', choices: ['Minor', 'Major', 'Unsure'] }),
    stage('major', { name: 'Major path', when: { stage: 'triage', is: ['Major'] } }),
    stage('other', { name: 'Other path', after: ['triage'] }),
  ] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: 'Routed editor' }).getByRole('button', { name: 'Customize' }).click();
  const editor = page.locator('.pipeline-editor');
  const major = editor.locator('.pipeline-stage[data-stage-id="major"]');
  await major.locator('[data-toggle-stage]').click();
  await major.locator('[data-more] > summary').click();
  await expect(major.locator('[data-cond-source]')).toHaveValue('d:triage');
  await expect(major.locator('[data-cond-is="Major"]')).toBeChecked();
  await expect(major.locator('[data-cond-is="Minor"]')).not.toBeChecked();
  await major.locator('[data-cond-is="Unsure"]').check();
  const other = editor.locator('.pipeline-stage[data-stage-id="other"]');
  await other.locator('[data-toggle-stage]').click();
  await other.locator('[data-more] > summary').click();
  await expect(other.locator('.pipeline-when')).toContainText('Always runs.');
  await other.getByRole('button', { name: 'Add a condition' }).click();
  await expect(other.locator('[data-cond-source]')).toHaveValue('d:triage');
  await other.locator('[data-cond-otherwise]').check();
  await expect(other.locator('[data-cond-is="Minor"]')).toBeDisabled();
  await expect(editor.locator('#pipelineFlow .flow-node', { hasText: 'Other path' })).toContainText('if anything else');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === 'Routed editor');
  expect(saved.stages[1].when).toEqual({ stage: 'triage', is: ['Major', 'Unsure'] });
  expect(saved.stages[2].when).toEqual({ stage: 'triage', otherwise: true });
  expect(saved.stages[2].after).toEqual(['triage']); // its own "Starts after", kept
});

test('moving on at the round limit asks for a reason when a check blocks approval', async ({ page, request }) => {
  const created = await request.post('/api/pipelines', { data: { name: 'Loop with gate', stages: [
    stage('design', { name: 'Design' }),
    stage('review', { name: 'Design review', choices: ['Needs changes', 'Looks good'], loops: { choice: 'Needs changes', to: 'design', max: 1 } }),
  ], gateCheck: { blockOn: [{ fact: 'wordCount', of: 'review', op: '>', value: 0 }] } } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const run = await (await request.post('/api/runs', { data: { pipelineId: (await created.json()).id, name: `Loop gate ${Date.now()}`, workspace: PROJECT, sources: ['facts-brief.md'] } })).json();
  const get = async (id) => (await (await request.get(`/api/runs/${run.id}`)).json()).stages.find((s) => s.id === id);
  for (const id of ['design', 'review']) {
    expect((await request.post(`/api/runs/${run.id}/stages/${id}/start`, { data: {} })).ok()).toBeTruthy();
    await expect.poll(async () => { const s = await get(id); return s.status === 'review' && !s.counting; }, { timeout: 15_000 }).toBe(true);
    // The review's words block its approval; the design is approved as usual.
    if (id === 'design') expect((await request.post(`/api/runs/${run.id}/stages/design/approve`, { data: {} })).ok()).toBeTruthy();
  }
  await page.goto(`/#run/${run.id}`);
  await page.locator('.flow-node', { hasText: 'Design review' }).click();
  await expect(page.locator('#view h2')).toHaveText('Design review');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('.modal .modal-head h2')).toHaveText('This review allows one round');
  await page.locator('.modal').getByRole('button', { name: 'Move on' }).click();
  const dialog = page.locator('.modal');
  await expect(dialog.locator('.modal-head h2')).toHaveText('Approve anyway?');
  await dialog.locator('#overrideReason').fill('The findings can wait for the next release.');
  await dialog.getByRole('button', { name: 'Approve anyway' }).click();
  await expect(page.locator('.run-override')).toContainText('Approved anyway by Priya Shah');
  const review = await get('review');
  expect(review.status).toBe('approved');
  expect(review.gateOverride.reason).toBe('The findings can wait for the next release.');
  expect((await get('design')).loopHistory.map((h) => h.outcome)).toEqual(['moved-on']);
});
