// Lumen server: Guided lifecycle runs: pipeline validation, starting stage turns and file diffs.
const fs = require('fs');
const path = require('path');
const store = require('../store');
const excel = require('../../tools/excel');
const project = require('../../tools/project');
const ROOT = path.join(__dirname, '../..');
const { runTurn, running } = require('./chat');
const { workspaceFile } = require('./workspace');
const { clearUnapproved, labelUnapproved, stampOutput, stripStamp } = require('./stage-output');
const { conditionRulesOut, conditionStages, validateBlockOn, validateWhen } = require('./conditions');
const { clearGateOverride } = require('./gate-override');
const { idPatternError, shiftRefs, stageFacts } = require('./stage-facts');
const { audit, fileHash, textHash } = require('./run-audit');

// Stages whose facts are being counted right now ("runId:stageId"). A stage marked `counting` that isn't here (Lumen
// restarted meanwhile) loses the mark, so the run page doesn't wait for it.
const counting = new Set();

// Called on every GET of a run (the run page polls it), so it only writes when a stage was actually interrupted.
function reconcileRun(run) {
  let changed = false;
  for (const stage of run.stages) {
    if (stage.counting && !counting.has(`${run.id}:${stage.id}`)) { delete stage.counting; changed = true; }
    if (stage.status === 'running' && !running.has(stage.conversationId)) {
      stage.status = 'rework';
      stage.error = 'The stage was interrupted. Open its chat to continue or start it again.';
      audit(run, 'finished', { stage: stage.id, by: 'Lumen', status: 'rework', interrupted: true });
      changed = true;
    }
    if (stage.checkRunning && !running.has(stage.gateConversationId)) {
      stage.checkRunning = false;
      audit(run, 'check', { stage: stage.id, by: 'Lumen', outcome: 'stopped', interrupted: true });
      changed = true;
    }
  }
  return changed ? store.runs.save(run) : run;
}

// The Word template for a lifecycle stage. Saved pipelines predate the setting, so fall back to the built-in one.
const DEFAULT_PIPELINES = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'defaults', 'pipelines.json'), 'utf8')); } catch { return []; } })();
function stageWordTemplate(pipelineId, def) {
  if (def.wordTemplate !== undefined) return def.wordTemplate || '';
  return DEFAULT_PIPELINES.find((p) => p.id === pipelineId)?.stages.find((s) => s.id === def.id)?.wordTemplate || '';
}

// A review loop runs at most this many rounds; a workflow that doesn't say gets the default.
const DEFAULT_LOOP_ROUNDS = 3, MAX_LOOP_ROUNDS = 5;

function validatePipeline(body, id) {
  const invalid = (error) => ({ error });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid('Enter a workflow definition.');
  const name = String(body.name || '').trim();
  const emoji = String(body.emoji || '').trim();
  if (!name || name.length > 80) return invalid('Give the workflow a name of 1 to 80 characters.');
  if (emoji.length > 8 || /[\x00-\x1f]/.test(emoji)) return invalid('Choose a short workflow icon.');
  if (!Array.isArray(body.stages) || !body.stages.length || body.stages.length > 30) return invalid('A workflow needs between 1 and 30 stages.');
  const ids = new Set();
  const stages = [];
  for (const stage of body.stages) {
    if (!stage || typeof stage !== 'object' || typeof stage.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/i.test(stage.id) || ids.has(stage.id)) return invalid('Each stage needs a unique, simple identifier.');
    ids.add(stage.id);
    const stageName = String(stage.name || '').trim();
    const output = String(stage.output || '').trim();
    const prompt = String(stage.prompt || '').trim();
    if (!stageName || stageName.length > 80) return invalid('Give each stage a name of 1 to 80 characters.');
    if (output.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,115}\.(md|markdown)$/i.test(output) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(output)) return invalid('Each output must be a valid Markdown filename, such as 01-requirements.md.');
    if (!prompt || prompt.length > 8000) return invalid('Each stage needs instructions of 1 to 8,000 characters.');
    if (!stage.assistantId || !store.assistants.get(stage.assistantId)) return invalid(`Choose an available agent for "${stageName}".`);
    if (stage.optional !== undefined && typeof stage.optional !== 'boolean') return invalid(`Set whether "${stageName}" is optional.`);
    const wordTemplate = String(stage.wordTemplate || '').trim();
    if (wordTemplate.length > 240 || /[\x00-\x1f]/.test(wordTemplate) || path.isAbsolute(wordTemplate) || /(^|[\\/])\.\.([\\/]|$)/.test(wordTemplate)) return invalid('Word template paths must stay inside the project folder.');
    let after;
    if (stage.after !== undefined) {
      if (!Array.isArray(stage.after) || stage.after.some((x) => typeof x !== 'string' || !stages.some((s) => s.id === x)) || new Set(stage.after).size !== stage.after.length) return invalid(`"${stageName}" can only start after stages listed above it.`);
      // Store only when it differs from the default (the stage directly above), so sequential workflows stay unchanged.
      const fallback = stages.length ? [stages[stages.length - 1].id] : [];
      if (stage.after.length !== fallback.length || stage.after.some((x) => !fallback.includes(x))) after = [...stage.after];
    }
    // Optional decision: the choices the stage's agent picks one of when it finishes.
    let choices;
    if (stage.choices !== undefined && !(Array.isArray(stage.choices) && !stage.choices.length)) {
      const list = Array.isArray(stage.choices) ? stage.choices.map((c) => typeof c === 'string' ? c.trim() : '') : [];
      if (list.length < 2 || list.length > 8 || list.some((c) => !c || c.length > 60 || /[\x00-\x1f|]/.test(c)) || new Set(list.map(choiceKey)).size !== list.length) return invalid(`Give "${stageName}" between 2 and 8 different decision choices of up to 60 characters each.`);
      choices = list;
    }
    // Optional condition: run only when an earlier stage decided certain choices, or a fact counted in an earlier
    // stage's output compares with a number, or all/any of several such conditions (conditions.js).
    let when;
    if (stage.when) {
      const checked = validateWhen(stage.when, stages, stageName);
      if (checked.error) return invalid(checked.error);
      when = checked.when;
    }
    const entry = { id: stage.id, name: stageName, assistantId: stage.assistantId, output, prompt, ...(stage.optional ? { optional: true } : {}), ...(after ? { after } : {}), ...(choices ? { choices } : {}), ...(when ? { when } : {}), wordTemplate };
    // Optional loop: approving one of the choices sends work back to an earlier stage this one builds on.
    if (stage.loops !== undefined && stage.loops !== null) {
      const l = stage.loops;
      if (typeof l !== 'object' || Array.isArray(l)) return invalid(`Choose which decision of "${stageName}" sends work back, and to which stage.`);
      if (!choices) return invalid(`Give "${stageName}" decision choices before it can send work back.`);
      if (!choices.includes(l.choice)) return invalid(`"${stageName}" can only send work back on a decision it offers.`);
      if (typeof l.to !== 'string' || !stages.some((s) => s.id === l.to) || !dependsOn([...stages, entry], stage.id, l.to)) return invalid(`"${stageName}" can only send work back to a stage it starts after.`);
      const max = l.max === undefined ? DEFAULT_LOOP_ROUNDS : l.max;
      if (!Number.isInteger(max) || max < 1 || max > MAX_LOOP_ROUNDS) return invalid(`Choose between 1 and ${MAX_LOOP_ROUNDS} rounds for "${stageName}".`);
      entry.loops = { choice: l.choice, to: l.to, max };
    }
    stages.push(entry);
  }
  if (new Set(stages.map((s) => s.output.toLowerCase())).size !== stages.length) return invalid('Each stage must have a different output filename.');
  // The gate: an advisory traceability check by an agent, and/or checks on counted facts that block approval
  // (`blockOn`). A gate without `blockOn` is the agent check alone, as before.
  let gateCheck = null;
  if (body.gateCheck) {
    const g = body.gateCheck;
    const blocks = validateBlockOn(g.blockOn, stages);
    if (blocks.error) return invalid(blocks.error);
    let check = null;
    if (g.assistantId !== undefined || g.prompt !== undefined || g.blockOn === undefined) {
      const assistantId = String(g.assistantId || '');
      const prompt = String(g.prompt || '').trim();
      if (!store.assistants.get(assistantId)) return invalid('Choose an available agent for the traceability check.');
      if (!prompt || prompt.length > 8000) return invalid('Traceability check instructions must be 1 to 8,000 characters.');
      check = { assistantId, prompt };
    }
    if (check || blocks.blockOn.length) gateCheck = { ...check, ...(blocks.blockOn.length ? { blockOn: blocks.blockOn } : {}) };
  }
  // The IDs Lumen counts in this workflow's documents, when it doesn't use the built-in pattern.
  let idPattern = '';
  if (body.idPattern !== undefined && body.idPattern !== null && body.idPattern !== '') {
    if (typeof body.idPattern !== 'string') return invalid('Enter the ID pattern as text.');
    idPattern = body.idPattern.trim();
    const bad = idPattern && idPatternError(idPattern);
    if (bad) return invalid(bad);
  }
  return { pipeline: { id: id || body.id, name, emoji, stages, gateCheck, ...(idPattern ? { idPattern } : {}) } };
}

// Stages run in list order unless a stage names the stages it starts `after`; stages that share inputs can then run
// in parallel. Without `after`, a stage depends on the stage directly above it (older workflows stay sequential).
// A stage that runs only when (`when`) also starts after the stages its condition reads: the deciding stage, or the
// stage whose facts it counts.
function stageDeps(defs, id) {
  const i = defs.findIndex((s) => s.id === id);
  if (i < 0) return [];
  const earlier = (x) => defs.slice(0, i).some((s) => s.id === x);
  const deps = Array.isArray(defs[i].after) ? defs[i].after.filter(earlier) : i ? [defs[i - 1].id] : [];
  const read = conditionStages(defs[i].when).filter((x) => earlier(x) && !deps.includes(x));
  return read.length ? [...deps, ...read] : deps;
}

// Whether `id` starts after `target`, directly or through other stages.
function dependsOn(defs, id, target, seen = new Set()) {
  for (const dep of stageDeps(defs, id)) {
    if (dep === target) return true;
    if (!seen.has(dep)) { seen.add(dep); if (dependsOn(defs, dep, target, seen)) return true; }
  }
  return false;
}

// Choices are compared without case, Markdown marks, quotes or a trailing full stop.
const choiceKey = (text) => String(text).replace(/[*_`"'“”‘’]/g, '').trim().replace(/[.!]+$/, '').trim().toLowerCase();

// Longest reason kept for a decision, whether the agent or a person gave it.
const REASON_MAX = 300;

// A reason as one plain line: Markdown marks removed, white space collapsed, and cut to REASON_MAX characters.
const cleanReason = (text) => String(text || '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX).trim();

// What the agent decided in its reply: the choice on the last "Decision: …" line ('' when it stated none of them), and
// the reason on the "Because: …" line straight after that line (blank lines allowed; '' when there is none). A reason
// that follows an earlier "Decision:" line doesn't count.
function readDecision(text, choices) {
  const source = String(text || '');
  const lines = [...source.matchAll(/^[\s>*_#-]*decision[*_\s]*[:：][*_\s]*(.+)$/gim)];
  if (!lines.length) return { choice: '', reason: '' };
  const last = lines[lines.length - 1];
  const said = choiceKey(last[1]);
  const choice = choices.find((c) => choiceKey(c) === said) || '';
  const because = /^\s*[\s>*_#-]*because[*_\s]*[:：][*_\s]*(.+)/i.exec(source.slice(last.index + last[0].length));
  return { choice, reason: choice && because ? cleanReason(because[1]) : '' };
}

// What a stage with choices is told, so its reply ends with a decision Lumen can read.
function decisionPrompt(choices) {
  return `\n\nWhen you have finished, decide which of these fits your result: ${choices.map((c) => JSON.stringify(c)).join(', ')}. End your reply with one line in exactly this form: Decision: <your choice>\nThen add one more line straight after it, in exactly this form: Because: <one sentence saying why>`;
}

// A stage's decision belonged to the output being cleared; the reworked or restarted output needs a new one.
function clearDecision(stage) {
  delete stage.decision; delete stage.decisionBy; delete stage.decisionReason;
}

// Apply approved decisions and counted facts to the stages that depend on them: a stage whose condition is ruled out
// (conditionRulesOut in conditions.js) is skipped, and comes back when the decision is withdrawn or changed. Only an
// approved stage's decision or facts count; a stage a person added back (`included`) or skipped by hand is left alone,
// and so is a stage that is running, in review or approved.
function applyConditions(run, defs) {
  for (const def of defs) {
    if (!def.when) continue;
    const s = run.stages.find((x) => x.id === def.id);
    if (!s || s.included) continue;
    const byCondition = s.status === 'skipped' && s.skippedBy === 'condition';
    if (!['pending', 'rework'].includes(s.status) && !byCondition) continue;
    const ruledOut = conditionRulesOut(run, def, defs);
    if (ruledOut && !byCondition) { s.status = 'skipped'; s.skippedBy = 'condition'; s.error = ''; delete s.unapprovedInputs; }
    else if (!ruledOut && byCondition) { s.status = 'pending'; delete s.skippedBy; }
  }
  return run;
}

// The files a stage's facts and traceability check compare its output with: the outputs of the stages it starts after
// (looking through skipped stages), or the run's sources when there are none.
function factInputs(run, defs, id) {
  const inputs = stageInputs(run, defs, id);
  return inputs.length ? inputs.map((s) => s.outputPath) : run.sources;
}

// Count the facts in a stage's output (stage-facts.js), or null when they can't be counted: computing facts never fails
// a stage transition, so an error is logged and the stage keeps no facts. A traceability workbook among the run's
// sources or the stage chat's pinned files adds its gaps.
async function countStageFacts(run, stage) {
  try {
    const pipeline = run.pipelineDefinition || store.pipelines.get(run.pipelineId);
    if (!pipeline || !workspaceFile(stage.outputPath, run.workspace)) return null;
    const conv = stage.conversationId && store.conversations.get(stage.conversationId);
    const pinned = [...new Set([...(run.sources || []), ...(conv?.pinned_files || [])].map((p) => path.resolve(run.workspace, p)))];
    return await stageFacts({
      workspace: run.workspace, outputPath: stage.outputPath, idPattern: pipeline.idPattern,
      inputPaths: factInputs(run, pipeline.stages, stage.id).filter((p) => workspaceFile(p, run.workspace)),
      workbookPaths: pinned.filter((p) => /\.xlsx$/i.test(p) && workspaceFile(p, run.workspace)),
    });
  } catch (e) {
    console.error('Counting stage facts failed:', e);
    return null;
  }
}

// Store counted facts on a stage. When counting failed the stage keeps no facts and is marked `factsUncounted`, so the
// run page can say so (conditions on its facts then stay unsettled and gate checks can't apply).
function setFacts(stage, facts) {
  if (facts) { stage.facts = facts; delete stage.factsUncounted; } else { delete stage.facts; stage.factsUncounted = true; }
}

// Facts belong to the output they were counted in: a stage that starts again has none yet.
function clearFacts(stage) {
  delete stage.facts; delete stage.factsUncounted;
}

// Mark a stage whose facts are about to be counted in the background (the caller saves the run), so the run page shows
// "Counting…" and polls until recountStage has stored them.
function markCounting(run, stage) {
  stage.counting = true;
  counting.add(`${run.id}:${stage.id}`);
}

// Count the facts of a stage that was saved as in review, then store them on the run as it is saved by then. They are
// stored only if the stage is still in review from the same chat (`conversationId`); the mark goes either way.
async function recountStage(runId, stageId, conversationId) {
  const key = `${runId}:${stageId}`;
  let facts = null;
  try {
    const run = store.runs.get(runId), stage = run?.stages.find((x) => x.id === stageId);
    if (stage) facts = await countStageFacts(run, stage);
  } finally { counting.delete(key); }
  const latest = store.runs.get(runId), now = latest?.stages.find((x) => x.id === stageId);
  if (!now) return;
  delete now.counting;
  if (now.status === 'review' && now.conversationId === conversationId) setFacts(now, facts);
  store.runs.save(latest);
}

// Stamp an approved stage's output. The stamp adds lines at the top, so the line numbers in its facts move with them.
function stampApproved(run, stage, approvedBy, approvedAt) {
  const lines = () => fs.readFileSync(stage.outputPath, 'utf8').split('\n').length;
  const before = lines();
  stampOutput(stage, approvedBy, approvedAt);
  if (stage.facts) shiftRefs(stage.facts, path.relative(run.workspace, stage.outputPath).split(path.sep).join('/'), lines() - before);
}

// The run stages whose outputs feed this stage: its dependencies, looking through skipped stages to what they used.
function stageInputs(run, defs, id, seen = new Set()) {
  const out = [];
  for (const dep of stageDeps(defs, id)) {
    if (seen.has(dep)) continue;
    seen.add(dep);
    const s = run.stages.find((x) => x.id === dep);
    if (!s) continue;
    if (s.status === 'skipped') out.push(...stageInputs(run, defs, dep, seen));
    else out.push(s);
  }
  return out;
}

// Every stage that depends on this one, directly or through other stages.
function stageDependents(run, defs, id) {
  const found = new Set([id]);
  for (const s of defs) if (!found.has(s.id) && stageDeps(defs, s.id).some((d) => found.has(d))) found.add(s.id);
  found.delete(id);
  return run.stages.filter((s) => found.has(s.id));
}

// The loop a stage's decision triggers: { to, max } when `decision` is the stage's loop choice, otherwise null.
function loopTarget(defs, stageId, decision) {
  const loops = defs.find((d) => d.id === stageId)?.loops;
  return loops && decision && loops.choice === decision ? { to: loops.to, max: loops.max || DEFAULT_LOOP_ROUNDS } : null;
}

// Send a stage back for rework. Every stage that depends on it (directly or indirectly) and has started goes back with
// it, loses its approval stamp and is labelled as based on unapproved inputs. Nothing changes and `{ error }` comes back
// when the stage can't be sent back now; otherwise `{ run, cascade }` (unsaved: the caller saves it), where `cascade`
// lists the ids of the later stages that went back with it.
function sendBack(run, defs, id) {
  const stage = run.stages.find((s) => s.id === id);
  if (!stage || !['review', 'approved'].includes(stage.status) || running.has(stage.conversationId)) return { error: 'This stage cannot be sent back now.' };
  const later = stageDependents(run, defs, id);
  if (later.some((s) => s.status === 'running' || s.checkRunning || running.has(s.conversationId))) return { error: 'Wait for later stages and checks to finish first.' };
  if (stage.status === 'approved' && workspaceFile(stage.outputPath, run.workspace)) fs.writeFileSync(stage.outputPath, stripStamp(fs.readFileSync(stage.outputPath, 'utf8')));
  // The decision belonged to the output being sent back; the reworked output needs a new one.
  stage.status = 'rework'; delete stage.approvedBy; delete stage.approvedAt; clearDecision(stage); clearGateOverride(stage);
  const cascade = later.filter((s) => !['pending', 'skipped'].includes(s.status));
  for (const downstream of cascade) {
    if (workspaceFile(downstream.outputPath, run.workspace)) {
      fs.writeFileSync(downstream.outputPath, stripStamp(fs.readFileSync(downstream.outputPath, 'utf8')));
      labelUnapproved(downstream);
    }
    // A later stage's decision was made on the inputs being sent back, so it goes with them.
    downstream.status = 'rework'; downstream.unapprovedInputs = true; delete downstream.approvedBy; delete downstream.approvedAt; clearDecision(downstream); clearGateOverride(downstream);
  }
  return { run: applyConditions(run, defs), cascade: cascade.map((s) => s.id) };
}

// Where a reviewer stands in its review loop, once its loop choice is decided: the stage it sends work back to, which
// round that stage is on, and whether the rounds are used up. Null when the stage has no loop for its decision.
function loopState(run, defs, stage) {
  const loop = loopTarget(defs, stage.id, stage.decision);
  const target = loop && run.stages.find((s) => s.id === loop.to);
  if (!target) return null;
  const round = target.round || 1;
  return { ...loop, target, round, atLimit: round >= loop.max };
}

// Why a loop can't send work back right now (the stage it goes back to was skipped or hasn't produced anything), or ''.
function loopBlocker(defs, loop) {
  const status = loop.target.status;
  if (['review', 'approved'].includes(status)) return '';
  const name = defs.find((d) => d.id === loop.to)?.name || loop.to;
  return status === 'skipped' ? `"${name}" was skipped in this run, so work can't be sent back to it. Add it back to the run first, or choose another decision.` : `"${name}" is ${status === 'running' ? 'still running' : 'not ready for review'}, so work can't be sent back to it yet.`;
}

// Approving a reviewer with its loop choice: send the stage it built on back with the reviewer's findings. The reviewer
// goes back too (it depends on that stage). The author's chat gets a note naming the findings file, and its next run
// is told about them. Nothing starts: a person runs the stages again. `{ error }` when the stages can't be sent back now.
function loopBack(run, defs, reviewer, by, outcome = 'sent-back') {
  const loop = loopState(run, defs, reviewer), { target } = loop;
  const blocked = loopBlocker(defs, loop);
  if (blocked) return { error: blocked };
  const conv = target.conversationId && store.conversations.get(target.conversationId);
  const sent = sendBack(run, defs, target.id);
  if (sent.error) return sent;
  const findings = reviewer.outputPath;
  target.round = (target.round || 1) + 1;
  target.loopFeedback = { from: reviewer.id, file: findings };
  (target.loopHistory ||= []).push({ at: Date.now(), by, from: reviewer.id, findings, outcome });
  if (conv) {
    const note = feedbackNote(run, findings);
    conv.pinned_files = [...new Set([...(conv.pinned_files || []), findings])];
    conv.messages.push({ id: store.id(), role: 'user', content: note, attachments: [], createdAt: Date.now() });
    store.conversations.save(conv);
  }
  return sent;
}

// What the reviewer's findings ask of the author, as the author's chat and next run are told.
const feedbackNote = (run, file) => `Address the findings in "${path.relative(run.workspace, file).split(path.sep).join('/')}", then save the output again.`;

// Record that a person moved on although the rounds were used up (or sent work back anyway, in loopBack's history).
function recordLoopOutcome(run, defs, reviewer, by, outcome) {
  const { target } = loopState(run, defs, reviewer);
  (target.loopHistory ||= []).push({ at: Date.now(), by, from: reviewer.id, findings: reviewer.outputPath, outcome });
}

function snapshotRunPipeline(run) {
  if (!run) return run;
  if (run.pipelineDefinition) return run;
  const pipeline = store.pipelines.get(run.pipelineId);
  if (pipeline) {
    run.pipelineDefinition = {
      ...JSON.parse(JSON.stringify(pipeline)),
      stages: pipeline.stages.map((stage) => ({ ...stage, wordTemplate: stageWordTemplate(pipeline.id, stage) })),
    };
    store.runs.save(run);
  }
  return run;
}

// Record the decision in a stage's reply. A reply without one keeps the earlier decision, if any, and a decision a
// person set is never replaced by the agent. A decision that differs from the one the stage had goes in the run record.
function noteDecision(run, stage, text) {
  if (stage.decisionBy) return;
  const choices = (run.pipelineDefinition || store.pipelines.get(run.pipelineId))?.stages.find((d) => d.id === stage.id)?.choices;
  const { choice, reason } = choices ? readDecision(text, choices) : {};
  if (choice) {
    const changed = choice !== stage.decision || (reason || '') !== (stage.decisionReason || '');
    stage.decision = choice; delete stage.decisionBy;
    if (reason) stage.decisionReason = reason; else delete stage.decisionReason;
    if (changed) audit(run, 'decided', { stage: stage.id, by: 'agent', choice, reason: reason || '' });
  }
}

// Record in the run's log that a stage's turn ended: the status it reached and the hash of its output then.
function auditFinished(run, stage, via) {
  audit(run, 'finished', { stage: stage.id, by: 'agent', status: stage.status, via, hash: stage.status === 'review' ? fileHash(stage.outputPath) : '', ...(stage.status !== 'review' && stage.error ? { error: stage.error.slice(0, 200) } : {}) });
}

function startRunTurn(run, stage, prompt, isCheck = false) {
  const conversationId = isCheck ? stage.gateConversationId : stage.conversationId;
  runTurn({ conversationId, message: prompt }).then(async ({ message }) => {
    const fresh = store.runs.get(run.id);
    if (!fresh) return;
    const s = fresh.stages.find((x) => x.id === stage.id);
    if (isCheck) {
      s.checkRunning = false;
      s.checkSummary = message.error || (message.stopped ? 'Check stopped.' : message.content || 'The check returned no findings.');
      audit(fresh, 'check', { stage: s.id, by: 'agent', outcome: message.error ? 'failed' : message.stopped ? 'stopped' : 'done', hash: textHash(s.checkSummary) });
    } else {
      s.status = !message.error && !message.stopped && workspaceFile(s.outputPath, fresh.workspace) ? 'review' : 'rework';
      s.error = message.error || (message.stopped ? 'The stage was stopped.' : s.status === 'rework' ? 'The stage did not create its output file.' : '');
      if (s.status === 'review') { if (s.unapprovedInputs) labelUnapproved(s); else clearUnapproved(s); }
      auditFinished(fresh, s, 'run');
      noteDecision(fresh, s, message.content);
    }
    // The stage is saved as in review first (it is no longer running), then its facts are counted and added.
    const count = !isCheck && s.status === 'review';
    if (count) markCounting(fresh, s);
    store.runs.save(fresh);
    if (count) await recountStage(run.id, stage.id, s.conversationId);
  }).catch((e) => {
    console.error('Lifecycle turn failed:', e);
    const fresh = store.runs.get(run.id);
    if (!fresh) return;
    const s = fresh.stages.find((x) => x.id === stage.id);
    if (isCheck) { s.checkRunning = false; s.checkSummary = `Check failed: ${e.message}`; audit(fresh, 'check', { stage: s.id, by: 'Lumen', outcome: 'failed', hash: textHash(s.checkSummary) }); }
    else { s.status = 'rework'; s.error = e.message; audit(fresh, 'finished', { stage: s.id, by: 'Lumen', status: 'rework', via: 'run', error: String(e.message).slice(0, 200) }); }
    store.runs.save(fresh);
  });
}

async function diffFiles(a, b) {
  const changes = [];
  const add = (sheet, cell, before, after) => { if (before !== after && changes.length < 500) changes.push({ sheet, cell, before, after }); };
  if (/\.xml$/i.test(a) && /\.xml$/i.test(b)) {
    const left = project.load(a), right = project.load(b);
    const ids = new Set([...left.tasks.map((t) => t.uid), ...right.tasks.map((t) => t.uid)]);
    for (const id of ids) {
      const x = left.byUid.get(id), y = right.byUid.get(id);
      for (const key of ['name', 'start', 'finish', 'durationDays', 'percent', 'notes']) {
        const val = (t) => t?.[key] instanceof Date ? t[key].toISOString().slice(0, 10) : String(t?.[key] ?? '');
        add('Tasks', `${id}: ${key}`, val(x), val(y));
      }
    }
  } else {
    if (!/\.xlsx$/i.test(a) || !/\.xlsx$/i.test(b)) throw new Error('Choose two Excel workbooks or two Project XML files.');
    const [left, right] = await Promise.all([excel.open(a), excel.open(b)]);
    const sheets = new Set([...left.worksheets.map((s) => s.name), ...right.worksheets.map((s) => s.name)]);
    for (const name of sheets) {
      const cells = new Map();
      const text = (cell) => {
        const v = cell.value;
        if (v == null) return '';
        if (v instanceof Date) return v.toISOString();
        if (typeof v !== 'object') return String(v);
        if (v.formula || v.sharedFormula) return `${v.result == null ? '' : `${v.result instanceof Date ? v.result.toISOString() : String(v.result)} `}⟨=${cell.formula || v.formula || v.sharedFormula}⟩`;
        if (v.richText) return v.richText.map((t) => t.text).join('');
        if (v.hyperlink) return `${v.text || ''} (${v.hyperlink})`;
        if (v.error) return v.error;
        return JSON.stringify(v);
      };
      for (const [wb, index] of [[left, 0], [right, 1]]) {
        wb.getWorksheet(name)?.eachRow((row) => row.eachCell((cell) => {
          const pair = cells.get(cell.address) || ['', '']; pair[index] = text(cell); cells.set(cell.address, pair);
        }));
      }
      for (const [cell, [before, after]] of cells) add(name, cell, before, after);
    }
  }
  return changes;
}

module.exports = { DEFAULT_PIPELINES, REASON_MAX, applyConditions, auditFinished, cleanReason, clearDecision, conditionRulesOut, countStageFacts, decisionPrompt, dependsOn, factInputs, feedbackNote, loopBack, loopBlocker, loopState, loopTarget, noteDecision, recordLoopOutcome, recountStage, markCounting, sendBack, setFacts, clearFacts, stampApproved, readDecision, stageDependents, stageDeps, stageInputs, diffFiles, reconcileRun, snapshotRunPipeline, stageWordTemplate, startRunTurn, validatePipeline };
