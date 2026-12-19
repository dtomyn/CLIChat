// Lumen server: Apply or Reject of a drafted update to one section of a Markdown or text file (plan 29). Apply writes
// "<name> (updated)<ext>" with only that section replaced (onto the "(updated)" copy when one is already there, so
// earlier applied updates are kept; lib/file-proposals.js `targets`), never the original. It refuses, writing nothing,
// when the section's text is no longer what the draft was made from. Reject only records the decision.
// Apply happens after the reply has ended, so the write is added to that reply's record of file changes
// (lib/server/changes.js), the same way tools/snapshot.js beforeWrite does during a reply: "See changes" and Undo work.
const fs = require('fs');
const path = require('path');
const store = require('../store');
const proposals = require('../file-proposals');
const snapshot = require('../../tools/snapshot');
const { markChecked } = require('../../tools/program-map/changes');
const { addNote } = require('./notes');
const { chatFolders, folderFile, inside, samePath, writableFile } = require('./workspace');

const deciding = new Set(); // proposal ids being applied right now (blocks double clicks)
const MID = /^[a-zA-Z0-9-]+$/;
const CHANGED = 'This section changed after the draft was made. Ask for a new draft.';

/**
 * Writes `text` to `file` as part of the reply `msg`: keeps a copy of the file as it was (once per reply), adds the file
 * to the reply's manifest with the file as it is now, and to the reply's files and changes. Without a reply (or with an
 * id Lumen can't use as a folder name) the file is only written.
 */
async function writeForReply(conv, msg, folders, file, text) {
  const root = folders.map((f) => path.resolve(f)).find((f) => inside(file, f));
  if (!msg || !MID.test(String(msg.id)) || !root) { store.writeText(file, text); return; }
  const project = path.resolve(folders[0]);
  const snapDir = (r) => path.join(r, '.lumen', 'snapshots', msg.id);
  const manifestFile = path.join(snapDir(project), snapshot.MANIFEST_NAME);
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {}
  if (!manifest || !Array.isArray(manifest.files)) manifest = { version: 1, reply: msg.id, createdAt: Date.now(), files: [] };
  // The first write of this reply decides what the file was before it.
  let entry = manifest.files.find((e) => e && typeof e.path === 'string' && samePath(e.path, file));
  if (!entry) {
    entry = { path: file, existed: fs.existsSync(file), before: null };
    if (entry.existed) {
      const copy = path.join(snapDir(root), path.relative(root, file));
      snapshot.safeDir(root, path.relative(root, path.dirname(copy)));
      if (!fs.existsSync(copy)) fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
      entry.before = copy;
    }
    manifest.files.push(entry);
  }
  store.writeText(file, text);
  entry.after = await snapshot.fingerprint(file).catch(() => null);
  snapshot.safeDir(project, path.relative(project, snapDir(project)));
  store.writeText(manifestFile, JSON.stringify(manifest, null, 1));
  const add = (list) => (list.some((p) => samePath(p, file)) ? list : [...list, file]);
  const c = msg.changes && typeof msg.changes === 'object' ? msg.changes : {};
  const lists = { changed: Array.isArray(c.changed) ? c.changed : [], created: Array.isArray(c.created) ? c.created : [], noCopy: Array.isArray(c.noCopy) ? c.noCopy : [] };
  if (!lists.changed.some((p) => samePath(p, file)) && !lists.created.some((p) => samePath(p, file))) lists[entry.existed ? 'changed' : 'created'] = add(lists[entry.existed ? 'changed' : 'created']);
  msg.changes = lists;
  msg.files = add(Array.isArray(msg.files) ? msg.files : []);
  if (Array.isArray(msg.undoneFiles)) { msg.undoneFiles = msg.undoneFiles.filter((p) => !samePath(p, file)); if (!msg.undoneFiles.length) delete msg.undoneFiles; delete msg.undone; }
}

/** Apply or reject a staged section update after a person clicked the button. Returns { code, body }. */
async function decideFileProposal(conversationId, id, decision) {
  const p = proposals.load(conversationId, id);
  if (!p) return { code: 404, body: { error: 'That proposal could not be found.' } };
  if (p.status !== 'pending') return { code: 409, body: { ...proposals.describe(p), error: `This proposal was already ${p.status}.` } };
  if (deciding.has(p.id)) return { code: 409, body: { error: 'This proposal is already being applied.' } };
  const conv = store.conversations.get(conversationId);
  if (!conv) return { code: 404, body: { error: 'That chat could not be found.' } };
  deciding.add(p.id);
  try {
    const settings = store.settings.get();
    if (decision === 'reject' || decision === 'discard') {
      p.status = 'rejected';
      p.result = { message: 'Rejected. Nothing was written.', links: [] };
    } else {
      // The draft was made in this chat's project folder, and the file must still be in one of the chat's folders.
      if (!conv.workspace || !p.workspace || !samePath(p.workspace, conv.workspace)) {
        return { code: 409, body: { error: "This chat's project folder isn't the one the draft was made in. Ask for a new draft." } };
      }
      const folders = await chatFolders(conv, settings);
      const file = folderFile(path.resolve(p.workspace, p.file), folders);
      if (!file || !proposals.EXTENSIONS.includes(path.extname(file).toLowerCase())) return { code: 409, body: { error: `"${p.file}" is no longer a file in this chat's folders.` } };
      const { base, target } = proposals.targets(file);
      if (!folderFile(base, folders) || !writableFile(target, folders.find((f) => inside(target, path.resolve(f))) || conv.workspace)) {
        return { code: 409, body: { error: `Lumen can't write "${path.basename(target)}" in this chat's folders.` } };
      }
      const raw = fs.readFileSync(base, 'utf8');
      const section = proposals.findSection(raw, p.heading);
      if (!section.text || proposals.sectionHash(section.text) !== p.beforeHash) return { code: 409, body: { ...proposals.describe(p), error: CHANGED } };
      const msg = conv.messages.find((m) => m.role === 'assistant' && Array.isArray(m.approvals) && m.approvals.includes(p.id));
      try { await writeForReply(conv, msg, folders, target, proposals.replaceSection(raw, section, p.after)); }
      catch (e) { return { code: 409, body: { error: `Lumen couldn't save "${path.basename(target)}": ${['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? 'it is open in another program.' : e.message}` } }; }
      // The links the card named are recorded as checked by this person's Apply (the AI never marks anything checked).
      try { markChecked(conv.workspace, p.links || [], { by: String(settings.userName || '').trim() || null, how: 'applied' }); }
      catch (e) { console.error(`Lumen couldn't record the program map links as checked: ${e.message}`); }
      p.status = 'applied';
      p.result = { message: `Saved as "${path.basename(target)}". The original is unchanged.`, links: [], saved: target };
    }
    p.decidedAt = Date.now(); p.decidedBy = String(settings.userName || '').trim() || null;
    proposals.save(p);
    addNote(conv, p.id, proposals.outcomeNote(p));
    return { code: 200, body: proposals.describe(p) };
  } finally { deciding.delete(p.id); }
}

module.exports = { decideFileProposal };
