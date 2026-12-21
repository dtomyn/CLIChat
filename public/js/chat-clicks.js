// Lumen front-end: the chat page's click handler (message actions, file cards, Approve cards, copy buttons).
import { icon } from './icons.js';
import { $, api, toast } from './utils.js';
import { S, folderOf, isLive } from './state.js';
import { md } from './markdown.js';
import { modal } from './modal.js';
import { go } from './router.js';
import { pinsFor, setPins, submit } from './composer.js';
import { approvalCache, batchable, decideApproval, stopAllowing } from './ado-approvals.js';
import { branchFrom, rateReply, rewind, saveAsPrompt, saveEdit, saveReplyMenu, setEditing } from './chat-actions.js';
import { showDiff } from './runs.js';
import { redoChanges, undoChanges } from './file-changes.js';
import { rerenderMsg } from './chat.js';
import { briefingClick } from './briefing.js';

function chatClicks(e) {
  const stopAllow = e.target.closest('[data-ap-stop-allowing]');
  if (stopAllow) return stopAllowing(stopAllow, stopAllow.dataset.apStopAllowing);
  const ap = e.target.closest('[data-ap-apply],[data-ap-discard],[data-ap-apply-all]');
  if (ap) {
    if (ap.dataset.apApply) decideApproval(ap, [ap.dataset.apApply]);
    else if (ap.dataset.apDiscard) decideApproval(ap, [ap.dataset.apDiscard], true);
    else {
      const m = S.current?.messages?.find((x) => x.id === ap.closest('[data-mid]')?.dataset.mid);
      decideApproval(ap, (m?.approvals || []).filter((x) => batchable(approvalCache.get(x))));
    }
    return;
  }
  const t = e.target.closest('[data-toggle-steps],[data-copy-msg],[data-retry],[data-open-file],[data-pin-file],[data-diff-file],[data-copy-code],[data-copy-table],[data-starter],[data-suggest],[data-edit-msg],[data-edit-save],[data-edit-cancel],[data-branch],[data-go-conv],[data-save-as],[data-rate],[data-save-recipe],[data-see-summary],[data-undo-changes],[data-redo-changes],[data-undo-file],[data-redo-file],[data-briefing-play],[data-briefing-video]');
  if (!t) return;
  if (t.dataset.briefingPlay || t.dataset.briefingVideo) return briefingClick(t);
  const c = S.current;
  const mid = t.closest('[data-mid]')?.dataset.mid;
  if (t.dataset.pinFile) setPins(c, [...new Set([...pinsFor(c), t.dataset.pinFile])]);
  else if (t.dataset.diffFile) showDiff(t.dataset.diffFile, mid, folderOf(t.dataset.diffFile, c), c?.id);
  else if ('undoChanges' in t.dataset || 'redoChanges' in t.dataset || t.dataset.undoFile || t.dataset.redoFile) {
    // Undo / Redo a reply's file changes (intent 85): not while a reply is running in this chat.
    const m = c?.messages?.find((x) => x.id === mid); if (!m || isLive(c)) return;
    const files = t.dataset.undoFile || t.dataset.redoFile ? [t.dataset.undoFile || t.dataset.redoFile] : null;
    const again = () => rerenderMsg(c, m);
    if ('undoChanges' in t.dataset || t.dataset.undoFile) undoChanges(c, m, files, again); else redoChanges(c, m, files, again);
  }
  else if (t.dataset.toggleSteps) { const id = t.dataset.toggleSteps; S.openSteps.has(id) ? S.openSteps.delete(id) : S.openSteps.add(id); t.parentElement.classList.toggle('open'); }
  else if ('saveAs' in t.dataset) saveReplyMenu(c, mid, t);
  else if (t.dataset.rate) rateReply(c, mid, t.dataset.rate);
  else if ('saveRecipe' in t.dataset) saveAsPrompt(c, mid);
  else if (t.dataset.copyMsg) { const m = c.messages.find((x) => x.id === t.dataset.copyMsg); copyText(t, m.content); }
  else if ('copyCode' in t.dataset) copyText(t, t.closest('pre').querySelector('code').innerText);
  else if ('copyTable' in t.dataset) copyTable(t);
  else if (t.dataset.suggest) {
    if (e.shiftKey) { const i = $('#input'); if (i) { i.value = t.dataset.suggest; i.dispatchEvent(new Event('input')); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    else if (!isLive(c)) submit(t.dataset.suggest);
  }
  else if ('editMsg' in t.dataset) { if (!isLive(c)) setEditing(mid); }
  else if ('editCancel' in t.dataset) setEditing(null);
  else if ('editSave' in t.dataset) saveEdit(mid);
  else if (t.dataset.branch) { if (!isLive(c)) branchFrom(c, t.dataset.branch); }
  else if (t.dataset.goConv) go(`c/${t.dataset.goConv}`);
  else if (t.dataset.retry) {
    if (isLive(c)) return;
    const idx = c.messages.findIndex((x) => x.id === t.dataset.retry);
    const uIdx = c.messages.slice(0, idx).map((x) => x.role).lastIndexOf('user');
    if (uIdx < 0) return;
    const prevUser = c.messages[uIdx];
    rewind(c, uIdx, prevUser.content);
  }
  else if ('seeSummary' in t.dataset) showSummary(c);
  else if (t.dataset.openFile) api('/api/folder/open', { method: 'POST', body: { path: t.dataset.openFile, workspace: folderOf(t.dataset.openFile, c) } }).catch((err) => toast(err.message, 'alert'));
}
// "See the summary" on a reply's note (intent 82): the chat's summary of its earlier part as saved now, read-only.
async function showSummary(c) {
  let s = null;
  try { s = c?.id ? (await api(`/api/conversations/${encodeURIComponent(c.id)}`)).summary : null; }
  catch (err) { return toast(`Couldn't open the summary: ${err.message}`, 'alert'); }
  const ok = s && typeof s.text === 'string' && s.text.trim();
  const when = ok && s.createdAt ? new Date(s.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  modal({
    title: 'Summary of the earlier conversation',
    sub: ok ? `Written by AI${when ? ` on ${when}` : ''}. It may be incorrect or leave things out.` : '',
    className: 'summary-modal',
    body: ok
      ? `<div class="md summary-text">${md(s.text)}</div><p class="muted summary-foot">Lumen keeps this summary up to date when it needs to replay this chat. It isn't used as a source for reports.</p>`
      : '<p>This chat has no summary any more: a message it covered was edited or removed. Lumen writes a new one the next time it needs it.</p>',
    actions: [{ label: 'Close', primary: true }],
  });
}

const copyText = (btn, text) => navigator.clipboard.writeText(text).then(() => flash(btn, 'Copied'), () => toast("Couldn't copy", 'alert'));
function flash(btn, text) { const html = btn.innerHTML; btn.innerHTML = `${icon('check')}${text}`; setTimeout(() => { btn.innerHTML = html; }, 1400); }

// Copy a rendered table as HTML (keeps the grid in Outlook/Word) and as tab-separated text (separate cells in Excel).
async function copyTable(btn) {
  const table = btn.closest('.table-wrap')?.querySelector('table'); if (!table) return;
  const tsv = [...table.rows].map((r) => [...r.cells].map((cell) => cell.innerText.replace(/[\t\r\n]+/g, ' ').trim()).join('\t')).join('\n');
  const clone = table.cloneNode(true);
  clone.setAttribute('border', '1');
  clone.style.cssText = 'border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt';
  clone.querySelectorAll('th,td').forEach((cell) => Object.assign(cell.style, { border: '1px solid #999', padding: '4px 8px', verticalAlign: 'top' }));
  clone.querySelectorAll('th').forEach((cell) => Object.assign(cell.style, { background: '#f2f2f2', fontWeight: 'bold' }));
  try {
    if (window.ClipboardItem && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([clone.outerHTML], { type: 'text/html' }), 'text/plain': new Blob([tsv], { type: 'text/plain' }) })]);
    } else await navigator.clipboard.writeText(tsv);
    flash(btn, 'Copied');
  } catch { toast("Couldn't copy the table", 'alert'); }
}

export { chatClicks };
