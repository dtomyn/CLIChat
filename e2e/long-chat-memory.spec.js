// Intent 82: a long chat replayed to an engine that can't continue it (the Test engine never can) carries a summary of
// its earlier part, and the reply says so. The Test engine's summary is always the fixed text "Test chat".
const { test, expect } = require('@playwright/test');
const { lastReply, replies, send, sentReport, startChat, stored } = require('./chat-helpers');

const NOTE = 'Lumen is working from a summary of the earlier part of this chat.';

test('82 · once a chat is longer than 12 messages the reply is written from a summary, says so, and See the summary opens it', async ({ page, request }) => {
  test.setTimeout(90_000);
  const id = await startChat(page, 'Say "We agreed the go-live is 3 March"');
  for (let i = 2; i <= 7; i++) await send(page, `Say "Reply ${i}"`);
  // Seven turns: 12 earlier messages at the seventh, all sent in full, so no reply so far has a note.
  await expect(page.locator('.msg.assistant .context-note')).toHaveCount(0);
  // The eighth turn has 14 earlier messages: the first 2 go into the summary.
  await send(page, 'What did I send?');
  const last = lastReply(page);
  await expect(last.locator('.context-note')).toContainText(NOTE);
  await expect(last.locator('.steps-head')).toContainText('1 step completed');
  await expect(sentReport(page)).toContainText('Summary of the earlier conversation');
  await expect(sentReport(page)).toContainText('Most recent messages:');
  await expect(replies(page)).toHaveCount(8);

  const conv = await stored(request, id);
  expect(conv.summary.upTo).toBe(conv.messages[1].id);
  expect(conv.messages.at(-1).contextNote).toBe('summary');

  // The note is still there after a reload, and opens the summary, labelled as written by AI.
  await page.reload();
  await expect(lastReply(page).locator('.context-note')).toContainText(NOTE);
  await lastReply(page).getByRole('button', { name: 'See the summary' }).click();
  const dialog = page.locator('.summary-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h2')).toHaveText('Summary of the earlier conversation');
  await expect(dialog).toContainText('Written by AI');
  await expect(dialog.locator('.summary-text')).toContainText('Test chat');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(dialog).toHaveCount(0);
});
