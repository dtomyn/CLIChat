// Start a workflow from chat (plan 27). The stand-in engine calls the Lumen guide's real lumen_propose_run tool, so the
// Approve card, Apply, the run it creates and the link to the run page are all real.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { PROJECT } = require('./paths');

const SHOTS = path.join(__dirname, 'screenshots');

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'chat-brief.md'), '# Brief\n');
  expect((await request.put('/api/settings', { data: { userName: 'Priya Shah', workspace: PROJECT, access: 'edit' } })).ok()).toBeTruthy();
});

test('asking for a run in chat shows an Approve card, and the run exists only after Apply', async ({ page, request }) => {
  const created = await request.post('/api/pipelines', { data: { name: 'Chat flow', stages: [
    { id: 'draft', name: 'Draft', assistantId: 'requirements-refiner', output: 'draft.md', prompt: 'Write draft from {{sources}}' },
  ] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const name = `From chat ${Date.now()}`;
  const runsBefore = (await (await request.get('/api/runs')).json()).length;

  await page.goto('/');
  await page.locator('#input').first().fill(`Start a run of "Chat flow" named "${name}" on "chat-brief.md"`);
  await page.keyboard.press('Enter');
  const card = page.locator('.approval-card').last();
  await expect(card).toContainText('Start a "Chat flow" run named', { timeout: 30_000 });
  await expect(card).toContainText('Lifecycle');
  await expect(card).toContainText('chat-brief.md');
  await expect(card).toContainText('Nothing is created until you click Apply.');
  await expect(card).not.toContainText('Azure DevOps');
  await expect(card.locator('[data-ap-apply-all]')).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, 'workflow-from-chat-card.png'), fullPage: true });
  expect((await (await request.get('/api/runs')).json()).length).toBe(runsBefore);

  await card.locator('[data-ap-apply]').click();
  await expect(card).toContainText(`Created the run "${name}"`);
  const runs = await (await request.get('/api/runs')).json();
  expect(runs.length).toBe(runsBefore + 1);
  const run = runs.find((r) => r.name === name);
  expect(run.sources).toEqual([path.join(PROJECT, 'chat-brief.md')]);
  await card.getByRole('link', { name: 'Open the run' }).click();
  await expect(page).toHaveURL(new RegExp(`#/run/${run.id}$`));
  await expect(page.locator('#view')).toContainText(name);
});
