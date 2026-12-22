// Skills = a capability pack an assistant can switch on: instructions (SKILL.md) + the tools that back them.
// Lumen ships skills in ./skills/<id>/SKILL.md. Each skill's tools come from one of Lumen's bundled MCP servers
// (front matter `server:`): "office" (default, project-folder documents) or "ado" (Azure DevOps).
// The person's own skills (plan 32, lib/user-skills.js) follow the built-in ones, from <LUMEN_DATA>/skills/my-*/.
// Every skill carries `grants` ([{ server, tool, write }]); toolConfig works from those alone.

const fs = require('fs');
const path = require('path');
const workiq = require('./workiq');
const { LUMEN_PROPOSAL_TOOLS } = require('./tool-labels');
const userSkills = require('./user-skills');

const DIR = path.join(__dirname, '..', 'skills');
const MCP_SERVER = path.join(__dirname, '..', 'tools', 'office-mcp.js');
const ADO_SERVER = path.join(__dirname, '..', 'tools', 'ado-mcp.js');
const LUMEN_SERVER = path.join(__dirname, '..', 'tools', 'lumen-mcp.js');
// Microsoft's hosted WorkIQ service; each engine manages its own OAuth credentials.
// "lumen" answers questions about Lumen itself (agents, prompts, runs, …) and works even in "Just chat". Its only write
// tools propose starting a lifecycle run or stage, which a person applies (edit access, never in scheduled runs).
const SERVERS = { office: MCP_SERVER, ado: ADO_SERVER, lumen: LUMEN_SERVER, m365: null };

/** Reference files that ship with a skill (everything in its folder except SKILL.md), as forward-slash paths. */
function referencesOf(dir, sub = '') {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(path.join(dir, sub), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...referencesOf(dir, rel));
    else if (rel !== 'SKILL.md' && !e.name.startsWith('.')) out.push({ rel, file: path.join(dir, ...rel.split('/')) });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function parse(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
  const meta = {};
  if (m) for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  const list = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);
  const server = meta.server in SERVERS ? meta.server : 'office';
  const readTools = list(meta.readTools), writeTools = list(meta.writeTools);
  return {
    id: meta.name || path.basename(path.dirname(file)),
    title: meta.title || meta.name, emoji: meta.emoji || '🧩', description: meta.description || '', source: 'builtin',
    server, extensions: list(meta.extensions).map((e) => e.toLowerCase()),
    readTools, writeTools, grants: grantsOf(server, readTools, writeTools),
    body: (m ? m[2] : raw).trim(), raw, file, references: referencesOf(path.dirname(file)),
  };
}
const grantsOf = (server, readTools, writeTools) => [...readTools.map((tool) => ({ server, tool, write: false })), ...writeTools.map((tool) => ({ server, tool, write: true }))];

function builtins() {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(DIR, d.name, 'SKILL.md'))).map((d) => parse(path.join(DIR, d.name, 'SKILL.md')));
}

/**
 * The tools a user skill may ask for: every tool a built-in skill lists, per server (never m365), and whether it is a
 * write tool (some built-in skill lists it under writeTools for that server). Map server → Map tool → write.
 */
function catalogue(list = builtins()) {
  const out = new Map();
  for (const s of list) for (const g of s.grants) {
    if (g.server === 'm365' || g.tool === '*') continue;
    if (!out.has(g.server)) out.set(g.server, new Map());
    const tools = out.get(g.server);
    tools.set(g.tool, tools.get(g.tool) === true || g.write);
  }
  out.stamp = [...out].map(([k, v]) => `${k}:${[...v].map(([t, w]) => `${t}${w ? '+' : ''}`).join(',')}`).join(';');
  return out;
}

/** Built-in skills (source 'builtin'), then the person's own (source 'user', ids starting "my-"). */
function all() {
  const own = builtins();
  return [...own, ...userSkills.loadAll(catalogue(own)), ...userSkills.loadTeam(catalogue(own))];
}

/** Skills for a chat turn: the assistant's own (plus any the chat adds), plus any implied by attached file types. */
function resolve(assistantSkills = [], attachments = []) {
  const skills = all();
  const ids = new Set(assistantSkills);
  for (const a of attachments) { const ext = path.extname(a).toLowerCase(); for (const s of skills) if (s.extensions.includes(ext)) ids.add(s.id); }
  return skills.filter((s) => ids.has(s.id));
}

const adoReady = (ado) => !!(ado && ado.orgUrl && ado.project && ado.enabled !== false);
// WorkIQ is opt-in (Settings › Connections), and never runs unattended: its first-use consent prompt needs a person.
const workiqReady = (w, ctx = {}) => !!(w && w.enabled === true && !ctx.scheduled);

/**
 * Provider-neutral tool wiring for the chosen skills and access level.
 * ctx: { ado, workiq, providerId, dataDir, conversationId, scheduled, stageChat, scriptSkills }. Copilot owns connector
 * authentication. scriptSkills: ids of the person's own skills allowed to run programs now (lib/skill-trust.js scriptSkills).
 * Credentials are never placed here: this object ends up on the AI CLI's command line.
 */
function toolConfig(skills, access, cwd, ctx = {}) {
  if (!skills.length) return null;
  const canWrite = access === 'edit' || access === 'full';
  const noRunProposals = !!(ctx.scheduled || ctx.stageChat); // proposals to start lifecycle runs or stages (plan 27)
  const servers = {}, allow = [];
  let managedWorkiq = false;
  for (const s of skills) for (const g of s.grants || grantsOf(s.server, s.readTools || [], s.writeTools || [])) {
    if (access === 'chat' && g.server !== 'lumen') continue; // reads only Lumen's own library, never the user's files
    if (g.write && !canWrite) continue;
    if (g.server === 'ado' && !adoReady(ctx.ado)) continue;
    if (g.server === 'm365' && !workiqReady(ctx.workiq, ctx)) continue;
    if (g.server === 'm365' && ctx.providerId === 'copilot-cli') { managedWorkiq = true; continue; }
    // Nobody is there to approve a proposal in a scheduled run, and a lifecycle stage's own chat doesn't start runs.
    const t = g.tool;
    if (ctx.scheduled && (/^ado_propose_/.test(t) || t === 'propose_section_update')) continue;
    if (noRunProposals && LUMEN_PROPOSAL_TOOLS.includes(t)) continue;
    if (!allow.some((a) => a.server === g.server && a.tool === t)) allow.push({ server: g.server, tool: t });
    if (servers[g.server]) continue;
    // Drafted section updates are staged under data/file-pending/<chat>/ (lib/file-proposals.js); none in a scheduled run.
    // OFFICE_MCP_SKILLS: the person's skills folder, only for use_skill_template to copy a template from (never written).
    if (g.server === 'office') servers.office = { command: process.execPath, args: [MCP_SERVER], env: { OFFICE_MCP_ROOT: cwd, OFFICE_MCP_FOLDERS: JSON.stringify(ctx.folders || []), OFFICE_MCP_READONLY: canWrite ? '0' : '1',
      LUMEN_DATA: ctx.dataDir || '', LUMEN_CONVERSATION_ID: ctx.conversationId || '', FILE_NO_PROPOSALS: ctx.scheduled ? '1' : '0',
      ...(ctx.dataDir ? { OFFICE_MCP_SKILLS: userSkills.skillsDir(ctx.dataDir) } : {}) } };
    if (g.server === 'lumen') servers.lumen = { command: process.execPath, args: [LUMEN_SERVER], env: { LUMEN_DATA: ctx.dataDir || '', LUMEN_CONVERSATION_ID: ctx.conversationId || '', LUMEN_WORKSPACE: cwd || '', LUMEN_NO_PROPOSALS: canWrite && !noRunProposals ? '0' : '1' } };
    if (g.server === 'm365') {
      servers.m365 = workiq.server();
    }
    if (g.server === 'ado') {
      const a = ctx.ado;
      servers.ado = { command: process.execPath, args: [ADO_SERVER], env: {
        ADO_ORG_URL: a.orgUrl, ADO_PROJECT: a.project, ADO_TEAM: a.team || '', ADO_AUTH: a.auth === 'pat' ? 'pat' : 'azcli', ADO_WIKIS: (a.wikis || []).join(','),
        ADO_READONLY: canWrite ? '0' : '1', ADO_NO_PROPOSALS: ctx.scheduled ? '1' : '0', ADO_ROOT: cwd,
        LUMEN_CONVERSATION_ID: ctx.conversationId || '', LUMEN_DATA: ctx.dataDir || '',
        ...(process.env.ADO_MOCK ? { ADO_MOCK: process.env.ADO_MOCK } : {}),
      } };
    }
  }
  // Running a program of the person's own skill (plan 32, Release 2): only in "Create & edit files" chats a person
  // started (never a scheduled check or a workflow stage's chat), and only for active skills allowed to run programs.
  // Lumen's server checks everything again before each run; this only decides whether the AI can ask.
  const scriptIds = access === 'edit' && !ctx.scheduled && !ctx.stageChat
    ? (ctx.scriptSkills || []).filter((id) => skills.some((s) => s.id === id && userSkills.isFolderSkill(s))) : [];
  if (scriptIds.length) {
    if (!servers.lumen) servers.lumen = { command: process.execPath, args: [LUMEN_SERVER], env: { LUMEN_DATA: ctx.dataDir || '', LUMEN_CONVERSATION_ID: ctx.conversationId || '', LUMEN_WORKSPACE: cwd || '', LUMEN_NO_PROPOSALS: '0' } };
    // An edit chat outside schedules and stages already has proposals on (LUMEN_NO_PROPOSALS '0').
    servers.lumen.env = { ...servers.lumen.env, LUMEN_SCRIPT_SKILLS: scriptIds.join(',') };
    allow.push({ server: 'lumen', tool: 'run_skill_script' });
  }
  return Object.keys(servers).length || managedWorkiq ? { servers, allow, ...(managedWorkiq ? { workiq: 'managed' } : {}) } : null;
}

// Whether a skill uses one of Lumen's tool servers.
const uses = (s, server) => s.server === server || (s.grants || []).some((g) => g.server === server);

function promptFor(skills, access, ctx = {}) {
  if (!skills.length) return '';
  // The always-on Lumen guide alone needs no access note.
  const fileSkills = skills.some((s) => (s.grants || [{ server: s.server }]).some((g) => g.server !== 'lumen'));
  const head = !fileSkills ? '' : access === 'chat'
    ? 'The user turned file access off for this chat ("Just chat"), so you cannot open their files. If they ask about a plan or workbook, ask them to switch "What can Lumen do?" to "Read my files".'
    : access === 'read' ? 'File access is read-only in this chat. If the user asks you to change or create a file, explain that they need to switch "What can Lumen do?" to "Create & edit files".' : '';
  const notes = [];
  if (skills.some((s) => uses(s, 'ado'))) {
    if (!adoReady(ctx.ado)) notes.push('Azure DevOps isn\'t connected yet, so its tools are unavailable. If the user asks about work items or the wiki, ask them to open Settings › Connections and set up Azure DevOps.');
    else {
      notes.push(`Connected Azure DevOps project: "${ctx.ado.project}"${ctx.ado.team ? `, team "${ctx.ado.team}"` : ''}.`);
      if (ctx.scheduled) notes.push('This is a scheduled check with nobody watching, so you can read Azure DevOps but not propose changes. Report findings instead.');
    }
  }
  if (ctx.scheduled && skills.some((s) => uses(s, 'lumen'))) notes.push('This is a scheduled check, so you can report on lifecycle runs but not propose starting runs or stages.');
  if (skills.some((s) => s.server === 'm365') && !workiqReady(ctx.workiq, ctx)) {
    notes.push(ctx.scheduled ? 'This is a scheduled check, so Microsoft 365 (WorkIQ) tools are unavailable. Say so if the task needs SharePoint, email or Teams content.'
      : 'Microsoft 365 (WorkIQ) isn\'t turned on, so its tools are unavailable. If the user asks for SharePoint, Teams, email or meeting content, ask them to turn it on in Settings › Connections.');
  }
  if (skills.some((s) => s.server === 'm365') && workiqReady(ctx.workiq, ctx) && access !== 'chat') {
    notes.push(ctx.providerId === 'copilot-cli'
      ? 'Microsoft 365 connection: use only GitHub Copilot\'s existing managed "Work IQ" connector, supplied by Lumen as workiqmcp through GitHub\'s connector gateway. It is not the standalone m365 server, WorkIQ user server, or workiq plugin. Discover its actual tool names; never create a second connection or fall back to another identity after a denial.'
      : 'Microsoft 365 connection: use only the standalone m365 server. Its Work IQ CLI consent is separate from GitHub\'s managed Work IQ connector. Never substitute another connection if consent or access is denied.');
  }
  return [head, ...notes, ...skills.map((s) => (userSkills.isFolderSkill(s) ? `## Skill: ${s.title}\n\n${userSkills.promptPart(s)}`
    : `## Skill: ${s.title}\n\n${s.body}${(s.references || []).length ? `\n\nThis skill's reference files (open one when the steps above point to it): ${s.references.map((r) => `${r.rel} = ${r.file}`).join('; ')}` : ''}`))].filter(Boolean).join('\n\n');
}

/** The size check for one turn (plan 32): null, or a message naming the person's skills to turn off. */
const budgetProblem = (skills) => userSkills.budgetProblem(skills);

module.exports = { referencesOf, all, builtins, catalogue, grantsOf, resolve, toolConfig, promptFor, budgetProblem, adoReady, workiqReady, MCP_SERVER, ADO_SERVER, LUMEN_SERVER, GUIDE: 'lumen-guide' };
