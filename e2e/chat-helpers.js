// Shared steps for the chat-path browser tests (e2e/chat-basics, chat-attach, chat-reply-actions, chat-edit-branch).
// The stand-in Test engine's phrases they use (Say, Take n seconds, Fail with, What did I send?) are listed in
// e2e/start-server.js.
const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');

// A name no earlier run has used: the project folder lives as long as the test server does.
const unique = (stem) => `${stem}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const chatId = (page) => decodeURIComponent(page.url().split('#/c/')[1] || '');
const idle = (page) => expect(page.locator('#sendBtn')).not.toHaveClass(/stop/, { timeout: 30_000 });
const busy = (page) => expect(page.locator('#sendBtn')).toHaveClass(/stop/);

// Opens the home screen. The app finishes loading after the first paint, so wait until the message box is there.
async function home(page) {
  await page.goto('/');
  await expect(page.locator('#input')).toBeVisible({ timeout: 15_000 });
}

// Starts a chat from the home screen with `text`. Waits for the chat's address (and, unless `wait` is false, for the
// reply to finish) and returns the chat's id.
async function startChat(page, text, { wait = true } = {}) {
  await home(page);
  await expect(async () => {
    await page.locator('#input').fill(text);
    await page.locator('#sendBtn').click();
    await expect(page.locator('.msg.user')).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(page).toHaveURL(/#\/c\//);
  if (wait) await idle(page);
  return chatId(page);
}

// Sends `text` in the open chat with Enter and (unless `wait` is false) waits for the reply to finish.
async function send(page, text, { wait = true } = {}) {
  await idle(page);
  await page.locator('#input').fill(text);
  await page.locator('#input').press('Enter');
  if (wait) await idle(page);
}

const stored = async (request, id) => {
  const res = await request.get(`/api/conversations/${id}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
};
// The default project folder (uploads land in its Attachments folder).
const workspace = async (request) => (await (await request.get('/api/status')).json()).settings.workspace;

const replies = (page) => page.locator('.msg.assistant');
const lastReply = (page) => replies(page).last();
// The text of the latest "What did I send?" reply: the code block the Test engine wrote.
const sentReport = (page) => lastReply(page).locator('pre code');

function writeFile(dir, rel, text = '# Test file\n') {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

module.exports = { busy, chatId, home, idle, lastReply, replies, send, sentReport, startChat, stored, unique, workspace, writeFile };
