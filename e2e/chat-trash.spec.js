// Intent 78: Delete moves a chat to Deleted chats; Undo and Restore bring it back; Delete forever removes it.
const { test, expect } = require('@playwright/test');
const { home, startChat, unique } = require('./chat-helpers');

const row = (page, id) => page.locator(`#convList .conv[data-cid="${id}"]`);
const deleteFromMenu = async (page, id) => {
  await row(page, id).hover();
  await row(page, id).locator('[data-conv-menu]').click();
  await page.locator('.menu').getByText('Delete', { exact: true }).click();
};

test('Delete asks nothing, Undo puts the chat back, Restore from Deleted chats too, Delete forever asks first', async ({ page, request }) => {
  // Earlier specs share this data folder and leave deleted chats behind: start from an empty Deleted chats list.
  expect((await request.delete('/api/conversations/trash')).ok()).toBeTruthy();
  const tag = unique('Trash');
  const id = await startChat(page, `Say "${tag}"`);
  await home(page);
  await expect(row(page, id)).toBeVisible();

  await deleteFromMenu(page, id);
  await expect(page.locator('.modal')).toHaveCount(0);
  const toast = page.locator('.toast', { hasText: 'Chat deleted' });
  await expect(toast).toBeVisible();
  await expect(row(page, id)).toHaveCount(0);
  expect((await request.get(`/api/conversations/${id}`)).status()).toBe(404);

  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, id)).toBeVisible();
  expect((await request.get(`/api/conversations/${id}`)).status()).toBe(200);

  await deleteFromMenu(page, id);
  await page.locator('[data-open-trash]').click();
  const entry = page.locator(`.trash-row[data-trash="${id}"]`);
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('removed on');
  await entry.getByRole('button', { name: 'Restore' }).click();
  await page.keyboard.press('Escape');
  await expect(row(page, id)).toBeVisible();
  await expect(page.locator('[data-open-trash]')).toHaveCount(0);

  await deleteFromMenu(page, id);
  await page.locator('[data-open-trash]').click();
  await page.locator(`.trash-row[data-trash="${id}"]`).getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.locator('.modal', { hasText: "This can't be undone." }).last()).toBeVisible();
  await page.locator('.modal').last().getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.locator('.trash-row')).toHaveCount(0);
  expect((await request.get('/api/conversations/trash')).ok()).toBeTruthy();
  expect(((await (await request.get('/api/conversations/trash')).json())).some((t) => t.id === id)).toBe(false);
});
