// Lumen front-end: what a reply changed in the chat's files, and Undo / Redo (intent 85). The line under a reply
// ("This reply changed 2 files and created 1."), the Undo / Redo buttons on its file cards, and the clicks on them.
import { icon } from './icons.js';
import { api, baseName, esc, toast } from './utils.js';
import { modal } from './modal.js';

// Paths as Lumen stores them (Windows: any case).
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const has = (list, p) => (Array.isArray(list) ? list : []).some((x) => same(x, p));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The reply's files by what happened to them (`changes` is set when the reply ends; older replies have none).
function changesOf(m) {
  const c = m?.changes; if (!c || typeof c !== 'object') return null;
  const list = (x) => (Array.isArray(x) ? x.filter((p) => typeof p === 'string') : []);
  const changed = list(c.changed), created = list(c.created), noCopy = list(c.noCopy);
  return changed.length + created.length + noCopy.length ? { changed, created, noCopy, undoable: [...changed, ...created] } : null;
}

/** The line under a finished reply that changed files: what it did, and Undo these changes or Redo. */
function changesLineHTML(m, live) {
  const c = changesOf(m); if (!c || live || m.partial) return '';
  const undone = c.undoable.filter((p) => has(m.undoneFiles, p));
  if (m.undone) return `<div class="changes-line undone" data-changes-line>${icon('retry')}<span>Changes undone.</span><button class="btn ghost sm" data-redo-changes title="Put back this reply's versions of the files">Redo</button></div>`;
  const changedN = c.changed.length + c.noCopy.length, createdN = c.created.length;
  const what = changedN && createdN ? `changed ${plural(changedN, 'file', 'files')} and created ${createdN}` : changedN ? `changed ${plural(changedN, 'file', 'files')}` : `created ${plural(createdN, 'file', 'files')}`;
  const left = c.undoable.length - undone.length;
  return `<div class="changes-line" data-changes-line>${icon('pen')}<span>This reply ${what}.${undone.length ? ` ${plural(undone.length, 'file is', 'files are')} undone.` : ''}</span>`
    + `${left ? `<button class="btn ghost sm" data-undo-changes title="Put the files back as they were before this reply">Undo these changes</button>` : ''}`
    + `${undone.length ? `<button class="btn ghost sm" data-redo-changes>Redo</button>` : ''}</div>`;
}

/** The Undo / Redo button (or note) on one file card. */
function fileUndoHTML(m, f, live) {
  const c = changesOf(m); if (!c || live || m.partial) return '';
  if (has(c.noCopy, f)) return '<small class="no-copy">No earlier version was kept</small>';
  if (!has(c.undoable, f)) return '';
  return has(m.undoneFiles, f)
    ? `<button class="btn ghost sm" data-redo-file="${esc(f)}" title="Put back this reply's version">Redo</button>`
    : `<button class="btn ghost sm" data-undo-file="${esc(f)}" title="${has(c.created, f) ? 'Remove the file this reply created' : 'Put the file back as it was before this reply'}">Undo</button>`;
}

const listHTML = (paths) => `<ul class="changes-list">${paths.map((p) => `<li title="${esc(p)}">${esc(baseName(p))}</li>`).join('')}</ul>`;
// A question with buttons: resolves with the chosen button's value (closing the dialog otherwise leaves it unanswered).
const ask = (opts) => new Promise((resolve) => modal({ ...opts, actions: opts.actions.map((a) => ({ ...a, run: () => resolve(a.value) })) }));

// Asks the server; when files changed since the reply (or since the undo), asks whether to go ahead anyway, or to leave
// those files alone and do the rest.
async function act(kind, c, m, files, rerender) {
  const body = { conversation: c.id, message: m.id, ...(files ? { files } : {}) };
  let r = await api(`/api/changes/${kind}`, { method: 'POST', body });
  if (r.conflicts?.length) {
    const all = changesOf(m).undoable;
    const targets = files || all.filter((p) => (kind === 'undo' ? !has(m.undoneFiles, p) : has(m.undoneFiles, p)));
    const rest = targets.filter((p) => !r.conflicts.some((x) => same(x.path, p)));
    const one = r.conflicts.length === 1, who = one ? `${r.conflicts[0].name} has` : `${r.conflicts.length} files have`;
    const choice = await ask({
      title: kind === 'undo' ? `${who} changed since this reply. Undo anyway?` : `${who} changed since the undo. Redo anyway?`,
      sub: 'Nothing is lost either way: the version there now is kept in the hidden .lumen folder.',
      body: one ? '' : listHTML(r.conflicts.map((x) => x.path)),
      actions: [{ label: rest.length ? `Skip ${one ? 'this file' : 'these files'}` : 'Cancel', value: rest.length ? 'skip' : null }, { label: kind === 'undo' ? 'Undo anyway' : 'Redo anyway', primary: true, value: 'force' }],
    });
    if (!choice) return;
    r = await api(`/api/changes/${kind}`, { method: 'POST', body: choice === 'force' ? { ...body, force: true } : { ...body, files: rest } });
  }
  if (r.undoneFiles?.length) m.undoneFiles = r.undoneFiles; else delete m.undoneFiles;
  if (r.undone) m.undone = true; else delete m.undone;
  rerender();
  if (r.failed?.length) toast(`Couldn't ${kind} ${r.failed.map((f) => `"${f.name}" (${f.reason})`).join(', ')}.`, 'alert');
  else if (r.done?.length) toast(kind === 'undo' ? `Undid the changes to ${plural(r.done.length, 'file', 'files')}` : `Put back ${plural(r.done.length, 'file', 'files')}`, 'check');
}

const CLEANED = 'Lumen no longer has the earlier versions from this reply (it keeps them for 30 days), so this can\'t be undone or redone.';
// What can be done with the reply's files now (the copies may have been cleaned up after 30 days). Null after a toast.
async function current(c, m) {
  try {
    const st = await api(`/api/changes?conversation=${encodeURIComponent(c.id)}&message=${encodeURIComponent(m.id)}`);
    if (st.none || !st.files?.length) { toast(CLEANED, 'alert'); return null; }
    return st.files;
  } catch (e) { toast(e.message, 'alert'); return null; }
}

/** Undo these changes (files: null) or Undo on one card: asks first, listing what will happen. */
async function undoChanges(c, m, files, rerender) {
  const ch = changesOf(m); if (!ch || !c?.id) return;
  let todo = (files || ch.undoable).filter((p) => has(ch.undoable, p) && !has(m.undoneFiles, p));
  if (!todo.length) return;
  const now = await current(c, m); if (!now) return;
  todo = todo.filter((p) => now.some((f) => f.canUndo && same(f.path, p)));
  if (!todo.length) return toast(CLEANED, 'alert');
  const back = todo.filter((p) => has(ch.changed, p)), gone = todo.filter((p) => has(ch.created, p));
  const choice = await ask({
    title: todo.length === 1 ? `Undo the changes to ${baseName(todo[0])}?` : 'Undo this reply\'s changes?',
    sub: 'The versions from this reply are kept in the hidden .lumen folder, so you can Redo. The reply itself stays in the chat.',
    body: `${back.length ? `<p>Put back as it was before this reply:</p>${listHTML(back)}` : ''}${gone.length ? `<p>Remove (made by this reply):</p>${listHTML(gone)}` : ''}${ch.noCopy.length && !files ? `<p class="muted">No earlier version was kept of ${ch.noCopy.map((p) => esc(baseName(p))).join(', ')}, so ${ch.noCopy.length === 1 ? 'it stays' : 'they stay'} as ${ch.noCopy.length === 1 ? 'it is' : 'they are'}.</p>` : ''}`,
    actions: [{ label: 'Cancel', value: null }, { label: 'Undo changes', primary: true, value: 'go' }],
  });
  if (choice !== 'go') return;
  try { await act('undo', c, m, files ? todo : null, rerender); } catch (e) { toast(e.message, 'alert'); }
}

/** Redo (after an undo): puts the reply's versions back. */
async function redoChanges(c, m, files, rerender) {
  if (!changesOf(m) || !c?.id) return;
  const now = await current(c, m); if (!now) return;
  const wanted = (files || m.undoneFiles || []).filter((p) => now.some((f) => f.canRedo && same(f.path, p)));
  if (!wanted.length) return toast('The versions from this reply were cleaned up (Lumen keeps them for 30 days), so they can\'t be put back.', 'alert');
  try { await act('redo', c, m, files ? wanted : null, rerender); } catch (e) { toast(e.message, 'alert'); }
}

export { changesLineHTML, fileUndoHTML, redoChanges, undoChanges };
