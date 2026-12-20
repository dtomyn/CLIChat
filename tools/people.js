// Who owns what, from the program's own files (onboarding plan 31). Names and roles only, each with where it was found.
// D2: no email address or phone number is ever stored or returned; every outgoing string goes through scrub().
// Sources (the `how` of an area): owner-line, approved, published, raid-owner, plan-resource, capacity, control, backlog;
// whoToAsk adds 'role' (the person's role matched, with where it was given) and 'map'.

const fs = require('fs');
const path = require('path');
const governance = require('./governance');
const publish = require('./publish');
const status = require('./status');
const project = require('./project');
const capacity = require('./capacity');
const controls = require('./controls');
const backlog = require('./backlog');
const change = require('./change');
const { citePath } = require('./confine');

const EMAIL = /\S*@\S*(?:(?<=@)\s+\S+)?/g; // also "dana@ contoso.com"
const OBFUSCATED = /[\w.+-]+\s*[[(]\s*at\s*[\])]\s*[\w-]+(?:(?:\s*[[(]\s*dot\s*[\])]\s*|\.)[\w-]+)+|\b[\w.+-]+\s+at\s+[\w-]+(?:\s+dot\s+[\w-]+)+\b|\b[\w.+-]+\s+at\s+[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi;
// Phone numbers need phone-like grouping (so dates, IDs and versions survive), plus a trailing extension. UK mobiles
// (07700 900123) and French numbers in pairs (06 12 34 56 78) start with 0, so "Phase 10 20 30 40" survives.
const PHONE = /(?<![\w+])(?:(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)\s*|\d{3}[\s.-]?)\d{3}[\s.-]?\d{4}|0\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}|0\d{4}[\s.-]?\d{6}|0\d(?:[\s.-]?\d{2}){4})(?!\d)(?:\s*[,;]?\s*(?:ext\.?|x)\s*\d{1,6})?|\+\d[\d\s().-]{8,}\d(?:\s*[,;]?\s*(?:ext\.?|x)\s*\d{1,6})?|(?<![\w-])\d{3}-\d{4}(?![\w-])/gi;
const ROLE_WORD = /\b(lead|manager|owner|architect|analyst|sponsor|officer|team|director|tester|developer|engineer|designer|coordinator|consultant|administrator|specialist)\b/i;
// Role abbreviations (BA, PM, QA, SMEs) and C-level titles (CIO, CTO, CISO), written in capitals.
const ROLE_ACRONYM = /^(BA|BAs|PM|PMs|PMO|PO|QA|SM|SME|SMEs|DBA|C[A-Z]{1,3}O)$/;
// A value ending in one of these names a group of people (Steering Committee, Service Desk, Licensing SMEs), never a person.
const GROUP_WORD = /^(committee|board|group|office|desk|team|teams|pmo|smes?|vendors?|suppliers?|council|forum|panel|unit|department|squad)$/i;
// Placeholders, never a person or a role.
const PLACEHOLDER = /^(tbd|tbc|tba|n\/?a|unassigned|not assigned|none|nobody|no one|unknown|vacant|to be (confirmed|determined|decided|assigned)|\?+)$/i;
// Words that introduce contact details ("tel. 613…", "email: …"); a comma-part with one of these, a digit or " at " is dropped.
const CONTACT_WORD = /\b(tel|tél|telephone|phone|mobile|email|e-mail|fax)\b/i;
const isRoleToken = (t) => ROLE_ACRONYM.test(t) || (ROLE_WORD.test(t) && /^[\p{L}]+$/u.test(t));
// Words that qualify a role ("Business Owner", "Program Director"); they count as part of the role only next to a role word.
const ROLE_QUALIFIER = /^(business|program|programme|project|delivery|product|technical|solution|release|change|security|data|test|quality|design|executive|senior|chief|general|deputy|assistant|licensing|health|platform|finance|it|operations|operational|services?|enterprise|corporate|technology|digital|engineering|infrastructure|application|applications|integration|architecture|compliance|risk|legal|hr|marketing|sales|customer|vendor|programs?)$/i;
const STOP = new Set(['a', 'an', 'the', 'who', 'whom', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'to', 'of', 'for', 'and', 'or', 'in', 'on', 'at', 'about', 'ask', 'should', 'can', 'i', 'me', 'my', 'we', 'what', 'how', 'with', 'from', 'by', 'it', 'this', 'that', 'know', 'knows', 'owns', 'own']);
const SKIP_DIRS = new Set(['node_modules']);

/** Remove email addresses and phone numbers from any string. */
const stripContact = (s, to = '') => String(s ?? '').replace(OBFUSCATED, to).replace(EMAIL, to).replace(PHONE, to);
const scrub = (s) => stripContact(s).replace(/\s{2,}/g, ' ').trim();

const trimEdges = (s) => s.replace(/\s+/g, ' ').replace(/^[\s,;:.\-–—]+|[\s,;:\-–—]+$/g, '').trim();
const oneWord = (s) => !/\s/.test(String(s).trim());

/**
 * What is left of a value once the leftovers of contact details are gone. With several comma-parts, a part with a digit,
 * " at " or a contact word ("tel.", "email") is dropped ("Kim Park, tel. 613.555.0100" is Kim Park); a single part loses
 * its contact words and anything from " at " on.
 */
function dropContactParts(v) {
  const parts = String(v || '').split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) return parts.filter((p) => !/\d/.test(p) && !/(^|\s)at(\s|$)/i.test(p) && !CONTACT_WORD.test(p)).join(', ');
  return trimEdges((parts[0] || '').replace(/\s+at\s+.*$/i, '').split(' ').filter((t) => !CONTACT_WORD.test(t)).join(' '));
}

/**
 * A tidy person name, or null: no contact details, brackets or "(fictional)"; "Smith, Dana" (one side a single word, no
 * digits) becomes "Dana Smith".
 */
function normaliseName(raw) {
  let s = stripContact(raw, ' ');
  s = s.replace(/\(\s*fictional\s*\)/gi, ' ').replace(/\([^)]*\)|\[[^\]]*\]|<[^>]*>/g, ' ').replace(/[<>()[\]*_`]/g, ' ');
  s = dropContactParts(trimEdges(s));
  const m = /^([^,]+),\s*([^,]+)$/.exec(s);
  if (m && (oneWord(m[1]) || oneWord(m[2])) && !/\d/.test(s)) s = `${m[2].trim()} ${m[1].trim()}`;
  return s && !PLACEHOLDER.test(s) ? s : null;
}

/**
 * Combine person records by normalised name (case-insensitive). Initials ("D. Smith") stay separate. Each person also
 * gets `roleSites`: [{ role, how, site }], where each role was given, so a match on a role can say where it was found.
 */
function mergePeople(list) {
  const by = new Map();
  for (const p of list || []) {
    const name = normaliseName(p && p.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!by.has(key)) by.set(key, { name, roles: [], areas: [], roleSites: [] });
    const m = by.get(key);
    for (const r of p.roles || []) {
      const t = scrub(r);
      if (!t) continue;
      if (!m.roles.some((x) => x.toLowerCase() === t.toLowerCase())) m.roles.push(t);
      for (const a of p.areas || []) {
        if (!a || !a.site) continue;
        const same = (x) => x.role.toLowerCase() === t.toLowerCase() && x.site.file === a.site.file && x.site.at === a.site.at && x.site.line === a.site.line;
        if (!m.roleSites.some(same)) m.roleSites.push({ role: t, how: a.how, site: a.site });
      }
    }
    for (const a of p.areas || []) m.areas.push(a);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Lumen's own outputs at the top of the notebook (the ten-minute versions and quizzes in Onboarding/, the videos in
// Briefings/) are never read as program documents: otherwise a saved pack would become a source of the next one.
const LUMEN_OUTPUT_DIR = /^(onboarding|briefings)$/i;
/** True for a notebook-relative path inside Onboarding/ or Briefings/ at the top of the folder. */
const isLumenOutput = (rel) => { const parts = String(rel || '').split(/[\\/]+/).filter(Boolean); return parts.length > 1 && LUMEN_OUTPUT_DIR.test(parts[0]); };

const walk = (dir, depth, out) => {
  if (depth > 6) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('~$') || SKIP_DIRS.has(e.name) || e.name === 'node_modules') continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (!(depth === 0 && LUMEN_OUTPUT_DIR.test(e.name))) walk(f, depth + 1, out); } else if (e.isFile()) out.push(f);
  }
};
/** Every file under root that may be a program document (not Lumen's own outputs, hidden files or node_modules). */
const programFiles = (root) => { const out = []; walk(path.resolve(root), 0, out); return out; };

// file and at come from paths and cell references, so they are never scrubbed; free text (heading) is.
const site = (root, file, extra = {}) => ({ file: citePath(root, file), ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => [k, k === 'heading' ? scrub(v) : v])) });

/** Read every source in the folder. `files` (absolute or root-relative paths) defaults to everything under root. */
async function readPeople(root, files) {
  const warnings = [];
  let all = files && files.length ? files.map((f) => path.resolve(root, f)) : programFiles(root);
  all = all.filter((f) => fs.existsSync(f) && !/\(proposed\)/i.test(path.basename(f)));
  const found = []; // { name|role, topic, how, site, roles? }
  const roleSet = new Set();
  const tryRead = async (f, fn) => { try { await fn(); } catch (e) { warnings.push(scrub(`${path.basename(f)}: ${e.message || e}`)); } };
  const base = (f) => path.basename(f);
  const xlsx = (f) => /\.xlsx$/i.test(f);

  // Role names from the capacity sheet and the change roles workbook decide what is a role rather than a person.
  const capFiles = all.filter((f) => xlsx(f) && /capacity/i.test(base(f)));
  const caps = [];
  for (const f of capFiles) await tryRead(f, async () => { const c = await capacity.readCapacity(f); caps.push([f, c]); for (const p of c.people) if (p.role && p.role !== '(no role)') roleSet.add(p.role.toLowerCase()); });
  for (const f of all.filter((x) => xlsx(x) && /roles/i.test(base(x)))) await tryRead(f, async () => { for (const r of await change.readRoles(f)) roleSet.add(String(r.role).toLowerCase()); });

  // A value is a role, a person, a person with a role ("Dana Smith, Delivery Lead", "Dana Smith - Team Lead", "Priya Shah
  // Lead", "Lee Wong (Tester)"), or several people ("Dana Smith, Jo Brown"). Groups and placeholders are never people.
  const cleanValue = (v) => dropContactParts(trimEdges(stripContact(v, ' ').replace(/\([^)]*\)|\[[^\]]*\]|<[^>]*>/g, ' ').replace(/[*_`]/g, ' ')));
  // One value with no separator in it: { name, roles? }, { role } or null (a placeholder).
  const plainClass = (v) => {
    if (!v || PLACEHOLDER.test(v)) return null;
    if (roleSet.has(v.toLowerCase()) || /^head of\b/i.test(v)) return { role: v };
    const tokens = v.split(' ');
    if (GROUP_WORD.test(tokens[tokens.length - 1])) return { role: v };
    let k = tokens.length;
    while (k > 0 && isRoleToken(tokens[k - 1])) k--;
    if (k < tokens.length) while (k > 0 && ROLE_QUALIFIER.test(tokens[k - 1])) k--;
    if (k === tokens.length) return { name: v };
    if (k >= 2 && tokens.slice(0, k).every((t) => /^\p{Lu}/u.test(t))) return { name: tokens.slice(0, k).join(' '), roles: [tokens.slice(k).join(' ')] };
    return { role: v };
  };
  // A cleaned value: a list of { name, roles? } and { role }.
  const classify = (v) => {
    if (!v || PLACEHOLDER.test(v)) return [];
    if (roleSet.has(v.toLowerCase())) return [{ role: v }];
    const split = /^(.+?)\s*(,|\s[-–—]\s)\s*(.+)$/.exec(v);
    if (!split) { const one = plainClass(v); return one ? [one] : []; }
    const [, a, sep, b] = split;
    const left = plainClass(a);
    if (!left) return classify(b);
    // "Business Owner, Licensing" or "Business Owner, Health Licensing" is a role with its domain, not a surname-first name;
    // "Delivery Lead, Dana" is Dana, with the role.
    if (left.role) {
      if (b.split(' ').every((t) => ROLE_QUALIFIER.test(t) || isRoleToken(t))) return [{ role: v }];
      const right = classify(b);
      if (right.length === 1 && right[0].name) return [{ name: right[0].name, roles: [left.role, ...(right[0].roles || [])] }];
      return [left, ...right];
    }
    const right = classify(b);
    if (right.length === 1 && right[0].role) return [{ name: left.name, roles: [right[0].role, ...(left.roles || [])] }];
    // Two names: "Smith, Dana" is one person written surname first (one side a single word, no digits); "Dana Smith, Jo
    // Brown" is two people.
    if (sep.trim() === ',' && right.length === 1 && right[0].name && !right[0].roles && !left.roles && (oneWord(a) || oneWord(b)) && !/\d/.test(v)) return [{ name: v }];
    return [left, ...right];
  };
  // A raw value: a role in brackets after a name ("Lee Wong (Tester)") becomes that person's role.
  const classifyRaw = (raw) => {
    const bracketRoles = [];
    for (const m of String(raw ?? '').matchAll(/\(([^)]*)\)/g)) {
      const inner = cleanValue(m[1]);
      const c = inner && !/^fictional$/i.test(inner) && !/,|\s[-–—]\s/.test(inner) ? plainClass(inner) : null;
      if (c && c.role) bracketRoles.push(c.role);
    }
    const out = classify(cleanValue(raw));
    const names = out.filter((c) => c.name);
    if (bracketRoles.length && names.length === 1) names[0].roles = [...(names[0].roles || []), ...bracketRoles];
    return out;
  };
  const roleOwners = [];
  const addOwned = (raw, topic, how, s, roles = []) => {
    for (const part of String(raw ?? '').split(/;|\s+and\s+|\s*&\s*/i)) {
      for (const c of classifyRaw(part)) {
        if (c.role) { roleOwners.push({ role: scrub(c.role), topic: scrub(topic), how, site: s }); continue; }
        const name = normaliseName(c.name);
        if (name) found.push({ name, topic: scrub(topic), how, site: s, roles: [...roles, ...(c.roles || [])] });
      }
    }
  };

  for (const [f, c] of caps) for (const p of c.people) addOwned(p.person, p.role === '(no role)' ? '' : p.role, 'capacity', site(root, f, { at: p.source }), p.role === '(no role)' ? [] : [p.role]);

  for (const f of all.filter((x) => /\.(md|markdown|docx)$/i.test(x))) {
    await tryRead(f, async () => {
      const text = governance.readText(f);
      const lines = text.split('\n');
      let heading = '';
      lines.slice(0, 15).forEach((l, i) => {
        const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(l);
        if (h) heading = h[1].trim();
        for (const m of l.replace(/[*_`]/g, '').matchAll(/\b(Owner|Author|Approver)\s*:\s*([^·|\n]+)/gi)) addOwned(m[2], heading || path.basename(f, path.extname(f)), 'owner-line', site(root, f, { line: i + 1, heading }));
      });
      const ap = publish.approvalOf(text);
      if (ap.approver) addOwned(ap.approver, path.basename(f, path.extname(f)), 'approved', site(root, f, { line: 1 }));
    });
  }

  for (const f of all.filter((x) => xlsx(x) && /^publishing-log\.xlsx$/i.test(base(x)))) {
    await tryRead(f, async () => {
      const rows = await publish.readLog(path.dirname(path.dirname(f)));
      rows.forEach((r, i) => { if (r.Approver) addOwned(r.Approver, path.basename(r.Source || r.Destination || ''), 'published', site(root, f, { at: `Log!D${i + 2}` })); });
    });
  }

  for (const f of all.filter((x) => xlsx(x) && /raid/i.test(base(x)))) {
    await tryRead(f, async () => { for (const it of await status.readRaid(f)) if (it.owner) addOwned(it.owner, it.title, 'raid-owner', site(root, f, { at: it.source && it.source.ref })); });
  }

  for (const f of all.filter((x) => /\.xml$/i.test(x) && /plan|project|schedule|crm/i.test(base(x)))) {
    await tryRead(f, async () => {
      const p = project.readPlan(f);
      const stack = [];
      for (const t of p.tasks) {
        while (stack.length && stack[stack.length - 1].level >= t.level) stack.pop();
        if (t.type === 'summary') stack.push(t);
        if (!t.resources) continue;
        const anc = stack.filter((x) => x.level <= 2 && x.id !== t.id).pop();
        const topic = t.type === 'summary' && t.level <= 2 ? t.name : (anc ? anc.name : t.name);
        for (const r of String(t.resources).split(',')) addOwned(r, topic, 'plan-resource', site(root, f, { at: `Task ${t.id}` }));
      }
    });
  }

  for (const f of all.filter((x) => xlsx(x) && /sctm/i.test(base(x)))) {
    await tryRead(f, async () => { const s = await controls.readSctm(f); for (const r of s.rows) if (r.responsible) addOwned(r.responsible, `${r.control} ${r.title}`.trim(), 'control', site(root, f, { at: `${s.sheet}!A${r.row}` })); });
  }

  for (const f of all.filter((x) => xlsx(x) && /backlog/i.test(base(x)))) {
    await tryRead(f, async () => { const b = await backlog.readBacklog(f); for (const it of b.items) if (it.assigned) addOwned(it.assigned, it.parent || it.title, 'backlog', site(root, f, { at: `${b.sheet}!A${it.row}` })); });
  }

  const people = mergePeople(found.map((x) => ({ name: x.name, roles: x.roles, areas: [{ topic: x.topic, how: x.how, site: x.site }] })));
  return { people, roleOwners, warnings };
}

// ------------------------------------------------------------------ who to ask
const stem = (w) => (w.length > 4 ? w.replace(/(ing|ed|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);
const wordsOf = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
const stems = (s) => wordsOf(s).filter((w) => !STOP.has(w)).map(stem);
const ID_RE = /\b[A-Za-z]{1,6}-\d+\b/g;

/** Sites that define or cite `id` in a program map index (plan 28). */
function mapSites(index, id) {
  const nodes = (index && index.nodes) || {};
  const key = Object.keys(nodes).find((k) => k.toLowerCase() === id.toLowerCase());
  if (!key) return [];
  const out = [...((nodes[key].defs) || [])];
  for (const e of index.edges || []) if (e.to === key && e.site) out.push(e.site);
  return out.filter((s) => s && s.file);
}

/** The top 5 people for a question: query words found in an area's topic or the person's roles. */
function whoToAsk(people, query, { map } = {}) {
  const q = new Set(stems(query));
  const sites = [];
  if (map) for (const id of String(query || '').match(ID_RE) || []) sites.push(...mapSites(map, id).map((s) => ({ ...s })));
  const mapArea = (a) => (a.how === 'raid-owner' || a.how === 'plan-resource' || a.how === 'control')
    && sites.some((s) => s.file === a.site.file && ((s.at && s.at === a.site.at) || (s.text && a.topic && String(s.text).toLowerCase().includes(String(a.topic).toLowerCase()))));
  const out = [];
  for (const p of people || []) {
    let score = 0;
    const why = [];
    // Each reason once (same topic, how and file); a reason given again adds nothing to the score.
    const seen = new Set();
    const give = (w) => {
      const k = `${String(w.topic || '').toLowerCase()}|${w.how}|${String(w.site && w.site.file || '').toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k); why.push(w); return true;
    };
    // A role that matches counts once, with where it was given as the reason (a role with no site gives nothing).
    const byRole = new Map();
    for (const r of p.roleSites || []) {
      if (!r || !r.site || !r.site.file) continue;
      const k = String(r.role).toLowerCase();
      if (!byRole.has(k)) byRole.set(k, []);
      byRole.get(k).push(r);
    }
    for (const list of byRole.values()) {
      const t = new Set(stems(list[0].role));
      const hits = [...q].filter((w) => t.has(w)).length;
      if (!hits) continue;
      let given = false;
      for (const r of list) given = give({ topic: scrub(r.role), how: 'role', site: r.site }) || given;
      if (given) score += hits;
    }
    for (const a of p.areas || []) {
      if (!a || !a.site || !a.site.file) continue;
      const t = new Set(stems(a.topic));
      const hits = [...q].filter((w) => t.has(w)).length;
      const mapped = mapArea(a);
      if (!hits && !mapped) continue;
      if (!give({ topic: scrub(a.topic), how: hits ? a.how : 'map', site: a.site })) continue;
      score += hits * (a.how === 'owner-line' || a.how === 'approved' ? 2 : 1);
      if (mapped && !hits) score += 1;
    }
    if (score > 0 && why.length) out.push({ name: p.name, roles: (p.roles || []).map(scrub), score, why });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 5);
}

/** Role-only owners ("Licensing Business Owner") whose topic or role matches the query: [{ role, why: { topic, how, site } }]. No names. */
function rolesToAsk(roleOwners, query) {
  const q = new Set(stems(query));
  const out = [];
  for (const r of roleOwners || []) {
    const t = new Set([...stems(r.topic), ...stems(r.role)]);
    if (![...q].some((w) => t.has(w))) continue;
    if (out.some((x) => x.role === r.role && x.why.site.file === r.site.file && x.why.topic === r.topic)) continue;
    out.push({ role: scrub(r.role), why: { topic: scrub(r.topic), how: r.how, site: r.site } });
  }
  return out.slice(0, 5);
}

module.exports = { readPeople, normaliseName, mergePeople, whoToAsk, rolesToAsk, scrub, isLumenOutput, programFiles };
