// Intent 81: a built-in the user changed shows "Update available" when Lumen ships a newer version; the dialog compares
// the two, "Use the new version" keeps theirs as "(my version)", "Keep mine" hides the mark, and Restore defaults keeps
// what the user created.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { DATA } = require('./paths');

// The user changed `id`, and the version they started from is not the one Lumen ships now (as after an update).
async function changedWithUpdate(request, id, instructions) {
  expect((await request.put(`/api/assistants/${id}`, { data: { instructions } })).ok()).toBeTruthy();
  const file = path.join(DATA, 'builtins.json');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  rec.agents[id] = '0000000000000000';
  fs.writeFileSync(file, JSON.stringify(rec));
}

async function agentsPage(page) {
  await page.goto('/');
  await expect(async () => {
    await page.locator('.nav-item[data-nav="assistants"]').click();
    await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}
const card = (page, name) => page.locator('.a-card[data-agent-text]').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('81 · Use the new version keeps the user\'s text as "(my version)"; Keep mine hides the mark', async ({ page, request }) => {
  await changedWithUpdate(request, 'budget-controller', 'My own budget rules');
  await changedWithUpdate(request, 'bilingual-reviewer', 'My own review rules');
  await agentsPage(page);

  const budget = card(page, 'Budget Controller');
  await expect(budget.locator('.update-mark')).toHaveText('Update available');
  await budget.locator('.update-mark').click();
  const dialog = page.locator('.modal.builtin-update');
  await expect(dialog).toContainText('Update available: Budget Controller');
  await expect(dialog.locator('tbody tr')).toHaveCount(1);
  await expect(dialog.locator('tbody tr')).toContainText('Instructions');
  await expect(dialog.locator('tbody tr')).toContainText('My own budget rules');
  await dialog.getByRole('button', { name: 'Use the new version' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, 'Budget Controller (my version)')).toHaveCount(1);
  await expect(budget.locator('.update-mark')).toHaveCount(0);
  const agents = await (await request.get('/api/assistants')).json();
  expect(agents.find((a) => a.id === 'budget-controller').instructions).not.toBe('My own budget rules');
  expect(agents.find((a) => a.name === 'Budget Controller (my version)').instructions).toBe('My own budget rules');

  const reviewer = card(page, 'Bilingual Reviewer');
  await reviewer.locator('.update-mark').click();
  await page.locator('.modal.builtin-update').getByRole('button', { name: 'Keep mine' }).click();
  await expect(reviewer.locator('.update-mark')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 15_000 });
  await expect(card(page, 'Bilingual Reviewer')).toHaveCount(1);
  await expect(card(page, 'Bilingual Reviewer').locator('.update-mark')).toHaveCount(0);

  // The changed built-in can still be put back from its menu.
  await card(page, 'Bilingual Reviewer').locator('[data-assistant-menu]').click();
  await page.locator('.menu').getByText('Restore original').click();
  await page.locator('.modal').getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(async () => (await (await request.get('/api/assistants')).json()).find((a) => a.id === 'bilingual-reviewer').instructions).not.toBe('My own review rules');
});

test('81 · Restore defaults keeps the agents the user created unless the box is ticked', async ({ page, request }) => {
  const mine = await (await request.post('/api/assistants', { data: { name: 'Kept by restore', instructions: 'Mine' } })).json();
  await page.goto('/');
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#sReset')).toBeAttached({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.locator('details.advanced:has(#sReset) > summary').click();
  await page.locator('#sReset').click();
  const dialog = page.locator('.modal', { hasText: 'Restore defaults?' });
  await expect(dialog).toContainText('Ones you created are kept.');
  await expect(dialog.locator('#resetRemoveMine')).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect.poll(async () => (await (await request.get('/api/assistants')).json()).some((a) => a.id === mine.id)).toBe(true);
  // Leave nothing behind for the other specs (the "(my version)" copy from the test above too).
  for (const a of await (await request.get('/api/assistants')).json()) if (a.id === mine.id || a.name === 'Budget Controller (my version)') await request.delete(`/api/assistants/${a.id}`);
});
