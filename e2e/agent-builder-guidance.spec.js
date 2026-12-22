const { test, expect } = require('@playwright/test');

// Agent builder guidance (intent 15): fields in order, "Draft it" says which capabilities it switched on, and an agent
// that is really a one-off prompt gets a nudge to save it as a prompt instead.

async function openAgents(page) {
  await page.goto('/');
  // The app finishes loading after the first paint and can reset the view, so retry the click until the page stays up.
  await expect(async () => {
    await page.locator('.nav-item[data-nav="assistants"]').click();
    await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

async function openBuilder(page) {
  await openAgents(page);
  await page.locator('.page-head [data-new-assistant]').click();
  const builder = page.locator('.modal', { has: page.locator('h2', { hasText: 'Create an agent' }) });
  await expect(builder).toBeVisible();
  return builder;
}

test('form fields come in order', async ({ page }) => {
  const builder = await openBuilder(page);
  const labels = await builder.locator('.builder .field > label').evaluateAll((els) => els.map((e) => e.childNodes[0].textContent.trim()));
  expect(labels).toEqual(['Name', 'Description', 'Instructions', 'Capabilities', 'File access', 'Starter prompts', 'Icon', 'Color', 'Category']);
  await expect(builder.locator('#fAccess')).toBeVisible();
});

test('Draft it says which capabilities it switched on', async ({ page }) => {
  const builder = await openBuilder(page);
  await expect(builder.locator('#fSkillsNote')).toBeHidden();
  await builder.locator('#magicInput').fill('Helps me tidy spreadsheets');
  await builder.locator('#magicBtn').click();
  await expect(builder.locator('#fSkillsNote')).toHaveText('Lumen switched on: Excel workbooks. Change them below.');
  await expect(builder.locator('[data-toggle-skill].active')).toHaveCount(1);
  await expect(builder.locator('[data-toggle-skill="excel"]')).toHaveClass(/active/);
});

// A name, and instructions that read like a single task, with nothing else set.
async function fillPromptLike(builder, name) {
  await builder.locator('#fName').fill(name);
  await builder.locator('#fInstr').fill('Summarize this document in five bullets for my sponsor.');
}
const createBtn = (builder) => builder.locator('.modal-foot button', { hasText: 'Create agent' });
const checkDialog = (page) => page.locator('.modal', { has: page.locator('h2', { hasText: 'This looks like a one-off prompt' }) });

test('Save as a prompt instead opens the prompt dialog filled in', async ({ page }) => {
  const builder = await openBuilder(page);
  await fillPromptLike(builder, 'Sponsor summary');
  await createBtn(builder).click();
  const check = checkDialog(page);
  await expect(check).toContainText('Prompts are quicker to reuse from the prompt gallery. You can still make it an agent.');
  await check.getByRole('button', { name: 'Save as a prompt instead' }).click();
  const editor = page.locator('.modal', { has: page.locator('h2', { hasText: 'Save a prompt' }) });
  await expect(editor.locator('[data-pe="title"]')).toHaveValue('Sponsor summary');
  await expect(editor.locator('[data-pe="text"]')).toHaveValue('Summarize this document in five bullets for my sponsor.');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved to Your saved prompts' })).toBeVisible();
  await expect(builder).toBeHidden();
  const agents = await page.evaluate(() => fetch('/api/assistants').then((r) => r.json()));
  expect(agents.some((a) => a.name === 'Sponsor summary')).toBe(false);
});

test('Create agent anyway creates it, and customizing it never asks', async ({ page }) => {
  const builder = await openBuilder(page);
  await fillPromptLike(builder, 'Risk lister');
  await createBtn(builder).click();
  await checkDialog(page).getByRole('button', { name: 'Create agent anyway' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Risk lister is ready!' })).toBeVisible();
  await expect(builder).toBeHidden();

  await openAgents(page);
  await page.locator('#agentSearch').fill('Risk lister');
  await page.locator('.a-card[data-agent-text]:visible [data-edit-assistant]').click();
  const edit = page.locator('.modal', { has: page.locator('h2', { hasText: 'Customize Risk lister' }) });
  await edit.locator('.modal-foot button', { hasText: 'Save changes' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Changes saved' })).toBeVisible();
  await expect(checkDialog(page)).toHaveCount(0);
});

test('closing the check keeps the builder as typed', async ({ page }) => {
  const builder = await openBuilder(page);
  await fillPromptLike(builder, 'Closed check');
  await createBtn(builder).click();
  await expect(checkDialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(checkDialog(page)).toHaveCount(0);
  await expect(builder).toBeVisible();
  await expect(builder.locator('#fName')).toHaveValue('Closed check');
});

test('a capability skips the check', async ({ page }) => {
  const builder = await openBuilder(page);
  await fillPromptLike(builder, 'Sheet summary');
  await builder.locator('[data-toggle-skill="excel"]').click();
  await createBtn(builder).click();
  await expect(page.locator('.toast').filter({ hasText: 'Sheet summary is ready!' })).toBeVisible();
  await expect(checkDialog(page)).toHaveCount(0);
});

test('cancelling the prompt dialog goes back to the builder as typed', async ({ page }) => {
  const builder = await openBuilder(page);
  await fillPromptLike(builder, 'Changed my mind');
  await createBtn(builder).click();
  await checkDialog(page).getByRole('button', { name: 'Save as a prompt instead' }).click();
  const editor = page.locator('.modal', { has: page.locator('h2', { hasText: 'Save a prompt' }) });
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await expect(builder).toBeVisible();
  await expect(builder.locator('#fName')).toHaveValue('Changed my mind');
});

test('after cancelling the prompt dialog the keyboard is back in the builder', async ({ page }) => {
  const builder = await openBuilder(page);
  await fillPromptLike(builder, 'Focus back');
  await createBtn(builder).click();
  await checkDialog(page).getByRole('button', { name: 'Save as a prompt instead' }).click();
  const editor = page.locator('.modal', { has: page.locator('h2', { hasText: 'Save a prompt' }) });
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.modal')?.querySelector('h2')?.textContent)).toBe('Create an agent');
});

test('the file access choices are named for screen readers', async ({ page }) => {
  const builder = await openBuilder(page);
  await expect(builder.getByRole('group', { name: 'File access' })).toBeVisible();
});

// The Capabilities list: compact rows in a short box, switched-on first, with a search box.
const rowIds = (builder) => builder.locator('[data-toggle-skill]').evaluateAll((els) => els.map((e) => e.dataset.toggleSkill));

test('capabilities are compact rows, switched-on first', async ({ page }) => {
  await openAgents(page);
  await page.locator('#agentSearch').fill('Budget Controller');
  await page.locator('.a-card[data-agent-text]:visible [data-edit-assistant]').first().click();
  const builder = page.locator('.modal', { has: page.locator('h2', { hasText: 'Customize Budget Controller' }) });
  const ids = await rowIds(builder);
  expect(ids.slice(0, 2).sort()).toEqual(['excel', 'ms-project']);
  await expect(builder.locator('#fSkillsCount')).toHaveText('· 2 on');
  const box = await builder.locator('#fSkills').boundingBox();
  expect(box.height).toBeLessThanOrEqual(340);
});

test('clicking a row does not move it', async ({ page }) => {
  const builder = await openBuilder(page);
  await expect(builder.locator('#fSkillsCount')).toBeHidden();
  const before = await rowIds(builder);
  const fifth = builder.locator('[data-toggle-skill]').nth(4);
  await fifth.click();
  expect(await rowIds(builder)).toEqual(before);
  await expect(builder.locator(`[data-toggle-skill="${before[4]}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(builder.locator('#fSkillsCount')).toHaveText('· 1 on');
});

test('search filters, keeps choices, and Escape clears it', async ({ page }) => {
  const builder = await openBuilder(page);
  const search = builder.getByRole('searchbox', { name: 'Search capabilities' });
  await search.fill('excel');
  const excel = builder.locator('[data-toggle-skill="excel"]');
  await expect(excel).toBeVisible();
  await expect(builder.locator('[data-toggle-skill]:visible')).not.toHaveCount(await builder.locator('[data-toggle-skill]').count());
  await excel.click();
  await search.fill('zzz no such capability');
  await expect(builder.locator('[data-toggle-skill]:visible')).toHaveCount(0);
  await expect(builder.getByRole('status')).toHaveText('No capabilities match.');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(builder).toBeVisible();
  await expect(builder.locator('#fSkillsEmpty')).toBeHidden();
  await expect(builder.locator('[data-toggle-skill]:visible')).toHaveCount(await builder.locator('[data-toggle-skill]').count());
  await expect(excel).toHaveClass(/active/);
});

test('Draft it puts its picks first', async ({ page }) => {
  const builder = await openBuilder(page);
  await builder.locator('#magicInput').fill('Helps me tidy spreadsheets');
  await builder.locator('#magicBtn').click();
  await expect(builder.locator('#fSkillsNote')).toBeVisible();
  expect((await rowIds(builder))[0]).toBe('excel');
  await expect(builder.locator('#fSkillsCount')).toHaveText('· 1 on');
});

test('the count stays hidden when the only capabilities are no longer installed', async ({ page }) => {
  await openAgents(page);
  await page.evaluate(() => fetch('/api/assistants', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Old skills agent', instructions: 'You are a helper.', skills: ['my-removed-skill'] }) }));
  await page.reload();
  await openAgents(page);
  await page.locator('#agentSearch').fill('Old skills agent');
  await page.locator('.a-card[data-agent-text]:visible [data-edit-assistant]').first().click();
  const builder = page.locator('.modal', { has: page.locator('h2', { hasText: 'Customize Old skills agent' }) });
  await expect(builder).toBeVisible();
  await expect(builder.locator('#fSkillsCount')).toBeHidden();
});

test('Draft it clears the search so its picks show', async ({ page }) => {
  const builder = await openBuilder(page);
  await builder.getByRole('searchbox', { name: 'Search capabilities' }).fill('zzz no such capability');
  await builder.locator('#magicInput').fill('Helps me tidy spreadsheets');
  await builder.locator('#magicBtn').click();
  await expect(builder.locator('#fSkillsNote')).toBeVisible();
  await expect(builder.getByRole('searchbox', { name: 'Search capabilities' })).toHaveValue('');
  await expect(builder.locator('[data-toggle-skill="excel"]')).toBeVisible();
});

test('the selected-row ring fits inside the scroll box', async ({ page }) => {
  const builder = await openBuilder(page);
  const gap = await builder.locator('#fSkills').evaluate((box) => {
    const b = box.getBoundingClientRect(), r = box.querySelector('[data-toggle-skill]').getBoundingClientRect();
    return Math.min(r.left - b.left, r.top - b.top);
  });
  expect(gap).toBeGreaterThanOrEqual(3);
});

test('Escape in an empty search box closes the form', async ({ page }) => {
  const builder = await openBuilder(page);
  await builder.getByRole('searchbox', { name: 'Search capabilities' }).focus();
  await page.keyboard.press('Escape');
  await expect(builder).toHaveCount(0);
});

test('each description is read once, and its full text shows on hover', async ({ page }) => {
  const builder = await openBuilder(page);
  const excel = builder.locator('[data-toggle-skill="excel"]');
  await expect(excel).not.toHaveAttribute('title');
  const desc = await excel.locator('.oc-desc').textContent();
  expect(desc.trim()).not.toBe('');
  await expect(excel.locator('.oc-desc')).toHaveAttribute('title', desc.trim());
});
