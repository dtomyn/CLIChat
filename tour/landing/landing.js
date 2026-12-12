import { loadProgress, resetProgress } from './tour/lib/progress.js';

const cards = document.getElementById('cards');
const narrow = document.getElementById('narrow');

function show(chapters) {
  const done = loadProgress();
  cards.replaceChildren(...chapters.map((ch, i) => {
    const nn = String(i + 1).padStart(2, '0');
    const finished = done.has(ch.id);
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 'card' + (finished ? ' is-done' : '');
    a.href = `app/?chapter=${nn}`;
    const mark = (cls, text) => { const el = document.createElement('span'); el.className = cls; el.textContent = text; return el; };
    const title = document.createElement('h2'); title.textContent = ch.title;
    const blurb = document.createElement('p'); blurb.textContent = ch.blurb;
    const done_ = mark('done', '\u2713'); done_.setAttribute('role', 'img'); done_.setAttribute('aria-label', 'Done');
    done_.title = 'Done';
    a.append(mark('num', String(i + 1)), done_, title, blurb, mark('mins', `about ${ch.minutes} min`));
    li.append(a);
    return li;
  }));
}

let chapters = [];
fetch('tour/chapters/index.json').then((r) => r.json()).then((j) => { chapters = j.chapters || []; show(chapters); })
  .catch(() => { cards.innerHTML = '<li>The chapter list could not be loaded. Please refresh the page.</li>'; });

document.getElementById('reset').addEventListener('click', () => { resetProgress(); show(chapters); });
window.addEventListener('pageshow', () => show(chapters)); // back from a chapter: refresh the ticks

const mq = window.matchMedia('(max-width: 899px)');
const sync = () => { narrow.hidden = !mq.matches; };
sync();
mq.addEventListener('change', sync);
