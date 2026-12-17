// Lumen front-end: Insights page.
import { $, api, esc, timeAgo } from './utils.js';
import { S, assistantById } from './state.js';
import { go, setNav } from './router.js';
import { fmtDuration } from './chat.js';
import { modal } from './modal.js';

// A time spent in a stage, which can run to days: "40 s", "12 min", "3 h 20 min", "2.5 days".
function fmtSpan(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return fmtDuration(ms);
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `${Math.round(min / 144) / 10} days`;
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A number from the Workflows section that opens the runs behind it: the link to the run (#/run/<id>) when there is one,
// otherwise a button that lists them to choose from. `label` is HTML already escaped.
function runsLink(label, runs, title = '') {
  if (!runs?.length) return label;
  const tip = esc(title || `${plural(runs.length, 'run')}: click to see ${runs.length === 1 ? 'it' : 'them'}`);
  return runs.length === 1 ? `<a href="#/run/${esc(runs[0])}" title="${tip}">${label}</a>`
    : `<button type="button" class="insights-runs-btn" data-insight-runs="${esc(runs.join(','))}" title="${tip}">${label}</button>`;
}

// The Workflows section: for each workflow with finished runs, its stages' times, send-backs, rounds and decisions, and
// its overrides. Every number is counted by Lumen from the runs' records and links to the runs behind it.
function workflowsHTML(d) {
  if (!d.workflows?.length) return '<p class="insights-empty">No workflow runs have finished yet. Once every stage of a run is approved or skipped, its times and send-backs show up here.</p>';
  const time = (t) => (t ? `${runsLink(fmtSpan(t.median), t.runs, `Median of ${plural(t.count, 'time')} in ${plural(t.runs.length, 'run')}`)}<br><span class="muted">slowest ${runsLink(fmtSpan(t.slowest.ms), [t.slowest.run], 'The run where it took longest')}</span>` : '—');
  const sent = (s) => {
    if (!s) return '<td class="num">—</td><td>—</td>';
    const rate = s.runs.length ? runsLink(`${s.rate}%`, s.runs, `Sent back after approval in ${s.runs.length} of ${plural(s.of, 'run')}`) : '0%';
    const cause = s.cause ? runsLink(s.cause.self ? 'Sent back directly' : esc(s.cause.name), s.cause.runs, `${plural(s.cause.count, 'time')}`) : '—';
    return `<td class="num">${rate}<br><span class="muted">${runsLink(`of ${plural(s.of, 'run')}`, s.ofRuns, 'The runs where it was approved')}</span></td><td>${cause}</td>`;
  };
  const rounds = (r) => (r ? `${runsLink(String(r.average), r.ofRuns, `Average over ${plural(r.of, 'run')}`)}${r.max > 1 ? `<br><span class="muted">most ${runsLink(String(r.max), r.runs, 'Runs with more than one round')}</span>` : ''}` : '—');
  return d.workflows.map((w) => {
    const decided = w.stages.filter((s) => s.decisions);
    const o = w.overrides;
    return `<div class="insights-flow">
      <h3>${esc(w.emoji)} ${esc(w.name)} <span class="muted">· ${runsLink(plural(w.runs.length, 'finished run'), w.runs)}</span></h3>
      <div class="table-wrap"><table class="insights-table"><thead><tr><th>Stage</th><th class="num">Running</th><th class="num">Waiting for review</th><th class="num">Sent back</th><th>Most often because of</th><th class="num">Review rounds</th></tr></thead><tbody>
      ${w.stages.map((s) => `<tr><td>${esc(s.name)}</td><td class="num">${time(s.running)}</td><td class="num">${time(s.waiting)}</td>${sent(s.sentBack)}<td class="num">${rounds(s.rounds)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="insights-line"><b>Overrides:</b> ${o.start.count || o.gate.count ? `${runsLink(`Started before approval ${plural(o.start.count, 'time')}`, o.start.runs)} · ${runsLink(`Approved anyway ${plural(o.gate.count, 'time')}`, o.gate.runs)}` : 'none'}</p>
      ${decided.map((s) => `<p class="insights-line"><b>${esc(s.name)} decisions:</b> ${s.decisions.choices.map((c) => runsLink(`${esc(c.choice)} ${c.count}`, c.runs)).join(' · ') || 'none approved'}${s.decisions.agent ? ` · a person changed the agent's choice ${runsLink(`${s.decisions.changed.count} of ${plural(s.decisions.agent, 'agent decision')}`, s.decisions.changed.runs)}` : ''}</p>`).join('')}
    </div>`;
  }).join('');
}

async function renderInsightsPage() {
  S.view = 'insights'; setNav('insights');
  $('#view').innerHTML = `<div class="page"><div class="page-inner"><div class="page-head"><div><h1>Insights</h1><p>Which agents and prompts are working, from the 👍 and 👎 people give replies, and where lifecycle workflows slow down or get sent back. Everything here comes from chats and runs on this computer and isn't sent anywhere.</p></div></div><div id="insightsBody"><div class="conv-empty"><span class="spinner" style="width:18px;height:18px"></span></div></div></div></div>`;
  // The page can be drawn again while this waits (refreshView in main.js); only the newest drawing fills in its body,
  // so an older answer neither replaces it nor adds a second click handler to it.
  const body = $('#insightsBody');
  let d;
  try { d = await api('/api/insights'); } catch (e) { if (body.isConnected) body.innerHTML = `<div class="conv-empty">${esc(e.message)}</div>`; return; }
  if (S.view !== 'insights' || !body.isConnected) return;
  const thumbs = (x) => `<td class="num">${x.up || ''}</td><td class="num">${x.down || ''}</td>`;
  const table = (head, rows, empty) => rows.length ? `<div class="table-wrap"><table class="insights-table"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="insights-empty">${empty}</p>`;
  body.innerHTML = `
    <div class="section-label"><span>Agents</span></div>
    ${table('<th>Agent</th><th class="num">Chats</th><th class="num">Replies</th><th class="num">👍</th><th class="num">👎</th><th class="num">Typical reply time</th>',
      d.assistants.map((a) => `<tr><td>${esc(a.emoji)} ${esc(a.name)}</td><td class="num">${a.chats}</td><td class="num">${a.replies}</td>${thumbs(a)}<td class="num">${a.medianMs ? fmtDuration(a.medianMs) : '—'}</td></tr>`),
      'No chats yet.')}
    <div class="section-label"><span>Prompts</span></div>
    ${table('<th>Prompt</th><th class="num">Runs</th><th class="num">👍</th><th class="num">👎</th>',
      d.recipes.map((r) => `<tr><td>${esc(r.emoji)} ${esc(r.name)}</td><td class="num">${r.runs}</td>${thumbs(r)}</tr>`),
      'No prompts have been run yet.')}
    <div class="section-label"><span>Recent 👎 replies</span></div>
    ${table('<th>Chat</th><th>Reason</th><th>Note</th><th>When</th>',
      d.recentDown.map((x) => `<tr><td><a href="#/c/${esc(x.conversationId)}" data-go-conv="${esc(x.conversationId)}" title="${esc(x.excerpt)}">${esc(assistantById(x.assistantId).emoji)} ${esc(x.title)}</a></td><td>${esc(x.reason) || '—'}</td><td>${esc(x.note) || '—'}</td><td class="nowrap">${timeAgo(x.at)}</td></tr>`),
      "No 👎 yet. When someone marks a reply as not helpful, it shows up here with their note.")}
    <div class="section-label"><span>Workflows</span></div>
    <p class="insights-note">Counted by Lumen from the record of each finished run (every stage approved or skipped). Click a number to see the runs behind it.</p>
    ${workflowsHTML(d)}`;
  body.addEventListener('click', (e) => {
    const a = e.target.closest('[data-go-conv],[data-insight-runs]');
    if (!a) return;
    if (a.dataset.goConv) return go(`c/${a.dataset.goConv}`);
    const ids = a.dataset.insightRuns.split(',').filter(Boolean);
    const name = (id) => d.runNames?.[id] || id;
    modal({ title: `${ids.length} runs`, sub: a.title || '', body: `<ul class="insights-runs">${ids.map((id) => `<li><a href="#/run/${esc(id)}" data-insight-run>${esc(name(id))}</a></li>`).join('')}</ul>`, actions: [{ label: 'Close' }],
      onOpen: (wrap, close) => wrap.addEventListener('click', (ev) => { if (ev.target.closest('[data-insight-run]')) close(); }) });
  });
}

export { renderInsightsPage };
