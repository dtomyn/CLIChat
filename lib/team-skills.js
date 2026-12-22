// Team skills (plan 32, design 32-team-skills): the team library's <library>/skills/<name>/ folders, checked like an
// upload and copied into <LUMEN_DATA>/team-skills/team-<name>/, where lib/user-skills.js loads them (loadTeam). Chats
// only ever use the copies, so a library that is offline or half-synced never reaches a chat.
//
//   sync(root, { look, folder, current })   one read of <root>/skills/ during the team library's background read
//   clear()                                 removes every copy: they belong to the library that was in Settings
//   stateFolder()                           the library the copies came from ('' when none)
//   count()                                 how many copies there are
//   shareSkill(id, { replace, refresh })    Share with my team: writes a skill of yours into <library>/skills/<name>/
//
// A folder is copied only once it is settled: it matches its .shared.json (written last by Share with my team), or it
// was exactly the same (file list, sizes and SHA-256 hashes) on two reads in a row and for at least LIMITS.settleMs. A
// copy is removed only when two good reads in a row don't find it (or find it failing the checks); a missing skills/
// folder is "not read". What the last reads saw is kept in <teamDir>/.state.json, so it survives a restart:
//   { folder, seen: { <name>: { sig, reads, since, copied, bytes } }, gone: { <name>: reads } }
// `sig` is the sorted "rel:size:sha256" list; `since` when that sig was first seen; `copied` the sig of the copy on disk.
//
// Every look at the library goes through `look` (team-library.js: its time limit, and nothing new on a folder whose
// earlier look is still out). The skills have their own time budget: a skill that runs out of time keeps its old copy
// and is tried again at the next read, and the rest of the library is still read.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const userSkills = require('./user-skills');
const { inside, samePath } = require('./server/workspace');

const KB = 1024, MB = 1024 * KB;
// Mutable only so tests can try the limits quickly.
// settleMs: how long a folder without a matching .shared.json must stay the same (as well as across two reads) before
// it is copied; reads come on Refresh, after shares and on Settings changes, so two can be seconds apart.
const LIMITS = { skills: 100, total: 200 * MB, copyMs: 30000, budgetMs: 60000, settleMs: 2 * 60 * 1000 };
const NAME = /^[a-z0-9-]{1,60}$/;
const SHARED_BYTES = 256 * KB;
const DEPTH = 6;

const size = (n) => (n >= MB ? `${Math.round(n / MB)} MB` : `${Math.max(1, Math.round(n / KB))} KB`);
const REASONS = {
  name: "has a name Lumen can't use (lower-case letters, numbers and dashes only)",
  outside: 'leads outside the team library',
  unreadable: "couldn't be opened",
  noSkillMd: "has no SKILL.md, so it isn't a skill",
  deep: 'has folders nested too deeply',
  link: (rel) => `holds a link (${rel}), so nothing of it was copied`,
  fileName: (rel) => `holds a file name Lumen can't use (${rel})`,
  skillMd: () => `has a SKILL.md larger than ${size(userSkills.LIMITS.skillMd)}`,
  files: () => `has more than ${userSkills.LIMITS.files} files`,
  large: () => `is larger than ${size(userSkills.LIMITS.unpacked)}`,
  count: () => `would make more than ${LIMITS.skills} team skills`,
  total: () => `would make the team skills more than ${size(LIMITS.total)} in all`,
};
const NOTES = {
  arriving: (name, kept) => `${name} is still being copied into the folder${kept ? ', so the earlier version is used for now' : ''}.`,
  changed: (name) => `${name} was changed in the folder since it was shared.`,
  slow: (name) => `${name} took too long to read from the team library. Lumen tries again at the next read.`,
};
const timeout = () => Object.assign(new Error('The team library took too long to answer.'), { code: 'ETIMEDOUT' });
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const problem = (why) => Object.assign(new Error(why), { code: 'ESKIP', why });

// ---------- what the last reads saw ----------

const stateFile = (data) => path.join(userSkills.teamDir(data), '.state.json');
function loadState(data) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(data), 'utf8'));
    return { folder: typeof s?.folder === 'string' ? s.folder : '', seen: isObject(s?.seen) ? s.seen : {}, gone: isObject(s?.gone) ? s.gone : {} };
  } catch { return { folder: '', seen: {}, gone: {} }; }
}
const saveState = (state, data) => require('./store').writeText(stateFile(data), JSON.stringify(state, null, 2));
/** The library the copies came from ('' when there are none). */
const stateFolder = (data) => loadState(data).folder;

/** The copies' folders on disk (team-<name>, never a link). */
function copies(data) {
  try { return fs.readdirSync(userSkills.teamDir(data), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && userSkills.TEAM_ID_RE.test(e.name)).map((e) => e.name); } catch { return []; }
}
const count = (data) => copies(data).length;

/** Removes every copy, .state.json and the confirmed file types: they belong to the library that was in Settings. */
function clear(data) {
  const dir = userSkills.teamDir(data);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) { try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch { /* in use: removed next time */ } }
  userSkills.clearCache();
}

// ---------- one skill folder in the library ----------

/**
 * The files of one skill folder in the library, checked as readUpload checks a zip: dot files left out, no links, file
 * names Lumen allows, SKILL.md at the top and within the size and count limits. Each file is read once for its hash.
 * Returns { files: [{ rel, full, size, hash }], shared } (shared: the parsed .shared.json or null); throws a `problem`
 * when the folder fails a check.
 */
async function scan(folder, look) {
  const files = [];
  let sharedAt = null;
  const walk = async (sub, depth) => {
    const entries = await look(() => fs.promises.readdir(path.join(folder, ...sub.split('/').filter(Boolean)), { withFileTypes: true }));
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isSymbolicLink()) throw problem(REASONS.link(rel));
      if (e.name.startsWith('.')) { if (rel === '.shared.json' && e.isFile()) sharedAt = path.join(folder, rel); continue; }
      if (e.isDirectory()) { if (depth >= DEPTH) throw problem(REASONS.deep); await walk(rel, depth + 1); continue; }
      if (!e.isFile()) continue;
      try { userSkills.cleanRel(rel); } catch { throw problem(REASONS.fileName(rel)); }
      files.push({ rel, full: path.join(folder, ...rel.split('/')) });
      if (files.length > userSkills.LIMITS.files + 1) throw problem(REASONS.files());
    }
  };
  await walk('', 0);
  if (!files.some((f) => f.rel === 'SKILL.md')) throw problem(REASONS.noSkillMd);
  if (files.length > userSkills.LIMITS.files + 1) throw problem(REASONS.files());
  let bytes = 0;
  for (const f of files) {
    const st = await look(() => fs.promises.lstat(f.full));
    if (st.isSymbolicLink()) throw problem(REASONS.link(f.rel));
    f.size = st.size; bytes += st.size;
    if (f.rel === 'SKILL.md' && st.size > userSkills.LIMITS.skillMd) throw problem(REASONS.skillMd());
    if (bytes > userSkills.LIMITS.unpacked) throw problem(REASONS.large());
  }
  for (const f of files) {
    const buf = await look(() => fs.promises.readFile(f.full));
    f.size = buf.length; f.hash = sha(buf);
  }
  if (files.reduce((n, f) => n + f.size, 0) > userSkills.LIMITS.unpacked) throw problem(REASONS.large());
  let shared = null;
  if (sharedAt) {
    try {
      const st = await look(() => fs.promises.lstat(sharedAt));
      if (st.isFile() && st.size <= SHARED_BYTES) shared = JSON.parse((await look(() => fs.promises.readFile(sharedAt, 'utf8'))).replace(/^\uFEFF/, ''));
    } catch (e) { if (e.code === 'ETIMEDOUT') throw e; shared = null; }
    if (!isObject(shared)) shared = null;
  }
  return { files, shared };
}

// True when every file .shared.json lists is there with that hash, and nothing else is (dot files aside).
function matches(shared, files) {
  const listed = isObject(shared?.files) ? shared.files : null;
  if (!listed || Object.keys(listed).length !== files.length) return false;
  return files.every((f) => typeof listed[f.rel] === 'string' && listed[f.rel].toLowerCase() === f.hash);
}
const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
function originOf(shared) {
  const at = typeof shared?.sharedAt === 'string' || typeof shared?.sharedAt === 'number' ? new Date(shared.sharedAt) : null;
  return { origin: 'team', sharedBy: oneLine(shared?.sharedBy, 80), sharedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : '' };
}

/**
 * A complete new copy written beside the old one, then swapped in: <teamDir>/.incoming-<uuid>/team-<name>/, the old copy
 * moved to .old-<uuid> and deleted. Each file is checked against the hash it was read with (OneDrive may change it in
 * between). Anything unfinished leaves the old copy in place.
 */
async function copyIn(name, folder, files, shared, look, dir) {
  const id = `team-${name}`;
  const incoming = path.join(dir, `.incoming-${crypto.randomUUID()}`);
  const target = path.join(incoming, id);
  try {
    for (const f of files) {
      const to = path.join(target, ...f.rel.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      await look(() => fs.promises.copyFile(f.full, to), { at: folder, ms: LIMITS.copyMs });
      const got = fs.readFileSync(to);
      if (got.length !== f.size || sha(got) !== f.hash) throw Object.assign(new Error('changed while copying'), { code: 'ECHANGED' });
    }
    fs.writeFileSync(path.join(target, '.origin.json'), JSON.stringify(originOf(shared), null, 2));
    const final = path.join(dir, id), old = path.join(dir, `.old-${crypto.randomUUID()}`);
    const had = fs.existsSync(final);
    if (had) fs.renameSync(final, old);
    try { fs.renameSync(target, final); } catch (e) { if (had) fs.renameSync(old, final); throw e; }
    if (had) fs.rmSync(old, { recursive: true, force: true });
  } finally {
    try { fs.rmSync(incoming, { recursive: true, force: true }); } catch { /* a copy still out: removed next time */ }
  }
}

// ---------- one read of <library>/skills/ ----------

/**
 * Reads <root>/skills/ (root: the library's real path) into the copies. `look(start, { at, ms })`: team-library's
 * limited look (`at`: the folder whose look must not be left hanging, default the library). `folder`: the library as
 * Settings names it. `current()`: false once Settings names another library (nothing more is written then).
 * Never throws. A missing or unreadable skills/ folder gives { ok: false } and leaves the copies as they are.
 */
async function sync(root, { look, folder = '', current = () => true, data } = {}) {
  const dir = userSkills.teamDir(data);
  const out = { ok: false, count: 0, skipped: [], notes: [] };
  try {
    if (!current()) return out;
    let state = loadState(data);
    if (state.folder && folder && !samePath(state.folder, folder)) { clear(data); state = { folder: '', seen: {}, gone: {} }; }
    out.count = count(data);
    const skillsDir = path.join(root, 'skills');
    let entries;
    try {
      const real = await look(() => fs.promises.realpath(skillsDir));
      if (!inside(real, root)) { out.skipped.push({ file: 'skills', why: REASONS.outside }); return out; }
      entries = await look(() => fs.promises.readdir(real, { withFileTypes: true }));
    } catch { return out; } // not there (OneDrive may not have made it yet), or not answering: not read
    fs.mkdirSync(dir, { recursive: true });
    for (const n of fs.readdirSync(dir)) if (/^\.(incoming|old)-/.test(n)) { try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch { /* still in use */ } }

    const deadline = Date.now() + LIMITS.budgetMs;
    const lookIn = (start, opts) => { if (Date.now() >= deadline) throw timeout(); return look(start, opts); };
    const onDisk = new Set(copies(data));
    const present = new Set(), seen = {};
    let accepted = 0, total = 0;
    for (const e of entries.filter((x) => !x.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = e.name;
      if (!e.isDirectory() && !e.isSymbolicLink()) continue; // files beside the skill folders are left alone
      const skip = (why) => { out.skipped.push({ file: `skills/${name}`, why }); present.delete(name); };
      if (!NAME.test(name) || userSkills.DEVICE.test(name)) { skip(REASONS.name); continue; }
      if (e.isSymbolicLink()) { skip(REASONS.outside); continue; }
      if (accepted >= LIMITS.skills) { skip(REASONS.count()); continue; }
      present.add(name);
      const prev = isObject(state.seen[name]) ? state.seen[name] : null;
      const copied = prev && typeof prev.copied === 'string' && onDisk.has(`team-${name}`) ? prev.copied : '';
      const keepOld = () => { if (copied) { accepted++; total += Number(prev.bytes) || 0; } };
      const at = path.join(skillsDir, name);
      const look1 = (start, opts) => lookIn(start, { at, ...opts });
      try {
        const real = await look1(() => fs.promises.realpath(at));
        if (!inside(real, root)) { skip(REASONS.outside); continue; }
        const { files, shared } = await scan(at, look1);
        const sig = files.map((f) => `${f.rel}:${f.size}:${f.hash}`).sort().join('\n');
        const bytes = files.reduce((n, f) => n + f.size, 0);
        const fits = shared && matches(shared, files);
        const same = !!prev && prev.sig === sig;
        const reads = same ? Math.min(2, (Number(prev.reads) || 0) + 1) : 1;
        // When this exact folder was first seen (an older .state.json has no time: first seen now).
        const now = Date.now();
        const since = same && Number(prev.since) > 0 && Number(prev.since) <= now ? Number(prev.since) : now;
        const settled = fits || copied === sig || (reads >= 2 && now - since >= LIMITS.settleMs);
        if (!settled) {
          seen[name] = { sig, reads, since, copied, bytes: copied ? Number(prev.bytes) || 0 : 0 };
          out.notes.push({ name, note: NOTES.arriving(name, !!copied) });
          keepOld();
          continue;
        }
        if (accepted + 1 > LIMITS.skills) { skip(REASONS.count()); continue; }
        if (total + bytes > LIMITS.total) { skip(REASONS.total()); continue; }
        if (copied !== sig) {
          if (!current()) return out;
          await copyIn(name, at, files, shared, look1, dir);
          // Settings named another library (or none) while it was copying: this copy belongs to the old one.
          if (!current()) { try { fs.rmSync(path.join(dir, `team-${name}`), { recursive: true, force: true }); } catch { /* in use */ } userSkills.clearCache(); return out; }
        }
        seen[name] = { sig, reads, since, copied: sig, bytes };
        accepted++; total += bytes;
        if (shared && !fits) out.notes.push({ name, note: NOTES.changed(name) });
      } catch (err) {
        if (err.code === 'ESKIP') { skip(err.why); continue; }
        if (prev) seen[name] = prev;
        if (err.code === 'ECHANGED') { seen[name] = { ...(prev || {}), sig: '', reads: 0, copied, bytes: copied ? Number(prev.bytes) || 0 : 0 }; out.notes.push({ name, note: NOTES.arriving(name, !!copied) }); }
        else if (err.code === 'ETIMEDOUT') out.notes.push({ name, note: NOTES.slow(name) });
        else out.skipped.push({ file: `skills/${name}`, why: REASONS.unreadable }); // kept: may be a passing lock
        keepOld();
      }
    }

    if (!current()) return out;
    // Removed only when two good reads in a row don't have it.
    const gone = {};
    for (const id of onDisk) {
      const name = id.slice('team-'.length);
      if (present.has(name)) continue;
      const times = (Number(state.gone[name]) || 0) + 1;
      if (times >= 2) {
        let removed = false;
        try { fs.rmSync(path.join(dir, id), { recursive: true, force: true }); removed = true; } catch { gone[name] = times; }
        // Its file-type tick goes too: a later skill of that name (perhaps someone else's) starts unticked.
        if (removed) { try { userSkills.forgetTeamFileTypes(id, data); } catch { /* could not be written: the tick stays until the next change to the ticks */ } }
      } else gone[name] = times;
    }
    saveState({ folder: folder ? path.resolve(folder) : state.folder, seen, gone }, data);
    userSkills.clearCache();
    return { ...out, ok: true, count: count(data) };
  } catch {
    userSkills.clearCache();
    return { ...out, ok: false, count: count(data) };
  }
}

// ---------- Share with my team ----------

/**
 * Writes one skill of yours into <library>/skills/<id without my->/: SKILL.md and its files (never .origin.json or other
 * dot files), then .shared.json last ({ sharedBy, sharedAt, files: { rel: sha256 } }), so the next read accepts it at
 * once. Everything is written to .sharing-<uuid>/ first and renamed into place. When the folder is there already and
 * `replace` isn't set, nothing is written: it already holds exactly these files ({ ok, unchanged: true }), or
 * { status: 409, exists: { name, sharedBy, sharedAt, mine } }. With `replace` the old folder is renamed to
 * .replaced-<uuid>, the new one renamed in, and the old one deleted (best effort). With `refresh` (the default) the
 * answer waits for the library to be read again; sharing an agent reads it once after all its skills instead.
 * Returns { ok, folder, file } or { status, error }.
 */
async function shareSkill(id, { replace = false, refresh = true } = {}) {
  const teamLibrary = require('./team-library'); // loaded here: team-library.js loads this file
  const folder = teamLibrary.currentFolder();
  if (!folder) return { status: 400, error: 'Choose a team library folder in Settings first.' };
  if (typeof id !== 'string' || !userSkills.ID_RE.test(id)) return { status: 400, error: 'Choose a skill of yours to share. Built-in skills are in everyone\'s Lumen already, and team skills are already in the library.' };
  const name = id.slice('my-'.length);
  if (!NAME.test(name) || userSkills.DEVICE.test(name)) return { status: 400, error: "That skill's name can't be used as a folder name." };
  const source = userSkills.folderFor(id);
  let mdSize;
  try { const st = fs.lstatSync(path.join(source, 'SKILL.md')); if (!st.isFile()) throw new Error('not a file'); mdSize = st.size; } catch { return { status: 404, error: 'Not found' }; }

  const { files: rels, refused } = userSkills.filesOf(source);
  if (refused.length) return { status: 400, error: `This skill holds links, which can't be shared: ${refused.slice(0, 5).join(', ')}${refused.length > 5 ? ` and ${refused.length - 5} more` : ''}. Remove them and try again.` };
  if (mdSize > userSkills.LIMITS.skillMd) return { status: 400, error: `This skill's SKILL.md is larger than ${size(userSkills.LIMITS.skillMd)}, so it can't be shared.` };
  if (rels.length > userSkills.LIMITS.files) return { status: 400, error: `This skill has more than ${userSkills.LIMITS.files} files, so it can't be shared.` };
  const files = [{ rel: 'SKILL.md' }, ...rels.map((rel) => ({ rel }))];
  let bytes = 0;
  try {
    for (const f of files) {
      try { userSkills.cleanRel(f.rel); } catch { return { status: 400, error: `This skill holds a file name Lumen can't share (${f.rel}).` }; }
      f.buf = fs.readFileSync(path.join(source, ...f.rel.split('/')));
      f.hash = sha(f.buf);
      bytes += f.buf.length;
    }
  } catch { return { status: 400, error: "Some of this skill's files couldn't be read, so nothing was shared." }; }
  if (bytes > userSkills.LIMITS.unpacked) return { status: 400, error: `This skill is larger than ${size(userSkills.LIMITS.unpacked)}, so it can't be shared.` };

  const s = require('./store').settings.get();
  const sharedBy = String(s.userName || os.userInfo().username || '').slice(0, 80);
  const shared = JSON.stringify({
    sharedBy, sharedAt: new Date().toISOString(),
    files: Object.fromEntries(files.map((f) => [f.rel, f.hash])),
  }, null, 2);
  const unreachable = { status: 503, error: "The team library can't be reached right now, so nothing was shared. Try again when the folder is available." };
  if (teamLibrary.stuck(folder)) return unreachable; // an earlier look is still out: start nothing new
  const lim = (start, ms) => { if (teamLibrary.stuck(folder)) throw timeout(); return teamLibrary.limit(start(), folder, ms); };
  const tmpName = `.sharing-${crypto.randomUUID()}`;
  let skillsRoot = null;
  try {
    const root = await lim(() => fs.promises.realpath(folder));
    const dir = path.join(root, 'skills');
    await lim(() => fs.promises.mkdir(dir, { recursive: true }));
    skillsRoot = await lim(() => fs.promises.realpath(dir));
    if (!inside(skillsRoot, root)) return { status: 400, error: 'The skills folder in the team library leads somewhere else, so nothing was shared.' };
    const target = path.join(skillsRoot, name);
    let there = null;
    try { there = await lim(() => fs.promises.lstat(target)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (there && !there.isDirectory()) return { status: 400, error: `There is something other than a skill folder at skills/${name} in the team library, so nothing was shared.` };
    if (there && !replace) {
      // The library holds exactly these files already (most often this person's own earlier share): nothing to write
      // or ask; the skill counts as shared. Its own files are compared, not only what its .shared.json says.
      let held = null;
      try { held = (await scan(target, (start) => lim(start, LIMITS.copyMs))).files; } catch (e) { if (e.code === 'ETIMEDOUT') throw e; }
      if (held && matches({ files: Object.fromEntries(files.map((f) => [f.rel, f.hash])) }, held)) return { ok: true, unchanged: true, folder: `skills/${name}`, file: `skills/${name}` };
      let old = {}, title = '';
      try {
        const text = await lim(() => fs.promises.readFile(path.join(target, '.shared.json'), 'utf8'), LIMITS.copyMs);
        if (text.length <= SHARED_BYTES) old = JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch (e) { if (e.code === 'ETIMEDOUT') throw e; }
      try { title = userSkills.splitSkillMd(await lim(() => fs.promises.readFile(path.join(target, 'SKILL.md'), 'utf8'))).meta.title || ''; } catch (e) { if (e.code === 'ETIMEDOUT') throw e; }
      const at = isObject(old) && (typeof old.sharedAt === 'string' || typeof old.sharedAt === 'number') ? new Date(old.sharedAt) : null;
      const by = oneLine(isObject(old) ? old.sharedBy : '', 80);
      // `mine`: shared earlier under this person's name, so the page offers Replace already ticked.
      return { status: 409, exists: { name: oneLine(title, 200), sharedBy: by, sharedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null, mine: !!by && by.toLowerCase() === oneLine(sharedBy, 80).toLowerCase() } };
    }
    const tmp = path.join(skillsRoot, tmpName);
    await lim(() => fs.promises.mkdir(tmp));
    for (const f of files) {
      const to = path.join(tmp, ...f.rel.split('/'));
      await lim(() => fs.promises.mkdir(path.dirname(to), { recursive: true }));
      await lim(() => fs.promises.writeFile(to, f.buf), LIMITS.copyMs);
    }
    await lim(() => fs.promises.writeFile(path.join(tmp, '.shared.json'), shared)); // last
    if (!there) await lim(() => fs.promises.rename(tmp, target));
    else {
      const old = path.join(skillsRoot, `.replaced-${crypto.randomUUID()}`);
      await lim(() => fs.promises.rename(target, old));
      try { await lim(() => fs.promises.rename(tmp, target)); } catch (e) {
        // Out of time: the rename may still finish later, so putting the old folder back could clash with it. Leave both.
        if (e.code === 'ETIMEDOUT') return { status: 503, error: `The team library stopped answering while the skill was being replaced, so it may not have been shared. The earlier version may be in skills/${path.basename(old)} in the team library. Check the folder when it is available.` };
        try { await lim(() => fs.promises.rename(old, target)); } catch { return { status: 500, error: `Lumen couldn't write to the team library (${e.code || e.message}), and couldn't put the earlier version back. It is in skills/${path.basename(old)} in the team library.` }; }
        throw e;
      }
      await lim(() => fs.promises.rm(old, { recursive: true, force: true }), LIMITS.copyMs).catch(() => {}); // best effort: sync ignores it
    }
  } catch (e) {
    if (skillsRoot) await fs.promises.rm(path.join(skillsRoot, tmpName), { recursive: true, force: true }).catch(() => {});
    if (e.code === 'ETIMEDOUT' || e.code === 'ENOENT') return unreachable;
    return { status: 500, error: `Lumen couldn't write to the team library (${e.code || e.message}), so nothing was shared.` };
  }
  if (refresh) {
    // Answered once the library is read again (within that read's own time limits), so the page that reloads its
    // skills next lists the team copy. A read already under way may have started before this write: one more follows it.
    const reading = teamLibrary.status().reading;
    await teamLibrary.refresh().catch(() => {});
    if (reading) await teamLibrary.refresh().catch(() => {});
  }
  return { ok: true, folder: `skills/${name}`, file: `skills/${name}` };
}

module.exports = { LIMITS, clear, count, shareSkill, stateFolder, sync };
