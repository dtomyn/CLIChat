// Autopilot up to the next gate (plan 22). The stand-in engine writes each stage's output, so the run setup, the
// autopilot bar, the automatic approval, the waiting badge and the person's approval at the gate are all real.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');
const stage = (id, extra = {}) => ({ id, name: extra.name || id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'autopilot-brief.md'), '# Brief\n');
  // Another spec may have switched the project folder to a sample pack; the run setup lists this folder's files.
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah', workspace: PROJECT } })).ok()).toBeTruthy();
});

test('a run set to run automatically stops at the gate, and the person carries it on', async ({ page, request }) => {
  const created = await request.post('/api/pipelines', { data: { name: 'Autopilot demo', stages: [
    stage('draft', { name: 'Draft', gate: false }), stage('signoff', { name: 'Sign-off' }), stage('publish', { name: 'Publish', gate: false }),
  ] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: 'Autopilot demo' }).getByRole('button', { name: 'Start' }).click();
  const dialog = page.locator('.modal');
  await dialog.locator('#runName').fill(`Autopilot ${Date.now()}`);
  await dialog.locator('.file-picker label', { hasText: 'autopilot-brief.md' }).locator('input').check();
  await expect(dialog).toContainText("(2 of 3 in this workflow)");
  await dialog.locator('#runAutopilot').check();
  await dialog.getByRole('button', { name: 'Create run' }).click();

  // Draft runs and is approved by itself; the run stops at Sign-off, which needs a person.
  await expect(page.locator('.run-autopilot.on')).toContainText('Runs automatically until a gate');
  await expect(page.locator('#view h2')).toHaveText('Sign-off', { timeout: 15_000 });
  await expect(page.locator('#view')).toContainText('Status: review', { timeout: 15_000 });
  await expect(page.locator('#runsBadge')).toHaveText('1');
  await page.locator('.flow-node', { hasText: 'Draft' }).click();
  await expect(page.locator('.run-auto-approved')).toContainText('Approved automatically on');
  await expect(page.locator('.run-auto-approved')).toContainText('(autopilot started by Priya Shah)');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-autopilot-run.png') });

  // The run list says what is waiting.
  await page.locator('[data-back-runs]').click();
  await expect(page.locator('.lifecycle-list')).toContainText('Waiting for you: Sign-off');

  // Approving the gate lets autopilot carry on to the end.
  await page.locator('.lifecycle-list .starter').first().click();
  await page.locator('.flow-node', { hasText: 'Sign-off' }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.locator('.flow-node', { hasText: 'Publish' }).click();
  await expect.poll(async () => { await page.locator('.flow-node', { hasText: 'Publish' }).click(); return page.locator('#view').innerText(); }, { timeout: 15_000 }).toContain('Approved automatically on');
  await expect(page.locator('#runsBadge')).toBeHidden();
});

test('autopilot can be turned off and back on from the run page, and the editor keeps "Needs a person\'s approval"', async ({ page, request }) => {
  const created = await request.post('/api/pipelines', { data: { name: 'Autopilot editor', stages: [stage('one', { name: 'One' }), stage('two', { name: 'Two' })] } });
  expect(created.ok()).toBeTruthy();
  const run = await (await request.post('/api/runs', { data: { pipelineId: (await created.json()).id, name: `Manual ${Date.now()}`, workspace: PROJECT, sources: ['autopilot-brief.md'] } })).json();
  await page.goto(`/#run/${run.id}`);
  await expect(page.locator('.run-autopilot')).toContainText('Stages start when you start them.');
  await page.getByRole('button', { name: 'Run automatically until a gate' }).click();
  await expect(page.locator('.run-autopilot.on')).toBeVisible();
  // It started One by itself; it waits for a person once One is in review.
  await expect.poll(async () => (await (await request.get(`/api/runs/${run.id}`)).json()).stages[0].status, { timeout: 15_000 }).toBe('review');
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.locator('.run-autopilot')).toContainText('Stages start when you start them.');

  await page.goto('/#runs');
  await page.locator('.workflow-card', { hasText: 'Autopilot editor' }).getByRole('button', { name: 'Customize' }).click();
  const second = page.locator('.pipeline-stage', { hasText: 'Stage 2' });
  await second.locator('[data-toggle-stage]').click();
  const gate = second.locator('[data-stage-field="gate"]');
  await expect(gate).toBeChecked();
  await gate.uncheck();
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === 'Autopilot editor');
  expect(saved.stages[1].gate).toBe(false);
  expect('gate' in saved.stages[0]).toBe(false);
});
