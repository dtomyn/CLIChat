// A whole drive is refused as a project folder: the folder picker says so and stays open, so a folder inside the drive
// can be chosen instead, and the chat (or the default notebook in Settings) keeps its folder until then.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./paths');

const DRIVE = path.parse(ROOT).root;
const WORK = path.join(ROOT, 'work');
const REFUSAL = 'Choose a folder, not a whole drive.';

test.beforeAll(() => { fs.mkdirSync(WORK, { recursive: true }); });

// Opens `folder` in the picker that is open, then presses its main button.
async function choose(page, folder) {
  const box = page.locator('#fpPath');
  await expect(box).not.toHaveValue(''); // the picker has opened its start folder, so it won't replace what is typed
  await box.fill(folder);
  await box.press('Enter');
  await expect(box).toHaveValue(folder);
  await page.getByRole('button', { name: 'Use this folder', exact: true }).click();
}
const picker = (page) => page.locator('.modal-head h2', { hasText: 'Choose a project folder' });

test('the folder picker refuses a whole drive as a chat\'s project folder and lets you choose a folder in it', async ({ page, request }) => {
  await page.goto('/');
  await page.locator('#input').first().fill('Hello there');
  await page.keyboard.press('Enter');
  await expect(page.locator('#folderPill')).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/c\//);
  const id = page.url().split('#/c/')[1];
  const folderOf = async () => (await (await request.get(`/api/conversations/${id}`)).json()).workspace;
  const before = await folderOf(); // the default notebook (an earlier spec may have made it a sample's folder)

  await page.locator('#folderPill').click();
  await page.locator('.menu-item', { hasText: 'Change folder…' }).click();
  await choose(page, DRIVE);
  await expect(page.locator('.toast', { hasText: REFUSAL })).toBeVisible();
  await expect(picker(page)).toBeVisible(); // still open, to choose a folder inside the drive
  expect(await folderOf()).toBe(before);

  await choose(page, WORK);
  await expect(picker(page)).toHaveCount(0);
  await expect(page.locator('.toast', { hasText: 'Now working in work' })).toBeVisible();
  expect(await folderOf()).toBe(WORK);
});

test('Settings refuses a whole drive as the default notebook', async ({ page, request }) => {
  const notebook = async () => (await (await request.get('/api/status')).json()).settings.workspace;
  const before = await notebook();
  await page.goto('/');
  const field = page.locator('.field', { hasText: 'Default notebook (project folder)' });
  // The app finishes loading after the first paint and can reset the view, so retry until Settings stays open.
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(field).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await field.getByRole('button', { name: 'Change' }).click();
  await choose(page, DRIVE);
  await expect(page.locator('.toast', { hasText: REFUSAL })).toBeVisible();
  await expect(picker(page)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('#sFolder')).toHaveValue(before);
  expect(await notebook()).toBe(before);
});
