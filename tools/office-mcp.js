#!/usr/bin/env node
// "office" MCP server: Excel, Microsoft Project, Word/text documents and traceability tools over stdio (JSON-RPC, newline-delimited).
// Used by Lumen, and usable directly from Claude Code / GitHub Copilot in VS Code via .mcp.json / .vscode/mcp.json.
//
// Paths are resolved against the working folder. Reads and writes are confined to that folder (or OFFICE_MCP_ROOT) and
// the chat's other folders (OFFICE_MCP_FOLDERS, a JSON list of absolute paths).

const path = require('path');
const fs = require('fs');
const excel = require('./excel');
const project = require('./project');
const backlog = require('./backlog');
const docx = require('./docx');
const traceability = require('./traceability');
const status = require('./status');
const raid = require('./raid');
const publish = require('./publish');
const qe = require('./tests');
const scenario = require('./scenario');
const capacity = require('./capacity');
const change = require('./change');
const glossary = require('./glossary');
const release = require('./release');
const governance = require('./governance');
const controls = require('./controls');
const data = require('./data');
const openapi = require('./openapi');
const drift = require('./drift');
const confine = require('./confine');
const programMap = require('./program-map/build');
const mapQuery = require('./program-map/query');
const mapChanges = require('./program-map/changes');
const fileProposals = require('../lib/file-proposals');
const briefingDeck = require('./briefing/deck');
const peopleTools = require('./people');
const termTools = require('./terms');
const onboarding = require('./onboarding');
const mapStore = require('./program-map/store');
const snapshot = require('./snapshot');
const userSkills = require('../lib/user-skills');

const ROOT = path.resolve(process.env.OFFICE_MCP_ROOT || process.cwd());
// Every folder this chat can use: the project folder first, then the chat's other folders.
const ROOTS = [ROOT, ...confine.otherFolders()];
const READ_ONLY = process.env.OFFICE_MCP_READONLY === '1';
// The person's own skills folder (<LUMEN_DATA>/skills, plan 32): use_skill_template copies a template from it. It is never
// one of ROOTS, so no tool here can write there.
const SKILLS_DIR = process.env.OFFICE_MCP_SKILLS ? path.resolve(process.env.OFFICE_MCP_SKILLS) : '';

const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });
// Outside every folder the chat can use, as written or once links and junctions are resolved.
const outsideRoot = (full) => ROOTS.every((r) => confine.outsideRoot(r, full));
// Where a name was looked for, in the words a person reads.
const IN_FOLDERS = ROOTS.length > 1 ? "the chat's folders" : 'the project folder';
const outside = (p) => friendly(ROOTS.length > 1 ? `"${p}" is outside the folders this chat can use (${ROOTS.join(', ')}).` : `"${p}" is outside the project folder (${ROOT}).`);
// The folder that holds `full` (the first that does), else the project folder. Tools that keep history or file their
// output beside their input use it, so a plan in another folder keeps its history there.
const rootOf = (full) => ROOTS.find((r) => !confine.outsideRoot(r, full)) || ROOT;
const rootFor = (...files) => { const f = files.flat().find((x) => typeof x === 'string' && x); return f ? rootOf(f) : ROOT; };
// How a file is named in results: relative to the project folder, or in full when it is in another folder.
const shown = (full) => (confine.outsideRoot(ROOT, full) ? full : path.relative(ROOT, full));
const everyFile = () => [...new Set(ROOTS.flatMap((r) => walk(r)))];

function resolveIn(p, { mustExist = true } = {}) {
  if (!p) throw friendly('A file path is required.');
  const full = path.resolve(ROOT, String(p).replace(/^["']|["']$/g, ''));
  if (outsideRoot(full)) throw outside(p);
  if (mustExist && !fs.existsSync(full)) {
    // Be forgiving: match by file name anywhere in the chat's folders, but only when exactly one file has that name.
    const want = path.basename(full).toLowerCase();
    const hits = everyFile().filter((f) => path.basename(f).toLowerCase() === want && !outsideRoot(f));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw friendly(`"${p}" isn't there, and ${hits.length} files in ${IN_FOLDERS} have that name: ${hits.slice(0, 5).map((f) => `"${shown(f)}"`).join(', ')}${hits.length > 5 ? ', …' : ''}. Give the path of the one you mean.`);
    throw friendly(`Can't find "${p}" in ${IN_FOLDERS}.`);
  }
  return full;
}
/** A "save as" target, resolved like the tool does (relative to `base`) but confined to the chat's folders. */
function outputIn(p, base = ROOT) {
  if (p == null || p === '') return undefined;
  const full = path.resolve(base, String(p).replace(/^["']|["']$/g, ''));
  if (ROOTS.some((r) => !path.relative(r, full)) || outsideRoot(full)) throw outside(p);
  return full;
}
function walk(dir, depth = 0, out = []) {
  if (depth > 3) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const f = path.join(dir, e.name);
    if (e.isSymbolicLink() && outsideRoot(f)) continue; // a link or junction that leads out of the chat's folders
    if (e.isDirectory()) walk(f, depth + 1, out); else out.push(f);
  }
  return out;
}
const statOf = (f) => { try { return fs.statSync(f); } catch { return null; } }; // null for a broken link

// settings.briefing ({ voice, say }) from Lumen's data folder (LUMEN_DATA, else data/ beside Lumen, as
// onboarding.storedPaths does); older installs (and a server run outside Lumen) have none.
function briefingSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(process.env.LUMEN_DATA || path.join(__dirname, '..', 'data'), 'settings.json'), 'utf8'));
    return s && s.briefing && typeof s.briefing === 'object' ? s.briefing : {};
  } catch { return {}; }
}

const write = (fn) => (READ_ONLY ? () => { throw Object.assign(new Error('Editing files is turned off for this chat. Switch "What can Lumen do?" to "Create & edit files".'), { friendly: true }); } : fn);

// The program map is Lumen's own cache under <folder>/.lumen/program-map/, never a user document, so refreshing it is
// allowed even when OFFICE_MCP_READONLY=1 (it does not go through write()). Each map tool refreshes it first.
// Only the notebook's own map is saved; the chat's other folders are read in memory for each answer and merged into
// `index` (never written into the notebook). `own` is the notebook's map alone: what is out of date is about it.
async function freshMap() {
  const r = await programMap.refresh(ROOT, { folders: ROOTS.slice(1) });
  return { index: r.index, own: r.own };
}
const MAP_LIST_CAP = 50;
const capped = (list) => ({ count: list.length, shown: list.slice(0, MAP_LIST_CAP) });

// A template from one of the person's skills, copied into the chat's folders as a new file (never over one: a numbered
// name instead), so the document tools can fill it in. The skill's folder is only read.
function useSkillTemplate(a) {
  if (!SKILLS_DIR) throw friendly('This chat has no skills of yours with templates.');
  const { id, rel, full } = userSkills.skillFilePath(a.skill, a.template, path.dirname(SKILLS_DIR));
  if (!rel.startsWith('templates/')) throw friendly(`"${rel}" isn't one of the skill's templates. Give a file from its templates folder, such as "templates/${path.basename(rel)}".`);
  const wanted = a.saveAs ? outputIn(a.saveAs) : path.join(ROOT, path.basename(rel));
  if (path.extname(wanted).toLowerCase() !== path.extname(full).toLowerCase()) throw friendly(`Keep the template's file type (${path.extname(full)}) in saveAs.`);
  fs.mkdirSync(path.dirname(wanted), { recursive: true });
  const { dir, name, ext } = path.parse(wanted);
  for (let i = 1; i < 1000; i++) {
    const target = path.join(dir, i === 1 ? `${name}${ext}` : `${name} (${i})${ext}`);
    if (fs.existsSync(target)) continue;
    snapshot.beforeWrite(target);
    try { fs.copyFileSync(full, target, fs.constants.COPYFILE_EXCL); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    return { saved: shown(target), from: `${id}/${rel}`, next: 'Fill in the copy with the document tools (for a Word template with {{content}}, save_draft_document with this file as its template). The skill\'s own template is unchanged.' };
  }
  throw friendly('Too many copies of that template in the folder. Give a new name with saveAs.');
}

// Drafted updates to one section of a Markdown or text file (plan 29) are staged for a person to apply in the chat
// (lib/file-proposals.js, data/file-pending/<LUMEN_CONVERSATION_ID>/); nothing is written here. FILE_NO_PROPOSALS=1 (a
// scheduled run: nobody is there to approve) leaves the tool out.
const NO_FILE_PROPOSALS = process.env.FILE_NO_PROPOSALS === '1';
// "<citing item>→<cited item>": the citing item may be a document, "DOC:<path>", whose path can hold spaces.
const LINK_KEY = /^[^→\n]{1,400}→[^\s→]{1,80}$/;
function proposeSectionUpdate(a) {
  const file = resolveIn(a.path);
  if (!fileProposals.EXTENSIONS.includes(path.extname(file).toLowerCase())) throw friendly(`"${path.basename(file)}" isn't a Markdown or text file (.md, .markdown, .txt). For a workbook row use the matching propose tool; for a Word document, give the new text for the person to paste.`);
  const heading = String(a.heading || '').trim();
  if (!heading) throw friendly('Give the heading of the section to update.');
  if (typeof a.text !== 'string' || !a.text.trim()) throw friendly('Give the whole new section as text.');
  if (a.text.length > 50000) throw friendly('The new section is too long to propose as one update (more than 50,000 characters).');
  // An "(updated)" copy that is a link leading out of the chat's folders is never read (the draft comes from the file).
  const { base, target } = fileProposals.targets(file, { usable: (f) => !outsideRoot(f) });
  const section = fileProposals.findSection(fs.readFileSync(base, 'utf8'), heading);
  if (section.duplicate) throw friendly(`The heading "${heading}" appears ${section.duplicate.length} times in "${shown(base)}" (lines ${section.duplicate.join(', ')}), so Lumen can't tell which section to update. Give the new text for the person to paste instead.`);
  if (section.missing) throw friendly(`There is no heading "${heading}" in "${shown(base)}".${section.missing.length ? ` Its headings are: ${section.missing.slice(0, 20).map((h) => `"${h}"`).join(', ')}${section.missing.length > 20 ? ', …' : ''}.` : ' It has no headings.'}`);
  const after = fileProposals.newSection(section, a.text);
  if (after === section.text) return `The new text is the same as the section "${section.heading}" now, so there is nothing to propose.`;
  const links = (Array.isArray(a.links) ? a.links : []).map((k) => String(k).trim()).filter((k) => LINK_KEY.test(k)).slice(0, 50);
  const p = fileProposals.stage(process.env.LUMEN_CONVERSATION_ID, { file: shown(file), workspace: ROOT, heading: section.heading, before: section.text, after, reason: String(a.reason || '').slice(0, 1000), links, savedAs: target });
  const onto = base === file ? '' : ` It goes onto "${path.basename(base)}", where earlier updates to this document were saved.`;
  return `Drafted the update to "${section.heading}" in ${shown(file)}. Nothing is written until the person clicks Apply on the card; then it is saved as "${path.basename(target)}" and the original stays as it is.${onto} Tell the person in a sentence or two what you changed and why.\n{"pending": "${p.id}"}`;
}

// ---- onboarding (plan 31). Every path the AI gives is confined with resolveIn before the library sees it.
// What the write tools save goes under <notebook>/Onboarding/: refused when that folder is a link or junction leading
// out of the notebook, since writing would follow it.
// Also checks every destination given (the Quizzes folder, the quiz file, each pack file), relative to the notebook.
function onboardingFolder(...rels) {
  const dests = [path.join(ROOT, 'Onboarding'), ...rels.map((r) => path.join(ROOT, r))];
  const bad = dests.find((d) => confine.outsideRoot(ROOT, d));
  if (bad) throw friendly(`"${path.relative(ROOT, bad).replace(/\\/g, '/')}" in ${ROOT} leads outside the project folder, so Lumen won't save there. The "Onboarding" folder needs to be an ordinary folder, with no links in it that lead elsewhere.`);
}
const ID_IN_QUERY = /\b[A-Za-z]{1,6}-\d+\b/;
async function whoToAsk(a) {
  const query = String(a.query || '').trim();
  if (!query) throw friendly('Say what you want to know who to ask about.');
  const { people, roleOwners, warnings } = await peopleTools.readPeople(ROOT);
  const map = ID_IN_QUERY.test(query) ? mapStore.load(ROOT) : null;
  const results = peopleTools.whoToAsk(people, query, map ? { map } : {});
  const roles = peopleTools.rolesToAsk(roleOwners, query);
  return { query, results, roles, ...(results.length || roles.length ? {} : { note: "No one is named for that in the program's own files." }), ...(warnings && warnings.length ? { warnings: warnings.slice(0, 10) } : {}) };
}
async function programTerms(a) {
  const { terms, conflicts, warnings } = await termTools.readTerms(ROOT);
  const q = String(a.query || '').trim();
  const extra = warnings && warnings.length ? { warnings: warnings.slice(0, 10) } : {};
  if (q) return { query: q, terms: termTools.lookupTerm(terms, q), conflicts: conflicts.filter((c) => termTools.lookupTerm([c], q).length), ...extra };
  return { count: terms.length, terms: terms.slice(0, 100), conflicts, ...extra };
}
async function buildOnboardingPack(a) {
  onboardingFolder();
  const pack = await onboarding.buildPack(ROOT, { role: a.role, plan: a.plan ? resolveIn(a.plan) : undefined, raid: a.raid ? resolveIn(a.raid) : undefined, narrative: a.narrative && typeof a.narrative === 'object' ? a.narrative : {} });
  const { md: mdRel, docx: docxRel, json: jsonRel } = onboarding.packPath(pack.roleName || pack.role);
  const markdown = onboarding.renderPackMarkdown(pack);
  const tpl = path.join(ROOT, 'Templates', 'Onboarding Template.dotx');
  const template = fs.existsSync(tpl) ? tpl : undefined;
  const word = await require('./md-export').toDocx(markdown, { title: `The ten-minute version: ${pack.project}`, template, fields: template ? { date: pack.builtAt.slice(0, 10) } : {}, properties: { Status: 'Draft', Role: pack.roleName || pack.role } });
  onboardingFolder(path.dirname(mdRel), mdRel, docxRel, jsonRel);
  const out = {};
  for (const [rel, body] of [[mdRel, markdown], [docxRel, word.buffer], [jsonRel, JSON.stringify(pack, null, 2)]]) {
    const full = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    snapshot.beforeWrite(full);
    fs.writeFileSync(full, body);
  }
  out.saved = mdRel.replace(/\\/g, '/');
  return { saved: out.saved, docx: docxRel.replace(/\\/g, '/'), json: jsonRel.replace(/\\/g, '/'), missing: pack.missing, ...(word.warning ? { warning: word.warning } : {}), ...(pack.warnings && pack.warnings.length ? { warnings: pack.warnings.slice(0, 10) } : {}) };
}
async function saveQuiz(a) {
  const file = resolveIn(a.path);
  const quizRel = onboarding.quizPath(ROOT, file);
  onboardingFolder(path.dirname(quizRel), quizRel);
  const { kept, dropped } = await onboarding.checkQuiz(file, a.questions, { root: ROOT });
  const reply = { kept: kept.length, dropped: dropped.length, droppedQuestions: dropped };
  if (kept.length < 3) return { ...reply, note: `Only ${kept.length} question${kept.length === 1 ? '' : 's'} could be checked against the document, and a quiz needs at least 3, so no quiz was saved. Tell the person, and offer to try again with quotes copied word for word from the document.` };
  snapshot.beforeWrite(path.join(ROOT, onboarding.quizPath(ROOT, file)));
  // No `saved`: that would make a file card that opens the answers. The quiz is taken on the New here? page.
  const quiz = onboarding.saveQuiz(ROOT, file, kept).saved;
  return { quiz, ...reply, note: `The quiz is ready on the New here? page: "Quiz me" appears under "${path.basename(file)}" when it is a step of the reading path. Tell the person how many questions were kept and where to take it; don't show the answers.` };
}
// The ten-minute version as a video (plan 31, task 7): always the saved pack (given, or the role's at
// onboarding.packPath), never one built on the fly, so the video matches what the New here? page shows.
function onboardingVideo(a) {
  let file;
  if (a.pack) file = resolveIn(a.pack);
  else if (a.role) {
    const rolePath = onboarding.findPath(a.role);
    if (!rolePath) throw friendly(`There is no reading path for "${a.role}". Choose one of: ${onboarding.storedPaths().map((p) => p.name).join(', ')}.`);
    file = path.join(ROOT, onboarding.packPath(rolePath.name).json);
    if (!fs.existsSync(file)) throw friendly(`There is no ten-minute version for ${rolePath.name} in this notebook yet. Make it with build_onboarding_pack first, then make the video.`);
  } else throw friendly('Say which ten-minute version to narrate: give pack ("Onboarding/<Role> - pack.json") or role.');
  return briefingDeck.buildVideoBriefing(null, {
    kind: 'onboarding', pack: file, root: rootOf(file), voice: a.voice, language: a.language === 'fr' ? 'fr' : 'en',
    narrative: a.narrative, settings: briefingSettings(),
  });
}

const TOOLS = [
  {
    name: 'who_to_ask',
    description: "Find who to ask about a topic, from the program's own files only: document owner lines, approval stamps, the publishing log, RAID owners, plan resources, capacity roles, control owners and backlog assignments. Returns up to 5 names with their roles and, for each, why (`why[]`: the topic, how it was found, and the file and cell, heading or line; `why[].how` can be `role` when the person's role matches the question), plus `roles`: owners given only as a role (for example the Licensing Business Owner) with where that was found. Names and roles only; no email addresses or phone numbers are ever returned. Never contacts anyone. Say where each name was found; never add a name this tool did not return.",
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'A topic or an ID, such as "fee rules" or FD-012' } }, required: ['query'] },
    run: whoToAsk,
  },
  {
    name: 'program_terms',
    description: "The program's own terms and acronyms, read from its documents: each with its expansion or definition, any French equivalent, and where it was found. With `query` it looks one up (exact term, then by prefix, then by words in the expansion). Without it it returns the first 100 terms plus the conflicts: a term whose meanings disagree: two expansions, two definitions, or a definition against an expansion; each meaning is in `meanings` with its kind and sources (such a term has `meanings` instead of one definition). Never invent a definition that is not returned.",
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'A term or acronym, such as HIP. Leave out to list the terms.' } } },
    run: programTerms,
  },
  {
    name: 'onboarding_path',
    description: "The reading path for a role (Business analyst, Delivery lead / PM, Developer, Tester, Change and training, Security, Executive sponsor, or a path of the person's own): the steps in order with why, minutes and the file found in this notebook (or status missing, with the patterns tried and any alternatives). Documents come from a Knowledge Inventory workbook when there is one, else by file name, newest first.",
    inputSchema: { type: 'object', properties: { role: { type: 'string', description: 'A role id or name, such as "tester" or "Business analyst"' } }, required: ['role'] },
    run: async (a) => {
      const rolePath = onboarding.findPath(a.role);
      if (!rolePath) throw friendly(`There is no reading path for "${a.role}". Choose one of: ${onboarding.storedPaths().map((p) => p.name).join(', ')}.`);
      return { role: rolePath.id, name: rolePath.name, ...(await onboarding.resolvePath(ROOT, rolePath)) };
    },
  },
  {
    name: 'build_onboarding_pack',
    description: 'Write the ten-minute version of the program for a role into "Onboarding/<Role> - pack.md" (with a Word copy and pack.json). Code fills every fact from the notebook, each with the file and place it came from: why the program exists, the next dates, how the team works, the architecture, recent decisions, top risks, who owns what, the terms cited most, and the reading path. Sections with no source say "Not found in this notebook" and are listed in `missing`. You may add one short "In short" paragraph per section in `narrative` (section ids: purpose, dates, how-we-work, architecture, decisions, risks, people, terms, path), shown labelled as written by Lumen; use no numbers, dates or IDs that are not in the facts.',
    inputSchema: { type: 'object', properties: {
      role: { type: 'string', description: 'A role id or name, such as "ba" or "Tester"' },
      plan: { type: 'string', description: 'Optional project plan to use for the dates' },
      raid: { type: 'string', description: 'Optional RAID log workbook' },
      narrative: { type: 'object', additionalProperties: { type: 'string' }, description: '{ "<section id>": "one short paragraph" }' },
    }, required: ['role'] },
    run: write(buildOnboardingPack),
  },
  {
    name: 'save_quiz',
    description: "Check and save a quiz on one document. Each question has `q`, four distinct `choices`, `answer` (0 to 3) and `quote`: one sentence copied word for word from a single line of the document. Code keeps a question only when the quote is found in the document and the correct choice is supported by it; the rest are dropped with a reason (QUOTE_NOT_FOUND, ANSWER_NOT_SUPPORTED, BAD_SHAPE, DUPLICATE). A quiz needs at least 3 kept questions to be saved, in \"Onboarding/Quizzes/\" (returned as `quiz`; it is taken on the New here? page, never opened as a file). The reply says how many were kept and dropped; tell the person.",
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The document the questions are about' },
      questions: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, choices: { type: 'array', items: { type: 'string' }, description: 'Exactly 4 different choices' }, answer: { type: 'number', description: 'Index 0 to 3 of the correct choice' }, quote: { type: 'string', description: 'One sentence copied exactly from one line of the document that supports the answer' } }, required: ['q', 'choices', 'answer', 'quote'] } },
    }, required: ['path', 'questions'] },
    run: write(saveQuiz),
  },
  {
    name: 'map_lookup',
    description: 'Look up one item (a requirement, design section, story, test, plan task, RAID item, control, decision or work item) in the program map by its ID or by words from its title. Returns where it is defined and every item that refers to it or that it refers to, each with its file and cell or heading. The map is refreshed from the files before answering.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'An ID such as FD-012 or R-007, or words from a title' } }, required: ['query'] },
    run: async (a) => mapQuery.lookup((await freshMap()).index, String(a.query || '')),
  },
  {
    name: 'map_ripple',
    description: 'Follow what depends on an item (direction "down", the default: everything that refers to it, directly or through others) or what it depends on (direction "up"), in layers. Every item comes with the file and cell or heading that links it. Use this for "what moves if this changes or slips?". The map is refreshed from the files before answering.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The ID to start from, such as FD-012' }, direction: { type: 'string', enum: ['down', 'up'], description: 'down = what depends on it (default); up = what it depends on' }, depth: { type: 'number', description: 'How many steps to follow, 1 to 6 (default 6)' } }, required: ['id'] },
    run: async (a) => {
      return mapQuery.ripple((await freshMap()).index, String(a.id || ''), { direction: a.direction === 'up' ? 'up' : 'down', maxDepth: mapQuery.clampDepth(a.depth) });
    },
  },
  {
    name: 'map_findings',
    description: 'List the gaps in the program map: IDs mentioned but not defined anywhere, IDs defined in more than one file, and requirements or design items that nothing refers to yet. Shows the first 50 of each list plus the full counts. The map is refreshed from the files before answering.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const f = mapQuery.findings((await freshMap()).index);
      const d = capped(f.dangling), u = capped(f.duplicates), n = capped(f.uncited);
      return { counts: { dangling: d.count, duplicates: u.count, uncited: n.count }, dangling: d.shown, duplicates: u.shown, uncited: n.shown };
    },
  },
  {
    name: 'map_stale',
    description: 'List what in the notebook may be out of date: items (design sections, stories, tests, controls, documents) that refer to a requirement, design section or control whose text changed since the link was last checked. Grouped by the item that changed, newest first, each with its old and new text and the items that refer to it, with their file and cell or heading and whether they were edited since the change. Shows the first 50 groups plus the full count of links. The map is refreshed from the files before answering. Reading this never marks anything as checked.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const { own: index } = await freshMap();
      const links = mapChanges.staleLinks(index, mapChanges.loadChecks(ROOT));
      const groups = capped(mapChanges.staleGroups(index, links));
      return { count: links.length, sources: groups.count, groups: groups.shown };
    },
  },
  {
    name: 'propose_section_update',
    description: 'Draft an update to one section of a Markdown or text file (.md, .markdown, .txt) for the person to approve: the section under `heading` (up to the next heading of the same or a higher level) is replaced by `text`, the whole new section (start it with the heading line to keep or change the heading). The heading must appear exactly once in the file. Nothing is written now: an Approve card shows the change, and Apply saves "<name> (updated)<ext>" with only that section replaced, never changing the original. Pass `links` (program map links such as "FD-012→BR-004": the item in this section → the changed item it refers to) so Apply records them as checked. For workbook rows use the matching propose tool; for Word documents give the new text to paste.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The Markdown or text file' },
      heading: { type: 'string', description: 'The heading of the section to replace, as written in the file (without the # marks)' },
      text: { type: 'string', description: 'The whole new section' },
      reason: { type: 'string', description: 'Why it needs changing, in one sentence (shown on the card)' },
      links: { type: 'array', items: { type: 'string' }, description: 'Optional program map links this update answers, as "<item in this section>→<changed item>"' },
    }, required: ['path', 'heading', 'text', 'reason'] },
    run: write(proposeSectionUpdate),
  },
  {
    name: 'list_office_files',
    description: 'List the documents (.docx/.md/.txt/.pdf), Excel workbooks (.xlsx/.xlsm/.csv) and Microsoft Project plans (.mpp/.xml) and OpenAPI specs (.yaml/.yml) in the project folder and any other folders this chat can use, with size and last-modified date.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const files = everyFile().filter((f) => /\.(xlsx|xlsm|csv|mpp|xml|docx|docm|md|txt|pdf|vtt|yaml|yml|env|properties)$/i.test(f) && !/[\\/]\.?(claude|github|vscode)[\\/]/i.test(f));
      return files.map((f) => { const st = statOf(f); return st && `${shown(f)}  (${Math.round(st.size / 1024)} KB, modified ${new Date(st.mtimeMs).toISOString().slice(0, 10)})`; }).filter(Boolean).join('\n') || 'No documents, workbooks or plans found.';
    },
  },
  {
    name: 'use_skill_template',
    description: 'Copy a template from one of the person\'s own skills or their team\'s (skill ids start with "my-" or "team-") into the project folder as a new file, so you can fill it in with the other document tools. Never replaces a file: a numbered copy is saved instead. The skill\'s own template is never changed. Needs "Create & edit files".',
    inputSchema: { type: 'object', properties: { skill: { type: 'string', description: 'The skill id, e.g. "my-status-pack"' }, template: { type: 'string', description: 'The template as the skill lists it, e.g. "templates/Status report.docx"' }, saveAs: { type: 'string', description: 'Optional path for the copy, relative to the project folder, with the same file type' } }, required: ['skill', 'template'] },
    run: write(useSkillTemplate),
  },
  {
    name: 'read_document',
    description: 'Read a Word document (.docx) or a text/Markdown file as Markdown-style text: headings, lists and tables are kept so you can cite sections. Use for BRDs, scope documents (PID), solution blueprints, ways of working and other program documents. Long documents come back in pages; call again with startAt to continue.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'File path relative to the project folder' }, startAt: { type: 'number', description: 'Character offset to continue from (default 0)' } }, required: ['path'] },
    run: (a) => docx.readDocument(resolveIn(a.path), { startAt: Number(a.startAt) || 0 }),
  },
  {
    name: 'analyze_traceability',
    description: 'Check a requirements traceability workbook (TRM/RTM). Recognises sheets for business requirements, refined requirements, functional design, technical design, the delivery backlog (epics/features/stories) and test cases (a Tests sheet whose cases trace to stories or requirements), or a single trace-matrix sheet. Reports item counts, coverage per layer, coverage gaps, untraced items, broken links to IDs that do not exist, duplicate IDs, stories that trace straight to requirements without a design element, withdrawn requirements still linked downstream, requirements and stories with no test, tests tracing to withdrawn items, and the downstream impact of changed requirements. Every finding has a Sheet!Cell reference. Read-only.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The traceability workbook' }, changed: { type: 'array', items: { type: 'string' }, description: 'Optional requirement or design IDs that have changed, for impact analysis (e.g. ["BR-004"]). Items whose Status says Changed are always included.' } }, required: ['path'] },
    run: (a) => traceability.analyze(resolveIn(a.path), { changed: Array.isArray(a.changed) ? a.changed : [] }),
  },
  {
    name: 'read_spreadsheet',
    description: 'Read an Excel workbook or CSV. Returns every sheet (or one sheet) as rows with real cell addresses (row numbers and column letters) and shows formulas. Use this before answering any question about a spreadsheet.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'File path relative to the project folder' }, sheet: { type: 'string', description: 'Optional sheet name' }, maxRows: { type: 'number', description: 'Max rows per sheet (default 300)' } }, required: ['path'] },
    run: (a) => excel.read(resolveIn(a.path), a),
  },
  {
    name: 'create_spreadsheet',
    description: 'Create a new, nicely formatted Excel workbook (bold coloured header row, filters, frozen header, sized columns). Save as .xlsx (or .csv). Cell values that start with "=" become formulas, except in text columns. Column formats: currency, currency2, percent (0.25 = 25%), number, decimal, date (YYYY-MM-DD), text. Optional totals row per column: "sum" | "average" | "count" | null.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output .xlsx path relative to the project folder' },
        sheets: { type: 'array', items: { type: 'object', properties: {
          name: { type: 'string' },
          columns: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { header: { type: 'string' }, format: { type: 'string' }, width: { type: 'number' } }, required: ['header'] }] } },
          rows: { type: 'array', items: { type: 'array' } },
          totals: { type: 'array', items: { type: ['string', 'null'] } },
        }, required: ['name', 'columns', 'rows'] } },
      },
      required: ['path', 'sheets'],
    },
    run: write((a) => {
      const file = resolveIn(a.path, { mustExist: false });
      if (!/\.(xlsx|csv)$/i.test(file)) throw friendly('Save the workbook as an .xlsx file (or .csv).');
      return excel.write(file, a.sheets);
    }),
  },
  {
    name: 'update_spreadsheet',
    description: 'Change specific cells and/or append rows in an existing workbook while keeping its formatting and formulas. Use cell addresses from read_spreadsheet. Saves over the file unless saveAs is given. A macro-enabled .xlsm can\'t be saved without losing its macros: give saveAs an .xlsx name.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        updates: { type: 'array', items: { type: 'object', properties: { sheet: { type: 'string' }, cell: { type: 'string', description: 'e.g. "D7"' }, value: {} }, required: ['cell', 'value'] } },
        appendRows: { type: 'array', items: { type: 'object', properties: { sheet: { type: 'string' }, rows: { type: 'array', items: { type: 'array' } } }, required: ['rows'] } },
        saveAs: { type: 'string', description: 'Optional new file name to save a copy instead of overwriting' },
      },
      required: ['path'],
    },
    run: write((a) => { const file = resolveIn(a.path); return excel.update(file, { ...a, saveAs: outputIn(a.saveAs, path.dirname(file)) }); }),
  },
  {
    name: 'read_project_plan',
    description: 'Read a Microsoft Project plan (.mpp or Project XML). Returns every task with ID, WBS, outline level, dates, duration, % complete, baseline finish, predecessors and assigned resources, plus the resource list.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, includeNotes: { type: 'boolean' } }, required: ['path'] },
    run: (a) => project.readPlan(resolveIn(a.path), a),
  },
  {
    name: 'analyze_project_plan',
    description: 'Schedule health check for a Microsoft Project plan: % complete vs. expected, forecast vs. baseline finish, late tasks, tasks behind schedule, biggest slips, critical path (with float), milestones, over-allocated resources in the next 6 weeks, cost vs. baseline, and a suggested RAG status.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, statusDate: { type: 'string', description: 'YYYY-MM-DD. Defaults to the plan\'s status date, else today.' } }, required: ['path'] },
    run: (a) => project.analyze(resolveIn(a.path), a.statusDate),
  },
  {
    name: 'query_plan',
    description: 'Answer a question about a Microsoft Project plan with exact task rows, calculated by code. Combine any filters (AND): a WBS branch or summary task ("under"), a person ("owner"), words in the name or notes, status (late, behind, not_started, in_progress, complete, should_have_started), critical path only, milestones only, slipped more than N working days vs. baseline, a date window (tasks active, starting or finishing in it), what a task depends on or what depends on it (relatedTo, any number of links away), and what changed since the last saved version or a date. Use it for questions like "what\'s late in Testing?", "what does Go-live depend on that is at risk?", "what is Priya doing in the next 2 weeks?" or "what moved since last week?". Prefer it over read_project_plan for questions about part of a plan.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The project plan' },
        under: { type: 'string', description: 'WBS number (e.g. "5") or summary task name; includes everything beneath it' },
        owner: { type: 'string', description: 'Part of a resource name' },
        text: { type: 'string', description: 'Words in the task name or notes' },
        status: { type: 'array', items: { type: 'string', enum: ['late', 'behind', 'not_started', 'in_progress', 'complete', 'should_have_started'] } },
        critical: { type: 'boolean', description: 'Only incomplete tasks with zero float' },
        milestones: { type: 'boolean' },
        slippedMoreThan: { type: 'number', description: 'Working days later than baseline finish' },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
        dateMode: { type: 'string', enum: ['active', 'starting', 'finishing'], description: 'How from/to apply (default active)' },
        relatedTo: { type: 'object', properties: { task: { type: 'string', description: 'Task ID or name' }, direction: { type: 'string', enum: ['upstream', 'downstream'], description: 'upstream = what it depends on; downstream = what depends on it' }, depth: { type: 'number', description: 'Max links away (default all)' } }, required: ['task'] },
        changedSince: { type: 'string', description: '"last" for the previous saved version, or YYYY-MM-DD for the version saved on or before that date' },
        includeSummaries: { type: 'boolean', description: 'Include summary rows (default false)' },
        statusDate: { type: 'string', description: 'YYYY-MM-DD; defaults to the plan\'s status date' },
        sort: { type: 'string', enum: ['id', 'start', 'finish', 'slip', 'float'] },
        limit: { type: 'number', description: 'Max rows (default 50)' },
      },
      required: ['path'],
    },
    run: (a) => { const f = resolveIn(a.path); return project.queryPlan(f, a, rootOf(f)); },
  },
  {
    name: 'plan_change_log',
    description: 'Compare a Microsoft Project plan with an earlier version (the last saved one, the one on or before a date, or a file you name) and produce the change log: every change sorted into material (moves a milestone or the finish, critical-path or large date moves, dependency logic changes, added or removed work that matters) or administrative (renames, notes, resources, small date moves), each with the reason it is material, plus milestone movement and the project finish. Progress updates are only counted. Read-only. Use it for the monthly change log or "what changed since the last baseline?".',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The current plan' }, against: { type: 'string', description: '"last" (default) or YYYY-MM-DD: compare with the saved version on or before that date' }, compareFile: { type: 'string', description: 'Optional: an earlier version of the plan to compare with, instead of the saved history' }, thresholdDays: { type: 'number', description: 'Working days of date movement that count as material for non-critical tasks (default 3)' }, statusDate: { type: 'string' } }, required: ['path'] },
    run: (a) => { const f = resolveIn(a.path); return project.changeLog(f, { ...a, compareFile: a.compareFile ? resolveIn(a.compareFile) : undefined }, rootOf(f)); },
  },
  {
    name: 'plan_lookahead',
    description: 'Forward-looking readout from a Microsoft Project plan for the coming week (or N days), grouped by workstream: tasks starting, tasks finishing, milestones, late carry-overs, and unfinished work these tasks are waiting on (from other workstreams or overdue). Read-only. Use it for "what do teams need on their radar next week?".',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, from: { type: 'string', description: 'YYYY-MM-DD; default the day after the status date' }, days: { type: 'number', description: 'Window length in days (default 7)' }, under: { type: 'string', description: 'Limit to a WBS branch or summary task' }, owner: { type: 'string', description: 'Limit to a person' }, statusDate: { type: 'string' } }, required: ['path'] },
    run: (a) => project.lookahead(resolveIn(a.path), a),
  },
  {
    name: 'plan_progress_from_backlog',
    description: "Propose % complete for Microsoft Project tasks from an Azure DevOps backlog export (.xlsx or .csv from a work-item query with ID, State, Tags and optionally Story Points). Items are linked to plan tasks by a tag such as MPP-23 (tagPrefix changes MPP), by a mapping sheet, or by a Plan task column. Each task's % complete is calculated from its items' states (or story points), items removed from the backlog are ignored, and a % that would go down is held back for confirmation. Also returns data-quality findings: items not linked to any task, links to tasks that do not exist or are summary tasks, unknown states, stale in-progress items, and plan tasks that should be moving but have no items. Read-only: show the proposals, and after approval pass them to update_project_plan.",
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The project plan' }, backlog: { type: 'string', description: 'The Azure DevOps work-item export (.xlsx/.csv)' }, tagPrefix: { type: 'string', description: 'Tag prefix that links an item to a plan task (default MPP, e.g. MPP-23)' }, basis: { type: 'string', enum: ['state', 'points'], description: 'Weight items equally by state (default) or by story points' }, stateMap: { type: 'object', description: 'Override the % counted as done for a state, e.g. {"Ready for test": 90}' }, staleDays: { type: 'number', description: 'Days without a change before an in-progress item is called stale (default 14)' }, allowDecrease: { type: 'boolean', description: 'Also propose lower percentages (default false)' }, statusDate: { type: 'string' } }, required: ['path', 'backlog'] },
    run: (a) => backlog.progressFromBacklog(resolveIn(a.path), resolveIn(a.backlog), a),
  },
  {
    name: 'model_scenario',
    description: 'Model a "what if" delivery scenario on a copy of a Microsoft Project plan, without changing it. Changes: add or take off working days on a task (durationDelta), hold a task until a date (startNoEarlierThan), add or take away capacity for a person (resource + unitsDelta, e.g. 0.5 = another person at half time, optionally on one task), or remove a dependency (removeDependency {from, to}). The plan is rescheduled forward through its links (FS/SS/FF/SF with lags, Monday to Friday) and compared with the same calculation without the changes: milestone and project-finish movement in working days, tasks that move, the new critical path (who joined and left it), and people newly over-allocated. Returns planUpdates in the shape update_project_plan takes, for saving an approved scenario as an "(updated)" copy. Call it once per named scenario. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The project plan' },
        name: { type: 'string', description: 'Scenario name, e.g. "UAT slips two weeks"' },
        changes: { type: 'array', items: { type: 'object', properties: {
          task: { type: 'string', description: 'Task ID or name' },
          durationDelta: { type: 'number', description: 'Working days added (negative to shorten). On a milestone it moves the milestone' },
          startNoEarlierThan: { type: 'string', description: 'YYYY-MM-DD' },
          resource: { type: 'string', description: 'Person, for a capacity change' },
          unitsDelta: { type: 'number', description: 'Capacity added to that person\'s unfinished tasks (1 = one more full-time person, -0.5 = half a person fewer)' },
          removeDependency: { type: 'object', properties: { from: { type: 'string', description: 'Predecessor task ID or name' }, to: { type: 'string', description: 'Successor task ID or name' } }, required: ['from', 'to'] },
        } } },
        statusDate: { type: 'string', description: 'YYYY-MM-DD; defaults to the plan status date' },
      },
      required: ['path', 'changes'],
    },
    run: (a) => scenario.runScenario(resolveIn(a.path), a.changes || [], { name: a.name, statusDate: a.statusDate }),
  },
  {
    name: 'analyze_capacity',
    description: 'Check team capacity against demand. Reads a capacity workbook (a sheet with Person, Role, Hours per week and Availability %; optional Leave sheet with Person, From, To, Reason; optional Sprints sheet with Sprint, Start, End), the plan\'s assignments and, optionally, an Azure DevOps backlog export (Iteration Path, Assigned To, Remaining Work, Story Points). Returns weekly demand vs. capacity per person and role, conflicts (overloaded weeks, leave during assigned work with critical-path tasks first, overloaded sprints), estimate outliers (story points at least double or half the median for the same work item type), open items without an estimate, and data-quality gaps (people in the plan or backlog but not in the capacity file). Every row cites its cell or plan task. Read-only.',
    inputSchema: { type: 'object', properties: {
      capacity: { type: 'string', description: 'The team capacity workbook' },
      plan: { type: 'string', description: 'Optional Microsoft Project plan, for weekly demand and leave clashes' },
      backlog: { type: 'string', description: 'Optional Azure DevOps work-item export, for sprint demand and estimate outliers' },
      from: { type: 'string', description: 'YYYY-MM-DD; default the plan status date (the window starts on that Monday)' },
      weeks: { type: 'number', description: 'Weeks to cover (default 8, max 26)' },
      hoursPerPoint: { type: 'number', description: 'Hours per story point for items with no Remaining Work (default: not converted)' },
      tagPrefix: { type: 'string' },
    }, required: ['capacity'] },
    run: (a) => capacity.analyzeCapacity(resolveIn(a.capacity), { plan: a.plan ? resolveIn(a.plan) : null, backlog: a.backlog ? resolveIn(a.backlog) : null, from: a.from, weeks: a.weeks, hoursPerPoint: a.hoursPerPoint, tagPrefix: a.tagPrefix }),
  },
  {
    name: 'get_status_facts',
    description: 'Calculate the weekly status facts for a Microsoft Project plan, optionally with a RAID log: overall RAG with the rule-based reasons, schedule and cost vs. baseline, milestones with variance and movement since the last saved version (plus the unfinished work each depends on), what changed since then, late and behind tasks, over-allocation, overdue RAID items, and the top open risks and issues. The RAID log is read from the newest approved copy next to the one you pass (an "(updated)" file from the huddle flow, never a "(proposed)" review copy); raidInput says which file was used and lists huddle changes still pending review, which are not in the facts. With an Azure DevOps backlog export it adds delivery progress: items by state per epic (Parent/Epic column, else plan workstream), story points done, open items on late or behind plan tasks, and started critical-path tasks with items not yet started (which raises the rating to at least Amber). Every fact has a source reference (plan task, RAID cell or backlog cell). Read-only. Use it before writing a status summary, then pass your summary to build_status_report.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The project plan' }, raid: { type: 'string', description: 'Optional RAID log workbook (.xlsx/.csv)' }, backlog: { type: 'string', description: 'Optional Azure DevOps work-item export (.xlsx/.csv), items tagged MPP-<task ID>' }, tagPrefix: { type: 'string', description: 'Tag prefix linking items to plan tasks (default MPP)' }, statusDate: { type: 'string', description: 'YYYY-MM-DD; defaults to the plan status date' } }, required: ['path'] },
    run: async (a) => { const f = resolveIn(a.path); const m = await status.buildModel(f, { raid: a.raid ? resolveIn(a.raid) : null, backlog: a.backlog ? resolveIn(a.backlog) : null, tagPrefix: a.tagPrefix, root: rootOf(f), statusDate: a.statusDate }); delete m.ai; return m; },
  },
  {
    name: 'build_status_report',
    description: 'Write the weekly status pack into "Status reports/<status date>/": status.json (the status model, with a Delivery progress block when a backlog export is given), a detailed status report (Markdown, which can be saved as Word) and a one-page executive dashboard (HTML, with milestones you can open to see the work they depend on). All facts are calculated from the files. Your narrative and decisionsNeeded are shown separately and labelled as AI-written; if the narrative names a different RAG rating from the calculated one, the pack flags it. Everything is saved as a Draft for PMO review.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The project plan' }, raid: { type: 'string', description: 'Optional RAID log workbook' }, backlog: { type: 'string', description: 'Optional Azure DevOps work-item export, for the Delivery progress section' }, tagPrefix: { type: 'string' }, statusDate: { type: 'string' }, narrative: { type: 'string', description: '3 to 5 sentences for executives, based only on get_status_facts' }, decisionsNeeded: { type: 'array', items: { type: 'string' }, description: 'Decisions or support needed from leadership, each citing the task or RAID ID' } }, required: ['path'] },
    run: write((a) => { const f = resolveIn(a.path); return status.buildReport(f, { raid: a.raid ? resolveIn(a.raid) : null, backlog: a.backlog ? resolveIn(a.backlog) : null, tagPrefix: a.tagPrefix, root: rootOf(f), statusDate: a.statusDate, narrative: a.narrative, decisionsNeeded: a.decisionsNeeded }); }),
  },
  {
    name: 'build_video_briefing',
    description: 'Make a two-minute narrated briefing from the status facts of a Microsoft Project plan (and optional RAID log): a self-running PowerPoint deck with the narration spoken by Windows speech, saved in "Briefings/<status date> - <Executive|Team|Decisions>/" with briefing.json, the narration (audio/NN.wav) and captions (.vtt, .srt). Code writes every spoken fact from the status model. You may give one sentence of tone per slide in narrative (slide ids: title, rag, milestones, changes, risks, decisions, late, actions, next, close) without numbers, dates or IDs: a line with a number, date or ID that is not on that slide is rejected (narrativeRejected) and never spoken; report rejected lines to the person. kind "decisions" briefs the decisions taken since a date, from the RAID log and an ADR folder; its slide ids are title, decisions-1, decisions-2, decisions-3 (up to three decisions each) and close. kind "onboarding" narrates a saved ten-minute version (about four minutes, saved in "Briefings/<date made> - Onboarding <Role>/"): give pack (the saved "Onboarding/<Role> - pack.json") or role, and no plan; make the ten-minute version first with build_onboarding_pack if there is none. Its slide ids are title, purpose, dates, how-we-work, decisions, people, path, close; each section\'s "In short" summary is spoken only when its numbers, dates and IDs are on that slide. Tell the person which slides were dropped and why. video says whether an MP4 can be made from the deck later (it needs PowerPoint).',
    inputSchema: { type: 'object', properties: {
      plan: { type: 'string', description: 'The project plan (.mpp/.xml); required unless kind is onboarding' },
      raid: { type: 'string', description: 'Optional RAID log workbook' },
      backlog: { type: 'string', description: 'Optional Azure DevOps work-item export' },
      kind: { type: 'string', enum: ['status', 'decisions', 'onboarding'], description: 'status (default), decisions, or onboarding (the ten-minute version)' },
      pack: { type: 'string', description: 'For kind onboarding: the saved ten-minute version, "Onboarding/<Role> - pack.json"' },
      role: { type: 'string', description: 'For kind onboarding, instead of pack: the role (id or name) whose saved ten-minute version to use' },
      audience: { type: 'string', enum: ['executive', 'team'], description: 'executive (default) or team' },
      since: { type: 'string', description: 'YYYY-MM-DD: for kind decisions, decisions taken on or after this date' },
      adrs: { type: 'string', description: 'Optional ADR folder, for kind decisions' },
      voice: { type: 'string', description: 'Optional voice: "Lumen narrator" (the voice of the Lumen videos, once downloaded in Settings) or a Windows voice name; default from Settings, else the Lumen narrator when downloaded, else Microsoft Mark or the first English voice (a French Windows voice for language fr)' },
      language: { type: 'string', enum: ['en', 'fr'], description: 'en (default) or fr' },
      narrative: { type: 'object', additionalProperties: { type: 'string' }, description: '{ "<slide id>": "one sentence of tone, no numbers" }' },
      statusDate: { type: 'string', description: 'YYYY-MM-DD; defaults to the plan status date' },
    } },
    run: write((a) => {
      if (a.kind === 'onboarding') return onboardingVideo(a);
      if (!a.plan) throw friendly('Give the project plan (.mpp or .xml) for the briefing.');
      const f = resolveIn(a.plan);
      return briefingDeck.buildVideoBriefing(f, {
        raid: a.raid ? resolveIn(a.raid) : null, backlog: a.backlog ? resolveIn(a.backlog) : null, adrs: a.adrs ? resolveIn(a.adrs) : null, root: rootOf(f),
        kind: a.kind === 'decisions' ? 'decisions' : 'status', audience: a.audience === 'team' ? 'team' : 'executive', since: a.since, voice: a.voice,
        language: a.language === 'fr' ? 'fr' : 'en', narrative: a.narrative, statusDate: a.statusDate, settings: briefingSettings(),
      });
    }),
  },
  {
    name: 'read_transcript',
    description: 'Read a meeting transcript (Teams .vtt, a Teams transcript saved as Word .docx, or a .txt/.md file) as numbered turns with time, speaker and text. Use it before proposing RAID log updates or change impacts from an interview, and quote from it word for word.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The transcript file' } }, required: ['path'] },
    run: (a) => { const segs = raid.readTranscript(resolveIn(a.path)); return { file: path.basename(a.path), turns: segs.length, speakers: [...new Set(segs.map((s) => s.speaker).filter(Boolean))], transcript: segs.map((s) => `[${s.n}] ${s.time ? s.time + ' ' : ''}${s.speaker ? s.speaker + ': ' : ''}${s.text}`).join('\n') }; },
  },
  {
    name: 'propose_raid_updates',
    description: 'Propose RAID log changes from a meeting transcript, for a person to approve. Saves "<RAID log> (proposed).xlsx" with the changes highlighted (green = new row, yellow = changed cell) and a "Proposed changes" sheet listing each change with its transcript evidence and an "Approve? (Yes/No)" column. The original RAID log is not changed. Each proposal must include evidence.quote copied word for word from the transcript (at least 4 words); proposals whose quote cannot be found are rejected. Also returns meeting checks such as new actions with no owner or due date.',
    inputSchema: {
      type: 'object',
      properties: {
        raid: { type: 'string', description: 'The RAID log workbook' },
        transcript: { type: 'string', description: 'The meeting transcript' },
        meetingDate: { type: 'string', description: 'YYYY-MM-DD; used as the Raised date for new items' },
        proposals: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              change: { type: 'string', enum: ['add', 'update', 'close'] },
              kind: { type: 'string', enum: ['risk', 'issue', 'action', 'decision', 'dependency', 'assumption'] },
              id: { type: 'string', description: 'Existing ID, for update or close' },
              fields: { type: 'object', description: 'Only what the meeting supports', properties: { title: { type: 'string' }, owner: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD (due, next review or needed-by date)' }, status: { type: 'string' }, action: { type: 'string', description: 'Mitigation or action; added to any existing text' }, priority: { type: 'string' }, probability: { type: 'string', description: 'H/M/L' }, impact: { type: 'string', description: 'H/M/L' }, category: { type: 'string' }, date: { type: 'string' } } },
              evidence: { type: 'object', properties: { quote: { type: 'string', description: 'At least 4 words copied exactly from the transcript' } }, required: ['quote'] },
              reason: { type: 'string', description: 'One line on why, especially when linking to an existing item' },
            },
            required: ['change', 'kind', 'evidence'],
          },
        },
      },
      required: ['raid', 'transcript', 'proposals'],
    },
    run: write((a) => raid.propose(resolveIn(a.raid), resolveIn(a.transcript), a.proposals || [], { meetingDate: a.meetingDate })),
  },
  {
    name: 'apply_raid_updates',
    description: 'Apply only the approved changes from a reviewed "<RAID log> (proposed).xlsx" (rows marked Yes in "Approve?") to "<RAID log> (updated).xlsx". Refuses if any row is not marked Yes or No. Only call this after the person says they have reviewed the proposed workbook. The original RAID log is never overwritten.',
    inputSchema: { type: 'object', properties: { proposed: { type: 'string', description: 'The reviewed "(proposed)" workbook' } }, required: ['proposed'] },
    run: write((a) => raid.applyApproved(resolveIn(a.proposed))),
  },
  {
    name: 'propose_change_impacts',
    description: 'Propose change impacts from stakeholder interview transcripts, for a change lead to approve. Each impact needs a stakeholder group, business process, change description, impact level (H/M/L) and evidence.quote copied word for word from a transcript (at least 4 words); impacts whose quote cannot be found are rejected, and the speaker and time are taken from the transcript. Saves "<CIA> (proposed).xlsx" (or "Change impacts (proposed).xlsx" next to the first transcript when no CIA workbook is given) with the new rows highlighted, Status Proposed, and a "Proposed changes" sheet with an "Approve? (Yes/No)" column. The original CIA workbook is not changed.',
    inputSchema: {
      type: 'object',
      properties: {
        transcripts: { type: 'array', items: { type: 'string' }, description: 'Interview transcripts (.vtt, .docx or .txt)' },
        cia: { type: 'string', description: 'Optional CIA workbook to add to (e.g. the CIA template)' },
        interviewDate: { type: 'string', description: 'YYYY-MM-DD, recorded with the source' },
        impacts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              stakeholderGroup: { type: 'string' },
              role: { type: 'string', description: 'Affected roles, comma-separated, if the interview names them' },
              process: { type: 'string', description: 'Business process that changes' },
              change: { type: 'string', description: 'What changes for these people, in one sentence' },
              level: { type: 'string', enum: ['H', 'M', 'L'], description: 'H = new skills or way of working; M = changed steps or tools; L = awareness only' },
              skillGap: { type: 'string', description: 'Optional skill gap or training need' },
              trainingType: { type: 'string', description: 'Optional, e.g. instructor-led, job aid' },
              evidence: { type: 'object', properties: { quote: { type: 'string', description: 'At least 4 words copied exactly from a transcript' } }, required: ['quote'] },
              reason: { type: 'string' },
            },
            required: ['stakeholderGroup', 'process', 'change', 'level', 'evidence'],
          },
        },
      },
      required: ['transcripts', 'impacts'],
    },
    run: write((a) => change.proposeImpacts([].concat(a.transcripts || a.transcript || []).map((t) => resolveIn(t)), a.cia ? resolveIn(a.cia) : null, a.impacts || [], { interviewDate: a.interviewDate })),
  },
  {
    name: 'apply_change_impacts',
    description: 'Write only the approved impacts (rows marked Yes in "Approve?") from a reviewed "(proposed)" CIA workbook to "<CIA> (updated).xlsx" with Status Approved. Refuses if any row is not marked Yes or No. Only call this after the person says they have reviewed the proposed workbook. The original is never overwritten.',
    inputSchema: { type: 'object', properties: { proposed: { type: 'string', description: 'The reviewed "(proposed)" workbook' } }, required: ['proposed'] },
    run: write((a) => change.applyImpacts(resolveIn(a.proposed))),
  },
  {
    name: 'consolidate_cia',
    description: 'Consolidate several Change Impact Assessment workbooks (every sheet with Stakeholder group, Change description and Impact level columns). Merges duplicate impacts (same stakeholder group and process, similar description; the higher level is kept), leaves out Rejected impacts, builds a heat map of stakeholder group by impact level, and derives training needs (TNA: group, role, headcount, skill gap, training type, priority) from approved impacts, using an optional role list for groups without named roles. Saves "CIA - consolidated.xlsx" (sheets Consolidated impacts, Heat map, TNA, Merged duplicates, Sources) and "Training actions - ADO import.xlsx" (one Task per role and training type). Never overwrites; source workbooks are not changed. Every impact cites its file and cell.',
    inputSchema: { type: 'object', properties: {
      files: { type: 'array', items: { type: 'string' }, description: 'CIA workbooks to consolidate' },
      roles: { type: 'string', description: 'Optional role list workbook (Role, Stakeholder group, Headcount)' },
      output: { type: 'string', description: 'Optional output path (default "CIA - consolidated.xlsx" next to the first file)' },
    }, required: ['files'] },
    run: write((a) => change.consolidateCia((a.files || []).map((f) => resolveIn(f)), { roles: a.roles ? resolveIn(a.roles) : undefined, output: outputIn(a.output) })),
  },
  {
    name: 'check_terminology',
    description: 'Bilingual QA: compare an English document with its French version (.docx, .md or .txt) against an EN/FR terminology sheet (columns English and Français; optional Do not translate). Paragraphs are aligned first. Reports glossary terms translated differently from the approved French term, English left in the French text, numbers, dates, amounts and IDs that differ between the versions, and paragraphs missing from either version, each with paragraph numbers and excerpts. Read-only. It is a machine check: a translator still reviews the French.',
    inputSchema: { type: 'object', properties: {
      english: { type: 'string', description: 'The approved English document' },
      french: { type: 'string', description: 'The French version or draft' },
      glossary: { type: 'string', description: 'The EN/FR terminology workbook' },
    }, required: ['english', 'french'] },
    run: (a) => glossary.checkTerminology(resolveIn(a.english), resolveIn(a.french), a.glossary ? resolveIn(a.glossary) : null),
  },
  {
    name: 'save_draft_document',
    description: 'Save AI-written Markdown (training material, job aids, FAQs, knowledge checks, a French draft) as a draft document: .md, .docx (Word), .pptx (PowerPoint), or .md with a Word copy (word: true) and/or a PowerPoint copy (powerpoint: true). The label is put at the top (default "Draft (AI) for review"; for French drafts use "Machine-drafted, needs translator review"; on a deck it is on the title slide) and the sources it cites are listed at the end (a Sources slide in a deck). PowerPoint takes a deck outline: "# Deck title" and an optional subtitle line, then one "## Slide title" per slide with bullets (nested allowed), short tables or paragraphs, then a line starting "Notes:" whose text up to the next heading becomes the speaker notes. Long slides continue on "(cont.)" slides. An optional Word template gives the program styles; a deck uses the program PowerPoint template (deckTemplate, else the project\'s Templates/… Deck Template.potx when there is one). Never overwrites: a numbered copy is saved instead. Warns when nothing cites a source.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'Output path ending in .md, .docx or .pptx, e.g. "Training/Processing officer - job aid.md"' },
      markdown: { type: 'string' },
      label: { type: 'string' },
      sources: { type: 'array', items: { type: 'string' }, description: 'Approved sections this draft is based on, e.g. "CIA - consolidated.xlsx › TNA!A3"' },
      word: { type: 'boolean', description: 'Also save a Word copy of a .md draft' },
      powerpoint: { type: 'boolean', description: 'Also save a PowerPoint deck (.pptx) of a .md deck outline' },
      template: { type: 'string', description: 'Optional Word template (.dotx/.docx)' },
      deckTemplate: { type: 'string', description: 'Optional PowerPoint template (.potx/.pptx). Default: the project\'s Templates/… Deck Template.potx when there is one' },
      title: { type: 'string' },
      version: { type: 'string', description: 'Version for a Word template {{version}} field (default "Draft")' },
      approver: { type: 'string', description: 'Only when the person tells you who approved it (default "Not yet approved")' },
    }, required: ['path', 'markdown'] },
    run: write((a) => { const out = outputIn(a.path); if (!out) throw Object.assign(new Error('A file path is required.'), { friendly: true }); fs.mkdirSync(path.dirname(out), { recursive: true }); return change.saveDraft(out, a.markdown, { label: a.label, sources: a.sources, word: !!a.word, powerpoint: !!a.powerpoint, template: a.template ? resolveIn(a.template) : undefined, deckTemplate: a.deckTemplate ? resolveIn(a.deckTemplate) : undefined, root: rootOf(out), title: a.title, version: a.version, approver: a.approver }); }),
  },
  {
    name: 'check_readiness',
    description: 'Release readiness check of a checklist workbook (columns like Gate item, Environment STE/UAT/STG/PRD, Owner, Due, Evidence, Status, Must have; an optional "Go-live date" cell). Checks that every evidence reference is a file in the chat folder (project folder or other folder) that holds the checklist (by path, then by file name; links are not checked). Rates Red/Amber/Green with the rule: Red if a must-have item is marked complete without its evidence, a must-have item is overdue, or must-have items are open 10 days or fewer before go-live; Amber if anything is open, missing evidence or unowned. Returns findings by environment, each citing its Sheet!Cell. Read-only.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The readiness checklist (.xlsx/.csv)' },
      goLive: { type: 'string', description: 'YYYY-MM-DD; default the checklist\'s "Go-live date" cell' },
      asOf: { type: 'string', description: 'YYYY-MM-DD (default today)' },
      redDays: { type: 'number', description: 'Open must-have items this many days or fewer before go-live make it Red (default 10)' },
    }, required: ['path'] },
    run: (a) => { const f = resolveIn(a.path); return release.readinessCheck(f, { root: rootOf(f), goLive: a.goLive, asOf: a.asOf, redDays: a.redDays }); },
  },
  {
    name: 'cutover_status',
    description: 'Live cutover status from a run-sheet workbook (ID, Step, Owner, Planned start, Planned end or Duration, Depends on, Actual start, Actual end, optional Forecast end, Status). Reports late steps, steps that should have started, blocked steps, the critical path to the projected finish (worked out from the dependencies and actuals), the next steps due, and the projected vs. planned finish with a Red/Amber/Green rating. Times are read as typed. With snapshot: true (needs "Create & edit files") it also saves the summary as Cutover/<date time>.md. The run-sheet is never changed.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The cutover run-sheet' },
      asOf: { type: 'string', description: 'YYYY-MM-DD HH:MM (default now)' },
      aheadMinutes: { type: 'number', description: 'List steps planned to start within this many minutes (default 60)' },
      toleranceMinutes: { type: 'number', description: 'A projected finish later than plan by more than this is Red (default 30)' },
      snapshot: { type: 'boolean', description: 'Also save Cutover/<date time>.md' },
    }, required: ['path'] },
    run: async (a) => {
      const f = resolveIn(a.path);
      const r = await release.cutoverStatus(f, { asOf: a.asOf, aheadMinutes: a.aheadMinutes, toleranceMinutes: a.toleranceMinutes, snapshotDir: a.snapshot && !READ_ONLY ? path.join(rootOf(f), 'Cutover') : undefined });
      if (a.snapshot && READ_ONLY) r.warnings.push('The snapshot was not saved because editing files is turned off for this chat. Switch "What can Lumen do?" to "Create & edit files" to save it.');
      return r;
    },
  },
  {
    name: 'hypercare_trends',
    description: 'Hypercare trends from a defect export (Azure DevOps query as .xlsx/.csv, with Created Date and ideally Closed Date): weekly opened, closed, open at week end and average age, by severity, plus a Pass/Fail for each exit criterion, e.g. "No Sev1 open for 10 days", "No Sev2 open" (SevN means N or worse), "Fewer than 10 open defects", "No open defect older than 14 days", "Open defects falling for 2 weeks". Includes the analyze_defects triage headline. Every defect cites its Sheet!Cell. Read-only.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The defect export' },
      exitCriteria: { type: 'array', items: { type: 'string' }, description: 'Hypercare exit criteria in plain words (default: no Sev1 open for 10 days, no Sev2 open, fewer than 10 open, open defects falling for 2 weeks)' },
      asOf: { type: 'string', description: 'YYYY-MM-DD (default today)' },
      start: { type: 'string', description: 'Hypercare start date YYYY-MM-DD (default the first defect)' },
    }, required: ['path'] },
    run: (a) => release.hypercareTrends(resolveIn(a.path), { exitCriteria: a.exitCriteria, asOf: a.asOf, start: a.start }),
  },
  {
    name: 'index_adrs',
    description: 'Index the architecture decision records (ADRs) in a folder (MADR or Nygard style Markdown: title, status, date, context, decision, consequences, supersedes / superseded by). Flags ADRs with no status, superseded ADRs that are still referenced (by other ADRs or by the documents you pass), supersede links that disagree with the status, references to ADRs that do not exist, and decisions that look duplicated. Read-only.',
    inputSchema: { type: 'object', properties: {
      folder: { type: 'string', description: 'The ADR folder, e.g. "Architecture/ADRs"' },
      referencedIn: { type: 'array', items: { type: 'string' }, description: 'Optional design documents to scan for references to superseded ADRs' },
    }, required: ['folder'] },
    run: (a) => { const f = resolveIn(a.folder); return governance.readAdrs(f, { root: rootOf(f), referencedIn: (a.referencedIn || []).map((p) => resolveIn(p)) }); },
  },
  {
    name: 'check_consistency',
    description: 'Architecture consistency check across design documents (solution blueprint, FDD, TDD, API specs; .md/.docx/.txt). Pulls out named components, APIs and integrations (from table columns like Component/Platform/Service/API and from component sections), endpoints (GET /path…) and standards (WCAG, ISO, PCI DSS…), and reports names one document uses that the others never mention, standards cited with different versions, references to unknown or superseded ADRs (with adrs), and entities or fields the data model does not have (with dataModel). Each finding cites the file and heading. Pattern-based evidence for your review, not a verdict. Read-only.',
    inputSchema: { type: 'object', properties: {
      documents: { type: 'array', items: { type: 'string' }, description: 'Design documents to compare (two or more)' },
      adrs: { type: 'string', description: 'Optional ADR folder' },
      dataModel: { type: 'string', description: 'Optional data model workbook (Entities sheet with Entity; Attributes sheet with Entity and Attribute)' },
    }, required: ['documents'] },
    run: (a) => { const docs = (a.documents || []).map((p) => resolveIn(p)); return governance.checkConsistency(docs, { root: rootFor(docs), adrs: a.adrs ? resolveIn(a.adrs) : undefined, dataModel: a.dataModel ? resolveIn(a.dataModel) : undefined }); },
  },
  {
    name: 'assemble_gate_pack',
    description: 'Assemble a stage-gate pack. For each required artefact it takes the latest APPROVED version (Lumen\'s lifecycle approval stamp, a "Status: Approved" line, or Approver properties on a Word file; versioned siblings like "v1.0"/"v1.1" are compared) and leaves newer unapproved drafts out. Writes only into "Gate packs/<gate>/": a combined Word pack, an index (artefacts, approval status, open items), an open-item log workbook and copies of the included artefacts. Lists missing artefacts and open approvals. Give the gate definition inline or as a JSON file (manifest).',
    inputSchema: { type: 'object', properties: {
      manifest: { type: 'string', description: 'Optional gate definition JSON file, e.g. "Architecture/Design gate.json" ({ gate, artefacts: [{ name, path, required }], approvals: [{ role, artefact }], openItems })' },
      gate: { type: 'string', description: 'Gate name, e.g. "Design gate"' },
      artefacts: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string', description: 'File or folder' }, required: { type: 'boolean' } } }, description: 'Required artefacts' },
      approvals: { type: 'array', items: { type: 'object', properties: { role: { type: 'string' }, artefact: { type: 'string', description: 'Artefact whose approval counts for this role' }, approver: { type: 'string' }, date: { type: 'string' } } }, description: 'Required approvals. Only give approver and date when the person tells you they were recorded.' },
      openItems: { type: 'array', items: { type: 'string' } },
      raid: { type: 'string', description: 'Optional RAID log: its open Medium/High items are added to the open items' },
      template: { type: 'string', description: 'Optional Word template, e.g. "Templates/TDD Template.dotx"' },
    } },
    run: write(async (a) => {
      let m = {};
      if (a.manifest) { try { m = JSON.parse(fs.readFileSync(resolveIn(a.manifest), 'utf8')); } catch (e) { throw Object.assign(new Error(e.friendly ? e.message : `The gate definition "${a.manifest}" is not valid JSON: ${e.message}`), { friendly: true }); } }
      const manifest = { gate: a.gate || m.gate, artefacts: a.artefacts || m.artefacts, approvals: a.approvals || m.approvals, openItems: a.openItems || m.openItems };
      for (const x of manifest.artefacts || []) if (x && x.path) resolveIn(x.path, { mustExist: false });
      return governance.assembleGatePack(manifest, { root: ROOT, raid: a.raid ? resolveIn(a.raid) : undefined, template: a.template ? resolveIn(a.template) : undefined });
    }),
  },
  {
    name: 'propose_inventory_updates',
    description: 'Propose updates to a technical inventory workbook (solution components, APIs, integrations, dependencies) from delivery changes: an Azure DevOps export (.xlsx/.csv with Title), git log --name-only output saved as a text file, an ADR folder (accepted decisions) and design documents. Proposes rows to add (new components), change (last changed date, or a review) and retire (retire/decommission/replace wording), each with its evidence. Writes "<inventory> (proposed).xlsx" with the rows highlighted and a "Proposed changes" sheet with an "Approve? (Yes/No)" column. The inventory itself is never changed.',
    inputSchema: { type: 'object', properties: {
      inventory: { type: 'string', description: 'The technical inventory workbook' },
      adoExports: { type: 'array', items: { type: 'string' } },
      gitLogs: { type: 'array', items: { type: 'string' }, description: 'Text files with git log --name-only output' },
      adrs: { type: 'string', description: 'ADR folder' },
      documents: { type: 'array', items: { type: 'string' }, description: 'Design documents' },
    }, required: ['inventory'] },
    run: write((a) => { const f = resolveIn(a.inventory); return governance.diffInventory(f, { adoExports: (a.adoExports || []).map((p) => resolveIn(p)), gitLogs: (a.gitLogs || []).map((p) => resolveIn(p)), adrs: a.adrs ? resolveIn(a.adrs) : undefined, documents: (a.documents || []).map((p) => resolveIn(p)) }, { root: rootOf(f) }); }),
  },
  {
    name: 'analyze_controls',
    description: 'Security control analysis for SA&A. Reads the program\'s control catalogue workbook (Control ID, Family, Title, Statement, Baseline/Profile) and the SCTM (Control ID, Applicability, Implementation statement, Responsible party, Design reference, Evidence references, Status Planned/Implemented/Gap). Reports catalogue coverage (controls in the profile not yet in the SCTM), statements whose design reference is not a real heading in the FDD/TDD you pass (needs input), applicable controls with no statement, gaps, and with an evidence folder: per control the evidence found (by control ID in the file name, an evidence index workbook in the folder, or the SCTM reference), missing evidence (named but not there, or an implemented control with none), stale evidence (older than staleDays, from the date in the index or file name) and orphan files. Every finding cites its Sheet!Cell or file. Read-only.',
    inputSchema: { type: 'object', properties: {
      catalogue: { type: 'string', description: 'Control catalogue workbook' },
      sctm: { type: 'string', description: 'SCTM workbook' },
      evidence: { type: 'string', description: 'Optional evidence folder, e.g. "Evidence"' },
      documents: { type: 'array', items: { type: 'string' }, description: 'Optional FDD/TDD documents whose headings the design references must cite' },
      staleDays: { type: 'number', description: 'Evidence older than this many days is stale (default 365)' },
      asOf: { type: 'string', description: 'Date to check against, YYYY-MM-DD (default today)' },
    } },
    run: (a) => { const files = { catalogue: a.catalogue ? resolveIn(a.catalogue) : undefined, sctm: a.sctm ? resolveIn(a.sctm) : undefined, evidence: a.evidence ? resolveIn(a.evidence) : undefined, documents: (a.documents || []).map((p) => resolveIn(p)) }; return controls.analyzeControls(files, { root: rootFor(files.sctm, files.catalogue, files.evidence, files.documents), roots: ROOTS, asOf: a.asOf, staleDays: a.staleDays }); },
  },
  {
    name: 'write_sctm',
    description: 'Propose SCTM rows (implementation statements, applicability, responsible party, design reference, evidence references, status) for an assessor to approve. Saves "<SCTM> (proposed).xlsx" (or "SCTM (proposed).xlsx" next to the catalogue when no SCTM is given) with changed cells highlighted, new rows in green, and a "Proposed changes" sheet with an "Approve? (Yes/No)" column and a design citation check. A statement whose design reference is missing or is not a real heading in the FDD/TDD you pass is marked Status "Needs input". Controls not in the catalogue are rejected. Remediation items (and every Gap row) are saved as "<SCTM> - remediation (ADO import).xlsx". For remediation items only, pass rows: [] with the remediation list: then no "(proposed)" copy is written. The original SCTM is never changed.',
    inputSchema: { type: 'object', properties: {
      sctm: { type: 'string', description: 'The SCTM to propose changes to (optional when starting one)' },
      catalogue: { type: 'string', description: 'Control catalogue workbook (controls not in it are rejected)' },
      documents: { type: 'array', items: { type: 'string' }, description: 'FDD/TDD documents the design references must cite' },
      rows: { type: 'array', items: { type: 'object', properties: {
        control: { type: 'string' }, applicability: { type: 'string', description: 'Applicable, Not applicable, Inherited or Shared' },
        statement: { type: 'string', description: 'Implementation statement, drafted only from the design' }, responsible: { type: 'string' },
        designReference: { type: 'string', description: 'Document and heading the statement is based on, e.g. "Technical Design - Security.md > 3.2 Encryption at rest"' },
        evidence: { type: 'array', items: { type: 'string' } }, status: { type: 'string', description: 'Planned, Implemented, Partially implemented or Gap' }, notes: { type: 'string' },
      }, required: ['control'] } },
      remediation: { type: 'array', items: { type: 'object', properties: { control: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, priority: { type: 'number', description: '1 (highest) to 4' }, owner: { type: 'string' } } }, description: 'Optional remediation items for the Azure DevOps import workbook' },
    } },
    run: write((a) => { const sctm = a.sctm ? resolveIn(a.sctm) : null; return controls.proposeSctm(sctm, a.rows || [], { catalogue: a.catalogue ? resolveIn(a.catalogue) : undefined, documents: (a.documents || []).map((p) => resolveIn(p)), remediation: a.remediation || [], root: rootFor(sctm) }); }),
  },
  {
    name: 'profile_data',
    description: 'Profile a data extract saved in the notebook (.csv or .xlsx, up to 200,000 rows). Per column: inferred type, nulls and null %, distinct count, min/max, top values, pattern classes (e.g. AA9999) and numeric outliers. With a data dictionary (workbook, SQL DDL or JSON Schema) it also checks each field\'s rules: required, type (bad dates and numbers), allowed values, pattern, maximum length, unique, and foreign keys into another extract (found next to the file by entity name, or given in lookups). Each finding has a severity, a count and at most 5 example rows; values in columns that look personal are masked. scripts: true adds PySpark and Spark SQL to re-run the profile on the full table in Fabric. Read-only.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The extract to profile, e.g. "Applications - source extract.csv"' },
      dictionary: { type: 'string', description: 'Optional data dictionary workbook, SQL DDL or JSON Schema with the rules' },
      entity: { type: 'string', description: 'Dictionary entity for this file (default: by file name or matching columns)' },
      sheet: { type: 'string', description: 'Sheet to profile in a workbook (default the first)' },
      lookups: { type: 'object', additionalProperties: { type: 'string' }, description: 'Optional files for foreign keys, e.g. { "CLIENTS": "Clients - source extract.csv" }' },
      scripts: { type: 'boolean', description: 'Also return PySpark and Spark SQL profiling scripts' },
      table: { type: 'string', description: 'Lakehouse table name for the scripts, e.g. "bronze.applications"' },
    }, required: ['path'] },
    run: (a) => { const f = resolveIn(a.path); return data.profileTable(f, { dictionary: a.dictionary ? resolveIn(a.dictionary) : undefined, entity: a.entity, sheet: a.sheet, lookups: Object.fromEntries(Object.entries(a.lookups || {}).map(([k, v]) => [k, resolveIn(v)])), scripts: !!a.scripts, table: a.table, root: rootOf(f) }); },
  },
  {
    name: 'read_schema',
    description: 'Read a schema: SQL DDL (CREATE TABLE, with NOT NULL, PRIMARY KEY, REFERENCES, CHECK IN and -- comments), a JSON Schema (properties, required, enum, pattern, format, $defs) or a data dictionary / data model workbook (Entity, Field, Type, Required, Allowed values, Pattern, Unique, References, Description). Returns each entity with its fields: name, type, type family, nullable, description and rules. Read-only.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The .sql, .json or .xlsx schema file' } }, required: ['path'] },
    run: (a) => data.readSchema(resolveIn(a.path)).then((s) => ({ ...s, file: shown(s.file) })),
  },
  {
    name: 'compare_schemas',
    description: 'Compare a source schema with a target schema (SQL DDL, JSON Schema or data dictionary; e.g. source extract → Silver canonical model, or Silver → Gold). Finds exact, normalized (case and underscores) and fuzzy name matches (abbreviations such as DT, CD, AMT, ADDR expanded), checks type compatibility (compatible, widening, narrowing, conversion, incompatible) and blanks into required fields, and lists the unmatched fields on both sides. Fuzzy matches are suggestions to confirm. Read-only.',
    inputSchema: { type: 'object', properties: {
      source: { type: 'string', description: 'Source schema file' },
      target: { type: 'string', description: 'Target schema file' },
      sourceEntity: { type: 'string', description: 'Source table/entity to compare (default all of them)' },
      targetEntity: { type: 'string', description: 'Target table/entity to compare (default all of them)' },
      threshold: { type: 'number', description: 'Fuzzy name similarity, 0 to 1 (default 0.55)' },
    }, required: ['source', 'target'] },
    run: (a) => data.compareSchemas(resolveIn(a.source), resolveIn(a.target), { sourceEntity: a.sourceEntity, targetEntity: a.targetEntity, threshold: a.threshold }),
  },
  {
    name: 'write_sttm',
    description: 'Save a source-to-target mapping (STTM) workbook: ID, source entity/field/type, transformation rule, target layer (Bronze/Silver/Gold), target entity/field/type, match, DQ rule, Status, Reviewer, notes. Every row is saved as Draft with no reviewer; only a person sets Approved. With source and target schemas, the match evidence is filled in, every unmatched source and target field is added as a "Needs input" row, and "Unmatched fields" and "Match evidence" sheets are added. Never overwrites: a numbered copy is saved instead.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'Output .xlsx path, e.g. "STTM - Applications to Silver.xlsx"' },
      source: { type: 'string', description: 'Optional source schema file (to list unmatched fields)' },
      target: { type: 'string', description: 'Optional target schema file' },
      sourceEntity: { type: 'string' }, targetEntity: { type: 'string' },
      rows: { type: 'array', items: { type: 'object', properties: {
        sourceEntity: { type: 'string' }, sourceField: { type: 'string' }, sourceType: { type: 'string' },
        rule: { type: 'string', description: 'Transformation rule in plain words: direct, trim, upper, parse date format \'yyyy-MM-dd\', cast to decimal(10,2), default \'X\', constant \'X\', or "expr: <PySpark>" / "sql: <Spark SQL>"' },
        targetLayer: { type: 'string', description: 'Bronze, Silver or Gold' }, targetEntity: { type: 'string' }, targetField: { type: 'string' }, targetType: { type: 'string' },
        match: { type: 'string' }, dqRule: { type: 'string', description: 'e.g. not null, in NEW, RENEWAL, AMEND, > 0' }, notes: { type: 'string' },
      } } },
    }, required: ['path'] },
    run: write(async (a) => {
      const out = outputIn(a.path);
      if (!out || !/\.xlsx$/i.test(out)) throw Object.assign(new Error('Save the STTM as an .xlsx file.'), { friendly: true });
      const comparison = a.source && a.target ? await data.compareSchemas(resolveIn(a.source), resolveIn(a.target), { sourceEntity: a.sourceEntity, targetEntity: a.targetEntity }) : undefined;
      const r = await data.writeSttm(out, a.rows || [], { comparison });
      return { ...r, saved: shown(r.saved) };
    }),
  },
  {
    name: 'generate_pipeline_code',
    description: 'Generate pipeline code from the APPROVED rows of an STTM workbook (Status = Approved). For each target layer and table it writes, under "Pipelines/<layer> - <table>/": a PySpark notebook (.py), Spark SQL (CREATE TABLE and INSERT … SELECT), a Data Factory / Fabric pipeline JSON, pytest unit tests and a reconciliation query (row counts and checksums per layer). Plain-word rules are turned into code; any rule it can\'t translate is marked TODO and listed. Rows that are not Approved are refused and listed, and no code is written for them. Never overwrites: numbered copies are saved instead.',
    inputSchema: { type: 'object', properties: {
      sttm: { type: 'string', description: 'The STTM workbook' },
      layer: { type: 'string', description: 'Only rows for this target layer (Bronze, Silver, Gold)' },
      entity: { type: 'string', description: 'Only rows for this target table' },
      outDir: { type: 'string', description: 'Output folder (default "Pipelines")' },
      sourceTables: { type: 'object', additionalProperties: { type: 'string' }, description: 'Lakehouse table per source entity, e.g. { "APPLICATIONS": "bronze.src_applications" }' },
    }, required: ['sttm'] },
    run: write((a) => { const f = resolveIn(a.sttm); return data.generatePipelineCode(f, { layer: a.layer, entity: a.entity, outDir: outputIn(a.outDir), sourceTables: a.sourceTables, root: rootOf(f) }); }),
  },
  {
    name: 'validate_openapi',
    description: 'Validate an OpenAPI 3.0 spec (.yaml, .yml or .json). Checks the structure: info, paths, operations, every $ref resolves, valid response codes with a success response, a schema for every request and response body, path parameters declared and required, unique operation IDs. With the program API standards (e.g. "Knowledge/API Standards.md", a Rule | Value table) it also checks the version prefix (/v1/), path and property naming, operation IDs, the error model, the required error responses, required headers (X-Correlation-ID) and x-traces-to on every operation. Every finding has a JSON path (and a line number for YAML). Read-only.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The OpenAPI file, e.g. "Integration/permit-renewal-api.yaml"' },
      standards: { type: 'string', description: 'Optional API standards (Markdown with a Rule | Value table, or JSON)' },
      requireTraces: { type: 'boolean', description: 'Report operations without x-traces-to as errors even without standards' },
    }, required: ['path'] },
    run: (a) => { const f = resolveIn(a.path); return openapi.validateOpenApi(f, { standards: a.standards ? resolveIn(a.standards) : undefined, requireTraces: !!a.requireTraces, root: rootOf(f) }); },
  },
  {
    name: 'check_icd',
    description: 'Check an interface control document (ICD; Markdown, text or Word) against the ICD template sections: purpose and scope, parties, protocol, integration pattern (HIP / ARO P4 or P5), message schemas, error handling, security, service levels (SLAs) and volumes. Returns each section as ok, empty (only TBD or placeholders), incomplete (e.g. no P4/P5 named, or lines still marked Needs input) or missing, with the heading and line, and a completeness log. Read-only.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The ICD, e.g. "Integration/ICD - Case API (draft).md"' },
      sections: { type: 'array', items: { type: 'string' }, description: 'Optional section names to check instead of the standard ICD template list' },
    }, required: ['path'] },
    run: (a) => { const f = resolveIn(a.path); return openapi.checkIcd(f, { sections: a.sections, root: rootOf(f) }); },
  },
  {
    name: 'write_openapi',
    description: 'Save an OpenAPI 3.0 spec you designed as .yaml, .yml or .json, then validate it like validate_openapi (x-traces-to is required on every operation). Give the spec as an object or as YAML/JSON text. With schemas (SQL DDL, JSON Schema or data dictionary files), entities not yet in components.schemas are added from them (PascalCase names, camelCase properties, required, enum and pattern kept). Never overwrites: a numbered copy is saved instead. Call again with the fixes until it reports no errors.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'Output file, e.g. "Integration/notification-api.yaml"' },
      spec: { description: 'The OpenAPI document (object) or its YAML/JSON text' },
      standards: { type: 'string', description: 'API standards file to validate against' },
      schemas: { type: 'array', items: { type: 'string' }, description: 'Optional schema files to add component schemas from' },
    }, required: ['path', 'spec'] },
    run: write(async (a) => {
      const out = outputIn(a.path);
      if (!out) throw Object.assign(new Error('A file path is required.'), { friendly: true });
      const models = [];
      for (const f of a.schemas || []) models.push(await data.readSchema(resolveIn(f)));
      const r = openapi.writeOpenApi(out, a.spec, { standards: a.standards ? resolveIn(a.standards) : undefined, models });
      return { ...r, saved: shown(r.saved) };
    }),
  },
  {
    name: 'generate_api_scaffold',
    description: 'From an OpenAPI spec with no validation errors, generate a static mock (one example response per operation and status, plus mock/index.json) and scaffolding in the chosen stack: controller or route stubs that return 501, DTOs from components.schemas, and contract tests (status codes and required fields, skipped until implemented), each carrying the operation\'s x-traces-to IDs. Stacks: dotnet (C# / ASP.NET Core, xUnit), node (Express, node:test) or python (FastAPI, pytest); or pass the Solution Blueprint as blueprint and the stack it names is used. A spec with errors is refused and nothing is written. Writes to "<spec folder>/API/<title>/" (a numbered folder if that one has files). No mock server is started.',
    inputSchema: { type: 'object', properties: {
      spec: { type: 'string', description: 'The OpenAPI file' },
      stack: { type: 'string', description: 'dotnet, node or python (or words like "C# on .NET 8")' },
      blueprint: { type: 'string', description: 'Optional Solution Blueprint to read the stack from when stack is not given' },
      standards: { type: 'string', description: 'API standards file the spec must pass' },
      outDir: { type: 'string', description: 'Output folder (default "<spec folder>/API/<API title>")' },
    }, required: ['spec'] },
    run: write((a) => { const f = resolveIn(a.spec); return openapi.generateScaffold(f, { stack: a.stack, stackText: !a.stack && a.blueprint ? governance.readText(resolveIn(a.blueprint)) : '', standards: a.standards ? resolveIn(a.standards) : undefined, outDir: outputIn(a.outDir), root: rootOf(f) }); }),
  },
  {
    name: 'compare_configs',
    description: 'Compare config files across environments (STE, UAT, PRD…): .env / .properties (KEY=value), JSON, and YAML including Kubernetes / OpenShift manifests exported as YAML (several documents per file). The environment comes from the folder or file name (Environments/UAT/app.env, app.prd.env) or is given per file. Reports keys missing per environment, values that differ where they should match, image tag and version drift (and a PRD tag no lower environment runs), and secrets stored as plain text. With a rules file (Markdown "Key | Rule" table, "KEY: rule" lines or JSON; rules env-specific, must-match, optional, ignore) every setting not listed as env-specific must match. Secret-looking values are always hidden. Read-only.',
    inputSchema: { type: 'object', properties: {
      files: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { path: { type: 'string' }, environment: { type: 'string' } }, required: ['path'] }] }, description: 'Config files, e.g. ["Environments/STE/app-settings.env", "Environments/UAT/app-settings.env"]' },
      folder: { type: 'string', description: 'Or a folder: every config file under it whose folder or name says its environment' },
      rules: { type: 'string', description: 'Optional rules file listing env-specific keys, e.g. "Environments/Config rules.md"' },
      environments: { type: 'array', items: { type: 'string' }, description: 'Promotion order, default DEV, STE, QA, UAT, PREPROD, PRD' },
    } },
    run: (a) => {
      let files = (a.files || []).map((f) => (typeof f === 'string' ? resolveIn(f) : { ...f, path: resolveIn(f.path) }));
      if (!files.length && a.folder) {
        const dir = resolveIn(a.folder);
        const rules = a.rules ? resolveIn(a.rules) : null;
        files = walk(dir).filter((f) => /\.(env|properties|json|ya?ml)$/i.test(f) && f !== rules && drift.envFromPath(path.relative(rootOf(dir), f)) && !/pipeline|workflow/i.test(path.basename(f)));
      }
      return drift.compareConfigs(files, { rules: a.rules ? resolveIn(a.rules) : undefined, environments: a.environments, root: rootFor(files.map((x) => (typeof x === 'string' ? x : x.path))), roots: ROOTS });
    },
  },
  {
    name: 'lint_pipeline',
    description: 'Basic checks on an Azure Pipelines or GitHub Actions YAML file: a stage (or job) for each required environment (default STE, UAT, PRD), an approval gate before PRD (a deployment to a named environment, where approvals are set, or a manual validation step), PRD waiting for the environment before it, task versions pinned (Task@2) and actions pinned to a tag or SHA, and container images with a fixed tag. Every finding has a JSON path and line. Read-only: nothing is run.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The pipeline YAML, e.g. "azure-pipelines.yml" or ".github/workflows/deploy.yml"' },
      environments: { type: 'array', items: { type: 'string' }, description: 'Required environments in order, default ["STE", "UAT", "PRD"]' },
    }, required: ['path'] },
    run: (a) => { const f = resolveIn(a.path); return drift.lintPipeline(f, { environments: a.environments, root: rootOf(f) }); },
  },
  {
    name: 'generate_playwright_tests',
    description: 'Turn a test-case workbook (the write_test_cases layout: one row per step) into Playwright regression specs: one spec per story, one test per case tagged with its test case ID, the IDs it traces to (@US-104 @BR-004) and SIT/UAT, one test.step per step with the expected result, a screenshot attached as evidence, plus a test-data factory, a base page object, a playwright.config.js (trace and screenshots on failure, HTML and JUnit reports) and a README mapping cases to specs. Tests are marked fixme until the actions and assertions are written. Writes to "<workbook folder>/Playwright" by default (a numbered folder if that one has files); never overwrites.',
    inputSchema: { type: 'object', properties: {
      workbook: { type: 'string', description: 'The test-case workbook, e.g. "Quality/Test cases - Photo upload (SIT).xlsx"' },
      outDir: { type: 'string', description: 'Output folder (default "<workbook folder>/Playwright")' },
    }, required: ['workbook'] },
    run: write((a) => { const f = resolveIn(a.workbook); return qe.generatePlaywrightTests(f, { outDir: outputIn(a.outDir), root: rootOf(f) }); }),
  },
  {
    name: 'write_test_cases',
    description: 'Save test cases as an Excel workbook in the Azure DevOps Test Plans import layout: one row per step (ID, Work Item Type, Title, Test Step, Step Action, Step Expected, Traces To, Priority, Type SIT/UAT, Preconditions), with the case fields on its first step row, plus a Coverage sheet with one row per case. Cases without an ID get TC-001, TC-002… An existing file is never overwritten; a numbered copy is saved instead. Returns warnings for cases without steps, expected results or traces.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output .xlsx path, e.g. "Test cases - Release 1.xlsx"' },
        title: { type: 'string', description: 'Optional workbook title' },
        cases: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Optional, e.g. TC-001' },
              title: { type: 'string' },
              type: { type: 'string', enum: ['SIT', 'UAT'] },
              priority: { type: ['string', 'number'], description: '1 (highest) to 4' },
              tracesTo: { type: 'array', items: { type: 'string' }, description: 'Story or requirement IDs this case verifies, e.g. ["US-103", "BR-002.1"]' },
              preconditions: { type: 'string' },
              technique: { type: 'string', description: 'e.g. positive, negative, boundary' },
              steps: { type: 'array', items: { type: 'object', properties: { action: { type: 'string' }, expected: { type: 'string' } }, required: ['action'] } },
            },
            required: ['title', 'steps'],
          },
        },
      },
      required: ['path', 'cases'],
    },
    run: write((a) => qe.writeTestCases(outputIn(a.path) || resolveIn(null), a.cases || [], { title: a.title })),
  },
  {
    name: 'analyze_defects',
    description: 'Triage a defect export (Azure DevOps query saved as .xlsx or .csv). Reports counts by severity, state and area; the age of open defects and the oldest ones; probable duplicates (similar titles in the same area path); severity–priority mismatches; open defects without an owner or severity; and defects not changed recently. Every defect has a Sheet!Cell reference. Returns proposed changes only and never changes the file.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The defect export' },
      asOf: { type: 'string', description: 'YYYY-MM-DD for ages (default today)' },
      duplicateThreshold: { type: 'number', description: 'Title similarity for a probable duplicate, 0 to 1 (default 0.6)' },
      staleDays: { type: 'number', description: 'Open defects unchanged for longer than this are listed (default 30)' },
    }, required: ['path'] },
    run: (a) => qe.analyzeDefects(resolveIn(a.path), { asOf: a.asOf, duplicateThreshold: a.duplicateThreshold, staleDays: a.staleDays }),
  },
  {
    name: 'propose_defect_changes',
    description: 'Record proposed defect changes (severity, priority, state, owner, area or tags) for a person to approve. Saves "<export> (proposed).xlsx" with the changed cells highlighted and a "Proposed changes" sheet with an "Approve? (Yes/No)" column. The original export is never changed. Use it only after the person has agreed which triage proposals to record.',
    inputSchema: { type: 'object', properties: {
      path: { type: 'string', description: 'The defect export' },
      changes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, field: { type: 'string', enum: ['severity', 'priority', 'state', 'owner', 'area', 'tags'] }, value: { type: 'string' }, reason: { type: 'string' } }, required: ['id', 'field', 'value'] } },
    }, required: ['path', 'changes'] },
    run: write((a) => qe.proposeDefectChanges(resolveIn(a.path), a.changes || [])),
  },
  {
    name: 'update_project_plan',
    description: 'Update tasks in a Microsoft Project plan (percent complete, start, finish, duration, name, notes) and optionally the status date. Identify tasks by taskId (the ID column) or exact taskName. Never overwrites the original: saves "<name> (updated).xml" (or saveAs). Microsoft Project recalculates dependent dates when the file is opened.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        updates: { type: 'array', items: { type: 'object', properties: { taskId: { type: 'number' }, taskName: { type: 'string' }, percentComplete: { type: 'number' }, start: { type: 'string' }, finish: { type: 'string' }, durationDays: { type: 'number' }, name: { type: 'string' }, notes: { type: 'string' } } } },
        statusDate: { type: 'string' },
        saveAs: { type: 'string' },
      },
      required: ['path', 'updates'],
    },
    run: write((a) => {
      const file = resolveIn(a.path), saveAs = outputIn(a.saveAs);
      // A .mpp target is written as .xml first, so that name must not be the plan either.
      if (saveAs && (!path.relative(file, saveAs) || !path.relative(file, saveAs.replace(/\.mpp$/i, '.xml')))) throw friendly('saveAs names the plan itself. Give a new file name: the original plan is never overwritten.');
      return project.updatePlan(file, { ...a, saveAs }, rootOf(file));
    }),
  },
  {
    name: 'project_plan_to_spreadsheet',
    description: 'Export a Microsoft Project plan to a formatted Excel tracker: Summary, Tasks (status colour-coded), a weekly variance Gantt (baseline drawn under each bar, weeks past the baseline finish hatched red, a variance column, a status-date line, baseline vs. forecast milestones), Milestone variance, and Resources. Lumen keeps a dated version of the plan each time a tracker is built or progress is recorded, and compares against the most recent earlier versions automatically; pass history only to compare against specific files.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The project plan' }, output: { type: 'string', description: 'Output .xlsx path' }, history: { type: 'array', items: { type: 'string' }, description: "Optional earlier versions of the same plan (.mpp/.xml), e.g. last week's copy, for the milestone slip trend" } }, required: ['path', 'output'] },
    run: write((a) => {
      const out = outputIn(a.output);
      if (!out || !/\.xlsx$/i.test(out)) throw friendly('Save the tracker as an .xlsx file.');
      const plan = resolveIn(a.path);
      return excel.projectToWorkbook(plan, out, { history: (a.history || []).map((h) => resolveIn(h)), historyRoot: rootOf(plan) });
    }),
  },
  {
    name: 'check_freshness',
    description: 'Knowledge freshness check against Published/publishing-log.xlsx: re-hashes each published source and lists stale snapshots (the source changed since it was published), sources that were never published (Markdown under the folders you pass), orphan snapshots (files under Published/ that no log row points at), and sources or snapshots that have gone missing. Read-only. Use it for "is the published knowledge up to date?" and the scheduled freshness check.',
    inputSchema: { type: 'object', properties: { sources: { type: 'array', items: { type: 'string' }, description: 'Optional Markdown files or folders that should be published (e.g. ["Lifecycle", "Wiki export"]), to find never-published sources' } } },
    run: (a) => publish.freshnessCheck({ root: ROOT, folders: ROOTS.slice(1), sources: (a.sources || []).map((s) => resolveIn(s)) }),
  },
  {
    name: 'publish_snapshot',
    description: 'Publish approved Markdown (lifecycle stage outputs, or a wiki export folder) as Word and/or HTML snapshots under "Published/<library>/", with version, approver, source and source revision in the document properties, and record each one in Published/publishing-log.xlsx (source, revision, published at, approver, version, destination). Sources without Lumen\'s approval stamp are skipped unless you pass the approver the person names; sources unchanged since their last publish are skipped. A Word template (.dotx/.docx, e.g. from the Templates folder) gives the program styles and cover page. Only publish what the person asked for.',
    inputSchema: { type: 'object', properties: {
      sources: { type: 'array', items: { type: 'string' }, description: 'Markdown files or folders to publish' },
      library: { type: 'string', description: 'Published/<library> folder name (default Knowledge)' },
      formats: { type: 'array', items: { type: 'string', enum: ['docx', 'html'] }, description: 'Default ["docx"]' },
      approver: { type: 'string', description: 'Only when the person tells you who approved sources that have no approval stamp' },
      version: { type: 'string', description: 'Optional version; default goes up by one per republish' },
      template: { type: 'string', description: 'Optional Word template, e.g. "Templates/FDD Template.dotx"' },
      force: { type: 'boolean', description: 'Republish even when the source is unchanged' },
    }, required: ['sources'] },
    run: write((a) => publish.publishSnapshot((a.sources || []).map((s) => resolveIn(s)), { root: ROOT, library: a.library, formats: a.formats, approver: a.approver, version: a.version, template: a.template ? resolveIn(a.template) : undefined, force: !!a.force })),
  },
].filter((t) => !(NO_FILE_PROPOSALS && t.name === 'propose_section_update'));

// ------------------------------------------------------------------ JSON-RPC over stdio
if (require.main === module) {
  require('./mcp-stdio').serve({ name: 'office', instructions: 'Tools for Excel workbooks, Microsoft Project plans (including delivery scenarios and team capacity), Word documents, requirements traceability, test cases, defect triage, change impacts and training needs, bilingual QA, release readiness, cutover and hypercare, architecture reviews, ADRs, gate packs and technical inventories, security controls (SCTM and SA&A evidence), data profiling, schemas, source-to-target mappings (STTM) and pipeline code, OpenAPI specs, interface control documents (ICD) and API scaffolding, and knowledge publishing in the project folder and any other folders this chat can use.', tools: TOOLS });
}

module.exports = { TOOLS };
