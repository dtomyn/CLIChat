// The tour guide: a thin tour bar, a bubble that points at the next control, "not in this demo" notes and the end card.
// It walks one chapter (tour/chapters/NN-<slug>.json) with exactly the step meanings documented at the top of
// tour/lib/chapters.js; scripts/tour/walker.js does the same steps in Playwright. The tour never takes the keyboard
// focus from the app (the message box's "/" file list closes when the box loses focus): its buttons keep the focus
// where it was when clicked, and nothing here calls focus() on a tour element.
import { NOTES } from './lib/replayer.js';
import { markDone } from './lib/progress.js';

const FILM = 'https://youtu.be/BPI-M8TpzVk';
const HOME = '../index.html';
const POLL_MS = 250;
const TARGET_WAIT_MS = 10000; // after this long without its target, the bubble shows in the middle with its text
const LOST_GRACE_MS = 700; // a target that was showing and goes away (roaming, a re-render) counts as lost after this
const TYPE_MS = 14; // per character when a value is typed key by key

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const query = (sel) => { try { return document.querySelector(sel); } catch { return null; } };
const queryAll = (sel) => { try { return [...document.querySelectorAll(sel)]; } catch { return []; } };

// "Visible" as the walker (and Playwright) means it: rendered, not visibility:hidden, with a non-empty box.
function isVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}
const firstVisible = (sel) => queryAll(sel).find(isVisible) || null;

// The part of el that can be seen: its box cut down by every ancestor that clips its content (a dialog's scrolling
// body, the chat's message list). `clipped` says some of it is cut off; `fits` that it would fit in the clipping box.
function shownRect(el) {
  const r = el.getBoundingClientRect();
  const out = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  let fits = true;
  for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const c = a.getBoundingClientRect();
    if (r.height > c.height || r.width > c.width) fits = false;
    out.left = Math.max(out.left, c.left); out.top = Math.max(out.top, c.top);
    out.right = Math.min(out.right, c.right); out.bottom = Math.min(out.bottom, c.bottom);
  }
  const clipped = out.left > r.left + 1 || out.top > r.top + 1 || out.right < r.right - 1 || out.bottom < r.bottom - 1;
  return { rect: out, clipped, fits };
}
const hashNow = () => location.hash || '#/'; // no hash is the home page

function setValue(el, value, data) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: data ?? value }));
}

// Puts a value in a field as if typed. A value with "/" is typed key by key, so the message box's "/" file list opens
// the way it does for a person (the same rule as the walker's fillField).
async function typeInto(el, value) {
  el.focus({ preventScroll: true });
  if (!value.includes('/')) {
    setValue(el, value);
  } else {
    setValue(el, '', null);
    for (const ch of value) { setValue(el, el.value + ch, ch); await sleep(TYPE_MS); }
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function chooseOption(el, value) {
  const opt = [...el.options].find((o) => o.value === value) || [...el.options].find((o) => o.textContent.trim() === value);
  if (!opt) return false;
  el.value = opt.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function setField(el, value) {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    const want = value === 'true';
    if (el.checked !== want) { el.checked = want; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
  } else if (el instanceof HTMLSelectElement) {
    chooseOption(el, value);
  } else {
    setValue(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

// A click the way a mouse does it, so handlers on mousedown (the "/" file list picks on mousedown) see it too.
function clickLike(el) {
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
  el.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mouseup', at));
  if (typeof el.click === 'function') el.click(); else el.dispatchEvent(new MouseEvent('click', at)); // SVG has no click()
}

function pressKey(el, key) {
  el.focus({ preventScroll: true });
  const init = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, bubbles: true, cancelable: true, composed: true };
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

// The chat reply has finished on screen: nothing streaming, no Stop button, and the last reply shows its actions.
function replyOnScreenDone() {
  if (query('.msg.streaming')) return false;
  if (queryAll('#sendBtn.stop').some(isVisible)) return false;
  const msgs = queryAll('.msg.assistant');
  return msgs.length > 0 && !!msgs[msgs.length - 1].querySelector('.msg-actions');
}

function untilTrue(until) {
  if (until.visible) return queryAll(until.visible).some(isVisible);
  if (until.hidden) return !queryAll(until.hidden).some(isVisible);
  if (until.hash) return location.hash.startsWith(until.hash);
  if (until.text) return (query(until.text.selector)?.textContent || '').includes(until.text.contains);
  return false;
}

/**
 * Starts the guide for one chapter.
 * @param {object} chapter  the chapter definition (tour/chapters/NN-<slug>.json)
 * @param {object} opts     { position, total, nextHref, onNote(note) }: total is the number of chapters in
 *   tour/chapters/index.json (tour/shim.js passes it)
 * @returns {{ progress(): number, actionSeen(): boolean, changeAnswered(), showNote(note, step?), next(), back(), skip(),
 *            exit(), backToTour(), replyServed(), replyEnded(), repliesOpen(): number }}
 *   progress() is the number of the step the evaluator has reached (1 on load; steps + 1 once the chapter is done).
 *   actionSeen() says whether that step's action has happened, so tour/shim.js answers reads with the app as it was
 *   before the action until then (tour/lib/replayer.js).
 */
export function startGuide(chapter, opts = {}) {
  const steps = chapter.steps;
  const n = steps.length;
  const position = opts.position || Number(String(chapter.id).slice(0, 2)) || 1;
  const total = opts.total || position; // without it, the bar names no chapters past this one

  let reached = 0; // the furthest step reached (0-based); steps before it are done
  let view = 0; // the step the bubble shows (Back moves only this)
  let finished = false;
  let ctx = null; // what was true when the reached step began
  let note = null; // { name, suggestion }
  let served = 0; // chat replies answered from the captures
  let open = 0; // chat replies still streaming
  let viewShownAt = Date.now();
  let viewSeenTarget = false;
  let lostSince = 0;
  let offSince = 0;
  const scroll = { view: -1, tries: 0, at: 0 }; // bringing an off-screen target into view

  // ---------- DOM ----------
  const root = document.createElement('div');
  root.id = 'lumenTour';
  root.innerHTML = `
    <div class="lt-bar" role="region" aria-label="Tour">
      <span class="lt-title"><b>Lumen tour</b> · ${position} of ${total}: ${esc(chapter.title)}</span>
      <span class="lt-stepno"></span>
      <span class="lt-narrow">The tour works best on a computer. <a href="${FILM}" target="_blank" rel="noopener">Watch the film</a></span>
      <span class="lt-spacer"></span>
      <a class="lt-exit" href="${HOME}">Exit</a>
    </div>
    <div class="lt-ring" hidden></div>
    <div class="lt-float" hidden>
      <div class="lt-note" role="status" hidden></div>
      <div class="lt-bubble" role="dialog" aria-label="Tour guide"><div class="lt-arrow"></div><div class="lt-content"></div></div>
    </div>`;
  document.body.appendChild(root);
  const bar = root.querySelector('.lt-bar');
  const ring = root.querySelector('.lt-ring');
  const float = root.querySelector('.lt-float');
  const bubble = root.querySelector('.lt-bubble');
  const arrow = root.querySelector('.lt-arrow');
  const content = root.querySelector('.lt-content');
  const noteEl = root.querySelector('.lt-note');

  // The tour's own clicks stay with the tour: the focus stays where it was (clicking anywhere on the bubble, a note or
  // the bar, links aside), and the app's document listeners (menus that close on an outside click, the "/" list that
  // closes on blur) never see them.
  for (const type of ['pointerdown', 'mousedown']) {
    root.addEventListener(type, (e) => {
      if (type === 'mousedown' && !e.target.closest('a, input, textarea, select')) e.preventDefault();
      e.stopPropagation();
    });
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lt]');
    e.stopPropagation();
    if (!b) return;
    const act = b.dataset.lt;
    // A double click on Next shouldn't jump over the step it just opened.
    if ((act === 'next' || act === 'skip') && Date.now() - viewShownAt < 350) return;
    if (act === 'back') api.back();
    else if (act === 'next') api.next();
    else if (act === 'skip') api.skip();
    else if (act === 'exit') api.exit();
    else if (act === 'tour') api.backToTour();
    else if (act === 'suggest') useSuggestion();
    else if (act === 'next-chapter' && opts.nextHref) location.href = opts.nextHref;
    else if (act === 'chapters') location.href = HOME;
  });
  root.addEventListener('keydown', (e) => e.stopPropagation());

  // ---------- step state ----------
  function enterStep(i) {
    const step = steps[i];
    const a = step.action;
    ctx = {
      startHash: hashNow(),
      startModals: queryAll('.modal-backdrop').length,
      drawerOpen: !!query('#filesDrawer.open'),
      actionSeen: false, // the step's action was seen (a note unsees it: the attempt didn't happen)
      changed: false, // a change the step itself makes was answered (from then on the app is past the action for good)
      skippedAt: 0, // when Skip last did the action (it waits a moment for the result before it can be used again)
      servedAtStart: served,
      // An `until` that already holds when the step begins only counts once the step's own action has been seen
      // (chapter 4 switches to "Can edit files" when it's already on).
      untilAtStart: a && step.until && !step.until.replyDone ? untilTrue(step.until) : false,
      filled: !(a && a.fill),
      filling: null, // the value being typed in
      advancing: false, // Next or Skip was clicked on a fill step and waits for the typing
    };
    showView(i);
  }

  function showView(i) {
    view = i;
    viewShownAt = Date.now();
    viewSeenTarget = false;
    lostSince = 0;
    offSince = 0;
    render();
    tick();
  }

  function complete() {
    if (finished) return;
    hideNote();
    if (reached >= n - 1) {
      finished = true;
      reached = n;
      markDone(chapter.id);
      render();
      tick();
      return;
    }
    reached += 1;
    enterStep(reached);
  }

  // ---------- rendering ----------
  function render() {
    bar.querySelector('.lt-stepno').textContent = finished ? 'Done' : `Step ${view + 1}/${n}`;
    if (finished) {
      bubble.classList.add('lt-end');
      content.innerHTML = `
        <div class="lt-head">Chapter complete</div>
        <p class="lt-text">You've finished “${esc(chapter.title)}”.</p>
        <div class="lt-actions">
          ${opts.nextHref ? '<button class="lt-btn lt-primary" data-lt="next-chapter">Next chapter</button>' : ''}
          <button class="lt-btn${opts.nextHref ? '' : ' lt-primary'}" data-lt="chapters">All chapters</button>
        </div>`;
      return;
    }
    bubble.classList.remove('lt-end');
    const step = steps[view];
    const current = view === reached;
    const a = step.action;
    const showNext = !current || !a || !!a.fill;
    const showSkip = current && !!a && !a.fill;
    content.innerHTML = `
      <div class="lt-count">Step ${view + 1} of ${n}</div>
      <p class="lt-text">${esc(step.text)}</p>
      <p class="lt-why">${esc(step.why)}</p>
      <div class="lt-actions">
        <button class="lt-btn lt-tour" data-lt="tour" hidden>Back to the tour</button>
        ${view > 0 ? '<button class="lt-btn lt-link" data-lt="back">Back</button>' : ''}
        ${showSkip ? '<button class="lt-btn lt-link" data-lt="skip">Skip</button>' : ''}
        <button class="lt-btn lt-link" data-lt="exit">Exit</button>
        ${showNext ? '<button class="lt-btn lt-primary" data-lt="next">Next</button>' : ''}
      </div>`;
  }

  function showNote(name, step) {
    if (!NOTES[name]) return;
    const kind = name === 'SUGGESTED_ONLY' ? 'string' : name === 'SUGGESTED_VALUES' ? 'object' : null;
    const suggestion = kind ? suggestionFor(kind, step) : null;
    note = { name, suggestion };
    // The action just tried was answered with a note, so it didn't happen: Skip can do it again, and an `until` that
    // already held still waits for the action.
    if (ctx && !finished) { ctx.actionSeen = false; ctx.skippedAt = 0; }
    const label = name === 'SUGGESTED_ONLY' ? 'Use the suggested question' : 'Use the suggested values';
    noteEl.innerHTML = `
      <p>${esc(NOTES[name])}</p>
      <div class="lt-actions">
        <button class="lt-btn" data-lt="tour">Back to the tour</button>
        ${suggestion !== null ? `<button class="lt-btn lt-primary" data-lt="suggest">${label}</button>` : ''}
      </div>`;
    noteEl.hidden = false;
    opts.onNote?.(name);
    tick();
  }

  function hideNote() {
    note = null;
    noteEl.hidden = true;
    noteEl.innerHTML = '';
  }

  // The suggestion the current step (or the one after it) is built on: a question, or form values.
  function suggestionFor(kind, step) {
    const candidates = step && typeof step === 'object' ? [step] : [steps[reached], steps[reached + 1]];
    for (const s of candidates) {
      if (!s || s.suggested === undefined) continue;
      if (kind === 'string' && typeof s.suggested === 'string') return s.suggested;
      if (kind === 'object' && typeof s.suggested === 'object') return s.suggested;
    }
    return null;
  }

  function useSuggestion() {
    const s = note?.suggestion;
    hideNote();
    if (ctx && !finished) { ctx.actionSeen = false; ctx.skippedAt = 0; }
    putBackSuggestion(s, true);
    if (!finished) showView(reached);
  }

  // Puts a suggested question in the message box, or suggested values in their fields, where they differ.
  function putBackSuggestion(s, always = false) {
    if (typeof s === 'string') {
      const input = query('#input');
      if (input && (always || input.value.trim() !== s.trim())) { input.focus({ preventScroll: true }); setValue(input, s); }
    } else if (s && typeof s === 'object') {
      for (const [sel, v] of Object.entries(s)) {
        const el = query(sel);
        if (!el) continue;
        const now = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') ? String(el.checked) : el.value;
        if (always || now !== v) setField(el, v);
      }
    }
  }

  // ---------- placement ----------
  const BAR_H = () => bar.getBoundingClientRect().height || 40;

  function placeAt(x, y, side, tr) {
    float.style.left = `${Math.round(x)}px`;
    float.style.top = `${Math.round(y)}px`;
    float.dataset.side = side || '';
    arrow.hidden = !side;
    if (!side) return;
    const fr = { left: x, top: y + (noteEl.hidden ? 0 : noteEl.offsetHeight + 8) };
    const bh = bubble.offsetHeight;
    const bw = bubble.offsetWidth;
    if (side === 'right' || side === 'left') {
      const cy = (tr.top + tr.bottom) / 2 - fr.top;
      arrow.style.top = `${Math.max(14, Math.min(bh - 14, cy)) - 7}px`;
      arrow.style.left = side === 'right' ? '-7px' : `${bw - 7}px`;
    } else {
      const cx = (tr.left + tr.right) / 2 - fr.left;
      arrow.style.left = `${Math.max(16, Math.min(bw - 16, cx)) - 7}px`;
      arrow.style.top = side === 'below' ? '-7px' : `${bh - 7}px`;
    }
  }

  function placeCentred() {
    ring.hidden = true;
    const fw = float.offsetWidth;
    const fh = float.offsetHeight;
    placeAt((innerWidth - fw) / 2, Math.max(BAR_H() + 16, (innerHeight - fh) / 2), null);
  }

  function placeBeside(el) {
    const { rect: r, clipped, fits } = shownRect(el);
    const top = BAR_H() + 8;
    const vw = innerWidth;
    const vh = innerHeight;
    const tr = { left: Math.max(r.left, 0), top: Math.max(r.top, top), right: Math.min(r.right, vw), bottom: Math.min(r.bottom, vh) };
    const hidden = tr.right <= tr.left || tr.bottom <= tr.top;
    if (hidden || (clipped && fits)) {
      // Off screen, or cut off by a scrolling box it would fit in (a dialog's body): bring it into view (a few tries, as
      // pages can re-render and jump back to the top while loading).
      const now = Date.now();
      if (scroll.view !== view) Object.assign(scroll, { view, tries: 0, at: 0 });
      if (scroll.tries < 3 && now - scroll.at > 800) {
        scroll.tries += 1;
        scroll.at = now;
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
      if (hidden || scroll.tries < 3) return placeCentred();
    }
    ring.hidden = false;
    const pad = 4;
    Object.assign(ring.style, { left: `${tr.left - pad}px`, top: `${tr.top - pad}px`, width: `${tr.right - tr.left + pad * 2}px`, height: `${tr.bottom - tr.top + pad * 2}px` });
    const fw = float.offsetWidth;
    const fh = float.offsetHeight;
    const gap = 16;
    const clampY = (y) => Math.max(top, Math.min(vh - fh - 8, y));
    const clampX = (x) => Math.max(8, Math.min(vw - fw - 8, x));
    const cy = (tr.top + tr.bottom) / 2;
    const cx = (tr.left + tr.right) / 2;
    if (tr.right + gap + fw <= vw - 8) return placeAt(tr.right + gap, clampY(cy - fh / 2), 'right', tr);
    if (tr.bottom + gap + fh <= vh - 8) return placeAt(clampX(cx - fw / 2), tr.bottom + gap, 'below', tr);
    if (tr.top - gap - fh >= top) return placeAt(clampX(cx - fw / 2), tr.top - gap - fh, 'above', tr);
    if (tr.left - gap - fw >= 8) return placeAt(tr.left - gap - fw, clampY(cy - fh / 2), 'left', tr);
    // A target bigger than the space around it (a whole reply, a table): sit in its lower right corner.
    return placeAt(vw - fw - 24, vh - fh - 24, null);
  }

  // ---------- the loop ----------
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; tick(); }); };

  function tick() {
    if (!root.isConnected) return;
    float.hidden = false;
    if (finished) {
      ring.hidden = true;
      setTourButton(false);
      return placeCentred();
    }
    const step = steps[view];
    const ready = view !== reached || ctx.filled;
    const el = ready ? firstVisible(step.target) : null;
    const now = Date.now();
    if (el) {
      viewSeenTarget = true;
      lostSince = 0;
      // Roamed away while the target still shows (Settings or the notebook open over it, another page): offer the
      // way back once it has lasted a moment (a step's own action may open a dialog just before it completes).
      if (view === reached && offTour()) { if (!offSince) offSince = now; } else offSince = 0;
      setTourButton(!!offSince && now - offSince > LOST_GRACE_MS);
      placeBeside(el);
    } else {
      if (!lostSince) lostSince = now;
      const waited = viewSeenTarget ? now - lostSince > LOST_GRACE_MS : now - viewShownAt > TARGET_WAIT_MS;
      if (waited || note) {
        setTourButton(true);
        placeCentred();
      } else if (!viewSeenTarget) {
        float.hidden = true;
        ring.hidden = true;
      }
    }
    if (view === reached) checkStep();
  }

  function offTour() {
    if (!ctx) return false;
    return queryAll('.modal-backdrop').length > ctx.startModals || (!ctx.drawerOpen && !!query('#filesDrawer.open'))
      || hashNow() !== ctx.startHash;
  }

  function setTourButton(on) {
    const b = content.querySelector('[data-lt="tour"]');
    if (b) b.hidden = !on;
  }

  function checkStep() {
    const step = steps[reached];
    const a = step.action;
    if (a && a.fill && !ctx.filled && !ctx.filling) {
      const field = firstVisible(a.fill) || query(a.fill);
      if (field) {
        ctx.filling = typeInto(field, a.value).catch(() => {}).then(() => { ctx.filled = true; tick(); });
      } else if (Date.now() - viewShownAt > TARGET_WAIT_MS) {
        ctx.filled = true;
      }
      return;
    }
    if (!a || a.fill || !step.until) return; // completes on Next
    if (step.until.replyDone) {
      if (served > ctx.servedAtStart && open === 0 && replyOnScreenDone()) complete();
      return;
    }
    if (untilTrue(step.until) && (!ctx.untilAtStart || ctx.actionSeen || ctx.changed)) complete();
  }

  // Seeing the step's own action (for an `until` that already held when the step began, and for actionSeen()).
  function sawAction(e) {
    if (finished || !ctx || root.contains(e.target)) return;
    const a = steps[reached].action;
    if (!a) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    try {
      if (a.click && (e.type === 'pointerdown' || e.type === 'mousedown' || e.type === 'click') && t.closest(a.click)) ctx.actionSeen = true;
      if (a.press && e.type === 'keydown' && e.key === a.press && t.closest(a.on)) ctx.actionSeen = true;
      if (a.select && (e.type === 'input' || e.type === 'change') && t.closest(a.select)) ctx.actionSeen = true;
    } catch { /* a selector the browser can't read */ }
    if (ctx.actionSeen) setTimeout(tick, 0);
  }
  // Capture phase: the guide sees the action before the app's own handler runs, so the requests that handler makes are
  // already answered as after the action (actionSeen below).
  for (const type of ['pointerdown', 'mousedown', 'click', 'keydown', 'input', 'change']) document.addEventListener(type, sawAction, true);

  const observer = new MutationObserver((records) => {
    if (records.every((r) => root.contains(r.target))) return;
    schedule();
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  const timer = setInterval(tick, POLL_MS);
  addEventListener('resize', schedule);
  addEventListener('scroll', schedule, true);
  addEventListener('hashchange', schedule);

  // ---------- actions ----------
  const api = {
    progress: () => (finished ? n + 1 : reached + 1),
    // An explanation has no action; a typing step counts once the value starts going in; otherwise the action was
    // seen (clicked, pressed, chosen or done by Skip) and no note has said it didn't happen, or its change was answered.
    actionSeen() {
      if (finished || !ctx) return finished;
      const a = steps[reached].action;
      return !a || ctx.actionSeen || ctx.changed || (!!a.fill && ctx.filling !== null);
    },
    // tour/shim.js answered a change from this step's own captures (a Send by Enter instead of a click counts too).
    changeAnswered() {
      if (finished || !ctx) return;
      ctx.changed = true;
      schedule();
    },
    showNote,
    next() {
      if (finished) return;
      if (view < reached) return showView(view + 1);
      const a = steps[reached].action;
      if (!a) return complete();
      if (a.fill) {
        // Next while the value is still being typed waits for it; a second click meanwhile doesn't skip a step.
        if (ctx.advancing) return;
        ctx.advancing = true;
        const at = reached;
        Promise.resolve(ctx.filling).then(() => { ctx.filled = true; if (reached === at && !finished) complete(); });
      }
    },
    back() {
      if (finished || view === 0) return;
      hideNote();
      showView(view - 1);
    },
    // Does the step for the evaluator, the way scripts/tour/walker.js does it in Playwright.
    async skip() {
      if (finished) return;
      if (view < reached) return showView(view + 1);
      const step = steps[reached];
      const a = step.action;
      if (!a) return complete();
      if (a.fill) {
        if (ctx.advancing) return;
        ctx.advancing = true;
        const at = reached;
        if (ctx.filling) await ctx.filling;
        const field = firstVisible(a.fill) || query(a.fill);
        if (field && field.value !== a.value) await typeInto(field, a.value);
        ctx.filled = true;
        if (reached === at && !finished) complete();
        return;
      }
      if (a.upload) return complete(); // the demo can't take files; the step's result is already captured
      // Not while the step's reply is still arriving, nor straight after a Skip (its result may still be on its way).
      if (open > 0 || Date.now() - ctx.skippedAt < 2000) return;
      const sel = a.click || a.on || a.select;
      let el = firstVisible(sel) || query(sel);
      if (!el) { api.backToTour(); await sleep(600); el = firstVisible(sel) || query(sel); }
      if (!el) return;
      // The step's question or form values go back first, in case the evaluator changed them (a note said so).
      putBackSuggestion(step.suggested);
      ctx.actionSeen = true;
      ctx.skippedAt = Date.now();
      if (a.click) clickLike(el);
      else if (a.press) pressKey(el, a.press);
      else if (a.select) chooseOption(el, a.value);
      tick();
    },
    exit() { location.href = HOME; },
    // Back to where the current step happens: closes what roaming opened, returns to the step's page, re-anchors.
    backToTour() {
      hideNote();
      if (finished) return tick();
      if (ctx) {
        for (let guard = 0; guard < 5 && queryAll('.modal-backdrop').length > ctx.startModals; guard++) {
          const last = query('#modalRoot')?.lastElementChild;
          const x = last?.querySelector('[data-x]');
          if (!x) break;
          x.click();
        }
        if (!ctx.drawerOpen && query('#filesDrawer.open')) query('[data-close-drawer]')?.click();
        if (hashNow() !== ctx.startHash) location.hash = ctx.startHash;
        // Same page address but a different screen (a question sent from home stays at #/): show the page again.
        else if (!firstVisible(steps[reached].target)) dispatchEvent(new HashChangeEvent('hashchange'));
      }
      showView(reached);
    },
    replyServed() { served += 1; open += 1; },
    replyEnded() { open = Math.max(0, open - 1); schedule(); },
    repliesOpen: () => open,
    stop() {
      clearInterval(timer);
      observer.disconnect();
      root.remove();
    },
  };

  enterStep(0);
  return api;
}
