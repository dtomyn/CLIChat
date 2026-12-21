// Requests from the AI to run a program of one of the person's own skills (plan 32, Release 2; design note § 1). The
// lumen tool run_skill_script stages one as data/script-pending/<conversation>/ls-<uuid>.json and returns
// {"pending": "ls-<uuid>"}; the chat shows a script card. Nothing runs until a person clicks Run (or allowed the script
// for the chat), and only Lumen's server runs it (lib/server/script-decisions.js). This file only reads and writes the
// staged files, so the tool server can use it without loading the store.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PREFIX = 'ls-';
const TTL = 24 * 60 * 60 * 1000;
const MAX_ARGS = 20;
const MAX_ARG = 2000;
const dataDir = () => process.env.LUMEN_DATA || path.join(__dirname, '..', 'data');
const safe = (s) => String(s || '').replace(/[^a-zA-Z0-9-]/g, '');
const dirFor = (conv) => path.join(dataDir(), 'script-pending', safe(conv));
const fileFor = (conv, id) => path.join(dirFor(conv), `${safe(id)}.json`);
const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });

const isScriptId = (id) => String(id || '').startsWith(PREFIX);

/** The inputs as the script will get them: up to 20 strings of up to 2,000 characters, or a friendly error. */
function cleanArgs(args) {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args)) throw friendly('args must be a list of strings.');
  if (args.length > MAX_ARGS) throw friendly(`A program takes at most ${MAX_ARGS} inputs.`);
  return args.map((a) => {
    if (typeof a !== 'string' && typeof a !== 'number' && typeof a !== 'boolean') throw friendly('Each input must be text.');
    const s = String(a);
    if (s.length > MAX_ARG) throw friendly(`Each input can be at most ${MAX_ARG} characters.`);
    if (/\u0000/.test(s)) throw friendly('An input can\'t contain a null character.');
    return s;
  });
}

/** Stage a request: { skill, script, args, reason }. */
function stage(conversationId, { skill, script, args = [], reason = '' }) {
  if (!safe(conversationId)) throw friendly('Programs can only be run inside a Lumen chat.');
  const item = {
    id: PREFIX + crypto.randomUUID(), conversationId: safe(conversationId), createdAt: Date.now(), expiresAt: Date.now() + TTL,
    status: 'pending', kind: 'script', skill: String(skill), script: String(script), args: cleanArgs(args), reason: String(reason || '').slice(0, 300),
  };
  fs.mkdirSync(dirFor(conversationId), { recursive: true });
  fs.writeFileSync(fileFor(conversationId, item.id), JSON.stringify(item, null, 1));
  return item;
}

function load(conversationId, id) {
  if (!isScriptId(id)) return null;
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

const name = (p) => path.posix.basename(String(p.script || ''));
const quoteArgs = (args) => (args || []).map((a) => JSON.stringify(a)).join(' ');
const PREVIEW = 20000;

/** What the AI is told on the chat's next turn about a request a person decided on, or Lumen ran by itself. */
function outcomeNote(p) {
  const what = `${name(p)} from the skill "${p.skill}"${(p.args || []).length ? ` with inputs ${quoteArgs(p.args)}` : ''}`;
  if (p.status === 'not-run') return `The user chose not to run ${what}. Nothing ran.`;
  if (p.status === 'refused') return `Lumen didn't run ${what}: ${p.result?.message || 'it was refused.'}`;
  if (p.status !== 'ran') return `The request to run ${what} ${p.status === 'expired' ? 'expired' : 'was not decided'}. Nothing ran.`;
  const r = p.result || {};
  const files = (r.files || []).length ? ` Files it changed or created: ${r.files.map((f) => `"${f}"`).join(', ')}.` : ' It changed no files in the chat\'s folders.';
  const out = String(r.output || '');
  const output = out.trim() ? ` Its output${out.length > PREVIEW ? ' (the first 20,000 characters)' : ''}:\n${out.slice(0, PREVIEW)}` : ' It wrote no output.';
  return `${p.auto ? 'Lumen ran' : 'The user ran'} ${what}. ${r.timedOut ? 'It was stopped after two minutes.' : `It ended with exit code ${r.exitCode}.`}${files}${output}`;
}

module.exports = { PREFIX, TTL, MAX_ARGS, cleanArgs, isScriptId, stage, load, save, list, removeConversation, outcomeNote, name };
