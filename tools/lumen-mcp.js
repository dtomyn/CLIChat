#!/usr/bin/env node
// "lumen" MCP server: questions about Lumen itself — its agents, prompts, workflows, lifecycle runs, schedules, skills
// and how-to guides (intents/). Reads the data folder (LUMEN_DATA) directly. Its only writes are proposals to start a
// lifecycle run or stage (data/lumen-pending/, lib/workflow-proposals.js): a person applies them in the chat, and only
// Lumen's server then creates or starts anything. No tool approves, decides, sends back, skips or overrides.
//   LUMEN_CONVERSATION_ID  the chat proposals belong to      LUMEN_WORKSPACE  the chat's project folder
//   LUMEN_NO_PROPOSALS=1   hide the proposal tools (read-only access, scheduled runs: nobody is there to approve)
//   LUMEN_SCRIPT_SKILLS    the person's own skills allowed to run programs in this chat (comma-separated; plan 32).
//                          Only a hint for the tool list: Lumen's server checks everything again before a run.

const fs = require('fs');
const path = require('path');
const { serve } = require('./mcp-stdio');
const { describeWhen, stageDeps } = require('../lib/server/conditions');
const { isGate, waitingForYou } = require('../lib/server/autopilot');
const { kindOf } = require('../lib/server/stage-kinds');
const { cleanRunName, workspaceFile } = require('../lib/server/workspace');
const { cleanRunInputs } = require('../lib/server/run-inputs');
const { describeRequires } = require('../lib/server/output-checks');
const proposals = require('../lib/workflow-proposals');
const userSkills = require('../lib/user-skills');
const scriptProposals = require('../lib/script-proposals');

const APP = path.join(__dirname, '..');
const DATA = path.resolve(process.env.LUMEN_DATA || path.join(APP, 'data'));
const INTENTS = path.join(APP, 'intents');
const SKILLS = path.join(APP, 'skills');

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const agentFiles = () => { try { return fs.readdirSync(path.join(DATA, 'agents')).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(DATA, 'agents', f), null)).filter(Boolean); } catch { return null; } };
const list = (name) => { if (name === 'assistants') { const a = agentFiles(); if (a) return a; } const v = readJson(path.join(DATA, `${name}.json`), null) ?? (name === 'assistants' ? require('../lib/builtin-agents').all() : readJson(path.join(APP, 'defaults', `${name}.json`), [])); return Array.isArray(v) ? v : []; };
const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const clip = (s, n = 200) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

function skillsAll() {
  let dirs = [];
  try { dirs = fs.readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }
  return dirs.map((d) => {
    const raw = readText(path.join(SKILLS, d.name, 'SKILL.md'));
    if (!raw) return null;
    const m = /^---\n([\s\S]*?)\n---/.exec(raw.replace(/\r\n/g, '\n'));
    const meta = {};
    if (m) for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    return { id: meta.name || d.name, title: meta.title || meta.name || d.name, description: meta.description || '', fileTypes: (meta.extensions || '').split(',').map((x) => x.trim()).filter(Boolean) };
  }).filter(Boolean).concat(mySkills());
}
// The person's own skills (plan 32), from <LUMEN_DATA>/skills/my-*/, and their team's, from <LUMEN_DATA>/team-skills/team-*/
// (the checked local copies): only what the list shows, never their files. A team skill's file types wait for the
// person to confirm them (<team folder>/.file-types.json), so none are listed until then.
function mySkills() {
  const confirmed = userSkills.teamFileTypes(DATA);
  const from = (dir, idRe, team) => {
    let dirs = [];
    try { dirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.isSymbolicLink() && idRe.test(d.name)); } catch { return []; }
    return dirs.map((d) => {
      const raw = readText(path.join(dir, d.name, 'SKILL.md'));
      if (!raw) return null;
      const { meta } = userSkills.splitSkillMd(raw);
      // Yours: as SKILL.md confirms them. A team skill's: only when this person ticked exactly these, whatever its
      // SKILL.md says.
      const exts = userSkills.extensionsOf(meta.extensions);
      const on = team ? userSkills.teamTypesConfirmed(confirmed[d.name], exts) : /^confirmed$/i.test(meta.autoExtensions || '');
      const types = on ? (team ? exts : (meta.extensions || '').split(',').map((x) => x.trim()).filter(Boolean)) : [];
      return { id: d.name, title: meta.title || d.name, description: meta.description || '', ...(team ? { team: true } : { yours: true }), fileTypes: types };
    }).filter(Boolean);
  };
  return [...from(userSkills.skillsDir(DATA), userSkills.ID_RE, false), ...from(userSkills.teamDir(DATA), userSkills.TEAM_ID_RE, true)];
}
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }

/** Usage from saved chats: when each agent and prompt was last used, and how often. Read once per call. */
function usage() {
  const agents = {}, prompts = {};
  const bump = (map, key, at) => { if (!key) return; const u = map[key] || (map[key] = { uses: 0, lastUsed: 0 }); u.uses++; u.lastUsed = Math.max(u.lastUsed, at || 0); };
  let files = [];
  try { files = fs.readdirSync(path.join(DATA, 'conversations')).filter((f) => f.endsWith('.json')); } catch {}
  for (const f of files) {
    const c = readJson(path.join(DATA, 'conversations', f), null);
    if (!c) continue;
    bump(agents, c.assistantId || 'lumen', c.updatedAt || c.createdAt);
    for (const m of c.messages || []) if (m.role === 'user' && m.recipeId) bump(prompts, m.recipeId, m.createdAt);
  }
  return { agents, prompts };
}

// Simple relevance: every word of the query must appear somewhere in the item's text; names count more.
function matches(query, name, text) {
  const words = String(query || '').toLowerCase().split(/[^a-z0-9]+/i).filter((w) => w.length > 1);
  if (!words.length) return 1;
  const n = String(name || '').toLowerCase(), t = String(text || '').toLowerCase();
  let score = 0;
  for (const w of words) { if (n.includes(w)) score += 3; else if (t.includes(w)) score += 1; else return 0; }
  return score;
}
function filterSort(items, query, limit = 50) {
  return items.map((x) => ({ x, s: matches(query, x.name, x._text) })).filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s).slice(0, Math.min(Math.max(Number(limit) || 50, 1), 200))
    .map(({ x }) => { const { _text, ...rest } = x; return rest; });
}

function agentRows() {
  const prompts = list('recipes'), u = usage().agents;
  return list('assistants').map((a) => ({
    kind: 'agent', id: a.id, name: a.name, emoji: a.emoji, tagline: a.tagline || '', builtIn: !!a.builtin,
    skills: a.skills || [], prompts: prompts.filter((r) => (r.assistantId || 'lumen') === a.id).map((r) => r.name),
    chats: u[a.id]?.uses || 0, lastUsed: day(u[a.id]?.lastUsed),
    _text: [a.tagline, a.instructions, (a.skills || []).join(' '), (a.starters || []).join(' ')].join(' '),
  }));
}
function promptRows() {
  const agents = list('assistants'), u = usage().prompts;
  const quick = list('prompts').map((p) => ({
    kind: 'prompt', type: 'quick prompt', id: p.id, name: p.title, topic: p.topic || '', builtIn: !!p.builtin,
    agent: agents.find((a) => a.id === (p.agentId || 'lumen'))?.name || p.agentId || 'Lumen', text: p.text,
    blanks: (String(p.text || '').match(/\[[^[\]\n]{1,80}\]/g) || []), _text: [p.topic, p.group, p.text].join(' '),
  }));
  return [...list('recipes').map((r) => ({
    kind: 'prompt', type: 'guided task', id: r.id, name: r.name, emoji: r.emoji, category: r.category || '', description: r.description || '', builtIn: !!r.builtin,
    agent: agents.find((a) => a.id === (r.assistantId || 'lumen'))?.name || r.assistantId || 'Lumen', access: r.access || '',
    asks: (r.fields || []).map((f) => f.label), uses: u[r.id]?.uses || 0, lastUsed: day(u[r.id]?.lastUsed),
    _text: [r.category, r.description, r.template, (r.fields || []).map((f) => f.label).join(' ')].join(' '),
  })), ...quick];
}
function workflowRows() {
  const agents = list('assistants');
  return list('pipelines').map((p) => ({
    kind: 'workflow', id: p.id, name: p.name, emoji: p.emoji, builtIn: !!p.builtin,
    // Run settings asked for when a run starts; lumen_propose_run takes their values as `inputs`.
    ...(p.inputs?.length ? { runSettings: p.inputs.map((d) => ({ id: d.id, label: d.label, ...(d.required ? { required: true } : {}), ...(d.choices ? { choices: d.choices } : {}) })) } : {}),
    // Who does each stage: an agent, a person (no agent), or another workflow run as a run of its own.
    stages: (p.stages || []).map((s) => ({ name: s.name, ...(kindOf(s) === 'person' ? { doneBy: 'a person (they provide the file or mark it as done)' }
      : kindOf(s) === 'workflow' ? { runsWorkflow: list('pipelines').find((x) => x.id === s.pipelineId)?.name || s.pipelineId } : { agent: agents.find((a) => a.id === s.assistantId)?.name || s.assistantId }), output: s.output,
      ...(s.choices?.length ? { decides: s.choices } : {}),
      ...(s.when ? { runsOnlyWhen: describeWhen(s.when, p.stages, p.inputs) } : {}),
      ...(s.requires ? { outputMustHave: describeRequires(s.requires) } : {}) })),
    _text: (p.stages || []).map((s) => `${s.name} ${s.prompt || ''} ${s.assistantId || ''}`).join(' '),
  }));
}
function scheduleRows() {
  const prompts = list('recipes');
  return list('schedules').map((s) => ({
    kind: 'schedule', id: s.id, name: s.name || prompts.find((r) => r.id === s.recipeId)?.name || s.recipeId,
    prompt: prompts.find((r) => r.id === s.recipeId)?.name || s.recipeId, when: s.when, paused: !!s.paused,
    folder: s.workspace, lastRun: day(s.lastRunAt), lastStatus: s.lastStatus || '',
    _text: `${s.recipeId} ${JSON.stringify(s.when || {})}`,
  }));
}
function skillRows() {
  const agents = list('assistants');
  return skillsAll().map((s) => ({ kind: 'skill', id: s.id, name: s.title, description: s.description, opensFileTypes: s.fileTypes, ...(s.yours ? { madeBy: 'the person using this computer' } : {}), ...(s.team ? { madeBy: 'the person\'s team (from the team library)' } : {}),
    usedBy: agents.filter((a) => (a.skills || []).includes(s.id)).map((a) => a.name), _text: `${s.id} ${s.description}` }));
}

// ------------------------------------------------------------------ lifecycle runs (read from data/runs/*.json)
const runFiles = () => { try { return fs.readdirSync(path.join(DATA, 'runs')).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(DATA, 'runs', f), null)).filter((r) => r && Array.isArray(r.stages)); } catch { return []; } };
const runPipelineOf = (run) => run.pipelineDefinition || list('pipelines').find((p) => p.id === run.pipelineId) || { name: run.pipelineId, stages: [] };
const runLink = (run) => `#/run/${run.id}`;
const ON_RUN_PAGE = 'Approving, deciding, sending back and skipping stages are done by a person on the run page; give them its link.';
function stageWords(run, defs, s) {
  const kind = kindOf(defs.find((d) => d.id === s.id));
  const ready = () => stageDeps(defs, s.id).every((d) => ['approved', 'skipped'].includes(run.stages.find((x) => x.id === d)?.status));
  if (s.status === 'pending') return !ready() ? 'waiting for earlier stages' : kind === 'person' ? 'waiting for a person to provide its file or mark it as done' : 'ready to start';
  if (kind === 'person' && s.status === 'rework' && ready()) return 'sent back: waiting for a person to provide its file again';
  if (kind === 'workflow' && s.status === 'running') return 'running its workflow as a run of its own';
  return { running: 'running', review: 'ready for review', approved: 'approved', rework: 'needs rework', skipped: s.skippedBy === 'condition' ? 'not needed (its condition ruled it out)' : 'skipped' }[s.status] || s.status;
}
function autopilotWords(run) {
  if (!run.autopilot) return 'off';
  return run.autopilotPaused ? `paused: ${run.autopilotPaused.reason}` : `on (started by ${run.autopilot.by})`;
}
// One run as the tools report it. `full` adds decisions with reasons, facts, overrides and output paths.
function runRow(run, full = false) {
  const pipeline = runPipelineOf(run), defs = pipeline.stages || [];
  const nameOf = (id) => defs.find((d) => d.id === id)?.name || id;
  const rel = (p) => (p ? path.relative(run.workspace || '', p).split(path.sep).join('/') : '');
  const stages = run.stages.map((s) => {
    const row = { id: s.id, name: nameOf(s.id), status: stageWords(run, defs, s) };
    if (s.status === 'approved') Object.assign(row, { approvedBy: s.approvedBy, approvedOn: day(s.approvedAt), ...(s.approvedAuto ? { approvedAutomatically: true } : {}), ...(s.version > 1 ? { version: s.version } : {}) });
    if (s.decision) row.decision = s.decision;
    if (full) {
      const def = defs.find((d) => d.id === s.id) || {};
      if (s.decision) Object.assign(row, { decidedBy: s.decisionBy || 'the agent', ...(s.decisionReason ? { reason: s.decisionReason } : {}) });
      if (def.choices) row.choices = def.choices;
      if (!isGate(def)) row.needsPersonsApproval = false;
      if (s.facts?.values) row.facts = s.facts.values;
      if (s.factsUncounted) row.facts = 'could not be counted';
      if (def.requires && s.facts?.checks?.length) row.outputLacks = s.facts.checks.map((c) => c.text);
      if (s.gateOverride) row.approvedAnyway = { by: s.gateOverride.by, reason: s.gateOverride.reason, blocked: s.gateOverride.blocked };
      if (s.unapprovedInputs) row.basedOnUnapprovedInputs = true;
      if (s.round > 1) row.round = s.round;
      if (s.provided) row.providedBy = { by: s.provided.by, on: day(s.provided.at), ...(s.provided.file ? { file: s.provided.file } : { markedDoneWithANote: true }) };
      if (s.childRunId) row.workflowRun = runLink({ id: s.childRunId });
      if (s.error) row.problem = s.error;
      if (['review', 'approved'].includes(s.status)) row.output = rel(s.outputPath);
    }
    return row;
  });
  const waiting = waitingForYou(run, pipeline).map(nameOf);
  return {
    kind: 'run', id: run.id, name: run.name, workflow: pipeline.name, created: day(run.createdAt), link: runLink(run),
    projectFolder: run.workspace || '', ...(WORKSPACE() ? { inThisChatsProjectFolder: inChatFolder(run) } : {}),
    progress: `${run.stages.filter((s) => s.status === 'approved').length} of ${run.stages.length} stages approved`,
    runsAutomatically: autopilotWords(run), waitingForYou: waiting, stages,
    ...(full && run.inputs && Object.keys(run.inputs).length ? { runSettings: Object.fromEntries(Object.entries(run.inputs).map(([id, v]) => [(pipeline.inputs || []).find((d) => d.id === id)?.label || id, v])) } : {}),
    ...(full ? { folder: rel(path.dirname(run.stages[0]?.outputPath || '')), sources: (run.sources || []).map(rel), note: ON_RUN_PAGE } : {}),
    ...(run.parentRunId ? { partOfRun: runLink({ id: run.parentRunId }) } : {}),
    _text: [pipeline.name, ...stages.map((s) => `${s.name} ${s.status}`)].join(' '),
  };
}
// Whether a run is in this chat's project folder.
const inChatFolder = (run) => !!WORKSPACE() && path.resolve(String(run.workspace || '')) === path.resolve(WORKSPACE());
// A run by id, else by name. Runs in different project folders can share a name, so a name finds a run in this chat's
// folder first; words of a name find the newest run whose name has them.
function findRun(ref) {
  const want = String(ref || '').trim().toLowerCase();
  const all = runFiles();
  const here = all.filter(inChatFolder), elsewhere = all.filter((r) => !inChatFolder(r));
  const named = (list) => list.find((r) => r.name.toLowerCase() === want);
  const partly = (list) => (want ? list.filter((r) => r.name.toLowerCase().includes(want)).sort((a, b) => b.createdAt - a.createdAt)[0] : null);
  const run = all.find((r) => r.id.toLowerCase() === want) || named(here) || named(elsewhere) || partly(here) || partly(elsewhere);
  if (!run) throw friendly(`No lifecycle run called "${ref}". Use lumen_list_runs to find it.`);
  return run;
}

// ------------------------------------------------------------------ proposals (a person applies them in the chat)
const CONV = () => process.env.LUMEN_CONVERSATION_ID || '';
const WORKSPACE = () => process.env.LUMEN_WORKSPACE || '';
const staged = (p, what) => `Proposed (not ${what} yet). ${p.title}. The user must review it and click Apply in Lumen; nothing has been ${what}. Tell them it's waiting for their approval. ${ON_RUN_PAGE}\n{"pending": "${p.id}"}`;

function proposeRun({ workflow, name, sources, autopilot, inputs, reason }) {
  if (!CONV()) throw friendly('Runs can only be proposed inside a Lumen chat.');
  const ws = WORKSPACE();
  if (!ws || !fs.existsSync(ws)) throw friendly("This chat has no project folder, so a run can't be started from it.");
  const want = String(workflow || '').trim().toLowerCase();
  const pipeline = list('pipelines').find((p) => String(p.id).toLowerCase() === want || String(p.name || '').toLowerCase() === want);
  if (!pipeline) throw friendly(`No workflow called "${workflow}". Workflows: ${list('pipelines').map((p) => p.name).join(', ')}.`);
  const runName = cleanRunName(name);
  if (!runName) throw friendly('Give the run a name (it names its folder under Lifecycle/).');
  const files = Array.isArray(sources) ? sources.filter((p) => typeof p === 'string' && p.trim()) : [];
  if (!files.length || files.length > 50) throw friendly('Name between 1 and 50 source files in the project folder.');
  const missing = files.filter((p) => !workspaceFile(p, ws));
  if (missing.length) throw friendly(`Can't find ${missing.map((p) => `"${p}"`).join(', ')} in the project folder. Use paths relative to it.`);
  if (fs.existsSync(path.join(ws, 'Lifecycle', runName))) throw friendly(`A run folder "Lifecycle/${runName}" already exists. Choose another name.`);
  // Run settings are checked as the run setup checks them (Apply checks them again against the workflow as it is then).
  const settings = cleanRunInputs(pipeline.inputs, inputs);
  if (settings.error) throw friendly(settings.error);
  const abs = files.map((p) => path.resolve(ws, p));
  const auto = autopilot === true;
  const p = proposals.stage(CONV(), {
    kind: 'run', title: `Start a "${pipeline.name}" run named "${runName}"`, reason: clip(reason, 300),
    request: { pipelineId: pipeline.id, name: runName, workspace: ws, sources: abs, autopilot: auto, ...(Object.keys(settings.inputs).length ? { inputs: settings.inputs } : {}) },
  });
  return staged(p, 'created');
}

function proposeStageStart({ run: ref, stage, reason }) {
  if (!CONV()) throw friendly('Stages can only be proposed inside a Lumen chat.');
  const run = findRun(ref), pipeline = runPipelineOf(run), defs = pipeline.stages || [];
  const want = String(stage || '').trim().toLowerCase();
  const def = defs.find((d) => d.id.toLowerCase() === want) || defs.find((d) => String(d.name).toLowerCase() === want);
  const s = def && run.stages.find((x) => x.id === def.id);
  if (!s) throw friendly(`The run "${run.name}" has no stage called "${stage}". Stages: ${defs.map((d) => d.name).join(', ')}.`);
  if (kindOf(def) === 'person') throw friendly(`A person does "${def.name}": they provide its file or mark it as done on the run page (${runLink(run)}). There is nothing to start.`);
  // A stage starts in its run's project folder, so only a chat in that folder proposes starting it.
  if (!WORKSPACE() || path.resolve(WORKSPACE()) !== path.resolve(String(run.workspace || ''))) throw friendly(`The run "${run.name}" is in the project folder ${run.workspace}, not in this chat's. Start its stages from a chat in that folder, or on the run page (${runLink(run)}).`);
  if (!['pending', 'rework'].includes(s.status)) throw friendly(`"${def.name}" is ${stageWords(run, defs, s)}, so it can't be started now.`);
  // Never past the approval gate: the stages it starts after must be approved or skipped first, by a person.
  const waitingOn = stageDeps(defs, s.id).filter((d) => !['approved', 'skipped'].includes(run.stages.find((x) => x.id === d)?.status));
  if (waitingOn.length) throw friendly(`"${def.name}" starts after ${waitingOn.map((d) => `"${defs.find((x) => x.id === d)?.name || d}"`).join(', ')}, which ${waitingOn.length === 1 ? 'is' : 'are'} not approved yet. A person approves ${waitingOn.length === 1 ? 'it' : 'them'} on the run page (${runLink(run)}); stages are never started from chat before their inputs are approved.`);
  const p = proposals.stage(CONV(), {
    kind: 'stage', title: `Start "${def.name}" in the run "${run.name}"`, reason: clip(reason, 300),
    request: { runId: run.id, stageId: s.id, workspace: run.workspace },
  });
  return staged(p, 'started');
}

function intents() {
  let files = [];
  try { files = fs.readdirSync(INTENTS).filter((f) => /^\d+.*\.md$/.test(f)); } catch {}
  return files.map((f) => { const text = readText(path.join(INTENTS, f)); return { file: f, title: (/^#\s+(.+)$/m.exec(text) || [])[1] || f, text }; });
}
// Only the user-facing parts of a guide; the Source section points at code and isn't useful to business users.
const userPart = (text) => text.split(/^##\s+Source\b/im)[0].trim();

const queryProp = { query: { type: 'string', description: 'Optional words to filter by, e.g. "excel", "status report", "RAID".' }, limit: { type: 'number', description: 'Most results to return (default 50).' } };
const TOOLS = [
  { name: 'lumen_overview', description: 'Counts of agents, prompts, workflows, lifecycle runs (and stages waiting for a person), schedules and skills in this Lumen, plus the most and least used agents and prompts. Start here for broad questions.',
    inputSchema: { type: 'object', properties: {} },
    run() {
      const a = agentRows(), all = promptRows(), p = all.filter((x) => x.type === 'guided task'), q = all.filter((x) => x.type === 'quick prompt');
      const top = (rows, key) => rows.filter((r) => r[key]).sort((x, y) => y[key] - x[key]).slice(0, 5).map((r) => `${r.name} (${r[key]})`);
      // "prompts" counts guided tasks (they have usage); quick prompts are counted on their own.
      return { agents: a.length, customAgents: a.filter((x) => !x.builtIn).length, prompts: p.length, customPrompts: p.filter((x) => !x.builtIn).length,
        quickPrompts: q.length, savedQuickPrompts: q.filter((x) => !x.builtIn).length,
        workflows: workflowRows().length, schedules: scheduleRows().length, skills: skillRows().length,
        runs: runFiles().length, stagesWaitingForYou: runFiles().reduce((n, r) => n + waitingForYou(r, runPipelineOf(r)).length, 0),
        mostUsedAgents: top(a, 'chats'), mostUsedPrompts: top(p, 'uses'), neverUsedPrompts: p.filter((x) => !x.uses).length,
        promptCategories: [...new Set(p.map((x) => x.category).filter(Boolean))] };
    } },
  { name: 'lumen_list_agents', description: 'List agents with their skills, linked prompts, number of chats and last use. Filter with query.',
    inputSchema: { type: 'object', properties: { ...queryProp, skill: { type: 'string', description: 'Only agents that use this skill id.' } } },
    run: ({ query, limit, skill }) => filterSort(agentRows().filter((a) => !skill || a.skills.includes(skill)), query, limit) },
  { name: 'lumen_list_prompts', description: 'List prompts. type "guided task": a form (category, agent, the inputs it asks for, use count, last use), found under Tasks. type "quick prompt": one line of text with [blanks], found under Prompts and the tabs under the home message box. Filter with query.',
    inputSchema: { type: 'object', properties: { ...queryProp, agent: { type: 'string', description: 'Only prompts run by this agent id or name.' } } },
    run: ({ query, limit, agent }) => filterSort(promptRows().filter((r) => !agent || r.agent.toLowerCase() === String(agent).toLowerCase() || [...list('recipes'), ...list('prompts')].find((x) => x.id === r.id && (x.assistantId || x.agentId) === agent)), query, limit) },
  { name: 'lumen_list_workflows', description: 'List guided workflows (staged lifecycle runs) with their stages and the agent for each stage.',
    inputSchema: { type: 'object', properties: queryProp }, run: ({ query, limit }) => filterSort(workflowRows(), query, limit) },
  { name: 'lumen_list_schedules', description: 'List scheduled prompts: what runs, how often, whether paused, and the last run result.',
    inputSchema: { type: 'object', properties: queryProp }, run: ({ query, limit }) => filterSort(scheduleRows(), query, limit) },
  { name: 'lumen_list_skills', description: 'List skills (capability packs such as Excel, MS Project, Azure DevOps): what each does, which file types switch it on, and which agents use it.',
    inputSchema: { type: 'object', properties: queryProp }, run: ({ query, limit }) => filterSort(skillRows(), query, limit) },
  { name: 'lumen_get_item', description: 'Full details of one agent, prompt, workflow or schedule, including agent instructions and prompt wording.',
    inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['agent', 'prompt', 'workflow', 'schedule'] }, id: { type: 'string', description: 'The id or exact name.' } }, required: ['kind', 'id'] },
    run({ kind, id }) {
      const file = { agent: 'assistants', prompt: 'recipes', workflow: 'pipelines', schedule: 'schedules' }[kind];
      if (!file) throw friendly('kind must be agent, prompt, workflow or schedule.');
      const want = String(id || '').toLowerCase();
      const pool = kind === 'prompt' ? [...list('recipes'), ...list('prompts')] : list(file);
      const item = pool.find((x) => String(x.id).toLowerCase() === want || String(x.name || x.title || '').toLowerCase() === want);
      if (!item) throw friendly(`No ${kind} called "${id}". Use lumen_list_${kind}s to find it.`);
      return item;
    } },
  { name: 'lumen_list_runs', description: `Lifecycle runs (guided workflows being run): workflow, progress, the status of each stage, who approved what (and whether autopilot approved it automatically), whether the run runs automatically, and which stages wait for a person. Filter with query (words in the run, workflow or stage names). ${ON_RUN_PAGE}`,
    inputSchema: { type: 'object', properties: queryProp }, run: ({ query, limit }) => filterSort(runFiles().sort((a, b) => b.createdAt - a.createdAt).map((r) => runRow(r)), query, limit) },
  { name: 'lumen_get_run', description: `One lifecycle run in full: each stage's status, who approved it and when, decisions with their reasons and who made them, the facts Lumen counted, approvals given despite a blocking check, output files, and the run page link. ${ON_RUN_PAGE}`,
    inputSchema: { type: 'object', properties: { run: { type: 'string', description: 'The run id or name (words of the name also work).' } }, required: ['run'] },
    run: ({ run }) => { const { _text, ...row } = runRow(findRun(run), true); return row; } },
  { name: 'read_skill_file', description: 'Read one file of a skill the person added themselves or one shared by their team (ids start with "my-" or "team-"): a reference, a template or a program, as text. Word, Excel, PowerPoint and PDF files are read too. Use the file path the skill lists, such as "references/checklist.md". Long files come back in pages; call again with startAt to continue. Read-only.',
    inputSchema: { type: 'object', properties: { skill: { type: 'string', description: 'The skill id, e.g. "my-status-pack".' }, file: { type: 'string', description: 'The file as the skill lists it, e.g. "templates/Status report.docx".' }, startAt: { type: 'number', description: 'Character offset to continue from (default 0).' } }, required: ['skill', 'file'] },
    run: (a) => userSkills.readSkillFile(a, DATA) },
  { name: 'lumen_how_to', description: 'Search Lumen\'s how-to guides (what each feature does and how to use it). Returns the best matching guides.',
    inputSchema: { type: 'object', properties: { topic: { type: 'string', description: 'What the user wants to do, e.g. "schedule a prompt", "export to Copilot".' } }, required: ['topic'] },
    run({ topic }) {
      const hits = intents().map((g) => ({ g, s: matches(topic, g.title, g.text) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s);
      if (!hits.length) {
        // Fall back to any-word matching so loose phrasing still finds something.
        const words = String(topic || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
        const loose = intents().map((g) => ({ g, s: words.filter((w) => g.text.toLowerCase().includes(w)).length })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s);
        if (!loose.length) return { guides: [], note: 'No guide matches. Try different words, or use lumen_overview.' };
        hits.push(...loose);
      }
      return { guides: hits.slice(0, 3).map(({ g }, i) => ({ guide: g.title, file: g.file, ...(i === 0 ? { content: clip(userPart(g.text), 6000) } : { summary: clip(userPart(g.text).replace(/^#.*$/m, ''), 300) }) })) };
    } },
];

// Proposals only: a person applies each one in the chat. There is deliberately no tool to approve, decide, send back,
// skip or override; those are done on the run page.
const PROPOSAL_TOOLS = [
  { name: 'lumen_propose_run', description: `Propose starting a lifecycle run of a workflow on files in the project folder. Nothing is created: the person reviews the proposal in Lumen and clicks Apply, then the run appears with a link to its page. Name the workflow exactly as lumen_list_workflows lists it. Set autopilot only when the person asks for the run to run automatically until a gate. When the workflow has run settings (runSettings in lumen_list_workflows), pass their values as inputs; ask the person for a required one you don't know rather than guessing. ${ON_RUN_PAGE}`,
    inputSchema: { type: 'object', properties: {
      workflow: { type: 'string', description: 'The workflow id or exact name.' },
      name: { type: 'string', description: 'The run name (names the folder Lifecycle/<name>/).' },
      sources: { type: 'array', items: { type: 'string' }, description: 'Source files, as paths relative to the project folder.' },
      autopilot: { type: 'boolean', description: 'Run automatically until a gate (default false).' },
      inputs: { type: 'object', additionalProperties: { type: 'string' }, description: 'The workflow\'s run settings as { "<setting id>": "<value>" }: up to 200 characters each, one of its choices when it lists them. Required settings must be given.' },
      reason: { type: 'string', description: 'One line on why, shown on the card.' } }, required: ['workflow', 'name', 'sources'] },
    run: proposeRun },
  { name: 'lumen_start_stage', description: `Propose starting one stage of a lifecycle run that is ready: the stages it starts after must already be approved or skipped. Nothing starts until the person clicks Apply. It never starts a stage before its inputs are approved. ${ON_RUN_PAGE}`,
    inputSchema: { type: 'object', properties: {
      run: { type: 'string', description: 'The run id or name.' },
      stage: { type: 'string', description: 'The stage id or name.' },
      reason: { type: 'string', description: 'One line on why, shown on the card.' } }, required: ['run', 'stage'] },
    run: proposeStageStart },
];
if (process.env.LUMEN_NO_PROPOSALS !== '1') TOOLS.push(...PROPOSAL_TOOLS);

// Running a program of one of the person's own skills (plan 32, Release 2). This only ASKS: it stages the request and
// returns {"pending": "ls-<id>"}; the chat shows a card and nothing runs until the person clicks Run (or allowed that
// program for the chat). Lumen's server runs it and tells you the result on your next turn.
const SCRIPT_SKILLS = String(process.env.LUMEN_SCRIPT_SKILLS || '').split(',').map((s) => s.trim()).filter((s) => userSkills.ANY_ID_RE.test(s));
function runSkillScript({ skill, script, args, reason }) {
  if (!SCRIPT_SKILLS.includes(String(skill || ''))) throw friendly(`"${skill}" can't run programs in this chat. Skills that can: ${SCRIPT_SKILLS.join(', ') || 'none'}.`);
  const rel = String(script || '').replace(/\\/g, '/');
  if (!/^scripts\/[^/]+\.(ps1|js|py)$/i.test(rel)) throw friendly('Name a program in the skill\'s scripts folder, such as "scripts/tidy.ps1". Only .ps1, .js and .py programs can run.');
  const p = scriptProposals.stage(CONV(), { skill, script: rel, args, reason });
  return `The request to run ${rel} is waiting for the person to approve it in the chat. Nothing has run yet; you'll be told the result. Stop here and tell the person what the program will do.\n{"pending": "${p.id}"}`;
}
if (process.env.LUMEN_NO_PROPOSALS !== '1' && SCRIPT_SKILLS.length) {
  TOOLS.push({ name: 'run_skill_script', description: `Ask to run a program from the scripts folder of one of the person's own skills (${SCRIPT_SKILLS.join(', ')}). Only the programs the skill lists can run (.ps1, .js, .py); read one first with read_skill_file to know what it does. The person approves each run in the chat; nothing runs until then, and you get the result (exit code, output, files changed) on your next turn. The program runs in the project folder with the inputs you give as its arguments.`,
    inputSchema: { type: 'object', properties: {
      skill: { type: 'string', description: 'The skill id, e.g. "my-tracker-tools".' },
      script: { type: 'string', description: 'The program as the skill lists it, e.g. "scripts/tidy-export.ps1".' },
      args: { type: 'array', items: { type: 'string' }, description: 'Inputs passed to the program as its arguments (at most 20).' },
      reason: { type: 'string', description: 'One line on why, shown on the card.' } }, required: ['skill', 'script'] },
    run: runSkillScript });
}

if (require.main === module) {
  serve({ name: 'lumen', instructions: 'Facts about this Lumen install: its agents, prompts, workflows, lifecycle runs, schedules, skills and how-to guides. Starting a run or a stage is only proposed; a person applies it.', tools: TOOLS });
}

module.exports = { PROPOSAL_TOOLS, TOOLS };
