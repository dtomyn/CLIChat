// Performs one tour chapter step in Playwright, the way tour/lib/chapters.js documents it. Shared by the capture build
// (scripts/build-tour.js) and the tour walk test, so the two cannot disagree about what a step means.
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const STEP_TIMEOUT = 120000; // how long `until` may take (a streamed reply included)
const TARGET_TIMEOUT = 60000; // how long the element a step points at may take to appear

// Counts the page's /api/ requests in flight, so a page can be left to settle after a navigation.
const trackers = new WeakMap();
function track(page) {
  let t = trackers.get(page);
  if (t) return t;
  t = { inflight: 0, last: Date.now() };
  const isApi = (req) => { try { return new URL(req.url()).pathname.startsWith('/api/'); } catch { return false; } };
  page.on('request', (req) => { if (isApi(req)) { t.inflight += 1; t.last = Date.now(); } });
  const done = (req) => { if (isApi(req)) { t.inflight = Math.max(0, t.inflight - 1); t.last = Date.now(); } };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  trackers.set(page, t);
  return t;
}

/** Waits until the page has had no /api/ request in flight for `quietMs` (gives up quietly after `timeout`). */
async function settle(page, { quietMs = 400, timeout = 15000 } = {}) {
  const t = track(page);
  const end = Date.now() + timeout;
  await page.waitForTimeout(120);
  while (Date.now() < end) {
    if (t.inflight === 0 && Date.now() - t.last >= quietMs) return;
    await page.waitForTimeout(100);
  }
}

// "Visible" as Playwright means it: rendered with a non-empty box and not visibility:hidden. Inlined in each page
// function below (the app's Content-Security-Policy blocks eval, so the check can't be passed in as text).

function anyVisible(page, selector, timeout) {
  return page.waitForFunction((sel) => {
    const vis = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    return [...document.querySelectorAll(sel)].some(vis);
  }, selector, { timeout });
}

function noneVisible(page, selector, timeout) {
  return page.waitForFunction((sel) => {
    const vis = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    return ![...document.querySelectorAll(sel)].some(vis);
  }, selector, { timeout });
}

const assistantCount = (page) => page.evaluate(() => document.querySelectorAll('.msg.assistant').length);

// The reply has finished: nothing streaming, the stop button gone, and the last reply shows its actions.
async function replyDone(page, before, timeout) {
  // first let the reply start (the stop button shows, or a new reply appears), so an idle composer doesn't count as done
  await page.waitForFunction((b) => !!document.querySelector('#sendBtn.stop') || document.querySelectorAll('.msg.assistant').length > b,
    before, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => {
    const vis = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    if (document.querySelector('.msg.streaming')) return false;
    if ([...document.querySelectorAll('#sendBtn.stop')].some(vis)) return false;
    const msgs = document.querySelectorAll('.msg.assistant');
    return msgs.length > 0 && !!msgs[msgs.length - 1].querySelector('.msg-actions');
  }, null, { timeout });
}

async function waitUntil(page, until, before, timeout = STEP_TIMEOUT) {
  if (until.visible) return anyVisible(page, until.visible, timeout);
  if (until.hidden) return noneVisible(page, until.hidden, timeout);
  if (until.replyDone) return replyDone(page, before, timeout);
  if (until.hash) return page.waitForFunction((h) => location.hash.startsWith(h), until.hash, { timeout });
  if (until.text) {
    return page.waitForFunction(({ selector, contains }) => (document.querySelector(selector)?.textContent || '').includes(contains),
      until.text, { timeout });
  }
  throw new Error(`Unknown until: ${JSON.stringify(until)}`);
}

// The element an action acts on: the first visible match, as the guide picks it (tour/guide.js firstVisible), so the two
// never act on different elements when a selector matches a hidden copy first.
const visibleFirst = (page, selector) => page.locator(selector).filter({ visible: true }).first();

// Puts a value in a field. A value with "/" is typed key by key, as the evaluator would type it, so the message box's
// "/" file list opens the way it does for them rather than depending on how a programmatic fill is seen.
async function fillField(page, selector, value) {
  const field = visibleFirst(page, selector);
  if (!value.includes('/')) return field.fill(value);
  await field.fill('');
  await field.focus();
  await field.pressSequentially(value);
}

/**
 * Does the step's action, then waits for its `until`. An explanation step (action null) only checks that the element
 * it points at is showing.
 * @param {import('@playwright/test').Page} page
 * @param {object} step a step from tour/chapters/NN-<slug>.json
 * @param {{ beforeAction?: () => void }} [hooks] beforeAction runs once the target shows, just before the action
 *   (the capture build tags what follows as the step's own requests).
 */
async function performStep(page, step, { beforeAction } = {}) {
  const a = step.action;
  if (!a || !a.upload) await anyVisible(page, step.target, TARGET_TIMEOUT);
  if (!a) return;
  const before = step.until?.replyDone ? await assistantCount(page) : 0;
  if (beforeAction) beforeAction();
  if (a.click) await visibleFirst(page, a.click).click();
  else if (a.fill) await fillField(page, a.fill, a.value);
  else if (a.press) await visibleFirst(page, a.on).press(a.press);
  else if (a.select) await visibleFirst(page, a.select).selectOption(a.value);
  // A file input is usually hidden, and the guide doesn't do uploads (Skip moves on), so the first match it is.
  else if (a.upload) await page.locator(a.upload).first().setInputFiles(path.resolve(REPO, a.file));
  else throw new Error(`Unknown action: ${JSON.stringify(a)}`);
  await waitUntil(page, step.until, before);
}

// Roaming clicks the rail and closes what it opened. If something briefly covers the button (a toast, a dialog still
// closing), Escape clears it and the click is tried once more.
async function roamClick(page, selector) {
  try { await page.locator(selector).first().click({ timeout: 10000 }); return; } catch { /* tried again below */ }
  await page.keyboard.press('Escape');
  await page.locator(selector).first().click({ timeout: 20000 });
}

/**
 * Opens a roam route: an app hash ("#/assistants"), or the pseudo-routes "#settings" (the Settings dialog) and
 * "#notebook" (the notebook drawer), which are opened, left to load and closed again.
 */
async function openRoute(page, route) {
  track(page);
  if (route === '#settings') {
    await roamClick(page, '#settingsBtn');
    await anyVisible(page, '.modal', 15000);
    await settle(page);
    await page.locator('.modal-backdrop:last-child [data-x]').first().click({ timeout: 10000 }).catch(() => page.keyboard.press('Escape'));
    await page.waitForFunction(() => !document.querySelector('.modal-backdrop'), null, { timeout: 15000 });
    return;
  }
  if (route === '#notebook') {
    await roamClick(page, '#filesNavBtn');
    await anyVisible(page, '#filesDrawer.open', 15000);
    await settle(page);
    await page.locator('[data-close-drawer]').click({ timeout: 10000 }).catch(() => page.keyboard.press('Escape'));
    await noneVisible(page, '#filesDrawer.open', 15000);
    return;
  }
  if (!/^#\/[\w/-]*$/.test(route)) throw new Error(`Not a tour route: ${route}`);
  await page.evaluate((h) => { location.hash = h; }, route);
  await page.waitForFunction((h) => location.hash === h, route, { timeout: 15000 });
  await settle(page);
}

module.exports = { performStep, openRoute, settle, track };
