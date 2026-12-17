// A reviewer stage that sends work back to the stage it builds on (plan 19).
// The stand-in engine writes each stage's output and always picks the first decision offered, so the reviewer's first
// choice ("Needs changes") is the one that loops. The run page, the Approve click and the server's send back are real.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');
const stage = (id, extra = {}) => ({ id, name: extra.name || id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'loop-brief.md'), '# Brief\n');
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah' } })).ok()).toBeTruthy();
});

// A two-stage workflow (Design, then a Design review that loops back to it), a run of it, and both stages run.
async function reviewedRun(request, max) {
  const created = await request.post('/api/pipelines', { data: { name: `Review loop ${max}`, stages: [
    stage('design', { name: 'Design' }),
    stage('review', { name: 'Design review', assistantId: 'technical-designer', choices: ['Needs changes', 'Looks good'], loops: { choice: 'Needs changes', to: 'design', max } }),
  ] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const run = await (await request.post('/api/runs', { data: { pipelineId: (await created.json()).id, name: `Loop ${max} ${Date.now()}`, workspace: PROJECT, sources: ['loop-brief.md'] } })).json();
  const status = async (id) => (await (await request.get(`/api/runs/${run.id}`)).json()).stages.find((s) => s.id === id).status;
  const finish = async (id) => {
    expect((await request.post(`/api/runs/${run.id}/stages/${id}/start`, { data: {} })).ok()).toBeTruthy();
    await expect.poll(() => status(id), { timeout: 15_000 }).toBe('review');
  };
  await finish('design');
  expect((await request.post(`/api/runs/${run.id}/stages/design/approve`, { data: {} })).ok()).toBeTruthy();
  await finish('review');
  return { run, status };
}

test('approving the reviewer with its loop choice sends the design back for another round', async ({ page, request }) => {
  const { run, status } = await reviewedRun(request, 3);
  await page.goto(`/#run/${run.id}`);
  await expect(page.locator('.flow-diagram')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.flow-loop path')).toHaveCount(1); // the loop arrow back to Design
  await page.locator('.flow-node', { hasText: 'Design review' }).click();
  await expect(page.locator('#view h2')).toHaveText('Design review');
  await expect(page.locator('.run-round')).toContainText('Round 1 of 3');
  await expect(page.locator('.run-decision')).toContainText('Approving sends work back to Design for another round');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-loop-review.png') });
  // Changing the decision asks why; dismissing the question leaves the saved decision showing, so Approve still does what it says.
  await page.locator('[data-decision]').selectOption('Looks good');
  await expect(page.locator('.modal .modal-head h2')).toHaveText('Why are you changing it?');
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('[data-decision]')).toHaveValue('Needs changes');

  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect.poll(() => status('design')).toBe('rework');
  expect(await status('review')).toBe('rework');

  await page.goto(`/#run/${run.id}`);
  await page.locator('.flow-node', { hasText: 'Design' }).first().click();
  await expect(page.locator('#view h2')).toHaveText('Design');
  await expect(page.locator('.run-round')).toContainText('Round 2 of 3');
  await expect(page.locator('#view')).toContainText('Sent back by Design review');
  await expect(page.getByRole('button', { name: 'Run again' })).toBeVisible();
});

test('once the rounds are used up the person is asked, and can move on', async ({ page, request }) => {
  const { run, status } = await reviewedRun(request, 1);
  await page.goto(`/#run/${run.id}`);
  await page.locator('.flow-node', { hasText: 'Design review' }).click();
  await expect(page.locator('#view h2')).toHaveText('Design review');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  const dialog = page.locator('.modal');
  await expect(dialog.locator('.modal-head h2')).toHaveText('This review allows one round');
  await expect(dialog).toContainText('Continue anyway');
  await dialog.screenshot({ path: path.join(SHOTS, 'workflow-loop-limit.png') });
  // Dismissing the question leaves the reviewer in review; asking again and moving on approves it.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await status('review')).toBe('review');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.locator('.modal').getByRole('button', { name: 'Move on' }).click();
  await expect.poll(() => status('review')).toBe('approved');
  expect(await status('design')).toBe('approved');
});

test('the workflow editor shows the loop and keeps it when saved', async ({ page, request }) => {
  await reviewedRun(request, 2);
  await page.goto('/#runs');
  const card = page.locator('.workflow-card', { hasText: 'Review loop 2' });
  await card.getByRole('button', { name: 'Customize' }).click();
  const editor = page.locator('.pipeline-editor');
  await expect(editor.locator('#pipelineFlow .flow-loop path')).toHaveCount(1);
  const review = page.locator('.pipeline-stage', { hasText: 'Design review' });
  await review.locator('[data-toggle-stage]').click();
  await review.locator('[data-more] > summary').click();
  const row = editor.locator('.pipeline-loop');
  await expect(row.locator('[data-loop-choice]')).toHaveValue('Needs changes');
  await expect(row.locator('[data-loop-to]')).toHaveValue('design');
  await expect(row.locator('[data-loop-max]')).toHaveValue('2');
  await row.locator('[data-loop-max]').fill('4');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-loop-editor.png') });
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await (await request.get('/api/pipelines')).json()).find((p) => p.name === 'Review loop 2');
  expect(saved.stages[1].loops).toEqual({ choice: 'Needs changes', to: 'design', max: 4 });
});
