// Proposals from chat to start a lifecycle run or one of its stages (plan 27). The `lumen` tool server stages one as
// data/lumen-pending/<conversation>/<id>.json and returns {"pending": "<id>"}; the chat then shows an Approve card, the
// same way as Azure DevOps change sets. Nothing is created or started until a person clicks Apply, which only Lumen's
// server can act on (lib/server/workflow-decisions.js). There is no proposal to approve, decide, send back or skip.
// This file only reads and writes the staged files, so the tool server can use it without loading the store.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isGate } = require('./server/autopilot');
const { kindOf } = require('./server/stage-kinds');

const PREFIX = 'lp-';
const TTL = 24 * 60 * 60 * 1000;
const dataDir = () => process.env.LUMEN_DATA || path.join(__dirname, '..', 'data');
const safe = (s) => String(s || '').replace(/[^a-zA-Z0-9-]/g, '');
const dirFor = (conv) => path.join(dataDir(), 'lumen-pending', safe(conv));
const fileFor = (conv, id) => path.join(dirFor(conv), `${safe(id)}.json`);

const isProposalId = (id) => String(id || '').startsWith(PREFIX);

/**
 * Stage a proposal. `kind` is 'run' (request: { pipelineId, name, workspace, sources, autopilot, inputs? }) or 'stage'
 * (request: { runId, stageId, workspace }: the run's project folder, which must be the chat's). The card is drawn from
 * `request` (describe), the same values Apply uses.
 */
function stage(conversationId, { kind, title, reason = '', request }) {
  if (!safe(conversationId)) throw Object.assign(new Error('Runs can only be proposed inside a Lumen chat.'), { friendly: true });
  const item = { id: PREFIX + crypto.randomUUID(), conversationId: safe(conversationId), kind, title, reason, request,
    createdAt: Date.now(), expiresAt: Date.now() + TTL, status: 'pending' };
  fs.mkdirSync(dirFor(conversationId), { recursive: true });
  fs.writeFileSync(fileFor(conversationId, item.id), JSON.stringify(item, null, 1));
  return item;
}

function load(conversationId, id) {
  if (!isProposalId(id)) return null;
  try {
    const p = JSON.parse(fs.readFileSync(fileFor(conversationId, id), 'utf8'));
    if (p.status === 'pending' && Date.now() > p.expiresAt) { p.status = 'expired'; save(p); }
    return p;
  } catch { return null; }
}
function save(p) { fs.writeFileSync(fileFor(p.conversationId, p.id), JSON.stringify(p, null, 1)); return p; }
function list(conversationId) {
  try { return fs.readdirSync(dirFor(conversationId)).filter((f) => f.endsWith('.json')).map((f) => load(conversationId, f.slice(0, -5))).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt); }
  catch { return []; }
}
function removeConversation(conversationId) { if (safe(conversationId)) fs.rmSync(dirFor(conversationId), { recursive: true, force: true }); }

const STATUS_WORDS = { pending: 'not started', running: 'running', review: 'ready for review', approved: 'approved', rework: 'needs rework', skipped: 'skipped' };

/**
 * The card the UI draws: the same shape as an Azure DevOps change set, with `source: 'lumen'`. Its title and rows are
 * worked out from the proposal's `request`, the values Apply acts on, never from text the tool server wrote.
 * `look` finds what the request names: { pipeline(id), run(id), assistant(id) }.
 */
function describe(p, look = {}) {
  const { pipeline = () => null, run = () => null, assistant = () => null } = look;
  const q = p.request || {};
  const { request, rows: _rows, ...rest } = p;
  const row = (target) => ([field, after]) => ({ target, field, after: String(after ?? '') });
  let title = p.title, rows = [];
  if (p.kind === 'run') {
    const wf = pipeline(q.pipelineId), stages = wf?.stages || [];
    const rel = (f) => path.relative(q.workspace || '', String(f)).split(path.sep).join('/');
    title = `Start a "${wf?.name || q.pipelineId}" run named "${q.name}"`;
    rows = [
      ['Workflow', wf?.name || `${q.pipelineId} (not found)`], ['Run name', q.name], ['Folder', `Lifecycle/${q.name}`],
      ['Source files', (Array.isArray(q.sources) ? q.sources : []).map(rel).join(', ')], ['Stages', stages.map((s) => s.name).join(' → ')],
      // Every run setting the workflow asks for, filled in or not, so the person sees what the run will use.
      ...(wf?.inputs || []).map((d) => [`Run setting: ${d.label}`, (q.inputs && typeof q.inputs === 'object' && Object.hasOwn(q.inputs, d.id) && q.inputs[d.id]) || (d.required ? 'not given (required)' : 'not set')]),
      ['Run automatically until a gate', q.autopilot === true ? `Yes: stages start by themselves; ${stages.filter((s) => !isGate(s)).length} of ${stages.length} can be approved automatically` : 'No: you start each stage'],
    ].map(row('New run'));
  } else if (p.kind === 'stage') {
    const r = run(q.runId);
    const def = (r?.pipelineDefinition?.stages || pipeline(r?.pipelineId)?.stages || []).find((d) => d.id === q.stageId);
    const now = r?.stages?.find((s) => s.id === q.stageId);
    title = `Start "${def?.name || q.stageId}" in the run "${r?.name || q.runId}"`;
    // Who does the stage: its agent, or for a stage that runs another workflow, that workflow.
    const doneBy = kindOf(def) === 'workflow' ? ['Done by', `Runs the workflow ${pipeline(def.pipelineId)?.name || def.pipelineId}`]
      : ['Agent', assistant(def?.assistantId)?.name || def?.assistantId || ''];
    rows = [
      ['Stage', def?.name || q.stageId], doneBy, ['Folder', r?.workspace || q.workspace || ''],
      ['Now', now ? STATUS_WORDS[now.status] || now.status : 'not found'],
    ].map(row(r?.name || 'Run not found'));
  }
  return { ...rest, title, source: 'lumen', rows, result: p.result || null };
}

/** What the AI is told on the chat's next turn about a proposal a person applied or discarded. */
const outcomeNote = (p) => (p.status === 'discarded'
  ? `The user discarded the proposal "${p.title}". Nothing was created or started.`
  : `The proposal "${p.title}" was ${p.status}: ${p.result?.message || ''}${p.result?.links?.length ? ` (${p.result.links.map((l) => `${l.label} ${l.url}`).join('; ')})` : ''}`);

module.exports = { PREFIX, TTL, describe, isProposalId, list, load, outcomeNote, removeConversation, save, stage };
