const { test, expect } = require('@playwright/test');

// A held or changed answer still on its way when a test ends must not fail it.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

// The Agents page has a search box that filters the cards as you type.
test('Agents page search filters by name and skill, and Escape clears it', async ({ page }) => {
  await page.goto('/');
  // The app finishes loading after the first paint and can reset the view, so retry the click until the page stays up.
  await expect(async () => {
    await page.locator('.nav-item[data-nav="assistants"]').click();
    await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 1500 });
  }).toPass({ timeout: 15_000 });

  const cards = page.locator('.a-card[data-agent-text]:visible');
  const total = await cards.count();
  expect(total).toBeGreaterThan(10);
  const search = page.locator('#agentSearch');
  await expect(search).toBeFocused();

  await search.fill('budget');
  await expect(cards).toHaveCount(1);
  await expect(cards.locator('h3')).toHaveText('Budget Controller');

  // A word that only some agents mention: the agent named for it is listed first.
  await search.fill('traceability');
  expect(await cards.count()).toBeGreaterThan(1);
  const first = await page.locator('.a-card[data-agent-text]:visible').evaluateAll((els) =>
    els.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0].querySelector('h3').textContent);
  expect(first).toMatch(/Traceability/); // Traceability Analyst or the Contoso Requirements Traceability agent

  await search.fill('zzz no such agent');
  await expect(cards).toHaveCount(0);
  await expect(page.locator('.agent-search-empty')).toBeVisible();
  await expect(page.locator('.new-card')).toBeVisible();

  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(cards).toHaveCount(total);
});

test('Agents page sort order is A to Z by default, can be changed and is remembered', async ({ page, request }) => {
  await request.put('/api/settings', { data: { agentSort: null } });
  await page.goto('/#/agents');
  const sort = page.locator('#agentSort');
  await expect(sort).toHaveValue('name', { timeout: 15_000 });
  const names = () => page.locator('.a-card[data-agent-text] h3').allTextContents();
  const az = await names();
  expect(az).toEqual([...az].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));

  await sort.selectOption('original');
  await expect(page.locator('.a-card[data-agent-text] h3').first()).toHaveText('Lumen');

  await page.reload();
  await expect(page.locator('#agentSort')).toHaveValue('original', { timeout: 15_000 });
  await request.put('/api/settings', { data: { agentSort: null } });
});

// The "Who should help?" picker in the message box has a search box, so a long list of agents stays usable.
test('agent picker in the message box can be searched and picked with the keyboard', async ({ page }) => {
  await page.goto('/');
  await expect(async () => {
    await page.locator('#assistantPill').click();
    await expect(page.locator('.menu-filter')).toBeFocused({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  const items = page.locator('.menu-search .menu-item');
  expect(await items.count()).toBeGreaterThan(10);
  await page.keyboard.type('budget');
  await expect(items.filter({ hasText: 'Budget Controller' })).toHaveCount(1);
  await expect(items.filter({ hasText: 'Create an agent' })).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('.menu')).toHaveCount(0);
  await expect(page.locator('#assistantPill')).toContainText('Budget Controller');
});

// Intent 76: tabs by category, Microsoft Foundry agents kept out of the way until Foundry is set up, a tidier sidebar default.
// The throw-away server has a Foundry address, so these tests make the browser see "not set up" by editing the engine check.
async function foundryOff(page) {
  await page.route('**/api/status*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.providers = (body.providers || []).map((p) => (p.id === 'foundry' ? { ...p, available: false } : p));
    await route.fulfill({ response: res, json: body });
  });
}
const cardNames = (page) => page.locator('.a-card[data-agent-text] h3');
const openAgents = async (page) => {
  await page.goto('/#/agents');
  await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 15_000 });
};

test('agents come with a category, also when asked through the API', async ({ request }) => {
  const agents = await (await request.get('/api/assistants')).json();
  expect(agents.length).toBeGreaterThanOrEqual(50);
  for (const a of agents) expect(typeof a.category).toBe('string');
  expect(agents.find((a) => a.id === 'schedule-analyst').category).toBe('Project plans');
});

test('without Foundry: no Microsoft Foundry tab and no Contoso card anywhere, search included', async ({ page }) => {
  await foundryOff(page);
  await openAgents(page);
  await expect(page.locator('.agent-tabs .tab.active')).toHaveText('All');
  await expect(cardNames(page).filter({ hasText: '(Contoso)' })).toHaveCount(0);
  expect(await cardNames(page).count()).toBeGreaterThanOrEqual(27);
  await expect(page.locator('.agent-tabs .tab', { hasText: 'Security' })).toHaveCount(1);
  await expect(page.locator('.agent-tabs .tab', { hasText: 'Microsoft Foundry' })).toHaveCount(0);
  await expect(page.locator('[data-open-settings]')).toHaveCount(0);
  await page.locator('#agentSearch').fill('Contoso');
  await expect(page.locator('.a-card:not(.new-card):visible')).toHaveCount(0);
});

test('with Foundry set up, the Microsoft Foundry tab lists the 23 Contoso agents', async ({ page }) => {
  await openAgents(page);
  await expect(async () => {
    await page.locator('.agent-tabs .tab', { hasText: 'Microsoft Foundry' }).click({ timeout: 1500 });
    await expect(cardNames(page)).toHaveCount(23, { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
});

test('typing in the search box on a category tab switches to All and finds agents from other tabs', async ({ page }) => {
  await foundryOff(page);
  await openAgents(page);
  await page.locator('.agent-tabs .tab', { hasText: 'Security' }).click();
  await expect(page.locator('.agent-tabs .tab.active')).toHaveText('Security');
  await expect(cardNames(page).filter({ hasText: 'Schedule Analyst' })).toHaveCount(0);
  await page.locator('#agentSearch').click();
  await page.keyboard.type('schedule');
  await expect(page.locator('.agent-tabs .tab.active')).toHaveText('All');
  await expect(page.locator('#agentSearch')).toHaveValue('schedule');
  await expect(page.locator('#agentSearch')).toBeFocused();
  await expect(cardNames(page).filter({ hasText: 'Schedule Analyst' })).toHaveCount(1);
});

test('with Foundry set up, All shows every agent', async ({ page, request }) => {
  const total = (await (await request.get('/api/assistants')).json()).length;
  await openAgents(page);
  await expect(cardNames(page)).toHaveCount(total);
  await expect(cardNames(page).filter({ hasText: '(Contoso)' })).toHaveCount(23);
});

test('sidebar default on a fresh install is four agents that can answer straight away', async ({ page }) => {
  await page.route('**/api/conversations', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/status*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    if (body.settings) delete body.settings.pinnedAgents;
    body.providers = (body.providers || []).map((p) => (p.id === 'foundry' ? { ...p, available: false } : p));
    await route.fulfill({ response: res, json: body });
  });
  // Wait for the full engine check too: the list must hold after it, and the test must not end while it is answered.
  const checked = page.waitForResponse((r) => /\/api\/status$/.test(r.url()));
  await page.goto('/');
  await checked;
  const items = page.locator('#agentList .agent-item .conv-title');
  await expect(items).toHaveCount(4, { timeout: 15_000 });
  expect(await items.allTextContents()).toEqual(['Requirements Refiner', 'Project Partner', 'Schedule Analyst', 'Story Writer']);
});

// Intent 102: a retired built-in agent's id stands for the agent that took over, and hidden pins are never lost.
async function withSettings(page, patch, foundry = {}) {
  await page.route('**/api/status*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    if (body.settings) Object.assign(body.settings, patch);
    body.providers = (body.providers || []).map((p) => (p.id === 'foundry' ? { ...p, ...foundry } : p));
    await route.fulfill({ response: res, json: body });
  });
  const checked = page.waitForResponse((r) => /\/api\/status$/.test(r.url()));
  return async (url) => { await page.goto(url); await checked; };
}

test('pinning an agent keeps pinned Contoso agents that are hidden, and a retired pin shows its replacement', async ({ page }) => {
  const open = await withSettings(page, { pinnedAgents: ['contoso-program-status-report', 'ask-the-plan'] }, { available: false, configured: false });
  let saved = null;
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    saved = route.request().postDataJSON().pinnedAgents;
    await route.fulfill({ json: { pinnedAgents: saved } });
  });
  await open('/#/agents');
  await expect(page.locator('#agentList .agent-item .conv-title')).toHaveText(['Schedule Analyst'], { timeout: 15_000 });
  const pin = async (id, label) => {
    await page.locator(`[data-assistant-menu="${id}"]`).click();
    await page.locator('.menu-item', { hasText: label }).click();
  };
  await pin('budget-controller', 'Pin to sidebar');
  await expect.poll(() => saved).toEqual(['contoso-program-status-report', 'ask-the-plan', 'budget-controller']);
  await pin('schedule-analyst', 'Unpin from sidebar');
  await expect.poll(() => saved).toEqual(['contoso-program-status-report', 'budget-controller']);
});

test('a saved prompt made for a retired agent is under Yours for the agent that took over', async ({ page }) => {
  await page.route('**/api/prompts', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: [...await res.json(), { id: 'mine-1', title: 'My late tasks', text: 'What is late for me?', agentId: 'ask-the-plan', topic: 'Projects' }] });
  });
  await page.goto('/#/agents');
  await page.locator('[data-chat-with="schedule-analyst"]').click({ timeout: 15_000 });
  await page.locator('[data-qp-tab="Yours"]').click();
  await expect(page.locator('[data-qp="mine-1"]')).toBeVisible();
});

test('a Contoso chat names Microsoft Foundry only when the chat goes there', async ({ page, request }) => {
  await request.post('/api/chat', { data: { message: 'E2E boundary note', assistantId: 'contoso-schedule-variance' } });
  const conv = (await (await request.get('/api/conversations')).json()).find((c) => c.assistantId === 'contoso-schedule-variance');
  const open = await withSettings(page, {}, { available: false, configured: false });
  await open(`/#/c/${conv.id}`);
  await expect(page.locator('.boundary-note')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.boundary-note')).not.toContainText('Microsoft Foundry');
  await page.locator('#accessPill').click();
  await expect(page.locator('.menu-item', { hasText: /Web: (on|off)/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.reload();
  await expect(page.locator('.boundary-note')).toContainText('Microsoft Foundry', { timeout: 15_000 });
  await request.delete(`/api/conversations/${conv.id}`);
});

test('the agent pill lists no Foundry agent when Foundry is not set up', async ({ page }) => {
  await foundryOff(page);
  // Foundry agents are also hidden until the engine check answers, so wait for that answer: the test must prove "not set up".
  const checked = page.waitForResponse((r) => /\/api\/status$/.test(r.url()));
  await page.goto('/');
  await checked;
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  await expect(async () => {
    await page.locator('#assistantPill').click();
    await expect(page.locator('.menu-filter')).toBeFocused({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.locator('.menu-search .menu-item').filter({ hasText: 'Budget Controller' })).toHaveCount(1);
  await expect(page.locator('.menu-search .menu-item').filter({ hasText: '(Contoso)' })).toHaveCount(0);
});

test('without Foundry, a pinned or recently used Contoso agent is in neither the sidebar nor the agent pill', async ({ page }) => {
  await page.route('**/api/conversations', (route) => route.fulfill({ json: [{ id: 'c1', title: 'Old status', assistantId: 'contoso-raid-capture', updatedAt: Date.now() }] }));
  await page.route('**/api/status*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.settings.pinnedAgents = ['contoso-program-status-report', 'project-partner'];
    body.providers = (body.providers || []).map((p) => (p.id === 'foundry' ? { ...p, available: false } : p));
    await route.fulfill({ response: res, json: body });
  });
  const checked = page.waitForResponse((r) => /\/api\/status$/.test(r.url()));
  await page.goto('/');
  await checked;
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  await expect(page.locator('#agentList .agent-item .conv-title')).toHaveText(['Project Partner']);
  await page.locator('#assistantPill').click();
  await expect(page.locator('.menu-filter')).toBeFocused();
  await expect(page.locator('.menu-search .menu-item').filter({ hasText: '(Contoso)' })).toHaveCount(0);
});

test('with Foundry set up, a pinned Contoso agent is back in the sidebar', async ({ page }) => {
  await page.route('**/api/status*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.settings.pinnedAgents = ['contoso-program-status-report', 'project-partner'];
    await route.fulfill({ response: res, json: body });
  });
  // The full engine check must answer (and its handler finish) before the test ends.
  const checked = page.waitForResponse((r) => /\/api\/status$/.test(r.url()));
  await page.goto('/');
  await checked;
  await expect(page.locator('#agentList .agent-item .conv-title')).toHaveText(['Program Status Report (Contoso)', 'Project Partner'], { timeout: 15_000 });
});

test('with Foundry set up, the agent pill lists Foundry agents last under their own heading', async ({ page }) => {
  await page.goto('/');
  // The menu is built when it opens; before the engine check answers there is no Foundry group, so reopen until it appears.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await page.locator('#assistantPill').click();
    await expect(page.locator('.menu-filter')).toBeFocused({ timeout: 1500 });
    const titles = await page.locator('.menu-search .menu-title').allTextContents();
    expect(titles[titles.length - 1]).toBe('Microsoft Foundry');
  }).toPass({ timeout: 15_000 });
});

test('a new agent can be given a category and then sits under that tab', async ({ page, request }) => {
  await openAgents(page);
  await page.locator('.page-head [data-new-assistant]').click();
  await page.locator('#fName').fill('E2E Category Agent');
  await expect(page.locator('#fCategory')).toHaveValue('My agents');
  await page.locator('#fCategory').selectOption('Data');
  await page.locator('#modalRoot').getByRole('button', { name: 'Create agent' }).click(); // the dialog's, not the page's
  await expect(page.locator('#assistantPill')).toContainText('E2E Category Agent', { timeout: 15_000 });
  await openAgents(page);
  await page.locator('.agent-tabs .tab', { hasText: /^Data$/ }).click();
  await expect(cardNames(page).filter({ hasText: 'E2E Category Agent' })).toHaveCount(1);
  await page.locator('.agent-tabs .tab', { hasText: /^My agents$/ }).click();
  await expect(cardNames(page).filter({ hasText: 'E2E Category Agent' })).toHaveCount(1);
  const mine = (await (await request.get('/api/assistants')).json()).find((a) => a.name === 'E2E Category Agent');
  await request.delete(`/api/assistants/${mine.id}`);
});
