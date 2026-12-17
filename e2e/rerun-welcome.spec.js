// Intent 93: the welcome can be opened again from Settings (or the shortcuts list), starts from what is saved,
// closes without saving, and Finish saves the name. The scratch server starts already welcomed.
const { test, expect } = require('@playwright/test');
const { home } = require('./chat-helpers');

const status = async (page) => (await (await page.request.get('/api/status')).json()).settings;

async function openWelcomeFromSettings(page) {
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.getByRole('button', { name: 'Show the welcome again' })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Show the welcome again' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to Lumen' })).toBeVisible();
}

test('93 · the welcome re-opens filled in, Esc leaves it unchanged, Finish saves the new name', async ({ page }) => {
  await home(page);
  const before = await status(page);
  await openWelcomeFromSettings(page);
  await expect(page.locator('#obName')).toHaveValue(before.userName || '');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Choose your AI engine' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.welcome')).toHaveCount(0);
  expect(await status(page)).toEqual(before);

  // Close button works at the first step too; then change the name and finish.
  await openWelcomeFromSettings(page);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await openWelcomeFromSettings(page);
  await page.locator('#obName').fill('Rerun Tester');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Start using Lumen' }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page.locator('#userName')).toHaveText('Rerun Tester');
  expect((await status(page)).workspace).toBe(before.workspace);
  await page.request.put('/api/settings', { data: { userName: before.userName || '' } }); // leave the shared test server as found
});

test('93 · the shortcuts list also offers the welcome', async ({ page }) => {
  await home(page);
  await page.keyboard.press('Control+/');
  await page.getByRole('button', { name: 'Show the welcome again' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to Lumen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.welcome')).toHaveCount(0);
});

test('93 · from Settings via the shortcuts list, no Settings dialog is left to undo the new name', async ({ page }) => {
  await home(page);
  const before = await status(page);
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.getByRole('button', { name: 'Keyboard shortcuts' })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await page.getByRole('button', { name: 'Show the welcome again' }).last().click();
  await expect(page.getByRole('heading', { name: 'Welcome to Lumen' })).toBeVisible();
  await page.locator('#obName').fill('Shortcut Tester');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Start using Lumen' }).click();
  await expect(page.locator('#modalRoot .modal')).toHaveCount(0);
  await expect(page.locator('#userName')).toHaveText('Shortcut Tester');
  expect((await status(page)).userName).toBe('Shortcut Tester');
  await page.request.put('/api/settings', { data: { userName: before.userName || '' } });
});
