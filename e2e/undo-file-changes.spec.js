// Intent 85: undo a reply's file changes. The Test engine's "Write "<text>" to "<file>"" phrase writes the file the way a
// real engine's own file tool does (see e2e/start-server.js); "Save "<file>"" only names it.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { idle, lastReply, send, startChat, stored, unique, workspace, writeFile } = require('./chat-helpers');

const confirmUndo = async (page) => {
  const dialog = page.locator('.modal').last();
  await dialog.getByRole('button', { name: 'Undo changes' }).click();
};

test('85 · a file an earlier reply saved is changed, compared, undone (also after a reload) and redone', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('undo')}.md`;
  const file = writeFile(ws, name, '# Notes\n\nOld line\n');
  const earlier = new Date(Date.now() - 60_000); fs.utimesSync(file, earlier, earlier); // written well before the chat
  const id = await startChat(page, `Save "${name}"`);
  await expect(lastReply(page).locator('.file-card', { hasText: name })).toBeVisible();
  await expect(lastReply(page).locator('.changes-line')).toHaveCount(0); // naming a file is not changing it

  await send(page, `Write "# Notes\\n\\nNew line\\n" to "${name}"`);
  expect(fs.readFileSync(file, 'utf8')).toBe('# Notes\n\nNew line\n');
  const reply = lastReply(page);
  await expect(reply.locator('.changes-line')).toContainText('This reply changed 1 file.');

  // See changes: the line-by-line comparison with the copy taken before the reply.
  await reply.getByRole('button', { name: 'See changes / Compare with…' }).click();
  const diff = page.locator('.modal', { hasText: 'File changes' });
  await expect(diff.locator('tbody tr')).toHaveCount(1);
  await expect(diff.locator('tbody tr')).toContainText('Line 3');
  await expect(diff.locator('tbody tr')).toContainText('Old line');
  await expect(diff.locator('tbody tr')).toContainText('New line');
  await diff.getByRole('button', { name: 'Done' }).click();

  await reply.getByRole('button', { name: 'Undo these changes' }).click();
  await expect(page.locator('.modal').last()).toContainText(name);
  await confirmUndo(page);
  await expect(reply.locator('.changes-line')).toContainText('Changes undone.');
  expect(fs.readFileSync(file, 'utf8')).toBe('# Notes\n\nOld line\n');
  const mid = (await stored(request, id)).messages.at(-1).id;
  expect(fs.readFileSync(path.join(ws, '.lumen', 'undone', mid, name), 'utf8')).toBe('# Notes\n\nNew line\n');

  await page.reload();
  await idle(page);
  await expect(lastReply(page).locator('.changes-line')).toContainText('Changes undone.');
  await lastReply(page).locator('.changes-line').getByRole('button', { name: 'Redo' }).click();
  await expect(lastReply(page).locator('.changes-line')).toContainText('This reply changed 1 file.');
  expect(fs.readFileSync(file, 'utf8')).toBe('# Notes\n\nNew line\n');
});

test('85 · a created file is removed by Undo on its card, and a file changed by hand is undone only after asking', async ({ page, request }) => {
  const ws = await workspace(request);
  const created = `${unique('created')}.md`;
  const id = await startChat(page, `Write "Draft" to "${created}"`);
  const reply = lastReply(page);
  await expect(reply.locator('.changes-line')).toContainText('This reply created 1 file.');
  await reply.locator('[data-undo-file]').click();
  await confirmUndo(page);
  await expect(reply.locator('.changes-line')).toContainText('Changes undone.');
  expect(fs.existsSync(path.join(ws, created))).toBe(false);
  const first = (await stored(request, id)).messages.at(-1).id;
  expect(fs.readFileSync(path.join(ws, '.lumen', 'undone', first, created), 'utf8')).toBe('Draft');

  // The next reply changes the file again; then the person changes it by hand.
  await send(page, `Write "Second" to "${created}"`);
  await expect(lastReply(page).locator('.changes-line')).toContainText('This reply created 1 file.');
  fs.writeFileSync(path.join(ws, created), 'Edited by hand');
  await lastReply(page).getByRole('button', { name: 'Undo these changes' }).click();
  await confirmUndo(page);
  const ask = page.locator('.modal', { hasText: 'has changed since this reply. Undo anyway?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Undo anyway' }).click();
  await expect(lastReply(page).locator('.changes-line')).toContainText('Changes undone.');
  expect(fs.existsSync(path.join(ws, created))).toBe(false);
  const second = (await stored(request, id)).messages.at(-1).id;
  expect(fs.readFileSync(path.join(ws, '.lumen', 'undone', second, created), 'utf8')).toBe('Edited by hand');
});
