// Lumen front-end: built-ins the user changed (intent 81). The "Update available" mark on a card, the dialog that
// compares the user's version with the new one (Use the new version / Keep mine), and Restore original.
// `kind` is the API resource: 'assistants', 'recipes' (guided tasks) or 'prompts'.
import { api, esc, toast } from './utils.js';
import { modal } from './modal.js';

const NOUN = { assistants: 'agent', recipes: 'guided task', prompts: 'prompt' };
const nameOf = (item) => item.name || item.title || 'this item';

/** The mark for a card, or '' when there is no update for the user's changed copy. */
function updateMarkHTML(item) {
  return item?.updateAvailable ? `<button type="button" class="update-mark" data-builtin-update="${esc(item.id)}" title="A newer version came with Lumen. See what changed">Update available</button>` : '';
}

async function choose(kind, item, action) {
  return api(`/api/${kind}/${encodeURIComponent(item.id)}/builtin`, { method: 'POST', body: { action } });
}

/** Shows the user's version and the new one side by side for the fields that differ. `after` reloads the list. */
async function openBuiltinUpdate(kind, item, after) {
  let r;
  try { r = await api(`/api/${kind}/${encodeURIComponent(item.id)}/builtin`); } catch (e) { toast(e.message, 'alert'); return; }
  const name = r.name || nameOf(item);
  const rows = r.changes.map((c) => `<tr><td>${esc(c.field)}</td><td class="builtin-text">${esc(c.mine)}</td><td class="builtin-text">${esc(c.shipped)}</td></tr>`).join('');
  modal({
    title: `Update available: ${name}`, wide: true, className: 'builtin-update',
    sub: `You changed this built-in ${NOUN[kind]}, and Lumen now comes with a newer version of it.`,
    body: `${rows ? `<div class="diff-table builtin-diff"><table><thead><tr><th>Field</th><th>Yours</th><th>New version</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p>The differences are in details not shown here, such as the icon, colour or file access.</p>'}
      <p class="help" style="margin-top:12px"><b>Use the new version</b> keeps yours as “${esc(name)} (my version)”. <b>Keep mine</b> hides this until the built-in changes again.</p>`,
    actions: [
      { label: 'Keep mine', run: async () => { await choose(kind, item, 'keep'); await after(); toast('Kept your version'); } },
      { label: 'Use the new version', primary: true, run: async () => { const res = await choose(kind, item, 'take'); await after(); toast(res.copy ? `Now using the new version. Yours is saved as “${nameOf(res.copy)}”.` : 'Now using the new version.', 'spark', { ms: 6000 }); } },
    ],
  });
}

/** Puts one changed built-in back to how it ships, after asking. */
function restoreOriginal(kind, item, after) {
  modal({
    title: `Restore ${nameOf(item)}?`, sub: `It goes back to how this built-in ${NOUN[kind]} ships with Lumen. Your changes to it are not kept.`,
    actions: [{ label: 'Cancel' }, { label: 'Restore original', danger: true, run: async () => { await choose(kind, item, 'restore'); await after(); toast('Restored to the original'); } }],
  });
}

export { openBuiltinUpdate, restoreOriginal, updateMarkHTML };
