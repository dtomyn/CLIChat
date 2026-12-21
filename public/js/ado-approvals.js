// Lumen front-end: Approve cards (Azure DevOps changes, Foundry pauses, and Lumen's own proposals, whose `source` is
// 'lumen': starting a lifecycle run or stage, a drafted update to a section of a Markdown or text file, kind 'section',
// or a request to run a program of one of the person's own skills, kind 'script', plan 32).
import { icon } from './icons.js';
import { $, $$, api, esc, timeAgo, toast } from './utils.js';
import { S } from './state.js';
import { openSettings } from './settings.js';

// The card is drawn from the change set the server stored, never from the AI's own words. Only Apply writes to Azure DevOps.
const approvalCache = new Map(); // change set id -> described change set
const approvalLoading = new Set();
const FOUNDRY_STATUS = { pending: ['Waiting for your decision', 'warn'], applied: ['Approved', 'ok'], discarded: ['Rejected', 'muted'], expired: ['Expired', 'muted'] };
const AP_STATUS = {
  pending: ['Waiting for your approval', 'warn'], applied: ['Applied', 'ok'], partial: ['Partly applied', 'warn'], discarded: ['Discarded', 'muted'],
  expired: ['Expired', 'muted'], conflict: ['Changed in Azure DevOps first', 'bad'], failed: ["Couldn't apply", 'bad'], rejected: ['Rejected', 'muted'],
  ran: ['Ran', 'ok'], 'not-run': ['Not run', 'muted'], refused: ["Didn't run", 'bad'],
};

function loadApproval(id) {
  const conv = S.current;
  if (!conv?.id || approvalLoading.has(id)) return;
  approvalLoading.add(id);
  api(`/api/chat/${conv.id}/approvals/${id}`)
    .then((d) => { approvalCache.set(id, d); repaintApproval(id); })
    .catch((e) => { approvalCache.set(id, { id, status: 'failed', title: 'Proposed change', rows: [], missing: true, result: { message: /^(not found|that .*could not be found)/i.test(e.message || '') ? 'This proposed change is no longer available. Ask again to get a new one.' : e.message, links: [] } }); repaintApproval(id); })
    .finally(() => approvalLoading.delete(id));
}
// Repaints a card and the other cards of the same reply (their "Apply all" count depends on it).
function repaintApproval(id) {
  for (const el of $$(`[data-approval="${id}"]`)) {
    const mid = el.closest('[data-mid]')?.dataset.mid;
    const m = S.current?.messages?.find((x) => x.id === mid);
    for (const sib of m?.approvals || [id]) {
      const card = $(`[data-mid="${mid}"] [data-approval="${sib}"]`);
      if (card && approvalCache.has(sib)) card.outerHTML = approvalCard(sib, m);
    }
  }
}
const apVal = (v) => { const s = String(v ?? ''); return s ? `<div class="ap-val" title="${esc(s.length > 300 ? s.slice(0, 2000) : '')}">${esc(s)}</div>` : '<span class="ap-empty">—</span>'; };

// "Apply all" covers pending Azure DevOps changes only; Foundry pauses and run proposals are decided one at a time.
const batchable = (d) => d?.status === 'pending' && d.kind !== 'foundry' && d.source !== 'lumen';

// A request to run a program of the person's own skill (plan 32, Release 2). Drawn from what the server stored and the
// skill folder's fingerprint now; Run sends that fingerprint back, so a skill changed meanwhile doesn't run.
const ORIGIN = { written: 'yours', uploaded: 'uploaded', team: 'from your team\'s library' };
// Release 3: whether it runs (or ran) in the MXC sandbox, from the server (null when it was decided without running);
// the sites the skill may reach there.
function sandboxText(d) {
  const hosts = d.network || [];
  if (d.sandbox !== 'mxc') return 'Runs without a sandbox on this computer';
  return `Runs in a sandbox: only your project folder, ${hosts.length ? `the internet only at ${hosts.join(', ')}` : 'no internet'}`;
}
function scriptCard(id, d) {
  const pending = d.status === 'pending';
  const [label, tone] = d.status === 'ran' && d.auto ? ['Ran automatically', 'ok'] : AP_STATUS[d.status] || [d.status, 'muted'];
  const when = d.decidedAt ? `${d.decidedBy ? ` by ${esc(d.decidedBy)}` : ''} · ${esc(timeAgo(d.decidedAt))}` : '';
  const inputs = (d.args || []).length ? d.args.map((a) => `<code>${esc(a)}</code>`).join(' ') : '<span class="ap-empty">none</span>';
  const facts = `<dl class="ap-script"><dt>Skill</dt><dd>${esc(d.skillTitle)} <span class="help-inline">(${esc(ORIGIN[d.origin] || 'yours')})</span></dd>
    <dt>Program</dt><dd><code>${esc(d.script)}</code></dd><dt>Inputs</dt><dd>${inputs}</dd>
    <dt>Runs in</dt><dd>This chat's project folder</dd>${d.sandbox ? `<dt>Protection</dt><dd class="ap-sandbox ${d.sandbox === 'mxc' ? 'on' : 'none'}">${esc(sandboxText(d))}</dd>` : ''}${d.short ? `<dt>Fingerprint</dt><dd><code>${esc(d.short)}</code></dd>` : ''}</dl>`;
  let body = '';
  if (pending && d.trusted === 'ok') {
    const risk = d.sandbox === 'mxc' ? 'This runs a program on your computer, in a sandbox: it can change files only in this chat\'s project folder.' : 'This runs a program on your computer with your permissions. It can read and change your files.';
    body = `<div class="ap-risk">${risk}${d.offerAlways ? ' "Don\'t ask again" lets Lumen run this program again in this chat, with whatever inputs the AI chooses, without asking.' : ''}</div>
      <div class="ap-actions"><button class="btn primary sm" data-ap-apply="${esc(id)}">${icon('play')}Run</button>${d.offerAlways ? `<button class="btn soft sm" data-ap-apply="${esc(id)}" data-ap-always>Run and don't ask again in this chat</button>` : ''}<button class="btn ghost sm" data-ap-discard="${esc(id)}">Don't run</button></div>`;
  } else if (pending) {
    const why = d.trusted === 'changed' ? 'This skill changed after you allowed it to run programs. Look at it again in Agents › Your skills, and allow it there.'
      : 'This skill isn\'t allowed to run programs. Look at its programs in Agents › Your skills, and allow them there first.';
    body = `<div class="ap-result warn">${icon('alert')}<span>${esc(why)}</span></div><div class="ap-actions"><button class="btn ghost sm" data-ap-discard="${esc(id)}">Don't run</button></div>`;
  } else if (d.result) {
    const r = d.result;
    const output = String(r.output || '');
    const out = d.status === 'ran' ? `${(r.files || []).length ? `<div class="ap-reason"><b>Files changed:</b> ${r.files.map((x) => esc(x)).join(', ')}</div>` : ''}
      ${output.trim() ? `<details class="ap-diff"><summary>Output</summary><pre class="ap-output">${esc(output.slice(0, 4000))}${output.length > 4000 ? '\n…' : ''}</pre></details>` : ''}` : '';
    body = `<div class="ap-result ${tone}">${icon(tone === 'ok' ? 'check' : tone === 'bad' ? 'alert' : 'x')}<span>${esc(r.message || label)}</span></div>${out}
      ${d.auto && d.allowed ? `<div class="ap-actions"><button class="btn ghost sm" data-ap-stop-allowing="${esc(id)}">Stop allowing</button><span class="ap-note">Lumen runs this program in this chat without asking.</span></div>` : ''}`;
  }
  return `<div class="approval-card script ${esc(d.status)}" data-approval="${esc(id)}">
    <div class="ap-head">${icon('play')}<div class="ap-title"><b>${esc(d.title)}</b><small>Program</small></div><span class="status-tag ${tone}">${esc(label)}${when}</span></div>
    ${d.reason ? `<div class="ap-reason"><b>Why:</b> ${esc(d.reason)}</div>` : ''}
    ${facts}${body}
  </div>`;
}

// After a program ran: the reply's files and the turn Lumen started to carry on, as if the page had started it.
async function followRun(convId, { tries = 1 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 500));
    const fresh = await api(`/api/conversations/${encodeURIComponent(convId)}`).catch(() => null);
    if (!fresh || S.current?.id !== convId || S.live.has(convId)) return;
    const moved = fresh.running || fresh.messages.length !== S.current.messages.length;
    if (!moved) continue; // nothing new yet: the page is left as it is
    for (const m of fresh.messages) for (const a of m.approvals || []) if (String(a).startsWith('ls-')) approvalCache.delete(a);
    S.current = fresh;
    if (S.view === 'chat') (await import('./chat.js')).renderChat();
    if (fresh.running) (await import('./streaming.js')).joinReply(fresh);
    return;
  }
}
/** A reply with program requests has ended: one the person allowed for this chat runs by itself, so follow it. */
async function afterScriptReply(conv, msg) {
  const ids = (msg?.approvals || []).filter((a) => String(a).startsWith('ls-'));
  if (!ids.length) return;
  const cards = await Promise.all(ids.map((id) => api(`/api/chat/${conv.id}/approvals/${id}`).catch(() => null)));
  // Allowed and still to run, or already run by itself (fast): either way Lumen carries on with a turn of its own.
  if (cards.some((d) => d && ((d.status === 'pending' && d.allowed) || d.auto))) followRun(conv.id, { tries: 20 });
}

async function stopAllowing(btn, id) {
  const conv = S.current;
  btn.disabled = true;
  try { await api(`/api/chat/${conv.id}/approvals/${id}`, { method: 'POST', body: { stopAllowing: true } }); approvalCache.delete(id); toast('Lumen will ask before running it again', 'check'); }
  catch (e) { toast(e.message, 'alert'); btn.disabled = false; }
  repaintApproval(id);
}

function approvalCard(id, m) {
  const d = approvalCache.get(id);
  if (!d) { setTimeout(() => loadApproval(id)); return `<div class="approval-card loading" data-approval="${esc(id)}"><span class="spinner"></span><span>Loading the proposed change…</span></div>`; }
  if (d.kind === 'script') return scriptCard(id, d);
  const foundry = d.kind === 'foundry'; // a Contoso agent in Microsoft Foundry paused for a decision
  const lumen = d.source === 'lumen'; // starting a lifecycle run or stage, or updating a file section, proposed in chat
  const section = lumen && d.kind === 'section'; // a drafted update to a section of a Markdown or text file
  const [label, tone] = (foundry && FOUNDRY_STATUS[d.status]) || AP_STATUS[d.status] || [d.status, 'muted'];
  const pending = d.status === 'pending';
  const siblings = (m?.approvals || []).filter((x) => batchable(approvalCache.get(x)));
  let last = '';
  const hasBefore = (d.rows || []).some((r) => r.before); // new items have no "Now" value: drop the column
  const rows = (d.rows || []).map((r) => { const same = r.target === last; last = r.target; return `<tr><td>${same ? '' : esc(r.target)}</td><td>${esc(r.field)}</td>${hasBefore ? `<td class="ap-now">${apVal(r.before)}</td>` : ''}<td>${apVal(r.after)}</td></tr>`; }).join('');
  const diff = d.diff ? `<details class="ap-diff" ${pending ? 'open' : ''}><summary>${d.diff.tooLarge ? 'The page is too large to compare line by line' : `${section ? 'Section changes' : 'Page changes'}: <span class="ap-add">+${d.diff.added}</span> <span class="ap-del">−${d.diff.removed}</span>`}</summary>${d.diff.tooLarge ? '' : `<pre>${d.diff.lines.map((l) => `<span class="dl ${l.t === '+' ? 'add' : l.t === '-' ? 'del' : l.t === '…' ? 'gap' : ''}">${esc(l.t === '…' ? `   ⋯ ${l.s}` : `${l.t} ${l.s}`)}</span>`).join('')}</pre>`}</details>` : '';
  const when = d.decidedAt ? `${d.decidedBy ? ` by ${esc(d.decidedBy)}` : ''} · ${esc(timeAgo(d.decidedAt))}` : pending && d.expiresAt ? ` · expires ${esc(new Date(d.expiresAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}` : '';
  const result = d.result && !pending ? `<div class="ap-result ${tone}">${icon(tone === 'ok' ? 'check' : tone === 'bad' ? 'alert' : 'x')}<span>${esc(d.result.message || label)}</span></div>
    ${(d.result.links || []).length ? `<div class="ap-links">${d.result.links.map((l) => (/^#\/run\/[\w-]+$/.test(String(l.url)) // a run page inside Lumen
    ? `<a href="${esc(l.url)}">${icon('right')}${esc(l.label)}</a>`
    : `<a href="${esc(/^https?:\/\//i.test(String(l.url)) ? l.url : '#')}" target="_blank" rel="noopener noreferrer">${icon('external')}${esc(l.label)}</a>`)).join('')}</div>` : ''}` : '';
  return `<div class="approval-card ${esc(d.status)}" data-approval="${esc(id)}">
    <div class="ap-head">${icon(foundry ? 'spark' : section ? 'file' : lumen ? 'branch' : d.kind === 'wiki' ? 'book' : 'board')}<div class="ap-title"><b>${esc(d.title)}</b><small>${foundry ? 'Microsoft Foundry' : section ? 'Document' : lumen ? 'Lifecycle' : 'Azure DevOps'}${d.project ? ` · ${esc(d.project)}` : ''}</small></div><span class="status-tag ${tone}">${esc(label)}${when}</span></div>
    ${d.reason ? `<div class="ap-reason"><b>Why:</b> ${esc(d.reason)}</div>` : ''}
    ${rows ? `<div class="ap-table-wrap"><table class="ap-table"><thead><tr><th>Item</th><th>Field</th>${hasBefore ? '<th>Now</th>' : ''}<th>Proposed</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    ${diff}
    ${pending && foundry ? `<div class="ap-actions"><button class="btn primary sm" data-ap-apply="${esc(id)}">${icon('check')}Approve</button><button class="btn ghost sm" data-ap-discard="${esc(id)}">Reject</button><span class="ap-note">The agent continues only after you approve.</span></div>`
      : pending ? `<div class="ap-actions"><button class="btn primary sm" data-ap-apply="${esc(id)}">${icon('check')}Apply</button><button class="btn ghost sm" data-ap-discard="${esc(id)}">${section ? 'Reject' : 'Discard'}</button>${batchable(d) && siblings.length > 1 ? `<button class="btn soft sm" data-ap-apply-all>${icon('check')}Apply all ${siblings.length}</button>` : ''}<span class="ap-note">${section ? 'Nothing is written until you click Apply. The original file stays as it is.' : lumen ? (d.kind === 'run' ? 'Nothing is created until you click Apply.' : 'Nothing starts until you click Apply.') : 'Nothing changes in Azure DevOps until you click Apply.'}</span></div>` : result}
  </div>`;
}

// An applied file update was saved after the reply ended: its file card and "See changes" / Undo come from the server.
async function showSavedCopy(conv, mid) {
  try {
    const fresh = (await api(`/api/conversations/${conv.id}`)).messages?.find((x) => x.id === mid);
    const m = conv.messages?.find((x) => x.id === mid);
    if (!fresh || !m || S.current !== conv) return;
    m.files = fresh.files; m.changes = fresh.changes; m.undoneFiles = fresh.undoneFiles; m.undone = fresh.undone;
    (await import('./chat.js')).rerenderMsg(conv, m);
  } catch { /* the card already says it was saved; the file card appears when the chat is opened again */ }
}

async function decideScript(btn, id, discard) {
  const conv = S.current;
  const card = btn.closest('.approval-card');
  $$('button', card).forEach((b) => { b.disabled = true; });
  if (!discard) btn.innerHTML = `<span class="spinner" style="width:13px;height:13px"></span>Running…`;
  try {
    const d = await api(`/api/chat/${conv.id}/approvals/${id}`, discard ? { method: 'DELETE' } : { method: 'POST', body: { hash: approvalCache.get(id)?.hash, always: btn.dataset.apAlways !== undefined } });
    approvalCache.set(id, d);
    if (!discard) toast(d.status === 'ran' ? `Ran ${d.script.replace(/^scripts\//, '')}` : d.result?.message || 'Done', d.status === 'ran' ? 'check' : 'alert');
    if (d.status === 'ran') await followRun(conv.id, { tries: 3 });
  } catch (e) { toast(e.message, 'alert'); approvalCache.delete(id); }
  repaintApproval(id);
}

async function decideApproval(btn, ids, discard = false) {
  const conv = S.current;
  if (!conv?.id) return;
  if (ids.length === 1 && String(ids[0]).startsWith('ls-')) return decideScript(btn, ids[0], discard);
  const card = btn.closest('.approval-card');
  $$('button', card).forEach((b) => { b.disabled = true; });
  if (!discard) btn.innerHTML = `<span class="spinner" style="width:13px;height:13px"></span>${approvalCache.get(ids[0])?.kind === 'foundry' ? 'Approving…' : 'Applying…'}`;
  for (const id of ids) {
    try {
      const d = await api(`/api/chat/${conv.id}/approvals/${id}`, { method: discard ? 'DELETE' : 'POST' });
      approvalCache.set(id, d);
      if (d.kind === 'foundry') { // send the decision to the agent as the next turn, so its reply shows in the chat
        repaintApproval(id);
        const { sendMessage } = await import('./streaming.js');
        sendMessage({ text: discard ? `Rejected: ${d.title}` : `Approved: ${d.title}`, foundryApproval: { id, approve: !discard } });
        continue;
      }
      if (!discard) toast(d.status === 'applied' ? d.result.message : d.result?.message || 'Done', d.status === 'applied' ? 'check' : 'alert');
      if (d.source === 'lumen' && d.kind === 'section' && d.status === 'applied') { showSavedCopy(conv, btn.closest('[data-mid]')?.dataset.mid); import('./map.js').then((m) => m.pollMapBadge()); } // what it answered is checked now
      else if (d.source === 'lumen' && d.status === 'applied') import('./runs.js').then((r) => r.pollRuns()); // the run list and badge
    } catch (e) {
      if (/name in Settings/i.test(e.message)) { toast(e.message, 'alert'); openSettings(); }
      else toast(e.message, 'alert');
      approvalCache.delete(id); // reload the card's real state
      break;
    }
  }
  for (const id of ids) repaintApproval(id);
}

export { afterScriptReply, approvalCache, approvalCard, batchable, decideApproval, stopAllowing };
