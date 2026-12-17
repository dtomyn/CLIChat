// Stage kinds (plan 24). Run settings: the editor declares them and a condition on one, run setup asks for them
// (a required one left empty stops the run), the run page shows them, and the stage instructions get the value.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'settings-brief.md'), '# Brief\n');
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah', workspace: PROJECT } })).ok()).toBeTruthy();
});

test('run settings are declared in the editor, asked for at run start, shown on the run page and filled into instructions', async ({ page, request }) => {
  const name = `Release flow ${Date.now()}`;
  await page.goto('/#runs');
  await page.getByRole('button', { name: 'Create workflow' }).click();
  const dialog = page.locator('.modal');
  await dialog.locator('#pipelineName').fill(name);

  // Two run settings: a required release name, and a region with choices (under "Checks and run settings", intent 77).
  await dialog.locator('[data-checks] > summary').click();
  await dialog.getByRole('button', { name: 'Add a run setting' }).click();
  let row = dialog.locator('[data-input-row]').nth(0);
  await row.locator('[data-input-label]').fill('Release name');
  await row.locator('[data-input-id]').fill('release');
  await row.locator('[data-input-required]').check();
  await expect(row.locator('.pipeline-input-hint')).toContainText('{{input.release}}');
  await dialog.getByRole('button', { name: 'Add a run setting' }).click();
  row = dialog.locator('[data-input-row]').nth(1);
  await row.locator('[data-input-label]').fill('Region');
  await row.locator('[data-input-id]').fill('region');
  await row.locator('[data-input-choices]').fill('EU\nUK');
  await row.locator('[data-input-choices]').blur();
  await dialog.locator('.pipeline-inputs').screenshot({ path: path.join(SHOTS, 'workflow-run-settings-fields.png') });

  // The first stage writes for the release; a second stage runs only for the UK.
  await dialog.locator('.pipeline-stage').nth(0).locator('[data-stage-field="prompt"]').fill('Write notes for {{input.release}} from {{sources}}');
  await dialog.getByRole('button', { name: 'Add stage' }).click();
  const second = dialog.locator('.pipeline-stage').nth(1);
  // Each run setting has a chip above the instructions.
  await expect(second.locator('.pipeline-chips')).toContainText('Release name');
  await second.locator('[data-more] > summary').click();
  await second.getByRole('button', { name: 'Add a condition' }).click();
  await second.locator('[data-cond-source]').selectOption('i:region');
  await dialog.locator('.pipeline-stage').nth(1).locator('[data-cond-in="UK"]').check();
  await expect(dialog.locator('.pipeline-stage').nth(1).locator('[data-cond-source]')).toHaveValue('i:region');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-run-settings-editor.png') });
  await dialog.getByRole('button', { name: 'Create workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.inputs).toEqual([{ id: 'release', label: 'Release name', required: true }, { id: 'region', label: 'Region', choices: ['EU', 'UK'] }]);
  expect(saved.stages[1].when).toEqual({ input: 'region', is: ['UK'] });
  await expect(page.locator('.workflow-card', { hasText: name })).toContainText('2 run settings');

  // Run setup asks for them; the required one can't be left empty.
  await page.locator('.workflow-card', { hasText: name }).getByRole('button', { name: 'Start' }).click();
  const setup = page.locator('.modal');
  await setup.locator('#runName').fill(`Settings ${Date.now()}`);
  await setup.locator('.file-picker label', { hasText: 'settings-brief.md' }).locator('input').check();
  await expect(setup.locator('.run-inputs')).toContainText('Release name (required)');
  await setup.getByRole('button', { name: 'Create run' }).click();
  await expect(page.locator('.toast').last()).toContainText('Fill in "Release name"');
  await expect(setup).toBeVisible();
  await setup.locator('[data-run-input="release"]').fill('2026.1');
  await setup.locator('[data-run-input="region"]').selectOption('EU');
  await setup.getByRole('button', { name: 'Create run' }).click();

  await expect(page.locator('.run-settings')).toHaveText('Run settings: Release name 2026.1 · Region EU');
  // The UK-only stage isn't needed in an EU run.
  await page.locator('.flow-node', { hasText: 'Stage 2' }).click();
  await expect(page.locator('#view')).toContainText('Runs only when the run setting Region is UK. Not needed in this run because the run setting Region is EU.');

  // The first stage's instructions carry the release name.
  await page.locator('.flow-node').first().click();
  await page.getByRole('button', { name: 'Start stage' }).click();
  const runId = page.url().split('#/run/')[1] || page.url().split('#run/')[1];
  const run = await (await request.get(`/api/runs/${runId}`)).json();
  const conv = await (await request.get(`/api/conversations/${run.stages[0].conversationId}`)).json();
  expect(conv.messages[0].content).toContain('Write notes for 2026.1 from "settings-brief.md"');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-run-settings-run.png') });
});

test('"Output must have" is saved from the editor, a missing heading blocks approval, and approving anyway needs a reason', async ({ page, request }) => {
  const name = `Checked flow ${Date.now()}`;
  const created = await request.post('/api/pipelines', { data: { name, stages: [
    { id: 'design', name: 'Design', assistantId: 'requirements-refiner', output: 'design.md', prompt: 'Write the design from {{sources}}' },
  ] } });
  expect(created.ok(), await created.text()).toBeTruthy();

  // The editor sets what the output must have.
  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: name }).getByRole('button', { name: 'Customize' }).click();
  await page.locator('.pipeline-stage').first().locator('[data-more] > summary').click();
  const box = page.locator('.pipeline-stage').first().locator('.pipeline-requires');
  await expect(box).toContainText('Output must have');
  await box.locator('[data-req-headings]').fill('Scope\nStage output');
  await box.locator('[data-req-words]').fill('3');
  await box.screenshot({ path: path.join(SHOTS, 'workflow-output-checks-editor.png') });
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.stages[0].requires).toEqual({ headings: ['Scope', 'Stage output'], minWords: 3 });

  // The stand-in engine writes "# Stage output" only, so "Scope" is missing.
  const run = await (await request.post('/api/runs', { data: { pipelineId: saved.id, name: `Checked ${Date.now()}`, workspace: PROJECT, sources: ['settings-brief.md'] } })).json();
  expect((await request.post(`/api/runs/${run.id}/stages/design/start`, { data: {} })).ok()).toBeTruthy();
  await page.goto(`/#run/${run.id}`);
  await expect(page.locator('.run-facts')).toContainText('Output checks: 1 check fails', { timeout: 15_000 });
  await expect(page.locator('.run-facts')).toContainText('The output has no "Scope" heading');
  await expect(page.locator('.run-blocked')).toContainText('Approval is blocked while the output has no "Scope" heading.');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-output-checks.png') });
  await page.getByRole('button', { name: 'Approve anyway…' }).click();
  const dialog = page.locator('.modal');
  await expect(dialog).toContainText('Approval is blocked while the output has no "Scope" heading');
  await dialog.getByRole('button', { name: 'Approve anyway' }).click();
  await expect(page.locator('.toast').last()).toContainText('Give a reason');
  await dialog.locator('#overrideReason').fill('Scope is agreed in the brief.');
  await dialog.getByRole('button', { name: 'Approve anyway' }).click();
  await expect(page.locator('.run-override')).toContainText('Approved anyway by Priya Shah although no "Scope" heading');
  await expect(page.locator('.run-override')).toContainText('Scope is agreed in the brief.');
});

test('a person stage is made in the editor, waits for a person on the run page, and takes a chosen file or a note as its output', async ({ page, request }) => {
  const name = `Person flow ${Date.now()}`;
  fs.mkdirSync(path.join(PROJECT, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'notes', 'sme-notes.md'), '# SME notes\n\nThe SME confirmed the scope.\n');
  await page.goto('/#runs');
  await page.getByRole('button', { name: 'Create workflow' }).click();
  const dialog = page.locator('.modal');
  await dialog.locator('#pipelineName').fill(name);
  const first = dialog.locator('.pipeline-stage').first();
  await first.locator('[data-stage-field="name"]').fill('SME interview');
  await first.locator('[data-stage-field="kind"]').selectOption('person');
  // A person stage has no agent; its instructions are for the person.
  await expect(dialog.locator('.pipeline-stage').first().locator('[data-stage-field="assistantId"]')).toBeHidden();
  await expect(dialog.locator('.pipeline-stage').first()).toContainText('Instructions for the person');
  await dialog.locator('.pipeline-stage').first().locator('[data-stage-field="prompt"]').fill('Interview the SME about {{sources}} and save your notes.');
  // The output filename followed the name until it is edited (under More options).
  await expect(dialog.locator('.pipeline-stage').first().locator('[data-stage-field="output"]')).toHaveValue('01-sme-interview.md');
  await dialog.locator('.pipeline-stage').first().locator('[data-more] > summary').click();
  await dialog.locator('.pipeline-stage').first().locator('[data-stage-field="output"]').fill('01-sme-notes.md');
  await dialog.getByRole('button', { name: 'Add stage' }).click();
  await dialog.locator('.pipeline-stage').first().screenshot({ path: path.join(SHOTS, 'workflow-person-stage-editor.png') });
  await dialog.getByRole('button', { name: 'Create workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.stages[0].kind).toBe('person');
  expect(saved.stages[0].assistantId).toBeUndefined();
  expect(saved.stages[1].kind).toBeUndefined();

  const run = await (await request.post('/api/runs', { data: { pipelineId: saved.id, name: `Person ${Date.now()}`, workspace: PROJECT, sources: ['settings-brief.md'] } })).json();
  expect(run.waitingForYou).toEqual([saved.stages[0].id]);
  await page.goto(`/#run/${run.id}`);
  await expect(page.locator('.run-person')).toContainText('Interview the SME about "settings-brief.md" and save your notes.');
  await expect(page.locator('#view')).toContainText('Waiting for you');
  await expect(page.getByRole('button', { name: 'Start stage' })).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, 'workflow-person-stage-waiting.png') });
  await page.getByRole('button', { name: 'Choose the file…' }).click();
  const picker = page.locator('.modal');
  await picker.locator('.file-picker label', { hasText: 'sme-notes.md' }).locator('input').check();
  await picker.getByRole('button', { name: 'Choose' }).click();
  await expect(page.locator('.run-provided')).toContainText('Provided by Priya Shah');
  await expect(page.locator('.run-provided')).toContainText('notes/sme-notes.md');
  await expect(page.locator('#view')).toContainText('Status: review');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('#view')).toContainText('Approved by Priya Shah');
  const output = fs.readFileSync(path.join(PROJECT, 'Lifecycle', run.name, '01-sme-notes.md'), 'utf8');
  expect(output).toContain('The SME confirmed the scope.');
  expect(output).toMatch(/^> Approved by Priya Shah on /);

  // Sent back, it waits again; this time it is marked as done with a note.
  await page.getByRole('button', { name: 'Send back' }).click();
  await expect(page.locator('#view')).toContainText('Status: rework');
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.locator('.toast').last()).toContainText('Write a note');
  await page.locator('#personNote').fill('Spoke to the SME again; nothing changed.');
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.locator('.run-provided')).toContainText('Marked as done by Priya Shah');
  expect(fs.readFileSync(path.join(PROJECT, 'Lifecycle', run.name, '01-sme-notes.md'), 'utf8')).toContain('Spoke to the SME again; nothing changed.');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-person-stage-done.png') });
});

test('a stage runs another workflow as a run of its own, shows its progress, and takes its final output back for review', async ({ page, request }) => {
  const stamp = Date.now();
  // The other workflow: one stage a person does, so no agent is needed.
  const child = await (await request.post('/api/pipelines', { data: { name: `Sign-off pack ${stamp}`, stages: [{ id: 'signoff', name: 'Sign-off', kind: 'person', output: 'signoff.md', prompt: 'Get the sign-off.' }] } })).json();
  const name = `Parent flow ${stamp}`;
  await page.goto('/#runs');
  await page.getByRole('button', { name: 'Create workflow' }).click();
  const dialog = page.locator('.modal');
  await dialog.locator('#pipelineName').fill(name);
  await dialog.locator('.pipeline-stage').first().locator('[data-stage-field="name"]').fill('Sign-off');
  await dialog.locator('.pipeline-stage').first().locator('[data-stage-field="kind"]').selectOption('workflow');
  const first = dialog.locator('.pipeline-stage').first();
  await expect(first.locator('[data-stage-field="assistantId"]')).toHaveCount(0);
  await expect(first.locator('[data-stage-field="choices"]')).toHaveCount(0);
  await first.locator('[data-stage-field="pipelineId"]').selectOption(child.id);
  await first.locator('[data-more] > summary').click();
  await first.locator('[data-stage-field="output"]').fill('01-signoff.md');
  await first.screenshot({ path: path.join(SHOTS, 'workflow-sub-workflow-editor.png') });
  await dialog.getByRole('button', { name: 'Create workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.stages[0]).toMatchObject({ kind: 'workflow', pipelineId: child.id });
  expect(saved.stages[0].assistantId).toBeUndefined();

  const run = await (await request.post('/api/runs', { data: { pipelineId: saved.id, name: `Parent ${stamp}`, workspace: PROJECT, sources: ['settings-brief.md'] } })).json();
  await page.goto(`/#run/${run.id}`);
  await expect(page.locator('.run-child')).toContainText(`This stage runs the workflow ${child.name} as a run of its own`);
  await page.getByRole('button', { name: 'Start its workflow' }).click();
  await expect(page.locator('.run-child')).toContainText('0 of 1 stages approved');
  await expect(page.locator('.run-child')).toContainText('Waiting for you there: Sign-off');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-sub-workflow-running.png') });

  // Its run is worked on its own page, which links back.
  await page.locator('.run-child').getByRole('link', { name: 'Open that run' }).click();
  await expect(page.locator('.run-parent')).toContainText(`Part of the run Parent ${stamp}, as its stage "Sign-off"`);
  await page.locator('#personNote').fill('Signed off by the sponsor.');
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.locator('.run-provided')).toContainText('Marked as done by Priya Shah');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('.run-parent')).toContainText('It is there now');

  // Back in the parent run, the stage is in review with the other run's output.
  await page.locator('.run-parent').getByRole('link', { name: `Parent ${stamp}` }).click();
  await expect(page.locator('#view')).toContainText('Status: review');
  await expect(page.locator('.run-child')).toContainText('1 of 1 stages approved');
  expect(fs.readFileSync(path.join(PROJECT, 'Lifecycle', run.name, '01-signoff.md'), 'utf8')).toContain('Signed off by the sponsor.');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('#view')).toContainText('Approved by Priya Shah');

  // Sending it back sends the other run's last stage back; the stage waits for that run again.
  await page.getByRole('button', { name: 'Send back' }).click();
  await expect(page.locator('#view')).toContainText('Status: running');
  await expect(page.locator('.run-child')).toContainText('Waiting for you there: Sign-off');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-sub-workflow-sent-back.png') });

  // While it waits, it can stop waiting: it goes back for rework, and that run says its output no longer goes back.
  await page.getByRole('button', { name: 'Stop waiting for this run' }).click();
  await expect(page.locator('.modal')).toContainText('Stop waiting for this run?');
  await page.locator('.modal').getByRole('button', { name: 'Stop waiting' }).click();
  await expect(page.locator('#view')).toContainText('Status: rework');
  await expect(page.locator('.run-child')).toContainText('This stage no longer waits for that run');
  await expect(page.getByRole('button', { name: 'Start a new run of it' })).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'workflow-sub-workflow-stopped.png') });
  await page.locator('.run-child').getByRole('link', { name: 'Open that run' }).click();
  await expect(page.locator('.run-parent')).toContainText('That stage was sent back and no longer waits for this run');
});

// A simpler workflow builder (intent 77): two levels, chips for placeholders, filenames that follow the name, ID pattern
// choices, and "Draft it".
test('Customize shows each stage\'s basics and a closed "More options", and the long help paragraph is gone', async ({ page }) => {
  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: 'Requirements to stories' }).getByRole('button', { name: 'Customize' }).click();
  const dialog = page.locator('.modal');
  await dialog.getByRole('button', { name: 'Expand all' }).click();
  const stages = dialog.locator('.pipeline-stage');
  await expect(stages).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    const stage = stages.nth(i);
    // Stage name, Done by, Agent, Instructions, Needs a person's approval.
    await expect(stage.locator('.pipeline-stage-body').locator('input:visible, select:visible, textarea:visible')).toHaveCount(5);
    await expect(stage.locator('[data-more]')).not.toHaveAttribute('open', '');
    await expect(stage.locator('[data-more] > summary')).toContainText('More options');
  }
  await expect(dialog.locator('[data-checks]')).not.toHaveAttribute('open', '');
  await expect(dialog).not.toContainText('Use {{sources}} for the selected project files');
  await expect(dialog.locator('#pipelineDescribe')).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, 'workflow-builder-basics.png') });
});

test('a stage with a condition says so under its name and on "More options"; a chip inserts at the cursor', async ({ page, request }) => {
  const name = `Condition flow ${Date.now()}`;
  const created = await request.post('/api/pipelines', { data: { name, stages: [
    { id: 'reqs', name: 'Requirements', assistantId: 'requirements-refiner', output: 'reqs.md', prompt: 'Write the requirements from {{sources}}' },
    { id: 'fix', name: 'Close gaps', assistantId: 'requirements-refiner', output: 'fix.md', prompt: 'Close the gaps in  please.', when: { fact: 'uncoveredIds', of: 'reqs', op: '>', value: 0 } },
  ] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: name }).getByRole('button', { name: 'Customize' }).click();
  const fix = page.locator('.pipeline-stage[data-stage-id="fix"]');
  await fix.locator('[data-toggle-stage]').click();
  await expect(fix.locator('[data-more] > summary')).toHaveText('More options · 1 in use');
  await expect(fix.locator('[data-stage-note]')).toHaveText('Runs only if uncovered IDs > 0');
  await expect(page.locator('.pipeline-stage[data-stage-id="reqs"] [data-more] > summary')).toHaveText('More options');

  // "Source files" puts {{sources}} where the cursor is.
  const prompt = fix.locator('[data-stage-field="prompt"]');
  await prompt.click();
  await prompt.evaluate((ta) => ta.setSelectionRange(18, 18));
  await fix.getByRole('button', { name: '+ Source files' }).click();
  await expect(prompt).toHaveValue('Close the gaps in {{sources}} please.');
  await fix.screenshot({ path: path.join(SHOTS, 'workflow-builder-condition.png') });
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.stages[1].prompt).toBe('Close the gaps in {{sources}} please.');
  expect(saved.stages[1].when).toEqual({ fact: 'uncoveredIds', of: 'reqs', op: '>', value: 0 });
});

test('a new stage\'s output filename follows its name until the filename is edited, and ID patterns are ready choices', async ({ page, request }) => {
  const name = `Named flow ${Date.now()}`;
  await page.goto('/#runs');
  await page.getByRole('button', { name: 'Create workflow' }).click();
  const dialog = page.locator('.modal');
  await dialog.locator('#pipelineName').fill(name);
  await expect(dialog.locator('.pipeline-stage').first().locator('[data-stage-field="prompt"]')).toHaveValue('From {{sources}}: ');
  await dialog.getByRole('button', { name: 'Add stage' }).click();
  const second = dialog.locator('.pipeline-stage').nth(1);
  await expect(second.locator('[data-stage-field="prompt"]')).toHaveValue('From {{prev}}: ');
  await second.locator('[data-stage-field="name"]').fill('Security review');
  await expect(second.locator('[data-stage-field="output"]')).toHaveValue('02-security-review.md');
  await second.locator('[data-more] > summary').click();
  await second.locator('[data-stage-field="output"]').fill('02-risks.md');
  await second.locator('[data-stage-field="name"]').fill('Security and privacy review');
  await expect(second.locator('[data-stage-field="output"]')).toHaveValue('02-risks.md');

  // The stage's IDs: a ready choice; only "Something else" shows the pattern box.
  await second.locator('[data-req-ids-choice]').selectOption('req');
  await expect(second.locator('[data-req-ids]')).toBeHidden();
  // The workflow's IDs: "Something else" with a pattern of its own.
  await dialog.locator('[data-checks] > summary').click();
  await expect(dialog.locator('#pipelineIdPattern')).toBeHidden();
  await dialog.locator('#pipelineIdChoice').selectOption('other');
  await dialog.locator('#pipelineIdPattern').fill('SEC-\\d+');
  await dialog.locator('#pipelineIdPattern').blur();
  await expect(dialog.locator('[data-checks-summary]')).toContainText('own ID pattern');
  await dialog.getByRole('button', { name: 'Create workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.stages.map((s) => s.output)).toEqual(['01-first-stage.md', '02-risks.md']);
  expect(saved.stages[1].requires).toEqual({ ids: '\\bREQ-\\d+\\b' });
  expect(saved.idPattern).toBe('SEC-\\d+');
});

test('opening and saving each built-in workflow without changes writes the same record', async ({ page, request }) => {
  const norm = (v) => (Array.isArray(v) ? v.map(norm) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).filter((k) => !['updatedAt', 'builtin'].includes(k) && !(k === 'gateCheck' && v[k] == null)).sort().map((k) => [k, norm(v[k])])) : v);
  const builtins = (await (await request.get('/api/pipelines')).json()).filter((p) => p.builtin);
  expect(builtins).toHaveLength(6);
  await page.goto('/#runs');
  for (const p of builtins) {
    await page.locator(`[data-edit-pipeline="${p.id}"]`).click();
    await page.getByRole('button', { name: 'Save workflow' }).click();
    await expect(page.locator('.modal')).toHaveCount(0);
    const after = (await (await request.get('/api/pipelines')).json()).find((x) => x.id === p.id);
    expect(norm(after), p.name).toEqual(norm(p));
  }
});

test('"Draft it" fills the form with a checked draft; Cancel saves nothing, and an unknown agent is saved as Lumen', async ({ page, request }) => {
  const before = (await (await request.get('/api/pipelines')).json()).map((p) => p.id).sort();
  await page.goto('/#runs');
  await page.getByRole('button', { name: 'Create workflow' }).click();
  const dialog = page.locator('.modal');
  await dialog.locator('#pipelineDescribe').fill('Onboard a vendor: gather requirements, review security, write stories');
  await dialog.getByRole('button', { name: 'Draft it' }).click();
  await expect(page.locator('.toast').last()).toContainText('Drafted. Check each stage before you save.');
  // The test engine drafts "Vendor onboarding" with three stages; its second names an agent this install doesn't have.
  await expect(dialog.locator('#pipelineName')).toHaveValue('Vendor onboarding');
  const stages = dialog.locator('.pipeline-stage');
  await expect(stages).toHaveCount(3);
  const agents = (await (await request.get('/api/assistants')).json()).map((a) => a.id);
  for (let i = 0; i < 3; i++) expect(agents).toContain(await stages.nth(i).locator('[data-stage-field="assistantId"]').inputValue());
  await expect(stages.nth(1).locator('[data-stage-field="assistantId"]')).toHaveValue('lumen');
  await expect(stages.nth(1).locator('[data-stage-field="output"]')).toHaveValue('02-security-review.md');
  for (let i = 0; i < 3; i++) await expect(stages.nth(i).locator('[data-stage-field="gate"]')).toBeChecked();
  await page.screenshot({ path: path.join(SHOTS, 'workflow-builder-draft.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  expect((await (await request.get('/api/pipelines')).json()).map((p) => p.id).sort()).toEqual(before);

  // Drafted again and created: the stage keeps Lumen.
  await page.getByRole('button', { name: 'Create workflow' }).click();
  await page.locator('#pipelineDescribe').fill('Onboard a vendor');
  await page.locator('.modal').getByRole('button', { name: 'Draft it' }).click();
  await expect(page.locator('#pipelineName')).toHaveValue('Vendor onboarding');
  const name = `Vendor onboarding ${Date.now()}`;
  await page.locator('#pipelineName').fill(name);
  await page.locator('.modal').getByRole('button', { name: 'Create workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === name);
  expect(saved.stages.map((s) => s.assistantId)).toEqual(['requirements-refiner', 'lumen', 'story-writer']);
  expect(saved.stages.some((s) => s.gate === false || s.after || s.when)).toBe(false);
});
