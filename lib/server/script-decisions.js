// Lumen server: running a program of the person's own skill after the AI asked (plan 32, Release 2; design note § 1, 4
// and 5). The AI's request (lib/script-proposals.js) shows as a card; Run / Run and don't ask again / Don't run come
// here. Lumen runs the program itself (lib/skill-scripts.js), records what it changed on the reply that holds the card
// (See changes and Undo work as for any reply), tells the AI the result in a note, and starts a follow-up turn so the AI
// carries on. "Don't ask again" (D9) is kept in memory only, per chat, skill, program and folder fingerprint.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const store = require('../store');
const proposals = require('../script-proposals');
const scripts = require('../skill-scripts');
const trust = require('../skill-trust');
const skills = require('../skills');
const snapshot = require('../../tools/snapshot');
const replyChanges = require('./changes');
const { addNote } = require('./notes');
const { chatFolders, cleanAccess, inside, samePath } = require('./workspace');
const { stageOfChat } = require('./stage-chats');
const sandbox = require('../skill-sandbox');

const deciding = new Set();
const allowances = new Set(); // "<chat>|<skill>|<script>|<folderHash>" (D9), until Lumen restarts
const autoChain = new Map(); // chat id -> follow-up turns started in a row without the person sending anything
const AUTO_LIMIT = 5;
const inFlight = new Map(); // chat id -> automatic runs after a reply, still going
const MID = /^[a-zA-Z0-9-]+$/;
const LIVE = 'Wait for the reply to finish, then click Run.';
const allowKey = (conv, skill, script, hash) => `${conv}|${skill}|${script}|${hash}`;
const by = () => String(store.settings.get().userName || '').trim() || null;
const fileKey = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

// ------------------------------------------------------------------ what the program changed (See changes, Undo)
const LIST_LIMIT = 50000;
/** The files in `folders` now: Map key -> { path, size, mtimeMs }, and whether the list is complete. */
async function listFiles(folders) {
  const files = new Map();
  let complete = true;
  const until = Date.now() + replyChanges.options.listMs;
  const walk = async (dir) => {
    let entries; try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files.size >= LIST_LIMIT || Date.now() > until) { complete = false; return; }
      const p = path.join(dir, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) { if (!e.name.startsWith('.') && e.name !== 'node_modules') await walk(p); continue; }
      if (!e.isFile()) continue;
      try { const st = await fs.promises.stat(p); files.set(fileKey(p), { path: p, size: st.size, mtimeMs: st.mtimeMs }); } catch {}
    }
  };
  for (const f of folders) { if (!complete) break; await walk(path.resolve(f)); }
  return { files, complete };
}

/** Before a run: the list, and copies of the most recently changed files (20 MB each, 100 MB and 2 s in all). */
async function beforeRun(folders) {
  const listed = await listFiles(folders);
  const tmp = path.join(os.tmpdir(), `lumen-script-before-${crypto.randomUUID()}`);
  const copies = new Map();
  let bytes = 0;
  const until = Date.now() + replyChanges.options.copyMs;
  for (const f of [...listed.files.values()].sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    if (f.size > replyChanges.COPY_LIMIT) continue;
    if (bytes + f.size > replyChanges.options.copyBytes || Date.now() > until) break;
    const copy = path.join(tmp, String(copies.size));
    try { await fs.promises.mkdir(tmp, { recursive: true }); await fs.promises.copyFile(f.path, copy); copies.set(fileKey(f.path), copy); bytes += f.size; } catch {}
  }
  return { ...listed, copies, tmp };
}

/**
 * After a run: the files it changed or created, recorded on the reply `msgId` (its manifest and copies under
 * .lumen/snapshots/<msgId>, as writeForReply does). Returns { changed, created, noCopy } (absolute paths).
 */
async function afterRun(before, folders, msgId) {
  const now = await listFiles(folders);
  const found = { changed: [], created: [], noCopy: [] };
  const roots = folders.map((f) => path.resolve(f));
  const kept = [];
  for (const [k, f] of now.files) {
    const was = before.files.get(k);
    if (was && was.size === f.size && was.mtimeMs === f.mtimeMs) continue;
    const rel = path.relative(roots.find((r) => inside(f.path, r)) || roots[0], f.path);
    if (rel.split(path.sep)[0].toLowerCase() === '.lumen') continue;
    // A file missing from an incomplete first list may have been there: it counts as changed, with no earlier version.
    kept.push({ path: f.path, existed: !!was || !before.complete, copy: was ? before.copies.get(k) || null : null });
  }
  if (MID.test(String(msgId || ''))) {
    const project = roots[0];
    const snapDir = (r) => path.join(r, '.lumen', 'snapshots', msgId);
    const manifestFile = path.join(snapDir(project), snapshot.MANIFEST_NAME);
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {}
    if (!manifest || !Array.isArray(manifest.files)) manifest = { version: 1, reply: msgId, createdAt: Date.now(), files: [] };
    for (const k of kept) {
      // A file this reply already changed keeps its earlier version from then.
      let entry = manifest.files.find((e) => e && typeof e.path === 'string' && samePath(e.path, k.path));
      if (!entry) {
        entry = { path: k.path, existed: k.existed, before: null };
        const root = roots.find((r) => inside(k.path, r));
        if (k.existed && k.copy && root) {
          const dest = path.join(snapDir(root), path.relative(root, k.path));
          try {
            snapshot.safeDir(root, path.relative(root, path.dirname(dest)));
            if (!fs.existsSync(dest)) { fs.copyFileSync(k.copy, dest, fs.constants.COPYFILE_EXCL); entry.before = dest; }
          } catch {}
        }
        manifest.files.push(entry);
      }
      entry.after = await snapshot.fingerprint(k.path).catch(() => null);
    }
    if (kept.length) {
      try { snapshot.safeDir(project, path.relative(project, snapDir(project))); store.writeText(manifestFile, JSON.stringify(manifest, null, 1)); }
      catch (e) { console.error(`Lumen couldn't record the file changes of a program: ${e.message}`); }
    }
    for (const k of kept) {
      const e = manifest.files.find((x) => samePath(x.path, k.path));
      if (!e?.existed) found.created.push(k.path); else if (e.before) found.changed.push(k.path); else found.noCopy.push(k.path);
    }
  } else for (const k of kept) found[k.existed ? 'noCopy' : 'created'].push(k.path);
  fs.promises.rm(before.tmp, { recursive: true, force: true }).catch(() => {});
  return found;
}

/** Adds what a program changed to the reply's files and changes (intent 85). */
function recordOnReply(msg, found) {
  const c = msg.changes && typeof msg.changes === 'object' ? msg.changes : {};
  const lists = { changed: [...(c.changed || [])], created: [...(c.created || [])], noCopy: [...(c.noCopy || [])] };
  const has = (f) => [...lists.changed, ...lists.created, ...lists.noCopy].some((p) => samePath(p, f));
  for (const kind of ['changed', 'created', 'noCopy']) for (const f of found[kind]) if (!has(f)) lists[kind].push(f);
  msg.changes = lists;
  const files = Array.isArray(msg.files) ? msg.files : [];
  for (const f of [...found.created, ...found.changed, ...found.noCopy]) if (!files.some((p) => samePath(p, f))) files.push(f);
  msg.files = files;
}

// ------------------------------------------------------------------ the card
const skillOf = (id) => skills.all().find((s) => s.id === id) || null;

/** Whether the card may offer "Run and don't ask again in this chat" (D9). */
function offersAlways(p) {
  const s = skillOf(p.skill);
  if (!s) return false;
  // A skill the person wrote, or started from a built-in one, may be allowed at once; what came from the team library waits for a run by hand.
  return s.origin === 'written' || (s.origin === 'copied' && s.from !== 'team') || scripts.ranByHand(p.conversationId, p.skill, p.script);
}

/** The card the UI draws (public/js/ado-approvals.js), with the skill folder's fingerprint as it is now. */
async function describe(p) {
  const s = skillOf(p.skill);
  let checked = { state: 'none' };
  try { checked = await trust.check(p.skill); } catch {}
  // Release 3: a run that happened says where it ran (a Release 2 run, with no field, ran without one); a pending card
  // says where it would run on this computer now; a card decided without a run says nothing.
  const box = p.status === 'ran' ? { sandbox: p.result?.sandbox === 'mxc' }
    : p.status === 'pending' ? await sandbox.status().catch(() => ({ sandbox: false })) : null;
  return {
    id: p.id, kind: 'script', source: 'lumen', status: p.status, createdAt: p.createdAt, expiresAt: p.expiresAt,
    title: `Run ${proposals.name(p)}`, reason: p.reason || '', skill: p.skill, skillTitle: s?.title || p.skill, origin: s?.origin || 'written',
    script: p.script, args: p.args || [], hash: checked.hash || null, short: trust.short(checked.hash), trusted: checked.state,
    offerAlways: p.status === 'pending' && checked.state === 'ok' && offersAlways(p), auto: !!p.auto,
    allowed: !!(checked.hash && allowances.has(allowKey(p.conversationId, p.skill, p.script, checked.hash))),
    decidedAt: p.decidedAt || null, decidedBy: p.decidedBy || null, result: p.result || null,
    sandbox: box ? (box.sandbox ? 'mxc' : 'none') : null, network: s?.network || [],
  };
}

// ------------------------------------------------------------------ running
/**
 * Runs a staged request (inside the chat's changes.serial chain). `expectHash`: the fingerprint the person saw on the
 * card (null for an automatic run, which is checked against the allowance instead). Updates and saves `p`.
 */
async function runRequest(p, conversationId, { expectHash = null, auto = false } = {}) {
  const conv = store.conversations.get(conversationId);
  const audit = (event, extra = {}) => scripts.audit({ event, conversationId, replyId: msgOf(conv, p.id)?.id || null, skill: p.skill, script: p.script, args: p.args, ...extra });
  const refuse = (reason, message) => {
    p.status = 'refused'; p.result = { message: message || scripts.MESSAGES[reason] || 'Lumen didn\'t run it.', reason };
    p.decidedAt = Date.now(); p.decidedBy = auto ? null : by(); p.auto = auto;
    proposals.save(p); audit('refused', { reason });
    if (conv) addNote(conv, p.id, proposals.outcomeNote(p));
    return p;
  };
  if (!conv) return refuse('failed', 'That chat could not be found.');
  // Only in "Create & edit files" chats a person started: never a scheduled check or a workflow stage's chat (D1).
  if (cleanAccess(conv.access) !== 'edit') return refuse('wrong-access', 'Programs only run in chats set to "Create & edit files".');
  if (conv.scheduled || stageOfChat(conv)) return refuse('scheduled', 'Programs don\'t run in scheduled checks or workflow stages.');
  const folders = await chatFolders(conv, store.settings.get());
  const msg = msgOf(conv, p.id);
  const before = await beforeRun(folders);
  const r = await scripts.run({ skill: p.skill, script: p.script, args: p.args, workspace: conv.workspace, folders, expectHash });
  if (!r.ok) { fs.promises.rm(before.tmp, { recursive: true, force: true }).catch(() => {}); return refuse(r.reason, r.message); }
  const found = await afterRun(before, folders, msg?.id);
  const files = [...found.created, ...found.changed, ...found.noCopy];
  const shown = files.map((f) => path.relative(conv.workspace, f).split(path.sep).join('/'));
  p.status = 'ran'; p.auto = auto;
  p.result = { exitCode: r.exitCode, timedOut: r.timedOut, ms: r.ms, output: r.output, files: shown, hash: r.hash, sandbox: r.sandbox || 'none',
    message: r.timedOut ? 'Stopped after two minutes.' : r.exitCode === 0 ? 'Ran successfully.' : `Ended with exit code ${r.exitCode}.` };
  p.decidedAt = Date.now(); p.decidedBy = auto ? null : by();
  proposals.save(p);
  audit(auto ? 'automatic' : 'run', { folderHash: r.hash, exitCode: r.exitCode, ms: r.ms, timedOut: r.timedOut, files: shown, sandbox: r.sandbox || 'none' });
  const fresh = store.conversations.get(conversationId);
  if (fresh) {
    const m = msgOf(fresh, p.id);
    if (m && files.length) recordOnReply(m, found);
    addNote(fresh, p.id, proposals.outcomeNote(p));
  }
  return p;
}
const msgOf = (conv, id) => (conv?.messages || []).find((m) => m.role === 'assistant' && Array.isArray(m.approvals) && m.approvals.includes(id)) || null;

/** The follow-up turn after a run, so the AI carries on with the result (at most AUTO_LIMIT in a row). */
function continueChat(conversationId, ran) {
  const n = (autoChain.get(conversationId) || 0) + 1;
  if (n > AUTO_LIMIT) return false;
  autoChain.set(conversationId, n);
  const names = [...new Set(ran.map((p) => proposals.name(p)))].join(', ');
  // Required lazily: the chat engine loads this file.
  const { runTurn, running } = require('./chat');
  if (running.has(conversationId)) return false;
  runTurn({ conversationId, message: 'Continue with the task, using the result of the program above.' }, () => {}, { auto: { kind: 'script', text: `Lumen ran ${names} and is continuing.` } })
    .catch((e) => console.error(`Lumen couldn't continue the chat after a program ran: ${e.message}`));
  return true;
}
/** A turn the person started: automatic follow-ups count from zero again. */
function personTurn(conversationId) { autoChain.delete(conversationId); }

/** Run / Run and don't ask again / Don't run, after a person clicked. Returns { code, body }. */
async function decideScript(conversationId, id, decision, { hash = null, always = false } = {}) {
  const p = proposals.load(conversationId, id);
  if (!p) return { code: 404, body: { error: 'That request could not be found.' } };
  if (p.status !== 'pending') return { code: 409, body: { ...(await describe(p)), error: p.status === 'expired' ? 'This request has expired. Ask again.' : 'This request was already decided.' } };
  if (deciding.has(p.id)) return { code: 409, body: { error: 'This program is already running.' } };
  if (!store.conversations.get(conversationId)) return { code: 404, body: { error: 'That chat could not be found.' } };
  if (decision === 'reject') {
    p.status = 'not-run'; p.result = { message: 'Not run.' }; p.decidedAt = Date.now(); p.decidedBy = by();
    proposals.save(p);
    scripts.audit({ event: 'not-run', conversationId, skill: p.skill, script: p.script, args: p.args });
    const conv = store.conversations.get(conversationId);
    if (conv) addNote(conv, p.id, proposals.outcomeNote(p));
    return { code: 200, body: await describe(p) };
  }
  if (require('./chat').running.has(conversationId)) return { code: 409, body: { ...(await describe(p)), error: LIVE } };
  if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return { code: 400, body: { error: 'Reload the chat and look at the request again.' } };
  if (always && !offersAlways(p)) always = false;
  deciding.add(p.id);
  try {
    personTurn(conversationId);
    await replyChanges.serial(conversationId, () => runRequest(p, conversationId, { expectHash: hash }));
    if (p.status === 'ran' && always && p.result?.hash) allowances.add(allowKey(conversationId, p.skill, p.script, p.result.hash));
    const followUp = p.status === 'ran' ? continueChat(conversationId, [p]) : false;
    return { code: 200, body: { ...(await describe(p)), followUp } };
  } finally { deciding.delete(p.id); }
}

/** Stop allowing a program to run without asking in a chat (the "Ran automatically" card). */
function stopAllowing(conversationId, id) {
  const p = proposals.load(conversationId, id);
  if (!p) return { code: 404, body: { error: 'That request could not be found.' } };
  for (const k of [...allowances]) if (k.startsWith(`${conversationId}|${p.skill}|${p.script}|`)) allowances.delete(k);
  scripts.audit({ event: 'stopped-allowing', conversationId, skill: p.skill, script: p.script });
  return { code: 200, body: { ok: true } };
}

/**
 * After a reply ends (runTurn): the requests it made that a "don't ask again" covers run now, one after another, and
 * then one follow-up turn carries on. Requests not covered stay on their cards for the person.
 */
function afterTurn(conversationId, msgId) {
  const work = (inFlight.get(conversationId) || Promise.resolve()).then(() => runAllowed(conversationId, msgId));
  const done = work.catch(() => {}).finally(() => { if (inFlight.get(conversationId) === done) inFlight.delete(conversationId); });
  inFlight.set(conversationId, done);
  return work;
}
/** Resolves once the automatic runs after a reply (and the start of their follow-up turn) are done; for tests. */
const settled = (conversationId) => inFlight.get(conversationId) || Promise.resolve();
async function runAllowed(conversationId, msgId) {
  const conv = store.conversations.get(conversationId);
  const msg = conv?.messages.find((m) => m.id === msgId);
  const ids = (msg?.approvals || []).filter(proposals.isScriptId);
  if (!ids.length) return;
  const ran = [];
  for (const id of ids) {
    const p = proposals.load(conversationId, id);
    if (!p || p.status !== 'pending') continue;
    let checked; try { checked = await trust.check(p.skill); } catch { continue; }
    if (checked.state !== 'ok' || !allowances.has(allowKey(conversationId, p.skill, p.script, checked.hash))) continue;
    await replyChanges.serial(conversationId, () => runRequest(p, conversationId, { auto: true }));
    if (p.status === 'ran') ran.push(p);
  }
  if (ran.length) continueChat(conversationId, ran);
}

/** Every allowance ends when a skill changes (its fingerprint changes too) or is removed; for tests. */
function clearAllowances() { allowances.clear(); autoChain.clear(); }

module.exports = { decideScript, describe, afterTurn, settled, stopAllowing, personTurn, clearAllowances, AUTO_LIMIT };
