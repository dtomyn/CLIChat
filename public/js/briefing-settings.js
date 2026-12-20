// Lumen front-end: Settings > Video briefings (plan 30). The voice that reads narrated briefings and the person's own
// pronunciation list, saved with the other settings as `briefing: { voice, say }` (tools/briefing/deck.js reads it).
// voice null is "Automatic". The voices come from GET /api/briefings/voices (the voices installed in Windows), and so
// do the words Lumen already knows how to say. Older settings have no `briefing` key: Automatic, no words of their own.
import { icon } from './icons.js';
import { $, $$, api, esc } from './utils.js';
import { S } from './state.js';

const current = () => {
  const b = S.settings?.briefing && typeof S.settings.briefing === 'object' ? S.settings.briefing : {};
  return { voice: typeof b.voice === 'string' && b.voice ? b.voice : null, say: b.say && typeof b.say === 'object' && !Array.isArray(b.say) ? b.say : {} };
};

// "English (United States)" for "en-US", when the browser can name it.
function languageName(culture) {
  if (!culture) return '';
  try { return new Intl.DisplayNames(undefined, { type: 'language' }).of(culture) || culture; } catch { return culture; }
}

const voiceOptions = (voices, selected) => {
  const known = voices.some((v) => v.name === selected);
  return [
    `<option value="" ${selected ? '' : 'selected'}>Automatic</option>`,
    ...voices.map((v) => `<option value="${esc(v.name)}" ${v.name === selected ? 'selected' : ''}>${esc(v.name)}${v.culture ? ` · ${esc(languageName(v.culture))}` : ''}</option>`),
    // A saved voice that isn't installed (any more) stays chosen, so saving Settings doesn't quietly drop it.
    ...(selected && !known ? [`<option value="${esc(selected)}" selected>${esc(selected)} (not found on this computer)</option>`] : []),
  ].join('');
};

const sayRow = (written = '', spoken = '') => `<div class="say-row">
  <input class="input" data-say-written value="${esc(written)}" placeholder="Written, e.g. CRM" aria-label="Written" maxlength="60" spellcheck="false">
  <span class="say-arrow" aria-hidden="true">→</span>
  <input class="input" data-say-spoken value="${esc(spoken)}" placeholder="Said as, e.g. C R M" aria-label="Said as" maxlength="120" spellcheck="false">
  <button type="button" class="btn ghost sm" data-say-rm aria-label="Remove ${esc(written || 'this word')}">Remove</button></div>`;

function briefingFieldHTML() {
  const b = current();
  const rows = Object.entries(b.say);
  return `<details class="advanced" id="briefingField"><summary>🎬 Video briefings</summary>
    <div class="field"><label for="sVoice">Voice</label>
      <select class="select" id="sVoice">${voiceOptions([], b.voice)}</select>
      <div class="help" id="sVoiceHelp" aria-live="polite">Finding the voices on this computer…</div></div>
    <div class="field"><label>How words are said</label>
      <div class="say-list" id="sSayRows">${rows.map(([w, s]) => sayRow(w, s)).join('')}</div>
      <button type="button" class="btn soft sm" id="sSayAdd">${icon('plus')}Add a word</button>
      <div class="help" id="sSayHelp">Write a word as it appears in your plans and how the voice should say it, for example a project name or an abbreviation. A word only changes when it matches as a whole word, with the same capitals. The slides and captions keep the written word.</div></div>
  </details>`;
}

/** Wires the section in the Settings dialog `el`; returns read(), which gives { voice, say } or throws a plain message. */
function bindBriefing(el) {
  const select = $('#sVoice', el), help = $('#sVoiceHelp', el), rows = $('#sSayRows', el);
  const addRow = (w, s) => { rows.insertAdjacentHTML('beforeend', sayRow(w, s)); return rows.lastElementChild; };
  $('#sSayAdd', el).addEventListener('click', () => $('[data-say-written]', addRow()).focus());
  rows.addEventListener('click', (e) => { const b = e.target.closest('[data-say-rm]'); if (b) b.closest('.say-row').remove(); });
  rows.addEventListener('input', (e) => { // the Remove button names the row's word, for screen readers
    if (!e.target.matches('[data-say-written]')) return;
    $('[data-say-rm]', e.target.closest('.say-row')).setAttribute('aria-label', `Remove ${e.target.value.trim() || 'this word'}`);
  });

  api('/api/briefings/voices').then(({ voices = [], builtIn = {} }) => {
    if (!el.isConnected) return;
    const chosen = select.value || null;
    select.innerHTML = voiceOptions(voices, chosen);
    help.textContent = voices.length
      ? 'Automatic uses Microsoft Mark when it is installed, else the first English voice. French briefings always use a French voice. You can add voices in Windows Settings > Time & language > Speech.'
      : 'No voices were found in Windows, so briefings are saved without narration. You can add voices in Windows Settings > Time & language > Speech.';
    const words = Object.keys(builtIn);
    if (words.length) $('#sSayHelp', el).insertAdjacentText('beforeend', ` Lumen already knows ${words.join(', ')}; add one of them here to change how it is said.`);
  }).catch(() => { if (el.isConnected) help.textContent = "Lumen couldn't list the voices on this computer just now. Automatic still works."; });

  return function read() {
    const say = {};
    for (const row of $$('.say-row', rows)) {
      const written = $('[data-say-written]', row).value.trim(), spoken = $('[data-say-spoken]', row).value.trim();
      if (!written && !spoken) continue;
      const problem = !written ? 'Write the word that should be said differently, or remove that row.'
        : !spoken ? `Say how “${written}” should be spoken, or remove that row.`
        : Object.hasOwn(say, written) ? `“${written}” is in the pronunciation list twice. Remove one of them.` : '';
      if (problem) {
        $('#briefingField', el).open = true;
        $(!written ? '[data-say-written]' : '[data-say-spoken]', row).focus();
        throw new Error(problem);
      }
      say[written] = spoken;
    }
    return { voice: select.value || null, say };
  };
}

export { bindBriefing, briefingFieldHTML };
