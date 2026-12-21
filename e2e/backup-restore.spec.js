// Intent 79: Back up now downloads one zip; Restore from a backup checks it, shows what it holds and adds it, or
// replaces what is here after asking once more; Restore defaults says a backup is saved first.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { ROOT } = require('./paths');

async function openAdvanced(page) {
  await page.goto('/');
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#sBackup')).toBeAttached({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.locator('details.advanced:has(#sBackup) > summary').click();
  await expect(page.locator('#sBackup')).toBeVisible();
}

async function backUp(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#sBackup').click()]);
  expect(download.suggestedFilename()).toMatch(/^Lumen backup \d{4}-\d{2}-\d{2}\.zip$/);
  const file = path.join(ROOT, `e2e-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(file);
  return file;
}

test('79 · Back up now downloads a zip; Add to what\'s here brings back an agent that was removed', async ({ page, request }) => {
  const mine = await (await request.post('/api/assistants', { data: { name: 'Backed up agent', instructions: 'Mine' } })).json();
  await openAdvanced(page);
  await expect(page.locator('#backupField')).toContainText('Not in the file: your Azure DevOps access key');
  const file = await backUp(page);

  expect((await request.delete(`/api/assistants/${mine.id}`)).ok()).toBeTruthy();
  await page.locator('#sRestoreFile').setInputFiles(file);
  const dialog = page.locator('.modal.backup-restore');
  await expect(dialog).toContainText('Restore from a backup');
  await expect(dialog.locator('tr[data-kind="agents"] td').nth(1)).toHaveText('1'); // new here
  await expect(dialog).toContainText("doesn't hold your Azure DevOps access key");
  await dialog.getByRole('button', { name: 'Add to what\'s here' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Added from the backup' })).toContainText('1 agent', { timeout: 15_000 });
  await expect.poll(async () => (await (await request.get('/api/assistants')).json()).some((a) => a.id === mine.id)).toBe(true);
  await request.delete(`/api/assistants/${mine.id}`);
});

test('79 · Replace what\'s here asks once more, and Cancel leaves everything as it is', async ({ page, request }) => {
  await openAdvanced(page);
  const file = await backUp(page);
  const mine = await (await request.post('/api/assistants', { data: { name: 'Made after the backup', instructions: 'Mine' } })).json();
  await page.locator('#sRestoreFile').setInputFiles(file);
  const dialog = page.locator('.modal.backup-restore');
  await dialog.getByRole('button', { name: 'Replace what\'s here' }).click();
  const confirm = page.locator('.modal.backup-replace');
  await expect(confirm).toContainText('Replace what\'s here?');
  await expect(confirm).toContainText('Anything not in the backup is removed');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(dialog).toBeVisible(); // back at the summary
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await (await request.get('/api/assistants')).json()).some((a) => a.id === mine.id)).toBe(true);

  // Replace for real: the agent made after the backup goes; the note after the reload says so.
  await page.locator('#sRestoreFile').setInputFiles(file);
  await page.locator('.modal.backup-restore').getByRole('button', { name: 'Replace what\'s here' }).click();
  await page.locator('.modal.backup-replace').getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Lumen now matches the backup' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await (await request.get('/api/assistants')).json()).some((a) => a.id === mine.id)).toBe(false);
});

test('79 · a file that is not a Lumen backup is refused and nothing is shown to restore', async ({ page }) => {
  await openAdvanced(page);
  await page.locator('#sRestoreFile').setInputFiles({ name: 'notes.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await expect(page.locator('.toast').filter({ hasText: "This file isn't a Lumen backup." })).toBeVisible();
  await expect(page.locator('.modal.backup-restore')).toHaveCount(0);
});

test('79 · the Restore defaults dialog says a backup is saved first', async ({ page }) => {
  await openAdvanced(page);
  await page.locator('#sReset').click();
  const dialog = page.locator('.modal', { hasText: 'Restore defaults?' });
  await expect(dialog.locator('#resetBackupNote')).toHaveText('A backup is saved first. You can bring it back with Restore from a backup.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});
