// Other folders a chat can use besides its project folder: adding one from the folder pill, seeing it on the pill,
// picking its files with "/", removing it, the refusal of a whole drive, a folder that can't be found, and the
// every-chat list in Settings.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./paths');
const { idle, workspace } = require('./chat-helpers');

const TEAM = path.join(ROOT, 'team');
const GONE = path.join(ROOT, 'unplugged');

test.beforeAll(() => {
  fs.mkdirSync(TEAM, { recursive: true });
  fs.writeFileSync(path.join(TEAM, 'budget.md'), '# Budget');
});
test.afterEach(async ({ request }) => { await request.put('/api/settings', { data: { extraFolders: [] } }); });

async function newChat(page) {
  await page.goto('/');
  await page.locator('#input').first().fill('Hello there');
  await page.keyboard.press('Enter');
  await expect(page.locator('#folderPill')).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/c\//);
  await idle(page); // the message box ignores Enter while a reply is still arriving
  return page.url().split('#/c/')[1];
}
async function openOtherFolders(page) {
  await page.locator('#folderPill').click();
  await page.locator('.menu-item', { hasText: 'Other folders…' }).click();
  await expect(page.locator('.modal-head h2', { hasText: 'Other folders' })).toBeVisible();
}
async function pick(page, folder) {
  await page.getByRole('button', { name: 'Add a folder' }).click();
  const box = page.locator('#fpPath');
  await expect(box).not.toHaveValue(''); // the picker has opened its start folder, so it won't replace what is typed
  await box.fill(folder);
  await box.press('Enter');
  await expect(box).toHaveValue(folder);
  await page.getByRole('button', { name: 'Use this folder too' }).click();
}

test('a folder added to a chat shows on the folder pill and its files can be picked', async ({ page }) => {
  await newChat(page);
  await openOtherFolders(page);
  await pick(page, TEAM);
  await expect(page.locator('.toast', { hasText: 'Lumen can now use team in this chat' })).toBeVisible();
  await expect(page.locator('.of-row', { hasText: 'team' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.locator('#folderPill')).toContainText('+1');
  await expect(page.locator('#folderPill')).toHaveAttribute('title', new RegExp(TEAM.replace(/\\/g, '\\\\')));

  await page.locator('#input').first().fill('/bud');
  const menu = page.locator('.mention-menu');
  await expect(menu).toContainText('budget.md');
  await expect(menu.locator('.menu-item', { hasText: 'budget.md' })).toContainText('team');

  // Removing it takes it off the pill.
  await page.locator('#input').first().fill('');
  await openOtherFolders(page);
  await page.locator('.of-row', { hasText: 'team' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.of-row', { hasText: 'team' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.locator('#folderPill')).not.toContainText('+1');
});

test('a whole drive is refused', async ({ page }) => {
  await newChat(page);
  await openOtherFolders(page);
  await pick(page, path.parse(ROOT).root);
  await expect(page.locator('.toast', { hasText: 'Choose a folder, not a whole drive.' })).toBeVisible();
  await expect(page.locator('.of-row')).toHaveCount(0);
});

test('a folder that can\'t be found is shown as such and can still be removed', async ({ page, request }) => {
  const id = await newChat(page);
  fs.mkdirSync(GONE, { recursive: true });
  const saved = await request.patch(`/api/conversations/${id}`, { data: { extraFolders: [GONE] } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  fs.rmSync(GONE, { recursive: true, force: true });
  await page.reload();
  const pill = page.locator('#folderPill');
  await expect(pill).not.toContainText('+');
  await expect(pill).toHaveAttribute('title', /can't be found/);
  fs.mkdirSync(GONE, { recursive: true }); // the drive is back (Review Focus 2)
  await page.reload();
  await expect(pill).toContainText('+1');
  fs.rmSync(GONE, { recursive: true, force: true });
  await page.reload();
  await openOtherFolders(page);
  const row = page.locator('.of-row', { hasText: 'unplugged' });
  await expect(row).toContainText("can't be found");
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
});

test('Settings lists every-chat folders, and chats show them', async ({ page }) => {
  await page.goto('/');
  const field = page.locator('.field', { hasText: 'Other folders Lumen can use' });
  // The app finishes loading after the first paint and can reset the view, so retry until Settings stays open.
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(field).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await pick(page, TEAM);
  await expect(page.locator('.toast', { hasText: 'Lumen can now use team in every chat' })).toBeVisible();
  await expect(field.locator('.of-row', { hasText: 'team' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();

  await newChat(page);
  await expect(page.locator('#folderPill')).toContainText('+1');
  await openOtherFolders(page);
  const row = page.locator('.of-row', { hasText: 'team' });
  await expect(row).toContainText('every chat');
  await expect(row.getByRole('button', { name: 'Remove' })).toHaveCount(0);
});

test('moving the project folder to one of the chat\'s other folders still lets you add another', async ({ page }) => {
  const shared = path.join(ROOT, 'shared');
  fs.mkdirSync(shared, { recursive: true });
  await newChat(page);
  await openOtherFolders(page);
  await pick(page, TEAM);
  await expect(page.locator('.toast', { hasText: 'Lumen can now use team in this chat' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();

  await page.locator('#folderPill').click();
  await page.locator('.menu-item', { hasText: 'Change folder…' }).click();
  const box = page.locator('#fpPath');
  await expect(box).not.toHaveValue('');
  await box.fill(TEAM);
  await box.press('Enter');
  await expect(box).toHaveValue(TEAM);
  await page.getByRole('button', { name: 'Use this folder', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'Now working in team' })).toBeVisible();

  await openOtherFolders(page);
  await expect(page.locator('.of-row')).toHaveCount(0); // the new project folder isn't listed as another folder
  await pick(page, shared);
  await expect(page.locator('.toast', { hasText: 'Lumen can now use shared in this chat' })).toBeVisible();
  await expect(page.locator('.of-row', { hasText: 'shared' })).toBeVisible();
});

test('Remove buttons name their folder, and focus stays in the list after a remove', async ({ page }) => {
  const second = path.join(ROOT, 'second');
  fs.mkdirSync(second, { recursive: true });
  await newChat(page);
  await openOtherFolders(page);
  await pick(page, TEAM);
  await expect(page.locator('.of-row', { hasText: 'team' })).toBeVisible();
  await pick(page, second);
  await expect(page.locator('.of-row', { hasText: 'second' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove team' }).click();
  await expect(page.getByRole('button', { name: 'Remove second' })).toBeFocused();
  await page.getByRole('button', { name: 'Remove second' }).click();
  await expect(page.getByRole('button', { name: 'Add a folder' })).toBeFocused(); // Review Focus 4
});

test('a file card says which folder a file was saved to, while the reply arrives and after the chat is reopened', async ({ page, request }) => {
  await request.put('/api/settings', { data: { extraFolders: [TEAM] } }); // an every-chat folder (Review Focus 1)
  fs.writeFileSync(path.join(await workspace(request), 'notes.md'), '# Notes'); // a reply keeps cards only for files that exist; earlier specs may have moved the project folder
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await newChat(page);
  await page.locator('#input').first().fill(`Save "notes.md" Save "${path.join(TEAM, 'budget.md')}"`);
  await page.keyboard.press('Enter');
  const cards = page.locator('.file-card');
  await expect(cards.filter({ hasText: 'Saved to your project folder' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'Saved to team' })).toHaveCount(1);
  await page.reload();
  await expect(cards.filter({ hasText: 'Saved to your project folder' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'Saved to team' })).toHaveCount(1);
  expect(errors).toEqual([]);
});
