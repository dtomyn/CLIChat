// The run record (plan 23): the History tab, Compare with v1, Save run record and Build gate pack on the run page.
// Stages are run and approved through the API with the stand-in engine; the page, its dialogs and the files are real.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');
const stage = (id, extra = {}) => ({ id, name: extra.name || id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'record-brief.md'), '# Brief\n');
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah' } })).ok()).toBeTruthy();
});

test('the History tab shows who approved and sent back each stage, and the run record and gate pack are saved beside the run', async ({ page, request }) => {
  const created = await request.post('/api/pipelines', { data: { name: `Recorded ${Date.now()}`, stages: [stage('design', { name: 'Design' }), stage('build', { name: 'Build' })] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const run = await (await request.post('/api/runs', { data: { pipelineId: (await created.json()).id, name: `Record ${Date.now()}`, workspace: PROJECT, sources: ['record-brief.md'] } })).json();
  const runDir = path.join(PROJECT, 'Lifecycle', run.name);
  const status = async (id) => (await (await request.get(`/api/runs/${run.id}`)).json()).stages.find((s) => s.id === id).status;
  const go = (id, op) => request.post(`/api/runs/${run.id}/stages/${id}/${op}`, { data: {} });
  const finish = async (id, beforeApproving = () => {}) => {
    expect((await go(id, 'start')).ok()).toBeTruthy();
    await expect.poll(() => status(id), { timeout: 15_000 }).toBe('review');
    beforeApproving();
    expect((await go(id, 'approve')).ok()).toBeTruthy();
  };
  await finish('design');
  expect((await go('design', 'rework')).ok()).toBeTruthy();
  // The reworked design says something new, so version 2 differs from version 1.
  await finish('design', () => fs.appendFileSync(path.join(runDir, 'design.md'), '\nAdded after review.\n'));

  await page.goto(`/#run/${run.id}`);
  await expect(page.locator('.flow-diagram')).toBeVisible({ timeout: 15_000 });
  // Build waits for approval, so the gate pack can't be built yet.
  await expect(page.locator('[data-run-gate-pack]')).toBeDisabled();
  await page.getByRole('tab', { name: 'History' }).click();
  const design = page.locator('.run-history section', { has: page.locator('h3', { hasText: 'Design' }) });
  await expect(design.locator('.run-event.ev-approved')).toHaveCount(2);
  await expect(design.locator('.run-event.ev-sent-back')).toContainText('Priya Shah');
  await expect(design.locator('.run-event.ev-approved').last()).toContainText('Approved as version 2');
  await expect(page.locator('.run-history section', { hasText: 'The run' })).toContainText('Run created');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-record-history.png') });

  await design.getByRole('button', { name: 'Compare with v1' }).click();
  await expect(page.locator('.modal .modal-head h2')).toHaveText('Design: version 1 → version 2');
  await expect(page.locator('.modal .dl.add', { hasText: 'Added after review.' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('button', { name: 'Save run record' }).click();
  await expect(page.locator('.modal .modal-head h2')).toHaveText('Run record saved');
  await expect(page.locator('.modal .file-card')).toHaveCount(2);
  expect(fs.readFileSync(path.join(runDir, 'run-record.md'), 'utf8')).toContain('| Design | v1 | Priya Shah |');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.run-event.ev-exported')).toContainText('Run record saved');

  // Once Build is approved too, the gate pack is built from the run, with the approvals Lumen recorded.
  await page.getByRole('tab', { name: 'Stages' }).click();
  await finish('build');
  await page.locator('.flow-node', { hasText: 'Build' }).click();
  await expect(page.locator('[data-run-gate-pack]')).toBeEnabled();
  await page.getByRole('button', { name: 'Build gate pack' }).click();
  await expect(page.locator('.modal .modal-head h2')).toHaveText('Gate pack ready');
  await expect(page.locator('.modal .file-card')).toHaveCount(3);
  await page.screenshot({ path: path.join(SHOTS, 'workflow-record-gate-pack.png') });
  const index = fs.readdirSync(path.join(runDir, 'Gate packs', `${run.name} gate`)).find((f) => f.endsWith('index.md'));
  expect(fs.readFileSync(path.join(runDir, 'Gate packs', `${run.name} gate`, index), 'utf8')).toMatch(/\| Design approval \| Approved \| Priya Shah \| \d{4}-\d{2}-\d{2} \| Lumen run log, version 2/);
});
