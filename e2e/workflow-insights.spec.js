// Plan 26. Insights across runs: the Workflows section on the Insights page, worked out from the run records, with
// each number linking to the runs behind it. Stages are run and approved through the API with the stand-in engine.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');
const stage = (id, extra = {}) => ({ id, name: extra.name || id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'insights-brief.md'), '# Brief\n');
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah', workspace: PROJECT } })).ok()).toBeTruthy();
});

// Start, wait for review and approve one stage of a run.
async function finish(request, run, id) {
  const go = (op) => request.post(`/api/runs/${run.id}/stages/${id}/${op}`, { data: {} });
  expect((await go('start')).ok()).toBeTruthy();
  await expect.poll(async () => { const r = await (await request.get(`/api/runs/${run.id}`)).json(); const s = r.stages.find((x) => x.id === id); return s.status === 'review' && !s.counting; }, { timeout: 15_000 }).toBe(true);
  expect((await go('approve')).ok()).toBeTruthy();
}

test('the Workflows section shows how often a stage was sent back, linked to the runs behind it', async ({ page, request }) => {
  const name = `Insight flow ${Date.now()}`;
  const created = await request.post('/api/pipelines', { data: { name, stages: [stage('design', { name: 'Design' }), stage('build', { name: 'Build' })] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const pipelineId = (await created.json()).id;
  const runs = [];
  for (const n of [1, 2]) {
    const run = await (await request.post('/api/runs', { data: { pipelineId, name: `${name} run ${n}`, workspace: PROJECT, sources: ['insights-brief.md'] } })).json();
    runs.push(run);
    await finish(request, run, 'design');
    // The second run's design is sent back after approval and done again.
    if (n === 2) {
      expect((await request.post(`/api/runs/${run.id}/stages/design/rework`, { data: {} })).ok()).toBeTruthy();
      await finish(request, run, 'design');
    }
    await finish(request, run, 'build');
  }

  await page.goto('/#insights');
  const block = page.locator('.insights-flow', { has: page.locator('h3', { hasText: name }) });
  await expect(block).toBeVisible({ timeout: 15_000 });
  await expect(block.locator('h3')).toContainText('2 finished runs');
  const design = block.locator('tr', { has: page.locator('td', { hasText: /^Design$/ }) });
  await expect(design.locator('td').nth(3)).toContainText('50%');
  await expect(design.locator('td').nth(3)).toContainText('of 2 runs');
  await expect(design.locator('td').nth(4)).toHaveText('Sent back directly');
  await block.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, 'workflow-insights.png'), fullPage: true });

  // 50% links to the one run where it happened; "of 2 runs" lists both.
  await design.getByRole('link', { name: '50%' }).click();
  await expect(page).toHaveURL(new RegExp(`#/run/${runs[1].id}$`));
  await expect(page.locator('h1')).toHaveText(runs[1].name);
  await page.goBack();
  await block.locator('tr', { has: page.locator('td', { hasText: /^Design$/ }) }).getByRole('button', { name: 'of 2 runs' }).click();
  await expect(page.locator('.modal .insights-runs li')).toHaveCount(2);
  await page.locator('.modal .insights-runs a', { hasText: runs[0].name }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText(runs[0].name);
});
