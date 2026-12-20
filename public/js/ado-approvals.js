// Lumen front-end: Approve cards (Azure DevOps changes, Foundry pauses, and Lumen's own proposals, whose `source` is
// 'lumen': starting a lifecycle run or stage, or a drafted update to a section of a Markdown or text file, kind 'section').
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

function approvalCard(id, m) {
  const d = approvalCache.get(id);
  if (!d) { setTimeout(() => loadApproval(id)); return `<div class="approval-card loading" data-approval="${esc(id)}"><span class="spinner"></span><span>Loading the proposed change…</span></div>`; }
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

async function decideApproval(btn, ids, discard = false) {
  const conv = S.current;
  if (!conv?.id) return;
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

export { approvalCache, approvalCard, batchable, decideApproval };
