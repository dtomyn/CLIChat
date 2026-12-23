// Lumen front-end: Hash routing between pages.
import { $, $$ } from './utils.js';
import { S } from './state.js';
import { renderConvList } from './sidebar.js';
import { closeMenu } from './menu.js';
import { renderHome, renderSamplesPage } from './home.js';
import { openConversation } from './chat.js';
import { renderRun, renderRuns } from './runs.js';
import { renderAssistantsPage } from './agents.js';
import { renderRecipesPage } from './prompts.js';
import { renderPromptsPage } from './prompt-lab.js';
import { renderInsightsPage } from './insights.js';
import { renderMapPage } from './map.js';
import { renderBriefing } from './briefing.js';
import { renderOnboardingPage } from './onboarding-path.js';

// A page drawn again behind the scenes (`route({ redraw: true })`, refreshView in main.js) leaves the focus where it is
// when that is outside the page, e.g. on a sidebar button; a page that is opened takes the focus as usual.
let redrawn = false;
const markRedrawn = () => { redrawn = true; };
function pageMayFocus() {
  if ($('#modalRoot').children.length) return false;
  const a = document.activeElement;
  return !(redrawn && a && a !== document.body && !$('#view').contains(a));
}

let drawn = null; // the address of the page on screen
function route(opts) {
  // The address has just changed and its hashchange event is on its way: that opens the new page, so don't draw it twice.
  if (opts?.redraw === true && drawn !== null && location.hash !== drawn) return;
  drawn = location.hash;
  redrawn = opts?.redraw === true; // the hashchange event is passed in when the address changes
  const h = location.hash.replace(/^#\/?/, '');
  // A redraw keeps the page's handlers until the page sets them again: some pages ask the server first, and what is on
  // screen meanwhile must still answer a click.
  if (!redrawn) { $('#view').onclick = null; $('#view').onchange = null; $('#view').onkeydown = null; }
  closeMenu();
  if (h.startsWith('c/')) return openConversation(h.slice(2));
  if (h.startsWith('run/')) { S.current = null; return renderRun(h.slice(4)); }
  S.current = null;
  if (h === 'runs') return renderRuns();
  if (h === 'assistants' || h === 'agents') return renderAssistantsPage();
  if (h === 'prompts') return renderPromptsPage({ redraw: redrawn });
  if (h === 'recipes' || h === 'tasks') return renderRecipesPage();
  if (h === 'insights') return renderInsightsPage();
  if (h === 'map') return renderMapPage();
  if (h === 'briefing' || h.startsWith('briefing?')) return renderBriefing(new URLSearchParams(h.split('?')[1] || ''));
  if (h === 'samples') return renderSamplesPage();
  if (h === 'onboarding') return renderOnboardingPage();
  renderHome();
}
const go = (h) => { if (location.hash === `#/${h}`) route(); else location.hash = `/${h}`; };
function setNav(name) { $$('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.nav === name || (n.dataset.nav === 'home' && name === 'chat'))); renderConvList(); }

export { go, markRedrawn, pageMayFocus, route, setNav };
