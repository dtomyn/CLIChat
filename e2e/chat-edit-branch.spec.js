// Intent 96: editing and resending, branching (intent 11) and organising chats from the sidebar (07). "What did I
// send?" makes the Test engine show the conversation it was given, so a test can see what a rewind left in.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { chatId, idle, replies, send, sentReport, startChat, stored, unique, workspace, writeFile } = require('./chat-helpers');

const users = (page) => page.locator('.msg.user');
async function edit(page, index, text) {
  const msg = users(page).nth(index);
  await msg.hover();
  await msg.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#editInput').fill(text);
}

test('11 · editing an earlier message asks first; Replace drops the later turns and resends with only the earlier conversation', async ({ page, request }) => {
  const id = await startChat(page, 'Say "one"');
  await send(page, 'Say "two"');
  await send(page, 'Say "three"');
  await edit(page, 1, 'What did I send?');
  await page.getByRole('button', { name: 'Save & send' }).click();
  const dialog = page.locator('.modal', { hasText: 'Replace the rest of this chat?' });
  await expect(dialog).toContainText('Everything after this message will be replaced.');
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await idle(page);
  await expect(users(page).locator('.bubble')).toHaveText(['Say "one"', 'What did I send?']);
  await expect(replies(page)).toHaveCount(2);
  // The engine was given the first exchange and the new text, nothing of the dropped turns.
  const prompt = (await sentReport(page).textContent()).split('\nPrompt:\n')[1];
  expect(prompt).toContain('User: Say "one"\n\nAssistant: one');
  expect(prompt).toMatch(/User: What did I send\?\s*$/);
  expect(prompt).not.toMatch(/two|three/);
  const c = await stored(request, id);
  expect(c.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['Say "one"', 'What did I send?']);
  expect(c.messages).toHaveLength(4);
});

test('11 · editing the last message resends at once; the old message and reply are gone after a reload', async ({ page }) => {
  await startChat(page, 'Say "alpha"');
  await edit(page, 0, 'Say "beta"');
  await page.locator('#editInput').press('Enter');
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(replies(page).locator('.md')).toHaveText(['beta']);
  await idle(page);
  await page.reload();
  await expect(users(page).locator('.bubble')).toHaveText(['Say "beta"']);
  await expect(replies(page).locator('.md')).toHaveText(['beta']);
});

test('11 · Cancel or Esc leaves a message being edited as it was', async ({ page, request }) => {
  const id = await startChat(page, 'Say "keep me"');
  await send(page, 'Say "and me"');
  await edit(page, 0, 'Say "changed"');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('#editInput')).toHaveCount(0);
  await edit(page, 0, 'Say "changed again"');
  await page.locator('#editInput').press('Escape');
  await expect(page.locator('#editInput')).toHaveCount(0);
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(users(page).locator('.bubble')).toHaveText(['Say "keep me"', 'Say "and me"']);
  await expect(replies(page).locator('.md')).toHaveText(['keep me', 'and me']);
  expect((await stored(request, id)).messages.map((m) => m.content)).toEqual(['Say "keep me"', 'keep me', 'Say "and me"', 'and me']);
});

test('11 · Branch instead leaves the original chat as it was and continues in a new chat', async ({ page, request }) => {
  const id = await startChat(page, 'Say "one"');
  await send(page, 'Say "two"');
  await send(page, 'Say "three"');
  await edit(page, 1, 'Say "two, revised"');
  await page.getByRole('button', { name: 'Save & send' }).click();
  await page.locator('.modal', { hasText: 'Replace the rest of this chat?' }).getByRole('button', { name: 'Branch instead' }).click();
  await expect(page.locator('.toast', { hasText: 'Branched into a new chat' })).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(id));
  await expect(replies(page).last().locator('.md')).toHaveText('two, revised');
  await idle(page);
  const branchId = chatId(page);
  await expect(page.locator('.forked-from')).toContainText('Branched from');
  await expect(users(page).locator('.bubble')).toHaveText(['Say "one"', 'Say "two, revised"']);
  const branch = await stored(request, branchId);
  expect(branch.messages.map((m) => m.content)).toEqual(['Say "one"', 'one', 'Say "two, revised"', 'two, revised']);
  expect(branch.forkedFrom.id).toBe(id);
  const original = await stored(request, id);
  expect(original.messages.map((m) => m.content)).toEqual(['Say "one"', 'one', 'Say "two"', 'two', 'Say "three"', 'three']);
});

test('11 · Branch on a reply opens "<title> (branch)" with the messages up to it, the same pins and no thumbs', async ({ page, request }) => {
  const ws = await workspace(request);
  const pin = `${unique('pin')}.md`;
  const pinPath = writeFile(ws, pin);
  const id = await startChat(page, 'Say "first"');
  await send(page, 'Say "second"');
  expect((await request.patch(`/api/conversations/${id}`, { data: { pinned_files: [pinPath] } })).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator('#pinnedStrip [data-pin-path]', { hasText: pin })).toBeVisible();
  await expect(page.locator('#chatTitle')).toHaveText('Test chat');
  await replies(page).first().locator('[data-rate="up"]').click();
  await expect(replies(page).first().locator('[data-rate="up"]')).toHaveClass(/active/);

  await replies(page).first().hover();
  await replies(page).first().getByRole('button', { name: 'Branch', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'Branched into a new chat' })).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(id));
  await expect(page.locator('#chatTitle')).toHaveText('Test chat (branch)');
  await expect(page.locator('.forked-from')).toContainText('Branched from Test chat');
  await expect(users(page).locator('.bubble')).toHaveText(['Say "first"']);
  await expect(replies(page).locator('.md')).toHaveText(['first']);
  await expect(replies(page).locator('[data-rate].active')).toHaveCount(0);
  await expect(page.locator('#pinnedStrip [data-pin-path]', { hasText: pin })).toBeVisible();

  const branch = await stored(request, chatId(page));
  expect(branch.title).toBe('Test chat (branch)');
  expect(branch.messages.map((m) => m.content)).toEqual(['Say "first"', 'first']);
  expect(branch.messages.every((m) => m.copied && !m.feedback)).toBe(true);
  expect(branch.pinned_files.map((p) => path.basename(p))).toEqual([pin]);
  const original = await stored(request, id);
  expect(original.messages).toHaveLength(4);
  expect(original.messages[1].feedback.rating).toBe('up');

  await page.locator('.forked-from a').click(); // back to the original
  await expect(page).toHaveURL(new RegExp(id));
  await expect(users(page)).toHaveCount(2);
  const unknown = await request.post(`/api/conversations/${id}/fork`, { data: { uptoMessageId: 'no-such-message' } });
  expect(unknown.status()).toBe(400);
});

test('07 · a chat can be renamed, pinned and deleted from its menu in the sidebar', async ({ page, request }) => {
  const id = await startChat(page, 'Say "Organise me"');
  const row = page.locator(`.conv[data-cid="${id}"]`);
  await expect(row.locator('.conv-title')).toHaveText('Test chat');
  const choose = async (label) => {
    await row.hover();
    await row.locator('[data-conv-menu]').click();
    await page.locator('.menu-item', { hasText: label }).click();
  };

  const name = unique('Budget review');
  await choose('Rename');
  await page.locator('#renameInput').fill(name);
  await page.locator('.modal').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.locator('.conv-title')).toHaveText(name);
  await expect(page.locator('#chatTitle')).toHaveText(name);
  expect((await stored(request, id)).title).toBe(name);

  await choose('Pin to top');
  await expect.poll(() => row.evaluate((el) => { let g = el.previousElementSibling; while (g && !g.classList.contains('conv-group')) g = g.previousElementSibling; return g?.textContent.trim(); })).toBe('Pinned');
  expect((await stored(request, id)).pinned).toBe(true);

  await choose('Delete');
  await page.locator('.modal', { hasText: 'Delete this chat?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'Chat deleted' })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page).not.toHaveURL(/#\/c\//);
  expect((await request.get(`/api/conversations/${id}`)).status()).toBe(404);
});
