// Walks every chapter of the built GitHub Pages tour (site/) in a browser, the way an evaluator would: following the
// bubble, roaming off the path, reloading, acting early and sending twice. Run with npm run test:tour after
// npm run tour:build (playwright.tour.config.js serves site/ on port 4392).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { performStep, openRoute } = require('../scripts/tour/walker');

const REPO = path.join(__dirname, '..');
const SITE = path.join(REPO, 'site');
const index = JSON.parse(fs.readFileSync(path.join(REPO, 'tour', 'chapters', 'index.json'), 'utf8'));
const chapters = index.chapters.map((entry, i) => ({
  nn: String(i + 1).padStart(2, '0'),
  entry,
  def: JSON.parse(fs.readFileSync(path.join(REPO, 'tour', 'chapters', entry.file), 'utf8')),
}));

// The walk needs the captured answers; without them every request is a note and every test fails confusingly.
const missing = ['index.html', path.join('app', 'index.html'), path.join('tour', 'shim.js'),
  ...chapters.map((c) => path.join('data', `chapter-${c.nn}.json`))].filter((f) => !fs.existsSync(path.join(SITE, f)));
if (missing.length) {
  throw new Error(`The tour site isn't built (site/ lacks ${missing.join(', ')}). Run \`npm run tour:build\` first, then \`npm run test:tour\`.`);
}

// The note copy, word for word as the plan sets it (tour/lib/replayer.js NOTES).
const NOTES = {
  NOT_IN_DEMO: 'Not available in this demo. Install Lumen to try it.',
  SUGGESTED_ONLY: 'The demo only answers the suggested questions.',
  SUGGESTED_VALUES: 'The demo only answers the suggested values.',
  ON_YOUR_COMPUTER: 'In Lumen this opens on your computer. In the demo, the file downloads instead.',
};

const byNn = (nn) => chapters.find((c) => c.nn === nn);
const data = (nn) => JSON.parse(fs.readFileSync(path.join(SITE, 'data', `chapter-${nn}.json`), 'utf8'));
const chatCapture = (nn) => data(nn).captures.find((c) => c.method === 'POST' && c.path === '/api/chat' && c.type === 'ndjson');

// A plain-text piece of the recorded reply (its first line without markdown marks), to tell the recorded reply from
// anything else on screen.
function recordedSnippet(nn) {
  const text = chatCapture(nn).response.filter((e) => e.type === 'text').map((e) => e.text || '').join('');
  const first = text.split('\n').find((l) => l.trim()) || '';
  return first.replace(/[#*_`]/g, '').trim().slice(0, 40);
}

const progress = (page) => page.evaluate(() => window.lumenTour.progress());
const notesOf = (page) => page.evaluate(() => window.lumenTour.notes.map((n) => ({ ...n })));
const bubble = (page) => page.locator('#lumenTour .lt-bubble');
const backToTour = (page) => page.locator('#lumenTour .lt-bubble [data-lt="tour"]');

async function openChapter(page, nn) {
  await page.goto(`app/?chapter=${nn}`);
  await page.waitForFunction(() => !!(window.lumenTour && window.lumenTour.guide && window.lumenTour.guide()), null, { timeout: 30000 });
}

// What the bubble points at: the app element under the middle of the ring the guide draws around its target. 'ok'
// when that element is (or sits inside) an element matching `selector`; otherwise what is there instead.
function anchorOf(page, selector) {
  return page.evaluate((sel) => {
    const ring = document.querySelector('#lumenTour .lt-ring');
    const float = document.querySelector('#lumenTour .lt-float');
    if (!ring || ring.hidden || !float || float.hidden) return 'the bubble points at nothing';
    const r = ring.getBoundingClientRect();
    const hit = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((el) => !el.closest('#lumenTour'));
    if (!hit) return 'nothing under the ring';
    return hit.closest(sel) ? 'ok' : `the ring is on <${hit.tagName.toLowerCase()} class="${hit.getAttribute('class') || ''}">`;
  }, selector);
}

async function expectBubbleOn(page, chapter, i) {
  const step = chapter.steps[i];
  await expect(page.locator('#lumenTour .lt-count')).toHaveText(`Step ${i + 1} of ${chapter.steps.length}`);
  await expect(page.locator('#lumenTour .lt-text')).toHaveText(step.text);
  await expect.poll(() => anchorOf(page, step.target), { timeout: 20000, message: `step ${i + 1}: bubble anchored to ${step.target}` }).toBe('ok');
}

// Next in the bubble. The guide ignores Next for 350 ms after a step opens (a double click shouldn't skip a step).
async function clickNext(page) {
  await page.waitForTimeout(400);
  await page.locator('#lumenTour [data-lt="next"]').click();
}

const actionSelector = (a) => (a ? a.click || a.fill || a.on || a.select || a.upload : null);

/**
 * Follows the guide through steps [from, to) of a chapter: for each, the bubble must show that step and point at its
 * target, the step is done on that element only (performStep; explanation and typing steps then take Next), and the
 * guide must move on.
 */
async function walk(page, chapter, { from = 0, to = chapter.steps.length } = {}) {
  for (let i = from; i < to; i++) {
    const step = chapter.steps[i];
    await expect.poll(() => progress(page), { message: `step ${i + 1} reached` }).toBe(i + 1);
    await expectBubbleOn(page, chapter, i);
    // performStep acts on the action's selector; it must be the very element the bubble points at.
    const sel = actionSelector(step.action);
    if (sel) expect(sel, `step ${i + 1} acts on what the bubble points at`).toBe(step.target);
    await performStep(page, step);
    if (!step.action || step.action.fill) await clickNext(page);
    await expect.poll(() => progress(page), { timeout: 30000, message: `step ${i + 1} done` }).toBe(i + 2);
  }
}

async function expectEndCard(page, chapter) {
  await expect(page.locator('#lumenTour .lt-bubble.lt-end')).toBeVisible();
  await expect(page.locator('#lumenTour .lt-bubble.lt-end .lt-head')).toHaveText('Chapter complete');
  expect(await progress(page)).toBe(chapter.steps.length + 1);
}

function collectErrors(page) {
  const errors = { page: [], console: [] };
  page.on('pageerror', (e) => errors.page.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.console.push(m.text()); });
  return errors;
}

// The page a step's own action goes to (clicking the Agents rail item is the step), if it is a rail page.
function ownRoute(step) {
  const m = /^\.rail \[data-nav="([\w-]+)"\]$/.exec(step.action?.click || '');
  return m ? `#/${m[1]}` : null;
}

for (const chapter of chapters) {
  const { nn, def } = chapter;
  test.describe(def.id, () => {
    test.describe('following the guide', () => {
      test.describe.configure({ mode: 'serial' }); // the second test checks what the walk collected
      let walked = null;

      test(`walks ${def.id} by following the guide`, async ({ page }) => {
        const errors = collectErrors(page);
        await openChapter(page, nn);
        await walk(page, def);
        await expectEndCard(page, def);
        const notesDuringWalk = await notesOf(page);
        if (nn === '04') {
          // The tracker's file card: in the demo it downloads the file, and says so once.
          const card = page.locator('.msg.assistant:last-child .file-card', { hasText: 'Contoso CRM Migration - Tracker.xlsx' });
          await card.scrollIntoViewIfNeeded();
          const [download] = await Promise.all([page.waitForEvent('download'), card.click()]);
          expect(download.suggestedFilename()).toBe('Contoso CRM Migration - Tracker.xlsx');
          await expect(page.locator('#lumenTour .lt-note')).toContainText(NOTES.ON_YOUR_COMPUTER);
        }
        walked = { errors, notesDuringWalk, notesAfter: await notesOf(page) };
      });

      test('no stray requests or errors', async () => {
        expect(walked, 'the walk ran').not.toBeNull();
        expect(walked.errors.page, 'uncaught page errors').toEqual([]);
        expect(walked.errors.console, 'console errors').toEqual([]);
        // Following the guide never meets a note; the only one by design is chapter 4's download, after the walk.
        expect(walked.notesDuringWalk).toEqual([]);
        expect(walked.notesAfter).toEqual(nn === '04' ? [{ note: 'ON_YOUR_COMPUTER', path: '/api/folder/open' }] : []);
      });
    });

    test('roams without breaking', async ({ page }) => {
      const errors = collectErrors(page);
      await openChapter(page, nn);
      // Roaming starts at step 1, before any dialog is open. Chapter 1 opens on the welcome dialog, which can't be
      // closed until it is finished, so there roaming starts once the welcome steps are done (step 6, home).
      const at = nn === '01' ? def.steps.findIndex((s) => s.target === '.greeting') : 0;
      if (at > 0) await walk(page, def, { to: at });
      await expectBubbleOn(page, def, at);
      const step = def.steps[at];

      // Every rail page plus the chapter's own roam list (Settings and the notebook among them). Home is where the
      // chapters start, and the step's own destination (going to Agents when the step says so) is doing the step.
      const rail = await page.locator('.rail .rail-item[data-nav]').evaluateAll((els) => els.map((el) => `#/${el.dataset.nav}`));
      const routes = [...new Set([...def.roam, ...rail])].filter((r) => r !== '#/' && r !== '#/home' && r !== ownRoute(step));
      for (const route of routes) {
        // Never "Open in Explorer"/"Open folder": openRoute only opens a page, Settings or the notebook and closes them.
        await openRoute(page, route);
        if (route.startsWith('#/')) {
          await expect(backToTour(page), `Back to the tour after ${route}`).toBeVisible();
          await backToTour(page).click();
        }
        expect(await progress(page), `still at step ${at + 1} after ${route}`).toBe(at + 1);
        await expect.poll(() => anchorOf(page, step.target), { timeout: 20000, message: `back at step ${at + 1}'s target after ${route}` }).toBe('ok');
      }

      // Left open, Settings and the notebook are closed again by Back to the tour.
      for (const [opener, open] of [['#settingsBtn', '.modal-backdrop'], ['#filesNavBtn', '#filesDrawer.open']]) {
        await page.locator(opener).click();
        await expect(page.locator(open)).toBeVisible();
        await expect(backToTour(page), `Back to the tour with ${opener} open`).toBeVisible();
        await backToTour(page).click();
        await expect(page.locator(open)).toHaveCount(0);
        await expect.poll(() => anchorOf(page, step.target), { timeout: 20000 }).toBe('ok');
      }
      expect(await progress(page)).toBe(at + 1);
      expect(errors.page, 'uncaught page errors while roaming').toEqual([]);
    });
  });
}

test.describe('out of order', () => {
  test('reload restarts', async ({ page }) => {
    const { def } = byNn('03');
    await openChapter(page, '03');
    await walk(page, def, { to: 2 });
    expect(await progress(page)).toBe(3);
    await page.reload();
    await page.waitForFunction(() => !!(window.lumenTour && window.lumenTour.guide && window.lumenTour.guide()));
    expect(await progress(page)).toBe(1);
    await expect(bubble(page)).toBeVisible();
    await expectBubbleOn(page, def, 0);
    expect(await notesOf(page)).toEqual([]);

    // The browser's Back button after leaving mid-chapter also starts the chapter again.
    await walk(page, def, { to: 1 });
    await page.locator('#lumenTour .lt-exit').click();
    await page.waitForURL((u) => !u.pathname.includes('/app/'));
    await page.goBack();
    await expect.poll(() => page.evaluate(() => window.lumenTour?.guide?.() ? window.lumenTour.progress() : 0)).toBe(1);
    await expectBubbleOn(page, def, 0);
  });

  test('early action is a note', async ({ page }) => {
    const { def } = byNn('03');
    const send = def.steps.find((s) => typeof s.suggested === 'string');
    await openChapter(page, '03');
    await expectBubbleOn(page, def, 0);
    await page.locator('#input').fill(send.suggested);
    await page.locator('#input').press('Enter');

    const note = page.locator('#lumenTour .lt-note');
    await expect(note).toBeVisible();
    const shown = (await note.locator('p').textContent()).trim();
    expect([NOTES.SUGGESTED_ONLY, NOTES.NOT_IN_DEMO]).toContain(shown);
    const notes = await notesOf(page);
    expect(notes.length).toBe(1);
    expect(notes[0].path).toBe('/api/chat');
    expect(NOTES[notes[0].note]).toBe(shown);
    // The app draws its reply bubble before it sends, so the note shows there as its error; the recorded answer for
    // step 4 must not.
    await expect(page.locator('.msg.assistant').last()).toContainText(shown);
    await expect(page.locator('.msg.assistant', { hasText: recordedSnippet('03') })).toHaveCount(0);
    expect(await progress(page)).toBe(1);
  });

  test('double send is a note', async ({ page }) => {
    const { def } = byNn('02');
    const sendAt = def.steps.findIndex((s) => s.until?.replyDone);
    await openChapter(page, '02');
    await walk(page, def, { to: sendAt });
    await expectBubbleOn(page, def, sendAt);
    await page.locator('#input').press('Enter');
    // As soon as the first reply is on its way, send the same question again straight from the page.
    await page.waitForFunction(() => window.lumenTour.guide().repliesOpen() > 0);
    const body = JSON.stringify(chatCapture('02').body);
    const second = await page.evaluate(async (b) => {
      const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b });
      return { status: r.status, body: await r.json() };
    }, body);
    expect(second.status).toBe(409);
    expect(second.body.tourNote).toBe('SUGGESTED_ONLY');
    await expect(page.locator('#lumenTour .lt-note')).toContainText(NOTES.SUGGESTED_ONLY);

    await expect.poll(() => progress(page), { timeout: 60000 }).toBe(sendAt + 2);
    await expect(page.locator('.msg.assistant')).toHaveCount(1);
    await expect(page.locator('.msg.assistant', { hasText: recordedSnippet('02') })).toHaveCount(1);
  });
});

// Before a step's action, every page (and the app's own refreshes) shows the app as it was before it; after the
// action, as it is after it. A direct fetch asks exactly what the app's own refresh asks (main.js polls runs and
// schedules).
const fetchJson = (page, url) => page.evaluate((u) => fetch(u).then((r) => r.json()), url);

test.describe('before and after an action', () => {
  test('a run shows on Lifecycle only after Apply', async ({ page }) => {
    const { def } = byNn('08');
    const applyAt = def.steps.findIndex((s) => s.action?.click === '.approval-card [data-ap-apply]');
    expect(applyAt, 'chapter 8 has an Apply step').toBeGreaterThan(0);
    const errors = collectErrors(page);
    await openChapter(page, '08');
    await walk(page, def, { to: applyAt });
    await expectBubbleOn(page, def, applyAt);

    const runs = page.locator('#view .lifecycle-list');
    await openRoute(page, '#/runs');
    await expect(runs).toBeVisible();
    await expect(runs).not.toContainText('CR-0142');
    expect((await fetchJson(page, '/api/runs?summary=1')).map((r) => r.name), 'the half-minute refresh before Apply').toEqual([]);
    await backToTour(page).click();
    await expectBubbleOn(page, def, applyAt);

    await performStep(page, def.steps[applyAt]);
    await expect.poll(() => progress(page), { timeout: 30000 }).toBe(applyAt + 2);
    await openRoute(page, '#/runs');
    await expect(runs).toContainText('CR-0142 text reminders');
    expect((await fetchJson(page, '/api/runs?summary=1')).map((r) => r.name)).toContain('CR-0142 text reminders');
    expect(await notesOf(page)).toEqual([]);
    expect(errors.page).toEqual([]);
  });

  test('a schedule exists only after Save', async ({ page }) => {
    const { def } = byNn('09');
    const saveAt = def.steps.findIndex((s) => s.action?.click?.includes('#scheduleKind'));
    expect(saveAt, 'chapter 9 has a Save schedule step').toBeGreaterThan(0);
    await openChapter(page, '09');
    await walk(page, def, { to: saveAt });
    await expectBubbleOn(page, def, saveAt);
    expect(await fetchJson(page, '/api/schedules'), 'no schedule before Save').toEqual([]);

    await performStep(page, def.steps[saveAt]);
    await expect.poll(() => progress(page), { timeout: 30000 }).toBe(saveAt + 2);
    expect((await fetchJson(page, '/api/schedules')).map((s) => s.recipeId)).toEqual(['plan-health-check']);
    expect(await notesOf(page)).toEqual([]);
  });

  test('a chat is in Deleted chats only between Delete and Restore', async ({ page }) => {
    const { def } = byNn('10');
    const deleteAt = def.steps.findIndex((s) => s.action?.click === '.menu .menu-item[data-id="delete"]');
    const restoreAt = def.steps.findIndex((s) => s.action?.click === '.trash-row [data-restore]');
    expect(deleteAt, 'chapter 10 has a Delete step').toBeGreaterThan(0);
    expect(restoreAt, 'chapter 10 restores after deleting').toBeGreaterThan(deleteAt);
    await openChapter(page, '10');
    await walk(page, def, { to: deleteAt });
    await expectBubbleOn(page, def, deleteAt);
    expect(await fetchJson(page, '/api/conversations/trash'), 'nothing deleted before Delete').toEqual([]);

    await walk(page, def, { from: deleteAt, to: restoreAt });
    expect((await fetchJson(page, '/api/conversations/trash')).length, 'one deleted chat before Restore').toBe(1);
    await walk(page, def, { from: restoreAt, to: restoreAt + 1 });
    expect(await fetchJson(page, '/api/conversations/trash'), 'none after Restore').toEqual([]);
    expect(await notesOf(page)).toEqual([]);
  });
});

test.describe('without storage', () => {
  test('works without storage', async ({ page }) => {
    await page.addInitScript(() => {
      const refuse = () => { throw new DOMException('Storage is turned off', 'SecurityError'); };
      Storage.prototype.getItem = refuse;
      Storage.prototype.setItem = refuse;
    });
    const errors = collectErrors(page);
    const { def } = byNn('01');
    await openChapter(page, '01');
    await walk(page, def);
    await expectEndCard(page, def);
    expect(errors.page).toEqual([]);
  });
});

test.describe('landing', () => {
  test('landing', async ({ page }) => {
    await page.goto('./');
    const cards = page.locator('#cards .card');
    await expect(cards).toHaveCount(chapters.length);
    await expect(page.locator('#cards .card .done:visible')).toHaveCount(0);

    // Finishing chapter 2 ticks card 2, and only card 2.
    const { def } = byNn('02');
    await openChapter(page, '02');
    await walk(page, def);
    await expectEndCard(page, def);
    await page.locator('#lumenTour [data-lt="chapters"]').click();
    await page.waitForURL((u) => !u.pathname.includes('/app/'));
    await expect(cards).toHaveCount(chapters.length);
    await expect(page.locator('#cards .card.is-done')).toHaveCount(1);
    await expect(cards.nth(1)).toHaveClass(/\bis-done\b/);
    await expect(cards.nth(1).locator('.done')).toBeVisible();
    await expect(page.locator('#cards .card .done:visible')).toHaveCount(1);

    await expect(page.locator('#narrow')).toBeHidden();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.locator('#narrow')).toBeVisible();
    await expect(page.locator('#narrow')).toContainText('works best on a computer');
  });
});
