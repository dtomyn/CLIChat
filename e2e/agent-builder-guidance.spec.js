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
