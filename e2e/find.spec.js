// Intent 75: Find (Ctrl+K or the Find button beside New chat) lists agents, guided tasks, prompts, workflows and chats
// from one search box, and opens what is picked.
const { test, expect } = require('@playwright/test');
const { busy, home, idle, lastReply, startChat, unique } = require('./chat-helpers');

// A held or changed answer still on its way when a test ends must not fail it.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

const dialog = (page) => page.locator('.find-modal');
const box = (page) => page.locator('.find-input');
const group = (page, label) => page.locator(`.find-group[aria-label="${label}"]`);
const focused = (page) => page.locator('.find-row.focus');

// Ctrl+K from wherever the page is; the box takes the focus.
async function openFind(page) {
  await page.keyboard.press('Control+K');
  await expect(box(page)).toBeFocused();
}
// Types `q`, typing again until the lists that load after the first paint have arrived and `ready` shows up.
async function search(page, q, ready) {
  await expect(async () => {
    await box(page).fill('');
    await box(page).fill(q);
    await expect(ready).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}
// Moves the highlight with the arrow keys to the row of `kind` named `name`.
async function arrowTo(page, kind, name) {
  for (let i = 0; i < 60; i++) {
    const row = focused(page);
    if (await row.getAttribute('data-kind') === kind && (await row.locator('.find-label').innerText()).trim() === name) return;
    await page.keyboard.press('ArrowDown');
  }
  throw new Error(`No ${kind} row named ${name}`);
}

test('"status" lists the guided task, the agent and the chat, each under its own heading', async ({ page }) => {
  const tag = unique('status');
  const id = await startChat(page, `Say "The weekly status ${tag}"`);
  await openFind(page);
  // The Contoso agents are listed once the engine check says Microsoft Foundry is set up (it is, on the test server).
  await search(page, 'status', group(page, 'Agents').locator('[data-id="contoso-program-status-report"]'));
  await expect(page.locator('.find-group-label')).toContainText(['Agents', 'Guided tasks', 'Prompts', 'Chats']);
  await expect(group(page, 'Agents').locator('.find-row').first()).toContainText('Program Status Report (Contoso)');
  // More than five guided tasks mention "status": the group shows five and a "Show all" row.
  const tasks = group(page, 'Guided tasks');
  await expect(tasks.locator('[data-kind="task"]')).toHaveCount(5);
  await tasks.locator('[data-kind="more"]').click();
  await expect(tasks.locator('[data-kind="more"]')).toHaveCount(0);
  await expect(tasks.locator('[data-kind="task"]', { hasText: 'Weekly executive status' })).toHaveCount(1);
  await expect(tasks.locator('[data-kind="task"]', { hasText: 'Weekly executive status' }).locator('.badge.lumen-only')).toHaveCount(1);
  await expect(box(page)).toBeFocused(); // still typing in the box after "Show all"
  // The chat matches on its last message, newest first.
  await expect(group(page, 'Chats').locator('.find-row').first()).toHaveAttribute('data-id', id);
});

test('"plan health" lists Project health check (one word in its name, the other in its category)', async ({ page }) => {
  await home(page);
  await openFind(page);
  await search(page, 'plan health', group(page, 'Guided tasks'));
  const row = group(page, 'Guided tasks').locator('[data-kind="task"]', { hasText: 'Project health check' });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.find-sub')).toHaveText('Project plans');
});

test('Enter opens what is picked: an agent, a guided task, a workflow, a chat', async ({ page }) => {
  const tag = unique('findme');
  const id = await startChat(page, `Say "Notes ${tag}"`);

  // An agent: the home screen with that agent in the agent pill.
  await openFind(page);
  await search(page, 'budget controller', group(page, 'Agents'));
  await arrowTo(page, 'agent', 'Budget Controller');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/#\/c\//);
  await expect(page.locator('#assistantPill')).toContainText('Budget Controller');

  // A guided task: its question form.
  await openFind(page);
  await search(page, 'project health check', group(page, 'Guided tasks'));
  await arrowTo(page, 'task', 'Project health check');
  await page.keyboard.press('Enter');
  await expect(page.locator('.modal h2', { hasText: 'Project health check' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);

  // A workflow: its Start dialog.
  await openFind(page);
  await search(page, 'requirements to stories', group(page, 'Workflows'));
  await arrowTo(page, 'workflow', 'Requirements to stories');
  await page.keyboard.press('Enter');
  await expect(page.locator('.modal h2', { hasText: 'Start Requirements to stories' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);

  // A chat: it opens.
  await openFind(page);
  await search(page, tag, group(page, 'Chats'));
  await expect(focused(page)).toHaveAttribute('data-id', id);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/c/${id}$`));
  await expect(lastReply(page)).toContainText(tag);
});

test('Ctrl+K then Enter on an empty box starts a new chat', async ({ page }) => {
  await startChat(page, 'Say "Before a new chat"');
  await openFind(page);
  await expect(focused(page)).toHaveText(/Start a new chat/);
  await expect(group(page, 'Recent chats').locator('.find-row')).not.toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/#\/c\//);
  await expect(page.locator('.msg')).toHaveCount(0);
  await expect(page.locator('#input')).toBeVisible();
});

test('Esc closes Find over a chat that is replying, and the reply keeps going', async ({ page }) => {
  await startChat(page, 'Take 6 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  await page.locator('#input').focus();
  await openFind(page);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('#input')).toBeFocused(); // back where it was
  await busy(page);
  await idle(page);
  await expect(lastReply(page)).toContainText('All done.');
  await expect(lastReply(page)).not.toContainText('Stopped');
});

test('Find works from the keyboard alone, from the sidebar button, and gives the focus back', async ({ page }) => {
  await home(page);
  await page.locator('#findBtn').focus();
  await page.keyboard.press('Enter');
  await expect(box(page)).toBeFocused();
  await expect(page.locator('.find-modal[role="dialog"]')).toHaveAttribute('aria-label', 'Find');
  await expect(box(page)).toHaveAttribute('aria-activedescendant', /findRow0/);
  await page.keyboard.press('ArrowDown');
  await expect(box(page)).toHaveAttribute('aria-activedescendant', /findRow1/);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp'); // wraps round to the last row
  await expect(box(page)).not.toHaveAttribute('aria-activedescendant', /findRow0$/);
  // Ctrl+K again does not stack a second dialog.
  await page.keyboard.press('Control+K');
  await expect(dialog(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('#findBtn')).toBeFocused();
});

test('nothing matching offers "Ask Lumen instead", which puts the words in a new chat\'s message box', async ({ page }) => {
  await home(page);
  await openFind(page);
  const words = 'zebra quokka itinerary';
  await box(page).fill(words);
  await expect(page.locator('.find-empty')).toHaveText(`Nothing matches “${words}”.`);
  await expect(focused(page)).toHaveAttribute('data-kind', 'ask');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('#input')).toHaveValue(words);
  await expect(page.locator('.msg')).toHaveCount(0);
});

test('Find does not open over another dialog', async ({ page }) => {
  await home(page);
  await page.keyboard.press('Control+/');
  await expect(page.locator('.modal', { hasText: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Control+K');
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
});

// Like the Agents page's All tab, Find leaves out Microsoft Foundry agents until Foundry is set up, pinned or not (plan 32).
test('without Foundry set up, Find lists no Contoso agent, even a pinned one', async ({ page, request }) => {
  await page.route('**/api/status*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.providers = (body.providers || []).map((p) => (p.id === 'foundry' ? { ...p, available: false } : p));
    await route.fulfill({ response: res, json: body });
  });
  const before = (await (await request.get('/api/status')).json()).settings.pinnedAgents;
  const contoso = group(page, 'Agents').locator('[data-id="contoso-program-status-report"]');
  try {
    await home(page);
    await openFind(page);
    await search(page, 'status', group(page, 'Guided tasks'));
    await expect(group(page, 'Agents').locator('.find-row').first()).toBeVisible();
    await expect(contoso).toHaveCount(0);
    await page.keyboard.press('Escape');

    await request.put('/api/settings', { data: { pinnedAgents: ['contoso-program-status-report'] } });
    await home(page);
    await openFind(page);
    await expect(page.locator('[data-id="contoso-program-status-report"]')).toHaveCount(0);
    await search(page, 'status', group(page, 'Guided tasks'));
    await expect(contoso).toHaveCount(0);
  } finally {
    await request.put('/api/settings', { data: { pinnedAgents: before ?? null } });
  }
});
