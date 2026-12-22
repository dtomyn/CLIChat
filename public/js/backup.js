// Lumen front-end: Back up and restore (intent 79), from Settings › Advanced. Back up now downloads one zip; Restore
// from a backup checks a chosen file (nothing is written), shows what it holds, then adds it or replaces what is here.
import { $, api, esc, toast } from './utils.js';
import { modal } from './modal.js';

const MAX_BYTES = 200 * 1024 * 1024;
const NOTE_KEY = 'lumen-after-reload';

// A toast that waits for the page to load again (a restore and Restore defaults reload the page).
function noteAfterReload(text) { try { sessionStorage.setItem(NOTE_KEY, text); } catch { /* no storage: no note */ } }
function showReloadNote() {
  let text = null;
  try { text = sessionStorage.getItem(NOTE_KEY); sessionStorage.removeItem(NOTE_KEY); } catch { /* no storage */ }
  if (text) toast(text, 'check', { ms: 10000 });
}

async function backupNow(btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/backup');
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `Request failed (${res.status})`); }
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'Lumen backup.zip';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`Backup saved as "${name}" with your other downloads.`, 'check', { ms: 5000 });
  } catch (e) { toast(e.message, 'alert', { ms: 6000 }); } finally { if (btn) btn.disabled = false; }
}

const ROWS = [['chats', 'Chats'], ['agents', 'Agents'], ['guidedTasks', 'Guided tasks'], ['prompts', 'Prompts'], ['workflows', 'Workflows'], ['runs', 'Workflow runs'], ['schedules', 'Schedules'], ['skills', 'Your skills']];
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'at an unknown time');

async function restore(id, mode) {
  const r = await api('/api/backup/restore', { method: 'POST', body: { id, mode } });
  noteAfterReload(r.message);
  location.reload();
}

// Step 1: the file is checked and nothing is written. Step 2: Add or Replace (which asks once more).
async function restoreFrom(file) {
  if (!file) return;
  if (file.size > MAX_BYTES) return toast('This backup is larger than 200 MB, so Lumen can\'t restore it.', 'alert', { ms: 6000 });
  let summary;
  try { summary = await api('/api/backup/check', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file }); }
  catch (e) { return toast(e.message, 'alert', { ms: 6000 }); }
  const rows = ROWS.map(([k, label]) => {
    const n = summary.items[k] || { total: 0, new: 0, existing: 0, included: false };
    return n.included === false
      ? `<tr data-kind="${k}" class="not-included"><th scope="row">${label}</th><td colspan="3">Not in this backup</td></tr>`
      : `<tr data-kind="${k}"><th scope="row">${label}</th><td>${n.total}</td><td>${n.new}</td><td>${n.existing}</td></tr>`;
  }).join('');
  modal({
    title: 'Restore from a backup', sub: `${file.name}, made ${when(summary.createdAt)}.`, className: 'backup-restore',
    body: `<table class="backup-summary"><thead><tr><th scope="col">In the backup</th><th scope="col">Total</th><th scope="col">New here</th><th scope="col">Already here</th></tr></thead><tbody>${rows}</tbody></table>
      ${summary.deletedChats ? `<p class="help">It also holds ${summary.deletedChats === 1 ? '1 deleted chat' : `${summary.deletedChats} deleted chats`}.</p>` : ''}
      <p class="help"><b>Add to what's here</b> adds what is new. What is already here stays as it is, unless the backup's copy is newer. Your settings don't change.</p>
      <p class="help"><b>Replace what's here</b> makes Lumen match the backup. Chats, agents and other items that aren't in it are removed, and your settings become the backup's. Anything marked "Not in this backup" is left as it is.</p>
      <p class="help">Either way, Lumen first saves a copy of what is here, and restored schedules are paused until you turn them on. The backup doesn't hold your Azure DevOps access key (enter it again in Settings), changes waiting for your approval, or the files in your project folders.</p>`,
    actions: [
      { label: 'Cancel' },
      { label: 'Replace what\'s here', danger: true, run: () => { confirmReplace(summary); return false; } },
      { label: 'Add to what\'s here', primary: true, run: () => restore(summary.id, 'add') },
    ],
  });
}

function confirmReplace(summary) {
  modal({
    title: 'Replace what\'s here?', className: 'backup-replace',
    sub: `Your agents, guided tasks, prompts, workflows, schedules, chats, workflow runs, your own skills and settings become the backup's from ${when(summary.createdAt)}. Anything not in the backup is removed, except kinds of items the backup doesn't hold at all. Lumen saves a copy of what is here first.`,
    actions: [{ label: 'Cancel' }, { label: 'Replace', danger: true, run: () => restore(summary.id, 'replace') }],
  });
}

async function openBackupFolder() {
  try { await api('/api/backup/folder', { method: 'POST', body: {} }); } catch (e) { toast(e.message, 'alert'); }
}

// Wires the Back up and restore block in Settings (`el` is the Settings dialog).
function bindBackup(el) {
  $('#sBackup', el).addEventListener('click', (e) => backupNow(e.currentTarget));
  const input = $('#sRestoreFile', el);
  $('#sRestore', el).addEventListener('click', () => input.click());
  input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; restoreFrom(f); });
  $('#sBackupFolder', el).addEventListener('click', openBackupFolder);
}

const backupFieldHTML = (icon) => `<div class="field" id="backupField"><label>Back up and restore</label>
  <div class="help" style="margin:0 0 8px">Save your agents, guided tasks, prompts, workflows, schedules, chats, your own skills and settings to one file, and bring them back here or on another computer. The file holds the text of your chats, so keep it where you keep your other work files.</div>
  <div class="backup-actions"><button type="button" class="btn soft sm" id="sBackup">${icon('save')}Back up now</button><button type="button" class="btn soft sm" id="sRestore">${icon('upload')}Restore from a backup…</button><input type="file" id="sRestoreFile" accept=".zip,application/zip" hidden></div>
  <div class="help">Not in the file: your Azure DevOps access key (enter it again after a restore), changes waiting for your approval, and the files in your project folders. Lumen also saves a copy by itself before a restore and before Restore defaults. <button type="button" class="link" id="sBackupFolder">${esc('Show automatic backups')}</button></div></div>`;

export { backupFieldHTML, bindBackup, noteAfterReload, showReloadNote };
