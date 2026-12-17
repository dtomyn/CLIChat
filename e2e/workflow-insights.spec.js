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

  // The page is drawn once the lists are in and again when the full engine check ends: wait for that second drawing,
  // so the elements below are not replaced while the test uses them.
  const checked = page.waitForResponse((r) => /\/api\/status$/.test(r.url()));
  await page.goto('/#insights');
  await checked;
  await expect(page.locator('#engineStatus')).toContainText('Test engine');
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

// Plan 26, part B. A new version of a run: choose the updated sources, see the impact preview, carry forward the
// approved stage the change doesn't reach, and approve it in the new version.
test('start a new version of a run: impact preview, carry forward and approve', async ({ page, request }) => {
  const name = `Portal ${Date.now()}`;
  const source = path.join(PROJECT, 'rebase-reqs.md');
  const reqs = (reset) => `# Requirements\n\n| ID | Requirement |\n|---|---|\n| REQ-1 | Users sign in with SSO. |\n| REQ-2 | Users reset their password by ${reset}. |\n`;
  fs.writeFileSync(source, reqs('email'));
  const created = await request.post('/api/pipelines', { data: { name: `Rebaseline ${Date.now()}`, stages: [stage('security', { name: 'Security review' }), stage('design', { name: 'Design', after: [] })] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const run = await (await request.post('/api/runs', { data: { pipelineId: (await created.json()).id, name, workspace: PROJECT, sources: ['rebase-reqs.md'] } })).json();
  const runDir = path.join(PROJECT, 'Lifecycle', name);
  const outputs = { security: '# Security review\n\nThe threat model covers REQ-1. No findings.\n', design: '# Design\n\n## FD-01 Password reset\n\nCovers REQ-2 with an emailed link.\n' };
  for (const id of ['security', 'design']) {
    expect((await request.post(`/api/runs/${run.id}/stages/${id}/start`, { data: {} })).ok()).toBeTruthy();
    await expect.poll(async () => { const r = await (await request.get(`/api/runs/${run.id}`)).json(); const s = r.stages.find((x) => x.id === id); return s.status === 'review' && !s.counting; }, { timeout: 15_000 }).toBe(true);
    fs.writeFileSync(path.join(runDir, `${id}.md`), outputs[id]);
    expect((await request.post(`/api/runs/${run.id}/stages/${id}/approve`, { data: {} })).ok()).toBeTruthy();
  }
  // The requirements change in place: REQ-2 is now reset by text message.
  fs.writeFileSync(source, reqs('text message'));

  await page.goto(`/#run/${run.id}`);
  await page.getByRole('button', { name: 'Start a new version' }).click();
  await expect(page.locator('.modal .modal-head h2')).toHaveText('Start a new version of this run');
  await expect(page.locator('.modal label', { hasText: 'rebase-reqs.md' }).locator('input')).toBeChecked();
  await page.getByRole('button', { name: 'See the impact' }).click();
  const preview = page.locator('.modal');
  await expect(preview.locator('.modal-head h2')).toHaveText(`Start "${name} v2"`);
  await expect(preview.locator('.run-impact')).toContainText('Changed: REQ-2');
  await expect(preview.locator('.run-impact')).toContainText('FD-01 depends on changed requirements');
  const security = preview.locator('tr', { hasText: 'Security review' });
  await expect(security).toContainText('Not reached');
  await expect(security.locator('[data-carry]')).toBeChecked();
  const design = preview.locator('tr', { hasText: 'Design' });
  await expect(design).toContainText('Reached by REQ-2; FD-01 depends on it');
  await expect(design.locator('[data-carry]')).toHaveCount(0);
  await preview.screenshot({ path: path.join(SHOTS, 'workflow-rebaseline-preview.png') });
  await page.getByRole('button', { name: `Create ${name} v2` }).click();

  await expect(page.locator('h1')).toHaveText(`${name} v2`, { timeout: 15_000 });
  await expect(page.locator('.run-versions')).toContainText(`A new version of ${name}`);
  await expect(page.locator('.run-versions')).toContainText('REQ-2 changed');
  await page.locator('.flow-node', { hasText: 'Security review' }).click();
  await expect(page.locator('.run-carried')).toContainText(`Carried forward from an approved version: ${name}, version 1, approved by Priya Shah`);
  await expect(page.locator('.run-carried')).toContainText('It still needs your approval in this version');
  await page.screenshot({ path: path.join(SHOTS, 'workflow-rebaseline-carried.png'), fullPage: true });
  const v2Dir = path.join(PROJECT, 'Lifecycle', `${name} v2`);
  expect(fs.readFileSync(path.join(v2Dir, 'security.md'), 'utf8')).toContain(`> Carried forward from an approved version: "${name}" version 1`);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('.run-carried')).not.toContainText('It still needs your approval');
  await expect(page.locator('p', { hasText: /^Approved by Priya Shah on/ })).toBeVisible();
  expect(fs.readFileSync(path.join(v2Dir, 'security.md'), 'utf8')).toMatch(/^> Approved by Priya Shah on .*\n\n> Carried forward from an approved version/);

  // The design is reached by the change, so it runs again; the earlier version links to the new one.
  await page.locator('.flow-node', { hasText: 'Design' }).click();
  await expect(page.locator('.run-carried.reached')).toContainText('is reached by REQ-2, so it runs again');
  await page.locator('.run-versions a').first().click();
  await expect(page.locator('h1')).toHaveText(name);
  await expect(page.locator('.run-versions')).toContainText(`Newer version: ${name} v2`);
});
