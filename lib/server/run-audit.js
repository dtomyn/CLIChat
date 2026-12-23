// Lumen server: the append-only record of a lifecycle run. Every stage action adds one line to
// data/runs/<run id>.audit.jsonl: { at, run, stage, event, by, detail }. Lines are only ever appended, never rewritten,
// so the record keeps what the run's current state forgets (approvals that a Send back removed, earlier decisions).
// Each approved version's text is also kept as Lifecycle/<run>/.history/<stage>-v<n>.md.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('../store');
const { inside, writableFile } = require('./workspace');

// The events a run's record holds. Insights (plan 26) and other readers can rely on these names.
// `provided`: a person gave a person stage its output (plan 24). `returned`: a run of a stage's workflow handed its final
// output back to the stage in the parent run. `carried`: a new version of a run (plan 26) took a stage's approved output
// from the earlier version; a person still approves it. `released`: the stage of the parent run that this run of its
// workflow was started for stopped waiting for it (it was sent back), so this run's output no longer goes back there.
const AUDIT_EVENTS = Object.freeze(['created', 'started', 'override', 'finished', 'decided', 'approved', 'sent-back', 'skipped', 'included', 'check', 'exported', 'autopilot', 'provided', 'returned', 'carried', 'released', 'fallback']);

const RUN_DIR = path.join(store.DATA, 'runs');
const safeId = (s) => String(s).replace(/[^a-zA-Z0-9-]/g, '');
const auditFile = (runId) => path.join(RUN_DIR, `${safeId(runId)}.audit.jsonl`);

// SHA-256 of a text or of a file's bytes ('' when the file can't be read), so the record proves which text it was.
const textHash = (text) => crypto.createHash('sha256').update(String(text ?? '')).digest('hex');
function fileHash(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return ''; }
}

// The person acting now: the name in Settings, or "you" when none is set (as a person's decision is recorded).
const personName = () => String(store.settings.get().userName || '').trim() || 'you';

// Append one event. `stage` is the stage id (null for run-level events); `by` the person's name, or 'agent' / 'Lumen'
// when no person acted; the rest is the event's small `detail` (never document text). Never throws: a record that
// can't be written is logged and the action carries on. Returns the entry, or null when it wasn't written.
function audit(run, event, { stage = null, by = 'Lumen', ...detail } = {}) {
  try {
    if (!run?.id || !AUDIT_EVENTS.includes(event)) throw new Error(`Unknown run event "${event}"`);
    const entry = { at: Date.now(), run: run.id, stage: stage || null, event, by: String(by || 'Lumen'), detail };
    fs.mkdirSync(RUN_DIR, { recursive: true });
    fs.appendFileSync(auditFile(run.id), `${JSON.stringify(entry)}\n`);
    return entry;
  } catch (e) {
    console.error('Writing the run record failed:', e);
    return null;
  }
}

// A run's events, oldest first. A missing file gives []; lines that aren't whole events (a torn or edited line) are
// skipped.
function readAudit(runId) {
  let text = '';
  try { text = fs.readFileSync(auditFile(runId), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (!e || typeof e !== 'object' || typeof e.at !== 'number' || typeof e.event !== 'string') continue;
      out.push({ ...e, stage: e.stage || null, by: String(e.by || ''), detail: e.detail && typeof e.detail === 'object' ? e.detail : {} });
    } catch { /* skip the odd line */ }
  }
  return out;
}

// Every run's events, for reports across runs: [{ runId, events }]. Records of deleted runs are included. Each record is
// parsed again only when its file's time or size changed (the Insights page reads them all on every visit); callers
// must not change the events they get.
const parsedAudits = new Map(); // run id → { mtimeMs, size, events }
function readAllAudits() {
  let names = [];
  try { names = fs.readdirSync(RUN_DIR).filter((f) => f.endsWith('.audit.jsonl')); } catch { return []; }
  const present = new Set();
  const all = names.map((f) => {
    const runId = f.slice(0, -'.audit.jsonl'.length);
    present.add(runId);
    let stat = null;
    try { stat = fs.statSync(path.join(RUN_DIR, f)); } catch { /* gone since the listing */ }
    const hit = parsedAudits.get(runId);
    if (stat && hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return { runId, events: hit.events };
    const events = readAudit(runId);
    if (stat) parsedAudits.set(runId, { mtimeMs: stat.mtimeMs, size: stat.size, events });
    return { runId, events };
  });
  for (const runId of parsedAudits.keys()) if (!present.has(runId)) parsedAudits.delete(runId);
  return all;
}

// Which stage statuses applying conditions changed, as audit events: a stage a condition rules out is skipped by Lumen,
// and one that is needed again comes back. `before` maps stage id → status before applyConditions.
function auditConditionChanges(run, before) {
  for (const s of run.stages) {
    const was = before[s.id];
    if (was === s.status) continue;
    if (s.status === 'skipped' && s.skippedBy === 'condition') audit(run, 'skipped', { stage: s.id, by: 'Lumen', condition: true });
    else if (was === 'skipped' && s.status === 'pending') audit(run, 'included', { stage: s.id, by: 'Lumen', condition: true });
  }
}
const statusesOf = (run) => Object.fromEntries(run.stages.map((s) => [s.id, s.status]));

// Where a stage's approved versions are kept: Lifecycle/<run>/.history/, beside its outputs.
const historyDir = (stage) => path.join(path.dirname(stage.outputPath), '.history');
const versionFile = (stage, n) => path.join(historyDir(stage), `${safeId(stage.id)}-v${Number(n)}.md`);

// Keep a copy of an approved output as version `n`. Never throws; returns the copy's path, or '' when it wasn't kept.
function keepVersion(run, stage, n) {
  try {
    // The run folder (the history folder's parent) must be inside the project folder before anything is created in it.
    const dir = historyDir(stage);
    if (!inside(fs.realpathSync(path.dirname(dir)), fs.realpathSync(run.workspace))) throw new Error('The run folder is outside the project folder.');
    fs.mkdirSync(dir, { recursive: true });
    if (!inside(fs.realpathSync(dir), fs.realpathSync(run.workspace))) throw new Error('The history folder is outside the project folder.');
    const file = versionFile(stage, n);
    // Copying follows a link, so a kept version that is a link leading out of the project folder is refused.
    if (!writableFile(file, run.workspace)) throw new Error('The kept version leads outside the project folder.');
    fs.copyFileSync(stage.outputPath, file);
    return file;
  } catch (e) {
    console.error('Keeping the approved version failed:', e);
    return '';
  }
}

// Keep a copy of each source document a run starts from, in Lifecycle/<run>/.sources/, so a new version of the
// run (plan 26) can tell which IDs changed even when a source was edited in place. Only documents Lumen reads IDs from
// are kept (Markdown, text, CSV and Word, up to 5 MB each and 25 MB for the run: once that is reached, the rest aren't
// copied, and the impact preview says it has no copy of them). `dir` is the run folder, already checked to be inside the
// project folder. Never throws; returns { <source path>: <copy path> } for the copies kept.
const SOURCE_COPY = /\.(md|markdown|txt|csv|docx)$/i, SOURCE_COPY_MAX = 5 * 1024 * 1024, SOURCE_COPIES_MAX = 25 * 1024 * 1024;
function keepSources(run, dir) {
  const kept = {};
  try {
    const root = fs.realpathSync(run.workspace);
    const into = path.join(dir, '.sources');
    if (!inside(fs.realpathSync(dir), root)) throw new Error('The run folder is outside the project folder.');
    fs.mkdirSync(into, { recursive: true });
    if (!inside(fs.realpathSync(into), root)) throw new Error('The sources folder is outside the project folder.');
    let total = 0;
    run.sources.forEach((source, i) => {
      try {
        if (total >= SOURCE_COPIES_MAX || !SOURCE_COPY.test(source)) return;
        const size = fs.statSync(source).size;
        if (size > SOURCE_COPY_MAX) return;
        if (total + size > SOURCE_COPIES_MAX) { total = SOURCE_COPIES_MAX; return; }
        const copy = path.join(into, `${i + 1}-${path.basename(source)}`);
        fs.copyFileSync(source, copy);
        kept[source] = copy;
        total += size;
      } catch (e) { console.error('Keeping a copy of a source failed:', e); }
    });
  } catch (e) { console.error('Keeping copies of the sources failed:', e); }
  return kept;
}

module.exports = { AUDIT_EVENTS, audit, auditConditionChanges, auditFile, fileHash, historyDir, keepSources, keepVersion, personName, readAllAudits, readAudit, statusesOf, textHash, versionFile };
