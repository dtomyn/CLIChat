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
const mapStore = require('../../tools/program-map/store');
const { citePath } = require('../../tools/confine');
const { markChecked } = require('../../tools/program-map/changes');
const replyChanges = require('./changes');
const { addNote } = require('./notes');
const { chatFolders, folderFile, inside, samePath, writableFile } = require('./workspace');

const deciding = new Set(); // proposal ids being applied right now (blocks double clicks)
const MID = /^[a-zA-Z0-9-]+$/;
const CHANGED = 'This section changed after the draft was made. Ask for a new draft.';
const LIVE = 'Wait for the reply to finish, then click Apply.';
const sameDoc = (a, b) => samePath(proposals.documentOf(a), proposals.documentOf(b));

/**
 * Writes `text` to `file` as part of the reply `msgId`: keeps a copy of the file as it was (once per reply) and adds the
 * file to the reply's manifest with the file as it is now. Returns whether the file existed before this reply (from the
 * manifest), for the reply's list of changes, or null when there is no reply (or its id can't be a folder name) and the
 * file is only written.
 */
async function writeForReply(msgId, folders, file, text) {
  const root = folders.map((f) => path.resolve(f)).find((f) => inside(file, f));
  if (!msgId || !MID.test(String(msgId)) || !root) { store.writeText(file, text); return null; }
  const project = path.resolve(folders[0]);
  const snapDir = (r) => path.join(r, '.lumen', 'snapshots', msgId);
  const manifestFile = path.join(snapDir(project), snapshot.MANIFEST_NAME);
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {}
  if (!manifest || !Array.isArray(manifest.files)) manifest = { version: 1, reply: msgId, createdAt: Date.now(), files: [] };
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
  return !!entry.existed;
}

/** Adds `file` to the reply's files and changes (as changed when it `existed` before the reply, else created). */
function recordOnReply(msg, file, existed) {
  const add = (list) => (list.some((p) => samePath(p, file)) ? list : [...list, file]);
  const c = msg.changes && typeof msg.changes === 'object' ? msg.changes : {};
  const lists = { changed: Array.isArray(c.changed) ? c.changed : [], created: Array.isArray(c.created) ? c.created : [], noCopy: Array.isArray(c.noCopy) ? c.noCopy : [] };
  if (!lists.changed.some((p) => samePath(p, file)) && !lists.created.some((p) => samePath(p, file))) lists[existed ? 'changed' : 'created'] = add(lists[existed ? 'changed' : 'created']);
  msg.changes = lists;
  msg.files = add(Array.isArray(msg.files) ? msg.files : []);
  if (Array.isArray(msg.undoneFiles)) { msg.undoneFiles = msg.undoneFiles.filter((p) => !samePath(p, file)); if (!msg.undoneFiles.length) delete msg.undoneFiles; delete msg.undone; }
}

/**
 * The links of `keys` written in the edited document (`file` or one of its "(updated)" copies), as the notebook's saved
 * map has them: the AI names the links, but an Apply only vouches for what is in the section's own file.
 */
function linksInFile(workspace, keys, file) {
  const index = mapStore.load(workspace);
  if (!index || !Array.isArray(keys) || !keys.length) return { index, keys: [] };
  const rel = citePath(workspace, file);
  const here = new Set((index.edges || []).filter((e) => e && e.site && typeof e.site.file === 'string' && sameDoc(e.site.file, rel)).map((e) => `${e.from}→${e.to}`));
  return { index, keys: keys.filter((k) => here.has(String(k))) };
}

/**
 * Apply: writes the "(updated)" copy and records it on the reply. Runs inside the chat's changes.serial chain, so two
 * Applies (or an Apply and an Undo) on one chat never interleave. Returns an error { code, body } or null when applied.
 */
async function apply(p, conversationId, settings) {
  const conv = store.conversations.get(conversationId);
  if (!conv) return { code: 404, body: { error: 'That chat could not be found.' } };
  // The draft was made in this chat's project folder, and the file must still be in one of the chat's folders.
  if (!conv.workspace || !p.workspace || !samePath(p.workspace, conv.workspace)) {
    return { code: 409, body: { error: "This chat's project folder isn't the one the draft was made in. Ask for a new draft." } };
  }
  const folders = await chatFolders(conv, settings);
  const file = folderFile(path.resolve(p.workspace, p.file), folders);
  if (!file || !proposals.EXTENSIONS.includes(path.extname(file).toLowerCase())) return { code: 409, body: { error: `"${p.file}" is no longer a file in this chat's folders.` } };
  const { base, target } = proposals.targets(file, { usable: (f) => !!folderFile(f, folders) });
  if (!folderFile(base, folders) || !writableFile(target, folders.find((f) => inside(target, path.resolve(f))) || conv.workspace)) {
    return { code: 409, body: { error: `Lumen can't write "${path.basename(target)}" in this chat's folders.` } };
  }
  const raw = fs.readFileSync(base, 'utf8');
  const section = proposals.findSection(raw, p.heading);
  if (!section.text || proposals.sectionHash(section.text) !== p.beforeHash) return { code: 409, body: { ...proposals.describe(p), error: CHANGED } };
  const msgId = (conv.messages.find((m) => m.role === 'assistant' && Array.isArray(m.approvals) && m.approvals.includes(p.id)) || {}).id;
  let existed;
  try { existed = await writeForReply(msgId, folders, target, proposals.replaceSection(raw, section, p.after)); }
  catch (e) { return { code: 409, body: { error: `Lumen couldn't save "${path.basename(target)}": ${['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? 'it is open in another program.' : e.message}` } }; }
  // The links the card named and that are written in this file are recorded as checked by this person's Apply (the
  // AI never marks anything checked).
  const by = String(settings.userName || '').trim() || null;
  try { const mine = linksInFile(conv.workspace, p.links, file); if (mine.keys.length) markChecked(conv.workspace, mine.keys, { by, how: 'applied', index: mine.index }); }
  catch (e) { console.error(`Lumen couldn't record the program map links as checked: ${e.message}`); }
  p.status = 'applied';
  p.result = { message: `Saved as "${path.basename(target)}". The original is unchanged.`, links: [], saved: target };
  p.decidedAt = Date.now(); p.decidedBy = by;
  proposals.save(p);
  // The chat as it is now (read after every await above), changed and saved in one step.
  const fresh = store.conversations.get(conversationId);
  if (fresh) {
    const msg = msgId && fresh.messages.find((m) => m.id === msgId);
    if (msg && existed !== null) recordOnReply(msg, target, existed);
    addNote(fresh, p.id, proposals.outcomeNote(p));
  }
  return null;
}

/** Apply or reject a staged section update after a person clicked the button. Returns { code, body }. */
async function decideFileProposal(conversationId, id, decision) {
  const p = proposals.load(conversationId, id);
  if (!p) return { code: 404, body: { error: 'That proposal could not be found.' } };
  if (p.status !== 'pending') return { code: 409, body: { ...proposals.describe(p), error: p.status === 'expired' ? 'This draft has expired.' : `This proposal was already ${p.status}.` } };
  if (deciding.has(p.id)) return { code: 409, body: { error: 'This proposal is already being applied.' } };
  if (!store.conversations.get(conversationId)) return { code: 404, body: { error: 'That chat could not be found.' } };
  const rejecting = decision === 'reject' || decision === 'discard';
  // While the reply that drafted it is still running, its record of file changes is not written yet: an Apply now would
  // be lost from See changes and Undo when the reply ends. (Required lazily, so loading this file never loads the chat engine.)
  if (!rejecting && require('./chat').running.has(conversationId)) return { code: 409, body: { ...proposals.describe(p), error: LIVE } };
  deciding.add(p.id);
  try {
    const settings = store.settings.get();
    if (rejecting) {
      p.status = 'rejected';
      p.result = { message: 'Rejected. Nothing was written.', links: [] };
      p.decidedAt = Date.now(); p.decidedBy = String(settings.userName || '').trim() || null;
      proposals.save(p);
      const conv = store.conversations.get(conversationId);
      if (conv) addNote(conv, p.id, proposals.outcomeNote(p));
    } else {
      const failed = await replyChanges.serial(conversationId, () => apply(p, conversationId, settings));
      if (failed) return failed;
    }
    return { code: 200, body: proposals.describe(p) };
  } finally { deciding.delete(p.id); }
}

module.exports = { decideFileProposal };
