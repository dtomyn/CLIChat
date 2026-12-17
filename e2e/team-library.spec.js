// Intent 80: a shared team library. A folder holding agent, guided task and prompt files is read by Lumen: its items show
// with a Shared badge, can be used and copied but not edited or deleted, a shared agent never raises file access, files
// that can't be read are named in Settings, and Share with my team writes one file into the folder.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { ROOT } = require('./paths');

const AGENT = { id: 'release-buddy', name: 'Release Buddy', emoji: '🚀', color: 'teal', tagline: 'Plans releases with the team', instructions: 'You plan releases.', access: 'edit', skills: ['excel'], sharedBy: 'Ana', sharedAt: '2026-12-01T10:00:00Z' };

// A fresh team library folder with the given files ({ 'agents/x.json': value }; strings are written as they are).
function library(files) {
  const dir = path.join(ROOT, `team library ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  for (const [rel, v] of Object.entries(files)) {
    const f = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function useLibrary(request, dir, extra = {}) {
  const r = await request.put('/api/settings', { data: { teamLibrary: dir, ...extra } });
  expect(r.ok(), await r.text()).toBeTruthy();
  expect((await request.post('/api/team-library/refresh', { data: {} })).ok()).toBeTruthy();
}
async function open(page, hash, heading) {
  await page.goto(`/#/${hash}`);
  await expect(page.locator('.page-head h1')).toHaveText(heading, { timeout: 15_000 });
}
const card = (page, name) => page.locator('.a-card[data-agent-text]').filter({ has: page.getByRole('heading', { name, exact: true }) });

test.afterEach(async ({ request }) => {
  await request.put('/api/settings', { data: { teamLibrary: '', access: 'edit' } }); // as e2e/start-server.js sets it
});

test('80 · a shared agent shows with a Shared badge, is read-only, and starts a chat at my default access', async ({ page, request }) => {
  const dir = library({ 'agents/release-buddy.json': AGENT, 'agents/broken.json': '{ this is not JSON' });
  await useLibrary(request, dir, { access: 'read' });
  const agents = await (await request.get('/api/assistants')).json();
  const shared = agents.find((a) => a.id === 'team-release-buddy');
  expect(shared.shared).toBe(true);
  expect(shared.access).toBeUndefined();

  await open(page, 'assistants', 'Agents');
  await expect(page.locator('.team-new')).toContainText('new shared agent');
  await page.locator('[data-agent-tab="Shared"]').click();
  const buddy = card(page, 'Release Buddy');
  await expect(buddy.locator('.shared-tag')).toHaveText('Shared');
  await expect(buddy.locator('[data-edit-assistant]')).toHaveCount(0);
  await expect(buddy.getByRole('button', { name: 'Make my own copy' })).toBeVisible();
  await buddy.locator('[data-assistant-menu]').click();
  const menu = page.locator('.menu');
  await expect(menu).toContainText('Make my own copy');
  await expect(menu).toContainText('Pin to sidebar');
  await expect(menu).not.toContainText('Delete');
  await expect(menu).not.toContainText('Customize');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // A chat with it: the file says "edit", the chat uses the default ("read").
  await buddy.locator('[data-chat-with]').click();
  await expect(page.locator('#input')).toBeVisible();
  await page.locator('#input').fill('What did I send?');
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  await expect(page.locator('#sendBtn')).not.toHaveClass(/stop/, { timeout: 30_000 });
  await expect(page.locator('.msg.assistant').last().locator('pre code')).toContainText('Access: read');
  const chat = await (await request.get(`/api/conversations/${decodeURIComponent(page.url().split('#/c/')[1])}`)).json();
  expect(chat.assistantId).toBe('team-release-buddy');

  // Settings names the file that couldn't be read; the valid one still loaded.
  await page.locator('#settingsBtn').click();
  const field = page.locator('#teamField');
  await expect(field.locator('#sTeam')).toHaveValue(dir);
  await expect(field).toContainText("1 file in the team library couldn't be read");
  await expect(field).toContainText('agents/broken.json');
  await expect(field).toContainText('1 agent');

  // Make my own copy: saved as one of mine, which can be edited.
  await page.keyboard.press('Escape');
  await open(page, 'assistants', 'Agents');
  await page.locator('[data-agent-tab="Shared"]').click();
  await card(page, 'Release Buddy').getByRole('button', { name: 'Make my own copy' }).click();
  await expect.poll(async () => (await (await request.get('/api/assistants')).json()).filter((a) => a.name === 'Release Buddy' && !a.shared).length).toBe(1);
  const copy = (await (await request.get('/api/assistants')).json()).find((a) => a.name === 'Release Buddy' && !a.shared);
  expect(copy.id.startsWith('team-')).toBe(false);
  expect((await request.put(`/api/assistants/${copy.id}`, { data: { tagline: 'Mine now' } })).ok()).toBeTruthy();
  expect((await request.put('/api/assistants/team-release-buddy', { data: { tagline: 'x' } })).status()).toBe(400);
  await request.delete(`/api/assistants/${copy.id}`);
});

test('80 · Share with my team writes one file under prompts/ that is then listed as shared', async ({ page, request }) => {
  const dir = library({});
  await useLibrary(request, dir, { userName: 'Dana' });
  const mine = await (await request.post('/api/prompts', { data: { title: 'My status prompt', text: 'Write a status for [project]', topic: 'Track' } })).json();

  await open(page, 'prompts', 'Prompts');
  await page.locator('[data-lab-section="saved"]').click();
  await page.locator(`[data-qp-share="${mine.id}"]`).click();
  const confirm = page.locator('.modal.team-share');
  await expect(confirm).toContainText(dir);
  await confirm.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'with your team' })).toBeVisible();
  expect(fs.readdirSync(path.join(dir, 'prompts'))).toEqual([`${mine.id}.json`]);
  const written = JSON.parse(fs.readFileSync(path.join(dir, 'prompts', `${mine.id}.json`), 'utf8'));
  expect(written.sharedBy).toBe('Dana');

  // Sharing it again says who shared it and asks before replacing it.
  await page.locator(`[data-qp-share="${mine.id}"]`).click();
  await page.locator('.modal.team-share').getByRole('button', { name: 'Share', exact: true }).click();
  const replace = page.locator('.modal.team-replace');
  await expect(replace).toContainText('Dana already shared “My status prompt”');
  await replace.getByRole('button', { name: 'Cancel' }).click();

  // Read like any other install reads it: listed as a shared prompt.
  await request.post('/api/team-library/refresh', { data: {} });
  const prompts = await (await request.get('/api/prompts')).json();
  expect(prompts.find((p) => p.id === `team-${mine.id}`)).toMatchObject({ shared: true, title: 'My status prompt', sharedBy: 'Dana' });
  await request.delete(`/api/prompts/${mine.id}`);
  await request.put('/api/settings', { data: { userName: '' } });
});

test('80 · a team library that can\'t be reached leaves the lists with only my own items, and Settings says so', async ({ page, request }) => {
  const dir = library({ 'agents/release-buddy.json': AGENT });
  await useLibrary(request, dir);
  fs.rmSync(dir, { recursive: true, force: true });
  await request.post('/api/team-library/refresh', { data: {} });
  // The last good read is kept while the folder is away.
  expect((await (await request.get('/api/assistants')).json()).some((a) => a.id === 'team-release-buddy')).toBe(true);
  await page.goto('/');
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#teamField')).toBeAttached({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.locator('#sTeamStatus')).toContainText("The team library can't be reached right now. Showing what was read on");
  // Clear: no team library, only local items.
  await page.locator('#sTeamClear').click();
  await expect(page.locator('#sTeam')).toHaveValue('');
  await expect.poll(async () => (await (await request.get('/api/assistants')).json()).some((a) => a.shared)).toBe(false);
});
