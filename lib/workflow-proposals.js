// Proposals from chat to start a lifecycle run or one of its stages (plan 27). The `lumen` tool server stages one as
// data/lumen-pending/<conversation>/<id>.json and returns {"pending": "<id>"}; the chat then shows an Approve card, the
// same way as Azure DevOps change sets. Nothing is created or started until a person clicks Apply, which only Lumen's
// server can act on (lib/server/workflow-decisions.js). There is no proposal to approve, decide, send back or skip.
// This file only reads and writes the staged files, so the tool server can use it without loading the store.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PREFIX = 'lp-';
const TTL = 24 * 60 * 60 * 1000;
const dataDir = () => process.env.LUMEN_DATA || path.join(__dirname, '..', 'data');
const safe = (s) => String(s || '').replace(/[^a-zA-Z0-9-]/g, '');
const dirFor = (conv) => path.join(dataDir(), 'lumen-pending', safe(conv));
const fileFor = (conv, id) => path.join(dirFor(conv), `${safe(id)}.json`);

const isProposalId = (id) => String(id || '').startsWith(PREFIX);

/**
 * Stage a proposal. `kind` is 'run' (request: { pipelineId, name, workspace, sources, autopilot }) or 'stage'
 * (request: { runId, stageId }); `rows` are what the card shows ({ target, field, after }).
 */
function stage(conversationId, { kind, title, reason = '', request, rows = [] }) {
  if (!safe(conversationId)) throw Object.assign(new Error('Runs can only be proposed inside a Lumen chat.'), { friendly: true });
  const item = { id: PREFIX + crypto.randomUUID(), conversationId: safe(conversationId), kind, title, reason, request, rows,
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

/** The card the UI draws: the same shape as an Azure DevOps change set, with `source: 'lumen'`. */
function describe(p) {
  const { request, ...rest } = p;
  return { ...rest, source: 'lumen', rows: p.rows || [], result: p.result || null };
}

/** What the AI is told on the chat's next turn about a proposal a person applied or discarded. */
const outcomeNote = (p) => (p.status === 'discarded'
  ? `The user discarded the proposal "${p.title}". Nothing was created or started.`
  : `The proposal "${p.title}" was ${p.status}: ${p.result?.message || ''}${p.result?.links?.length ? ` (${p.result.links.map((l) => `${l.label} ${l.url}`).join('; ')})` : ''}`);

module.exports = { PREFIX, TTL, describe, isProposalId, list, load, outcomeNote, removeConversation, save, stage };
