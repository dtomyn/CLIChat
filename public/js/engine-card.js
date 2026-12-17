// Lumen front-end: one engine card, shared by Settings and the welcome's engine step.
import { icon } from './icons.js';
import { esc, toast } from './utils.js';
import { hasSteps, problemSentence, stepsText } from './engine-text.js';

const copy = (text, done) => navigator.clipboard.writeText(text).then(() => toast(done), () => toast("Couldn't copy", 'alert'));

function setupSteps(p) {
  return `<details class="engine-how" data-engine-how="${esc(p.id)}" ${openSteps.has(p.id) ? 'open' : ''}><summary>How to set this up</summary>
    <ol class="engine-steps">${p.steps.map((s, i) => `<li>${esc(s.text)}${s.command ? `<div class="engine-cmd"><code>${esc(s.command)}</code><button class="btn ghost sm" data-copy-step="${esc(p.id)}:${i}" title="Copy this line">${icon('copy')}Copy</button></div>` : ''}</li>`).join('')}</ol>
    <button class="btn soft sm" data-copy-steps="${esc(p.id)}">${icon('copy')}Copy these steps for my IT team</button></details>`;
}

const openSteps = new Set(); // engines whose steps the person opened: a redraw keeps them open
document.addEventListener('toggle', (e) => {
  const d = e.target; const id = d?.dataset?.engineHow;
  if (id) { if (d.open) openSteps.add(id); else openSteps.delete(id); }
}, true);

/** The cards for the engines the person can pick. `S.providers` null means the check has not answered yet. */
function engineCards(providers, selected) {
  if (!providers) return '<div class="help" id="enginesChecking">Checking…</div>';
  return providers.filter((p) => !p.agentOnly).map((p) => `
    <div class="engine-card">
      <button class="option-card ${p.id === selected ? 'active' : ''}" data-provider="${esc(p.id)}">
        <span class="oc-icon">${p.id.startsWith('claude') ? '🟣' : p.id.startsWith('copilot') ? '🐙' : '🔌'}</span>
        <span class="oc-text"><span class="oc-title">${esc(p.name)} ${p.available ? `<span class="status-tag ok"><i class="dot ok" style="box-shadow:none"></i>Installed</span>` : `<span class="status-tag bad">Not set up</span>`}</span>
        <span class="oc-desc">${esc(p.available ? `${p.vendor}${p.version ? ` · ${p.version}` : ''}` : problemSentence(p))}</span></span>
      </button>
      ${hasSteps(p) ? setupSteps(p) : ''}
    </div>`).join('');
}

// One listener for the whole page: the cards are redrawn often, so each one carries its own data attributes.
let providersOf = () => [];
document.addEventListener('click', (e) => {
  const one = e.target.closest('[data-copy-step]');
  const all = e.target.closest('[data-copy-steps]');
  if (!one && !all) return;
  const list = providersOf() || [];
  if (one) {
    const [id, i] = one.dataset.copyStep.split(':');
    const step = list.find((p) => p.id === id)?.steps?.[Number(i)];
    if (step?.command) copy(step.command, 'Copied. Paste it where the step says');
  } else {
    const p = list.find((x) => x.id === all.dataset.copySteps);
    if (p) copy(stepsText(p), 'Copied. Paste it into an email or ticket');
  }
});

/** Tells the shared click handler where the engine list lives (called once by settings.js). */
const useEngineList = (fn) => { providersOf = fn; };

export { engineCards, useEngineList };
