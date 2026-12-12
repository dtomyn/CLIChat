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

  // Two run settings: a required release name, and a region with choices.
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
