// The person's own skills (plan 32, intent 101): folders under <LUMEN_DATA>/skills/my-<slug>/, each with a SKILL.md
// and optional references/, templates/ and scripts/ folders. lib/skills.js lists them after the built-in ones.
//
// A user skill can't ask for just any tool: its `tools:` line names tools Lumen's built-in skills already use, on the
// office, lumen or ado servers (never m365). A tool counts as a write tool when a built-in skill lists it under
// writeTools for that server; file access still decides whether write tools are given at all. Unknown names are
// dropped and reported. Reference files are read through the lumen server's read_skill_file, never by path, and a
// template is copied into the project folder by the office server's use_skill_template (edit access only).
//
// Nothing here runs a skill's scripts (Release 2). This file never loads the store at the top: lib/skills.js and the
// lumen tool server load it, and neither may touch the data folder's JSON files.

const fs = require('fs');
const path = require('path');
const { parseHosts } = require('./skill-sandbox');
const crypto = require('crypto');

const ID_RE = /^my-[a-z0-9-]{1,60}$/;
const TEAM_ID_RE = /^team-[a-z0-9-]{1,60}$/;
const ANY_ID_RE = /^(my|team)-[a-z0-9-]{1,60}$/;
const SERVERS = ['office', 'lumen', 'ado'];
const KB = 1024, MB = 1024 * KB;
// Mutable only so tests can try the limits without huge files.
const LIMITS = { skillMd: 64 * KB, zip: 20 * MB, unpacked: 20 * MB, files: 200, budget: 100 * KB, readChars: 60000 };
const ORIGINS = ['written', 'uploaded', 'team', 'copied'];
const PROVENANCE = {
  written: '(Skill written by the person using this computer.)',
  uploaded: '(Skill uploaded from a file.)',
  team: '(Skill from the team library.)',
  copied: '(Skill started from one of Lumen\'s built-in skills and changed by the person using this computer.)',
  'copied-team': '(Skill started from the team library and changed by the person using this computer.)',
};
// Names Windows keeps for devices (CON, NUL, COM1 …), with or without an extension.
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const TEXT_EXT = ['.md', '.markdown', '.txt', '.csv', '.json', '.yaml', '.yml', '.xml', '.html', '.htm', '.ps1', '.js', '.py', '.sql'];

const dataDir = () => path.resolve(process.env.LUMEN_DATA || path.join(__dirname, '..', 'data'));
const skillsDir = (data = dataDir()) => path.join(data, 'skills');
const teamDir = (data = dataDir()) => path.join(data, 'team-skills');
/** The folder of a skill id (my-… or team-…), without checking the disk. */
function folderFor(id, data = dataDir()) {
  const s = String(id || '');
  if (ID_RE.test(s)) return path.join(skillsDir(data), s);
  if (TEAM_ID_RE.test(s)) return path.join(teamDir(data), s);
  return null;
}
/** True for skills read from a folder on disk: the person's own and the team library's copies. */
const isFolderSkill = (s) => s?.source === 'user' || s?.source === 'team';
const friendly = (msg, status = 400) => Object.assign(new Error(msg), { friendly: true, httpStatus: status });
const inside = (child, parent) => { const rel = path.relative(parent, child); return !!rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
const kb = (n) => `${Math.max(1, Math.round(n / KB))} KB`;

/** Front matter (one `key: value` per line) and body of a SKILL.md text. */
function splitSkillMd(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  const meta = {};
  if (m) for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return { meta, body: (m ? m[2] : text).trim() };
}
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
/** A SKILL.md `extensions:` value as file types: lower case, with the dot, odd ones left out. */
const extensionsOf = (s) => list(s).map((e) => e.toLowerCase()).map((e) => (e.startsWith('.') ? e : `.${e}`)).filter((e) => /^\.[a-z0-9]{1,10}$/.test(e));

/**
 * The tools a user skill asks for, against the built-in catalogue (Map server → Map tool → write). "server:tool" or a
 * bare name (looked up on office, then lumen, then ado). Returns { grants: [{ server, tool, write }], dropped: [names] }.
 * read_skill_file and use_skill_template are granted by Lumen itself, so naming them is neither kept nor dropped.
 */
function resolveTools(names, catalogue) {
  const grants = [], dropped = [];
  for (const raw of names) {
    const name = String(raw).trim();
    if (!name) continue;
    const i = name.indexOf(':');
    const server = i > 0 ? name.slice(0, i).trim() : null, tool = (i > 0 ? name.slice(i + 1) : name).trim();
    if (tool === 'read_skill_file' || tool === 'use_skill_template') continue;
    const where = server ? [server] : SERVERS;
    const found = where.find((s) => SERVERS.includes(s) && catalogue.get(s)?.has(tool));
    if (!found) { dropped.push(name); continue; }
    if (!grants.some((g) => g.server === found && g.tool === tool)) grants.push({ server: found, tool, write: !!catalogue.get(found).get(tool) });
  }
  return { grants, dropped };
}

/**
 * Every file in a skill folder except SKILL.md and dot files, as forward-slash paths, sorted. A link or junction (to a
 * file or a folder) is left out and named in `refused`, as is anything whose real path is outside the folder.
 */
function filesOf(folder) {
  const out = [], refused = [];
  let real;
  try { real = fs.realpathSync(folder); } catch { return { files: out, refused }; }
  const walk = (sub, depth) => {
    if (depth > 6 || out.length > LIMITS.files * 2) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(folder, sub), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      const full = path.join(folder, ...rel.split('/'));
      if (e.isSymbolicLink()) { refused.push(rel); continue; }
      let actual;
      try { actual = fs.realpathSync(full); } catch { continue; }
      if (!inside(actual, real)) { refused.push(rel); continue; }
      if (e.isDirectory()) walk(rel, depth + 1);
      else if (e.isFile() && rel !== 'SKILL.md') out.push(rel);
    }
  };
  walk('', 0);
  return { files: out.sort((a, b) => a.localeCompare(b)), refused };
}
const sortFiles = (files) => ({
  templates: files.filter((f) => f.startsWith('templates/')),
  scripts: files.filter((f) => f.startsWith('scripts/')),
  references: files.filter((f) => !f.startsWith('templates/') && !f.startsWith('scripts/')),
});

function originOf(folder) {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(folder, '.origin.json'), 'utf8'));
    const str = (v) => (typeof v === 'string' ? v : '');
    return {
      origin: ORIGINS.includes(o?.origin) ? o.origin : 'written', at: Number.isFinite(o?.at) ? o.at : null,
      from: o?.from === 'team' ? 'team' : 'builtin', sharedBy: str(o?.sharedBy), sharedAt: str(o?.sharedAt),
    };
  } catch { return { origin: 'written', at: null, from: 'builtin', sharedBy: '', sharedAt: '' }; }
}

/** One user skill from its folder, or null when there is none to load. `catalogue`: see resolveTools. */
function parseUser(id, folder, catalogue) {
  const file = path.join(folder, 'SKILL.md');
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const { meta, body } = splitSkillMd(raw);
  const { grants, dropped } = resolveTools(list(meta.tools), catalogue);
  const { files, refused } = filesOf(folder);
  const sorted = sortFiles(files);
  // Lumen grants these itself: reading the skill's own files, and copying a template (a write tool, edit access only).
  grants.push({ server: 'lumen', tool: 'read_skill_file', write: false });
  if (sorted.templates.length) grants.push({ server: 'office', tool: 'use_skill_template', write: true });
  const extensions = extensionsOf(meta.extensions);
  const autoExtensions = /^confirmed$/i.test(meta.autoExtensions || '');
  // Hosts its programs may reach in the sandbox (plan 32, Release 3); SKILL.md is fingerprinted, so they are too.
  const net = parseHosts(meta.network);
  const { origin, at, from, sharedBy, sharedAt } = originOf(folder);
  const title = meta.title || meta.name || id.replace(/^(my|team)-/, '').replace(/-/g, ' ');
  return {
    id, title, emoji: meta.emoji || '🧩', description: meta.description || '', source: 'user', origin, originAt: at, from, sharedBy, sharedAt,
    // `server` only for code that still reads it: the first server other than lumen this skill uses, else lumen.
    server: (grants.find((g) => g.server !== 'lumen') || grants[0]).server,
    grants, dropped, refused,
    tools: grants.filter((g) => g.tool !== 'read_skill_file' && g.tool !== 'use_skill_template').map((g) => `${g.server}:${g.tool}`),
    extensions: autoExtensions ? extensions : [], fileTypes: extensions, autoExtensions, network: net.hosts, networkDropped: net.dropped,
    readTools: grants.filter((g) => !g.write).map((g) => g.tool), writeTools: grants.filter((g) => g.write).map((g) => g.tool),
    body, raw, file, bytes: Buffer.byteLength(body, 'utf8'), folder,
    references: sorted.references.map((rel) => ({ rel, file: path.join(folder, ...rel.split('/')) })),
    templates: sorted.templates, scripts: sorted.scripts,
  };
}

// Parsed skills, per folder, while SKILL.md and the folders it lists from are unchanged (an edit in Explorer shows up).
const cache = new Map();
const statKey = (p) => { try { const s = fs.statSync(p); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } };
const keyOf = (folder) => ['SKILL.md', '.origin.json', '.', 'references', 'templates', 'scripts'].map((n) => statKey(path.join(folder, n))).join('|');
function clearCache() { cache.clear(); }

/** The user skills in the data folder, sorted by id. A folder that is a link or junction is never read. */
function loadAll(catalogue, data = dataDir()) { return loadFrom(skillsDir(data), ID_RE, catalogue); }

function loadFrom(dir, idRe, catalogue) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries.filter((d) => d.isDirectory() && !d.isSymbolicLink() && idRe.test(d.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = path.join(dir, e.name);
    const key = `${keyOf(folder)}|${catalogue.stamp || ''}`;
    const hit = cache.get(folder);
    if (hit && hit.key === key) { if (hit.skill) out.push(hit.skill); continue; }
    const skill = parseUser(e.name, folder, catalogue);
    cache.set(folder, { key, skill });
    if (skill) out.push(skill);
  }
  return out;
}

/**
 * The team library's skills, from the checked local copies in <data>/team-skills/team-*. Like loadAll, with source
 * 'team'. Their file types join chats only once this person has confirmed exactly those (<teamDir>/.file-types.json).
 */
function loadTeam(catalogue, data = dataDir()) {
  const confirmed = teamFileTypes(data);
  return loadFrom(teamDir(data), TEAM_ID_RE, catalogue).map((s) => {
    const on = teamTypesConfirmed(confirmed[s.id], s.fileTypes);
    return { ...s, source: 'team', origin: 'team', extensions: on ? s.fileTypes : [], autoExtensions: on };
  });
}

// This person's file-type ticks for team skills: { "team-x": [".xlsx", …] }, the file types they saw when they ticked.
const teamTypesFile = (data) => path.join(teamDir(data), '.file-types.json');
function teamFileTypes(data = dataDir()) {
  try { const all = JSON.parse(fs.readFileSync(teamTypesFile(data), 'utf8')); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; } catch { return {}; }
}
/**
 * True when a tick (`entry`, from teamFileTypes) covers a team skill's file types exactly. A type the team added since,
 * or an older yes-only tick (`true`), is not confirmed: the person ticks again.
 */
function teamTypesConfirmed(entry, fileTypes) {
  if (!Array.isArray(entry) || !fileTypes?.length) return false;
  const a = [...new Set(entry.map(String))].sort(), b = [...new Set(fileTypes)].sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
/** Ticks (`types`: the file types shown) or unticks (null) a team skill's file types for this person. */
function setTeamFileTypes(id, types, data = dataDir()) {
  const all = teamFileTypes(data);
  if (Array.isArray(types) && types.length) all[id] = [...types]; else delete all[id];
  writeText(teamTypesFile(data), JSON.stringify(all, null, 2));
  clearCache();
}
/** Drops a team skill's tick (its copy left this computer), so a later skill of that name starts unticked. */
function forgetTeamFileTypes(id, data = dataDir()) {
  if (Object.prototype.hasOwnProperty.call(teamFileTypes(data), id)) setTeamFileTypes(id, null, data);
}

/** The line put before a user skill's text in the prompt, and the list of its files. */
function promptPart(s) {
  const parts = [PROVENANCE[s.origin === 'copied' && s.from === 'team' ? 'copied-team' : s.origin] || PROVENANCE.written, s.body];
  const refs = (s.references || []).map((r) => r.rel);
  const files = [];
  if (refs.length) files.push(`Reference files: ${refs.join(', ')}.`);
  if ((s.templates || []).length) files.push(`Templates: ${s.templates.join(', ')}. To fill one in, copy it into the project folder with use_skill_template (skill "${s.id}"; needs "Create & edit files"), then edit the copy with the document tools.`);
  // Programs (plan 32, Release 2): the AI only asks; the person approves each run in the chat.
  if ((s.scripts || []).length) files.push(`Programs: ${s.scripts.join(', ')}. To run one, ask with run_skill_script (skill "${s.id}"); the person approves each run in the chat, and you get the result on your next turn. Read a program with read_skill_file first to know what it does. If you don't have run_skill_script in this chat, don't try to run it another way: tell the person what it would do, and that it can run in a chat set to "Create & edit files" once they allow this skill to run programs (Agents › Your skills).`);
  if (files.length) parts.push(`This skill's files (open one with read_skill_file, skill "${s.id}", when the steps above point to it):\n${files.map((f) => `- ${f}`).join('\n')}`);
  return parts.filter(Boolean).join('\n\n');
}

/**
 * The size check for one turn: the user skills' instructions together must fit LIMITS.budget bytes (UTF-8). Built-in
 * skills and reference files are not counted. Returns null, or a message naming the skills to turn off, largest first.
 */
function budgetProblem(skills) {
  const mine = (skills || []).filter((s) => isFolderSkill(s));
  const total = mine.reduce((n, s) => n + (s.bytes || 0), 0);
  if (total <= LIMITS.budget) return null;
  const names = mine.slice().sort((a, b) => (b.bytes || 0) - (a.bytes || 0)).map((s) => `${s.title} (${kb(s.bytes || 0)})`);
  return `This chat's skills are too long together (${kb(total)} of ${kb(LIMITS.budget)}). Turn off one of: ${names.join(', ')}.`;
}

// ---------- reading a skill's file (lumen server: read_skill_file) ----------

// The skill folder and the file in it, both checked on disk: the file must be in the folder once links are followed.
function skillFilePath(skill, file, data = dataDir()) {
  const id = String(skill || '').trim();
  if (!ANY_ID_RE.test(id)) throw friendly(`There is no skill of yours or your team's called "${id}". Their ids start with "my-" or "team-".`);
  const root = folderFor(id, data);
  let realRoot;
  try { realRoot = fs.realpathSync(root); if (fs.lstatSync(root).isSymbolicLink()) throw new Error('link'); } catch { throw friendly(`There is no ${TEAM_ID_RE.test(id) ? 'team skill' : 'skill of yours'} called "${id}".`); }
  const rel = String(file || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const parts = rel.split('/');
  if (!rel || path.isAbsolute(rel) || /^[a-z]:/i.test(rel) || parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) throw friendly(`"${rel}" isn't a file of the skill "${id}". Give its path as listed, such as references/checklist.md.`);
  const full = path.join(root, ...parts);
  let real;
  try { real = fs.realpathSync(full); } catch { throw friendly(`The skill "${id}" has no file "${rel}".`); }
  if (!inside(real, realRoot) || !fs.statSync(real).isFile()) throw friendly(`The skill "${id}" has no file "${rel}".`);
  return { id, rel, full: real };
}

/** A skill file's text for the AI, in pages of LIMITS.readChars characters. Word, Excel, PowerPoint and PDF are read too. */
async function readSkillFile({ skill, file, startAt = 0 } = {}, data = dataDir()) {
  const { id, rel, full } = skillFilePath(skill, file, data);
  const ext = path.extname(full).toLowerCase();
  let text;
  if (['.docx', '.docm', '.dotx', '.dotm'].includes(ext)) text = require('../tools/docx').docxToText(full);
  else if (['.xlsx', '.xlsm', '.xltx'].includes(ext)) text = await require('../tools/excel').read(full, {});
  else if (['.pptx', '.potx'].includes(ext)) {
    const slides = await require('../tools/pptx').readPptx(fs.readFileSync(full));
    text = slides.map((s, i) => `## Slide ${i + 1}: ${s.title}\n${s.text.map((t) => `- ${t}`).join('\n')}${s.notes.length ? `\nNotes: ${s.notes.join(' ')}` : ''}`).join('\n\n');
  } else if (ext === '.pdf') text = (await require('../tools/pdf').pdfLines(full)).map((l) => (l.level ? `${'#'.repeat(l.level)} ${l.text}` : l.text)).join('\n');
  else {
    const buf = fs.readFileSync(full);
    if (!TEXT_EXT.includes(ext) && buf.subarray(0, 8000).includes(0)) throw friendly(`"${rel}" isn't a kind of file Lumen can read as text.`);
    text = buf.toString('utf8').replace(/^\uFEFF/, '');
  }
  const from = Math.max(0, Number(startAt) || 0);
  const slice = text.slice(from, from + LIMITS.readChars);
  const more = text.length > from + LIMITS.readChars ? `\n\n… ${text.length - from - LIMITS.readChars} more characters. Call again with startAt: ${from + LIMITS.readChars}.` : '';
  return `Skill file: ${id}/${rel} (${text.length} characters)\n\n${slice}${more}`;
}

// ---------- writing (the API: lib/server/routes/skills.js) ----------

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
/** A new id, "my-<slug of the name>", not yet used in the skills folder (or its trash). */
function newId(name, data = dataDir()) {
  const base = `my-${slug(name) || 'skill'}`;
  for (let n = 1; n < 1000; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!fs.existsSync(path.join(skillsDir(data), id))) return id;
  }
  throw friendly('Too many skills with that name. Choose another name.');
}
const oneLine = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** SKILL.md text from the editor's fields. `catalogue` keeps only tools Lumen has. */
function skillMdFrom(fields = {}, catalogue) {
  const title = oneLine(fields.title, 80);
  if (!title) throw friendly('Give the skill a name.');
  const body = String(fields.body ?? '').replace(/\r\n/g, '\n').trim();
  const tools = Array.isArray(fields.tools) ? fields.tools.filter((t) => typeof t === 'string') : [];
  const { grants } = resolveTools(tools, catalogue);
  const exts = (Array.isArray(fields.extensions) ? fields.extensions : list(fields.extensions)).map((e) => oneLine(e, 12).toLowerCase()).map((e) => (e.startsWith('.') ? e : `.${e}`)).filter((e) => /^\.[a-z0-9]{1,10}$/.test(e));
  const hosts = parseHosts((Array.isArray(fields.network) ? fields.network : [fields.network]).map((h) => oneLine(h, 2000)).join(',')).hosts;
  const lines = ['---', `title: ${title}`, `emoji: ${oneLine(fields.emoji, 8) || '🧩'}`, `description: ${oneLine(fields.description, 300)}`,
    `tools: ${grants.map((g) => `${g.server}:${g.tool}`).join(', ')}`, `extensions: ${[...new Set(exts)].join(', ')}`,
    ...(fields.autoExtensions === true && exts.length ? ['autoExtensions: confirmed'] : []),
    ...(hosts.length ? [`network: ${hosts.join(', ')}`] : []), '---', '', body, ''];
  const text = lines.join('\n');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.skillMd) throw friendly(`The instructions are too long: a skill can be up to ${kb(LIMITS.skillMd)}.`, 413);
  return text;
}

const writeText = (file, text) => require('./store').writeText(file, text);
const writeOrigin = (folder, origin, extra = {}) => writeText(path.join(folder, '.origin.json'), JSON.stringify({ origin, ...extra, at: Date.now() }, null, 2));
// Refused changes to a team skill (it lives in the team library; the copy here follows it).
const TEAM_REFUSED = 'Team skills are kept in the team library. Start from this skill to make your own version.';

// The folder of an existing user skill, checked: never a link, never a built-in id.
function folderOf(id, data = dataDir()) {
  if (TEAM_ID_RE.test(String(id || ''))) throw friendly(TEAM_REFUSED, 403);
  if (!ID_RE.test(String(id || ''))) throw friendly('Built-in skills can\'t be changed here. Make a skill of your own instead.', 403);
  const folder = path.join(skillsDir(data), id);
  let st;
  try { st = fs.lstatSync(folder); } catch { throw friendly('That skill isn\'t here any more.', 404); }
  if (st.isSymbolicLink() || !st.isDirectory()) throw friendly('That skill isn\'t here any more.', 404);
  return folder;
}

/**
 * The editor's fields for a new skill of yours that starts as a copy of `skill`: a built-in skill (from lib/skills.js)
 * or a team skill (loadTeam). Nothing is written: the copy is made when the person adds it (create with `from`). Its
 * file types wait for confirming, as an upload's do. Files are named, never given by path.
 */
function draftFrom(skill) {
  const team = skill.source === 'team';
  return {
    from: skill.id, title: oneLine(`${skill.title} (my copy)`, 80), emoji: skill.emoji || '🧩', description: skill.description || '',
    body: skill.body || '', tools: team ? [...(skill.tools || [])] : (skill.grants || []).map((g) => `${g.server}:${g.tool}`), dropped: [],
    fileTypes: (team ? skill.fileTypes : skill.extensions) || [], autoExtensions: false, references: (skill.references || []).map((r) => r.rel),
    ...(team ? { templates: [...(skill.templates || [])], scripts: [...(skill.scripts || [])], network: [...(skill.network || [])] } : {}),
  };
}
// Where a built-in skill's file goes in the copy: under references/ (a built-in skill has no templates or programs).
const copiedRel = (rel) => (rel.startsWith('references/') ? rel : `references/${rel}`);

/**
 * A new skill of yours from the editor's fields. `from`: a built-in skill (lib/skills.js) whose reference files it
 * copies, or a team skill (loadTeam) whose files it copies all (references, templates and programs, where they were).
 */
function create(fields, catalogue, data = dataDir(), from = null) {
  const text = skillMdFrom(fields, catalogue);
  const id = newId(fields.title, data);
  const folder = path.join(skillsDir(data), id);
  const team = from?.source === 'team';
  const copies = !from ? [] : team
    ? [...(from.references || []).map((r) => r.rel), ...(from.templates || []), ...(from.scripts || [])].map((rel) => ({ rel, file: path.join(from.folder, ...rel.split('/')) }))
    : (from.references || []).map((r) => ({ rel: copiedRel(r.rel), file: r.file }));
  fs.mkdirSync(folder, { recursive: true });
  try {
    writeText(path.join(folder, 'SKILL.md'), text);
    for (const c of copies) {
      const target = path.join(folder, ...c.rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(c.file, target, fs.constants.COPYFILE_EXCL);
    }
    if (from) writeOrigin(folder, 'copied', { from: team ? 'team' : 'builtin' });
    else writeOrigin(folder, 'written');
  } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e; }
  clearCache();
  return id;
}

function update(id, fields, catalogue, data = dataDir()) {
  const folder = folderOf(id, data);
  writeText(path.join(folder, 'SKILL.md'), skillMdFrom(fields, catalogue));
  clearCache();
  return id;
}

/** Moves the skill's folder to <data>/trash/skills/<id>-<time>. Agents keep the id; it is ignored while missing. */
function remove(id, data = dataDir()) {
  const folder = folderOf(id, data);
  const trash = path.join(data, 'trash', 'skills');
  fs.mkdirSync(trash, { recursive: true });
  let to = path.join(trash, `${id}-${Date.now()}`);
  for (let n = 2; fs.existsSync(to); n++) to = path.join(trash, `${id}-${Date.now()}-${n}`);
  fs.renameSync(folder, to);
  clearCache();
  return to;
}

// A file name inside a skill as a person or a zip gives it: refused when it leaves the folder, is a device name, holds
// ":" or ends in a dot or space. Returns the clean relative path (forward slashes).
function cleanRel(name) {
  const n = String(name ?? '');
  if (!n || n.length > 260 || /[\\:\u0000-\u001f<>"|?*]/.test(n) || n.startsWith('/')) throw friendly(`The file name "${oneLine(n, 80)}" isn't allowed in a skill.`);
  const parts = n.replace(/\/$/, '').split('/');
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || /[. ]$/.test(p) || DEVICE.test(p.split('.')[0])) throw friendly(`The file name "${oneLine(n, 80)}" isn't allowed in a skill.`);
  }
  return parts.join('/');
}

function folderSize(folder) {
  const { files } = filesOf(folder);
  let bytes = 0;
  for (const f of files) { try { bytes += fs.statSync(path.join(folder, ...f.split('/'))).size; } catch { /* gone */ } }
  return { count: files.length, bytes };
}

/**
 * Adds a reference, template or program file (never replacing one: a numbered name instead). Programs are .ps1, .js or
 * .py only (plan 32, Release 2). Returns its relative path.
 */
function addFile(id, kind, name, bytes, data = dataDir()) {
  if (!['references', 'templates', 'scripts'].includes(kind)) throw friendly('Add a file as a reference, a template or a program.');
  if (kind === 'scripts' && !/\.(ps1|js|py)$/i.test(String(name || ''))) throw friendly('A program must be a PowerShell (.ps1), Node (.js) or Python (.py) file.');
  const folder = folderOf(id, data);
  const base = cleanRel(path.basename(String(name || '').replace(/\\/g, '/')));
  if (base.startsWith('.')) throw friendly(`The file name "${base}" isn't allowed in a skill.`);
  const size = folderSize(folder);
  if (size.count + 1 > LIMITS.files) throw friendly(`A skill can hold up to ${LIMITS.files} files.`, 413);
  if (size.bytes + bytes.length > LIMITS.unpacked) throw friendly(`A skill's files can be up to ${Math.round(LIMITS.unpacked / MB)} MB together.`, 413);
  const dir = path.join(folder, kind);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.lstatSync(dir).isSymbolicLink() || !inside(fs.realpathSync(dir), fs.realpathSync(folder))) throw friendly('That skill\'s folder can\'t be written.');
  const { name: stem, ext } = path.parse(base);
  let target;
  for (let i = 1; ; i++) {
    target = path.join(dir, i === 1 ? base : `${stem} (${i})${ext}`);
    try { fs.writeFileSync(target, bytes, { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST' || i > 999) throw e; }
  }
  clearCache();
  return `${kind}/${path.basename(target)}`;
}

/** Removes one file of the skill (to the trash folder, like a deleted skill). */
function removeFile(id, rel, data = dataDir()) {
  folderOf(id, data);
  const { full } = skillFilePath(id, cleanRel(rel), data);
  const trash = path.join(data, 'trash', 'skills', `${id}-files-${Date.now()}`);
  fs.mkdirSync(trash, { recursive: true });
  fs.renameSync(full, path.join(trash, path.basename(full)));
  clearCache();
}

// One zip entry's bytes, counted as they unpack (never trusting the size the zip states).
function readEntry(entry, budget) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, done = false;
    const stream = entry.internalStream('nodebuffer');
    const fail = (e) => { if (done) return; done = true; try { stream.pause(); } catch { /* stopped */ } reject(e); };
    stream.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > budget.left) return fail(friendly(`This skill unpacks to more than ${Math.round(LIMITS.unpacked / MB)} MB, so Lumen can't add it.`, 413));
      chunks.push(chunk);
    }).on('error', () => fail(friendly('This zip file is damaged, so nothing was added.')))
      .on('end', () => { if (done) return; done = true; budget.left -= size; resolve(Buffer.concat(chunks)); })
      .resume();
  });
}
const isLinkEntry = (e) => { const mode = e.unixPermissions; return typeof mode === 'number' && (mode & 0o170000) === 0o120000; };
const SKIPPED_ENTRY = (parts) => parts.some((p) => p.startsWith('.') || p === '__MACOSX');

/**
 * The files of an uploaded skill: a SKILL.md (.md) or a zip with SKILL.md at the top or inside one top folder. Every
 * name and size is checked before anything is written. Returns { files: Map rel → Buffer, name } where name is the
 * folder or file name it came with.
 */
async function readUpload(buffer, fileName) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw friendly('Choose a skill file (SKILL.md or a .zip).');
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (ext === '.md' || ext === '.markdown') {
    if (buffer.length > LIMITS.skillMd) throw friendly(`SKILL.md is too long: a skill can be up to ${kb(LIMITS.skillMd)}.`, 413);
    return { files: new Map([['SKILL.md', buffer]]), name: path.basename(String(fileName), ext).replace(/^skill$/i, '') };
  }
  if (ext !== '.zip') throw friendly('Upload a SKILL.md file or a .zip of a skill folder.');
  if (buffer.length > LIMITS.zip) throw friendly(`This zip is larger than ${Math.round(LIMITS.zip / MB)} MB, so Lumen can't add it.`, 413);
  const JSZip = require('jszip');
  let zip;
  try { zip = await JSZip.loadAsync(buffer, { createFolders: false }); } catch { throw friendly('This file isn\'t a zip Lumen can open.'); }
  const all = Object.values(zip.files);
  // Names as written in the zip (jszip tidies "..", so the original is the one checked).
  const named = all.map((e) => ({ e, name: String(e.unsafeOriginalName ?? e.name).replace(/\/$/, '') })).filter((x) => x.name);
  for (const x of named) {
    if (isLinkEntry(x.e)) throw friendly(`This zip holds a link (${oneLine(x.name, 80)}), so nothing was added.`);
    if (/^[a-z]:/i.test(x.name) || x.name.startsWith('/') || x.name.includes('\\')) throw friendly(`This zip holds a file name that points outside the skill (${oneLine(x.name, 80)}), so nothing was added.`);
    if (x.name.split('/').some((p) => p === '..')) throw friendly(`This zip holds a file name that points outside the skill (${oneLine(x.name, 80)}), so nothing was added.`);
  }
  let files = named.filter((x) => !x.e.dir && !SKIPPED_ENTRY(x.name.split('/')));
  // One top folder (or none).
  const tops = new Set(files.map((x) => x.name.split('/')[0]));
  let top = '';
  if (!files.some((x) => x.name === 'SKILL.md') && tops.size === 1 && files.every((x) => x.name.includes('/'))) top = [...tops][0];
  if (top) files = files.map((x) => ({ ...x, name: x.name.slice(top.length + 1) }));
  if (!files.some((x) => x.name === 'SKILL.md')) throw friendly('This zip has no SKILL.md at the top (or in one top folder), so it isn\'t a skill.');
  if (files.length > LIMITS.files + 1) throw friendly(`A skill can hold up to ${LIMITS.files} files; this zip has ${files.length - 1}.`, 413);
  const seen = new Set();
  for (const x of files) {
    x.rel = cleanRel(x.name);
    const lower = x.rel.toLowerCase();
    if (seen.has(lower)) throw friendly(`This zip holds two files whose names differ only in capital letters (${oneLine(x.rel, 80)}), so nothing was added.`);
    seen.add(lower);
  }
  const budget = { left: LIMITS.unpacked };
  const out = new Map();
  for (const x of files) {
    const bytes = await readEntry(x.e, budget);
    if (x.rel === 'SKILL.md' && bytes.length > LIMITS.skillMd) throw friendly(`SKILL.md is too long: a skill can be up to ${kb(LIMITS.skillMd)}.`, 413);
    out.set(x.rel, bytes);
  }
  return { files: out, name: top || path.basename(String(fileName), ext) };
}

// An uploaded SKILL.md never joins chats by file type until the person confirms it in the editor (D3).
function withoutAutoExtensions(text) {
  const m = /^(---\n)([\s\S]*?)(\n---(?:\n[\s\S]*)?)$/.exec(text);
  return m ? m[1] + m[2].split('\n').filter((l) => !/^autoExtensions\s*:/i.test(l)).join('\n') + m[3] : text;
}

/** Adds an uploaded skill as a new my-… folder. Returns its id. Nothing is written unless every check passes. */
async function upload(buffer, fileName, data = dataDir()) {
  const { files, name } = await readUpload(buffer, fileName);
  const md = files.get('SKILL.md').toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const { meta } = splitSkillMd(md);
  const id = newId(meta.title || meta.name || name || 'skill', data);
  const dir = skillsDir(data);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.upload-${crypto.randomUUID()}`);
  try {
    for (const [rel, bytes] of files) {
      const target = path.join(temp, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, rel === 'SKILL.md' ? withoutAutoExtensions(md) : bytes, { flag: 'wx' });
    }
    fs.writeFileSync(path.join(temp, '.origin.json'), JSON.stringify({ origin: 'uploaded', at: Date.now() }, null, 2));
    fs.renameSync(temp, path.join(dir, id));
  } catch (e) { fs.rmSync(temp, { recursive: true, force: true }); throw e; }
  clearCache();
  return id;
}

/** A zip of the skill's folder (SKILL.md and its files), without Lumen's own .origin.json. */
async function exportZip(id, data = dataDir()) {
  const folder = folderOf(id, data);
  const JSZip = require('jszip');
  const zip = new JSZip();
  const top = zip.folder(id);
  top.file('SKILL.md', fs.readFileSync(path.join(folder, 'SKILL.md')));
  for (const rel of filesOf(folder).files) top.file(rel, fs.readFileSync(path.join(folder, ...rel.split('/'))));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = {
  ID_RE, TEAM_ID_RE, ANY_ID_RE, TEAM_REFUSED, teamDir, folderFor, isFolderSkill, loadTeam, teamFileTypes, teamTypesConfirmed, setTeamFileTypes, forgetTeamFileTypes, extensionsOf, LIMITS, PROVENANCE, DEVICE, dataDir, skillsDir, splitSkillMd, resolveTools, filesOf, parseUser, loadAll, clearCache,
  SERVERS, promptPart, budgetProblem, skillFilePath, readSkillFile, skillMdFrom, draftFrom, create, update, remove, addFile, removeFile,
  readUpload, upload, exportZip, cleanRel, newId, withoutAutoExtensions,
};
