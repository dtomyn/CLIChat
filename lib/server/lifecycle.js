// Lumen server: Guided lifecycle runs: pipeline validation, starting stage turns and file diffs.
const fs = require('fs');
const path = require('path');
const store = require('../store');
const { agentFor } = require('../retired-agents');
const excel = require('../../tools/excel');
const project = require('../../tools/project');
const registry = require('../../providers');
const ROOT = path.join(__dirname, '../..');
const { runTurn, running } = require('./chat');
const { WHOLE_DRIVE, cleanRunName, inside, isDriveRoot, resolveWorkspaceSync, workspaceFile } = require('./workspace');
const { clearUnapproved, labelUnapproved, stampOutput, stripStamp } = require('./stage-output');
const { conditionRulesOut, gateBlockers, hasApprovalChecks, stageDeps, validateBlockOn, validateWhen } = require('./conditions');
const { clearGateOverride, passGate, recordGate } = require('./gate-override');
const { idPatternError, shiftRefs, stageFacts } = require('./stage-facts');
const { cleanRunInputs, fillInputs, unknownPlaceholders, validateInputDefs } = require('./run-inputs');
const { requiresPrompt, validateRequires } = require('./output-checks');
const { audit, auditConditionChanges, fileHash, keepSources, keepVersion, personName, statusesOf, textHash } = require('./run-audit');
const { MAX_RUNNING, autoApproveBlocker, restartable } = require('./autopilot');
const { KINDS, isPersonStage, isWorkflowStage, kindOf, runComplete, waitsOnChild } = require('./stage-kinds');
// Stages that run another workflow (sub-workflows.js) need this file's functions, so it is required when first used.
const subWorkflows = () => require('./sub-workflows');

// Stages whose facts are being counted right now ("runId:stageId"). A stage marked `counting` that isn't here (Lumen
// restarted meanwhile) loses the mark, so the run page doesn't wait for it.
const counting = new Set();

// Called on every GET of a run (the run page polls it), so it only writes when a stage was actually interrupted.
function reconcileRun(run) {
  let changed = false;
  for (const stage of run.stages) {
    if (stage.counting && !counting.has(`${run.id}:${stage.id}`)) { delete stage.counting; changed = true; }
    // A stage running another workflow waits for that run, not for a chat: it hands its output back once it is done
    // (also when Lumen restarted meanwhile), and needs a person if the run has gone. A run file that couldn't be read
    // just now (Windows briefly locks it while it is saved) is not a run that has gone.
    if (stage.status === 'running' && waitsOnChild(stage)) {
      const child = store.runs.get(stage.childRunId);
      if (!child && !store.runs.exists(stage.childRunId)) {
        stage.status = 'rework';
        stage.error = 'The run of the other workflow is missing. Run this stage again to start a new one.';
        // When the run went missing is unknown, so (as for a stage interrupted by a restart) its time isn't counted in Insights.
        audit(run, 'finished', { stage: stage.id, by: 'Lumen', status: 'rework', via: 'workflow', error: 'missing run', interrupted: true });
        pauseAutopilot(run, `${stageName(run, stage.id)} needs attention`, stage.id);
        changed = true;
      } else if (child && runComplete(child)) advanceLater(child.id);
      continue;
    }
    if (stage.status === 'running' && !running.has(stage.conversationId)) {
      stage.status = 'rework';
      stage.error = 'The stage was interrupted. Open its chat to continue or start it again.';
      audit(run, 'finished', { stage: stage.id, by: 'Lumen', status: 'rework', interrupted: true });
      // After a restart autopilot waits for a person rather than carrying on by itself.
      pauseAutopilot(run, `${stageName(run, stage.id)} needs attention`, stage.id);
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
  // Run settings asked for when a run starts (run-inputs.js); instructions may only name the ones declared here.
  const declared = validateInputDefs(body.inputs);
  if (declared.error) return invalid(declared.error);
  const inputs = declared.inputs;
  const unknownIn = (text, where) => {
    const x = unknownPlaceholders(text, inputs)[0];
    return x ? `The instructions for ${where} use {{input.${x}}}, but the workflow has no run setting called "${x}". Add it under Run settings, or change the instructions.` : '';
  };
  const ids = new Set();
  const stages = [];
  for (const stage of body.stages) {
    if (!stage || typeof stage !== 'object' || typeof stage.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/i.test(stage.id) || ids.has(stage.id)) return invalid('Each stage needs a unique, simple identifier.');
    ids.add(stage.id);
    const stageName = String(stage.name || '').trim();
    const output = String(stage.output || '').trim();
    const prompt = String(stage.prompt || '').trim();
    if (!stageName || stageName.length > 80) return invalid('Give each stage a name of 1 to 80 characters.');
    // Who does the stage (stage-kinds.js): an agent (no `kind`, as in older workflows), a person, or another workflow.
    if (stage.kind !== undefined && stage.kind !== null && !KINDS.includes(stage.kind)) return invalid(`Choose who does "${stageName}": an agent, a person or another workflow.`);
    const kind = kindOf(stage);
    if (output.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,115}\.(md|markdown)$/i.test(output) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(output)) return invalid('Each output must be a valid Markdown filename, such as 01-requirements.md.');
    // A stage that runs another workflow may leave its instructions empty: that workflow has its own.
    if ((!prompt && kind !== 'workflow') || prompt.length > 8000) return invalid('Each stage needs instructions of 1 to 8,000 characters.');
    const unknownInput = unknownIn(prompt, `"${stageName}"`);
    if (unknownInput) return invalid(unknownInput);
    if (kind === 'agent' && (!stage.assistantId || !agentFor(stage.assistantId, store))) return invalid(`Choose an available agent for "${stageName}".`);
    // Another workflow, run as a stage: it must exist, can't be this workflow, and can't run a workflow itself (one level).
    let childId = '';
    if (kind === 'workflow') {
      childId = typeof stage.pipelineId === 'string' ? stage.pipelineId : '';
      const self = id || body.id;
      if (childId && self && childId === self) return invalid(`"${stageName}" can't run the workflow it is part of.`);
      const child = childId ? store.pipelines.get(childId) : null;
      if (!child) return invalid(`Choose the workflow "${stageName}" runs.`);
      if ((child.stages || []).some(isWorkflowStage)) return invalid(`"${stageName}" can't run "${child.name}", because that workflow runs another workflow itself. Workflows can be nested one level deep.`);
      // Run settings pass on by name, so a setting the other workflow requires must be required here too.
      const needed = (child.inputs || []).find((d) => d.required && !inputs.some((x) => x.id === d.id && x.required));
      if (needed) return invalid(`"${child.name}" requires the run setting "${needed.id}" (${needed.label}). Add a required run setting with the same name to this workflow, so "${stageName}" can pass it on.`);
      // A value passed on must be one the other workflow accepts, or its run can't start (and a run's settings can't
      // be changed): a setting with choices there needs choices here, each one of those.
      const narrower = (child.inputs || []).find((d) => d.choices && inputs.some((x) => x.id === d.id && (!x.choices || x.choices.some((c) => !d.choices.some((dc) => dc.toLowerCase() === c.toLowerCase())))));
      if (narrower) return invalid(`"${child.name}" accepts only ${narrower.choices.map((c) => `"${c}"`).join(', ')} for the run setting "${narrower.id}" (${narrower.label}). Give this workflow's "${narrower.id}" choices from that list, so "${stageName}" can pass it on.`);
      if (Array.isArray(stage.choices) && stage.choices.length) return invalid(`"${stageName}" runs another workflow, so it can't make a decision.`);
    }
    if (stage.optional !== undefined && typeof stage.optional !== 'boolean') return invalid(`Set whether "${stageName}" is optional.`);
    // Under autopilot a stage marked `gate: false` is approved without a person; stored only then (true is the default).
    if (stage.gate !== undefined && typeof stage.gate !== 'boolean') return invalid(`Set whether "${stageName}" needs a person's approval.`);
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
      const checked = validateWhen(stage.when, stages, stageName, inputs);
      if (checked.error) return invalid(checked.error);
      when = checked.when;
    }
    // Optional output checks: headings, IDs and a length the output must have before it can be approved (output-checks.js).
    const rules = validateRequires(stage.requires, stageName);
    if (rules.error) return invalid(rules.error);
    const requires = rules.requires;
    const entry = { id: stage.id, name: stageName, ...(kind === 'agent' ? { assistantId: stage.assistantId } : { kind }), ...(childId ? { pipelineId: childId } : {}), output, prompt, ...(stage.optional ? { optional: true } : {}), ...(stage.gate === false ? { gate: false } : {}), ...(after ? { after } : {}), ...(choices ? { choices } : {}), ...(when ? { when } : {}), ...(requires ? { requires } : {}), wordTemplate };
    // Optional loop: approving one of the choices sends work back to an earlier stage this one builds on.
    if (stage.loops !== undefined && stage.loops !== null) {
      const l = stage.loops;
      if (typeof l !== 'object' || Array.isArray(l)) return invalid(`Choose which decision of "${stageName}" sends work back, and to which stage.`);
      if (!choices) return invalid(`Give "${stageName}" decision choices before it can send work back.`);
      if (!choices.includes(l.choice)) return invalid(`"${stageName}" can only send work back on a decision it offers.`);
      if (typeof l.to !== 'string' || !stages.some((s) => s.id === l.to) || !dependsOn([...stages, entry], stage.id, l.to)) return invalid(`"${stageName}" can only send work back to a stage it starts after.`);
      if (isWorkflowStage(stages.find((s) => s.id === l.to))) return invalid(`"${stageName}" can't send work back to a stage that runs another workflow. Send that stage back by hand instead.`);
      const max = l.max === undefined ? DEFAULT_LOOP_ROUNDS : l.max;
      if (!Number.isInteger(max) || max < 1 || max > MAX_LOOP_ROUNDS) return invalid(`Choose between 1 and ${MAX_LOOP_ROUNDS} rounds for "${stageName}".`);
      entry.loops = { choice: l.choice, to: l.to, max };
    }
    stages.push(entry);
  }
  if (new Set(stages.map((s) => s.output.toLowerCase())).size !== stages.length) return invalid('Each stage must have a different output filename.');
  // Nesting stops at one level: a workflow another workflow runs as a stage can't run a workflow itself.
  const self = id || body.id;
  if (self && stages.some(isWorkflowStage)) {
    const user = store.pipelines.all().find((p) => p.id !== self && (p.stages || []).some((s) => isWorkflowStage(s) && s.pipelineId === self));
    if (user) return invalid(`"${user.name}" runs this workflow as one of its stages, so this workflow can't run another workflow itself. Workflows can be nested one level deep.`);
  }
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
      if (!agentFor(assistantId, store)) return invalid('Choose an available agent for the traceability check.');
      if (!prompt || prompt.length > 8000) return invalid('Traceability check instructions must be 1 to 8,000 characters.');
      const unknownInput = unknownIn(prompt, 'the traceability check');
      if (unknownInput) return invalid(unknownInput);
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
  return { pipeline: { id: id || body.id, name, emoji, ...(inputs.length ? { inputs } : {}), stages, gateCheck, ...(idPattern ? { idPattern } : {}) } };
}

// stageDeps (which stages a stage starts after) lives in conditions.js, free of the store; it is exported from here too.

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

// A reply line without its Markdown lead-in (quote marks, list dashes, headings, bold, a list number): `quoted` when it
// was in a block quote. Every pattern here is anchored and has no overlapping repeats, so a long line is read in one pass.
function bareLine(line) {
  const lead = /^[ \t>*_#-]*/.exec(line)[0];
  let rest = line.slice(lead.length);
  const number = /^\d{1,3}[.)][ \t*_]*/.exec(rest);
  if (number) rest = rest.slice(number[0].length);
  return { quoted: lead.includes('>'), rest };
}

// The choice a decision line states: the longest choice its text starts with, followed by the end or a character that
// isn't a letter or digit, so "Approve - the design is complete", "<Approve>" and "✅ Approve" all read as "Approve"
// (but "Go-live …" is not "Go").
function choiceAtStart(text, choices) {
  const said = choiceKey(String(text).replace(/^[^\p{L}\p{N}]+/u, ''));
  return [...choices].sort((a, b) => choiceKey(b).length - choiceKey(a).length)
    .find((c) => { const key = choiceKey(c); return key && said.startsWith(key) && !/^(?:[\p{L}\p{N}]|-[\p{L}\p{N}])/u.test(said.slice(key.length)); }) || '';
}

// What the agent decided in its reply: the choice on its last "Decision: …" line ('' when that line states none of the
// choices), and the reason given with it: "Because: …" later on the same line, or on the next line that isn't blank
// ('' when there is none; a reason after an earlier "Decision:" line doesn't count). A "## Decision" heading or a bare
// "Decision:" takes its choice from the next line that isn't blank. Lines in code blocks are ignored, and lines in a block
// quote count only when no other line states a decision: an agent quoting an earlier verdict doesn't decide again.
function readDecision(text, choices) {
  const lines = String(text || '').split(/\r?\n/);
  const found = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^ {0,3}(```|~~~)/.test(lines[i])) { fenced = !fenced; continue; }
    if (fenced) continue;
    const { quoted, rest } = bareLine(lines[i]);
    const head = /^(?:(?:final|overall)[ \t]+)?decision(?![\p{L}\p{N}])[*_ \t]*/iu.exec(rest);
    if (!head) continue;
    const after = rest.slice(head[0].length);
    if (/^[:：]/.test(after)) found.push({ at: i, quoted, said: after.slice(1) });
    else if (!after.trim()) found.push({ at: i, quoted, said: '' });
  }
  const own = found.filter((f) => !f.quoted);
  const last = (own.length ? own : found).at(-1);
  if (!last) return { choice: '', reason: '' };
  // Where the choice is: on the line itself, or on the next line that isn't blank.
  const next = (from) => { let j = from + 1; while (j < lines.length && !lines[j].trim()) j++; return j; };
  let at = last.at, said = last.said.replace(/^[*_ \t]+/, '');
  if (!said.trim()) { at = next(at); said = at < lines.length ? bareLine(lines[at]).rest : ''; }
  const choice = choiceAtStart(said, choices);
  if (!choice) return { choice: '', reason: '' };
  const sameLine = /(?:^|[^\p{L}\p{N}])because[*_ \t]*[:：](.+)/iu.exec(said);
  if (sameLine) return { choice, reason: cleanReason(sameLine[1]) };
  const j = next(at);
  const because = j < lines.length && /^because[*_ \t]*[:：](.+)/i.exec(bareLine(lines[j]).rest);
  return { choice, reason: because ? cleanReason(because[1]) : '' };
}

// What a stage with choices is told, so its reply ends with a decision Lumen can read.
function decisionPrompt(choices) {
  return `\n\nWhen you have finished, decide which of these fits your result: ${choices.map((c) => JSON.stringify(c)).join(', ')}. End your reply with one line in exactly this form: Decision: <your choice>\nThen add one more line straight after it, in exactly this form: Because: <one sentence saying why>`;
}

// A stage's decision belonged to the output being cleared; the reworked or restarted output needs a new one.
function clearDecision(stage) {
  delete stage.decision; delete stage.decisionBy; delete stage.decisionReason; delete stage.decisionNotRestated;
}

/**
 * Forget what belonged to a stage's last attempt at its output: its error, decision, gate override, facts, approval,
 * traceability findings, the output carried forward or provided by a person, and the child run's stage it came from.
 * One place for every way a stage starts again or goes back: startStage, startChild (sub-workflows.js), provide
 * (person-stages.js), carryForward (rebaseline.js) and sendBack. The caller then sets the new status and what the new
 * attempt has. Kept: `round`, `loopHistory`, `version`, `conversationId`, `childRunId` and `unapprovedInputs` (callers
 * set it), and a traceability check still running (sendBack waits for it; reconcileRun clears one that was interrupted).
 * @param {object} stage
 * @param {{ keepLoopFeedback?: boolean }} [options] keep a reviewer's findings for the stage a review loop sends work
 *   back to: sendBack on the loop target (loopBack then sets them) and startStage (they are dropped once the new attempt
 *   reaches review, so a run that fails or is stopped still has them for the next one)
 */
function resetAttempt(stage, { keepLoopFeedback = false } = {}) {
  stage.error = '';
  clearDecision(stage); clearGateOverride(stage); clearFacts(stage);
  delete stage.approvedBy; delete stage.approvedAt; delete stage.approvedAuto;
  delete stage.carriedFrom; delete stage.provided; delete stage.childStageId;
  // A check's findings are about the output it read, as when a new message in the stage chat clears them.
  if (!stage.checkRunning) { delete stage.checkSummary; delete stage.gateConversationId; }
  if (!keepLoopFeedback) delete stage.loopFeedback;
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
      // The stage's output checks are made with its facts, so they fail and pass at the same moments.
      requires: pipeline.stages.find((d) => d.id === stage.id)?.requires || null,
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
// `auto` writes autopilot's stamp ("Approved automatically on … (autopilot started by …)").
function stampApproved(run, stage, approvedBy, approvedAt, { auto = false } = {}) {
  const lines = () => fs.readFileSync(stage.outputPath, 'utf8').split('\n').length;
  const before = lines();
  stampOutput(stage, approvedBy, approvedAt, { auto });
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

// A stage that runs another workflow and is waiting for that run (the child run) to finish.
const waitingOnChild = (stage) => stage.status === 'running' && waitsOnChild(stage);

/**
 * Send a stage back for rework. Every stage that depends on it (directly or indirectly) and has started goes back with
 * it, loses its approval stamp and is labelled as based on unapproved inputs; each one's last attempt is forgotten
 * (resetAttempt). A stage that runs another workflow and is waiting for its run goes back too: it stops waiting
 * (`released`), keeps `childRunId` (so that run shows it was replaced once a new one starts) and that run's autopilot
 * pauses. Sending back such a waiting stage itself is "Stop waiting for this run".
 * Files are written first; a stage whose result went back from another workflow's run then sends that run's final stage
 * back (reopenChild) and waits for it again. Nothing changes and `{ error }` (with `status` 409) comes back when the
 * stage can't be sent back now, including when Word holds an output file.
 * @returns {{ run: object, cascade: string[], released: Object<string, string>, reopened?: string } | { status: number, error: string }}
 *   `run` is unsaved (the caller saves it); `cascade` lists the later stages that went back with it; `released` maps the
 *   stages that stopped waiting for a workflow's run to that run's id.
 */
function sendBack(run, defs, id, { by = personName() } = {}) {
  const fail = (error) => ({ status: 409, error });
  const stage = run.stages.find((s) => s.id === id);
  const stopping = !!stage && waitingOnChild(stage) && isWorkflowStage(defs.find((d) => d.id === id));
  if (!stage || (!['review', 'approved'].includes(stage.status) && !stopping) || running.has(stage.conversationId)) return fail('This stage cannot be sent back now.');
  // Its findings would land on the next attempt's output.
  if (stage.checkRunning) return fail('Wait for the traceability check to finish first.');
  const later = stageDependents(run, defs, id);
  // A later stage waiting for another workflow's run isn't working on anything here: it goes back with the rest.
  if (later.some((s) => (s.status === 'running' && !waitsOnChild(s)) || s.checkRunning || running.has(s.conversationId))) return fail('Wait for later stages and checks to finish first.');
  const cascade = later.filter((s) => !['pending', 'skipped'].includes(s.status));
  // 1. The files: stamps come off, and later outputs are labelled. Each file's text is kept, so that a failure part-way
  //    (Word holds a file) or a run of another workflow that can't take its stage back puts every file back as it was.
  const written = [];
  const rewrite = (file, change) => {
    const before = fs.readFileSync(file, 'utf8'), after = change(before);
    if (after !== before) { fs.writeFileSync(file, after); written.push([file, before]); }
  };
  const undo = () => { for (const [file, before] of written.reverse()) { try { fs.writeFileSync(file, before); } catch (e) { console.error('Putting an output back failed:', e); } } };
  const label = (text) => (text.includes('> Based on unapproved inputs') ? text : `> Based on unapproved inputs\n\n${text}`);
  let current = stage.outputPath;
  try {
    if (stage.status === 'approved' && workspaceFile(stage.outputPath, run.workspace)) rewrite(stage.outputPath, stripStamp);
    for (const downstream of cascade) {
      current = downstream.outputPath;
      if (workspaceFile(downstream.outputPath, run.workspace)) rewrite(downstream.outputPath, (text) => label(stripStamp(text)));
    }
  } catch (e) {
    undo();
    if (e.code === 'EBUSY' || e.code === 'EPERM') return fail(`Close ${path.basename(current)} in Word and try again.`);
    throw e;
  }
  // 2. A stage whose result came back from another workflow's run: that run's final stage goes back too (sendBack on that
  //    run, saved there), and this stage waits for the run again instead of needing a new one.
  const reopened = !stopping && isWorkflowStage(defs.find((d) => d.id === id)) && waitsOnChild(stage) ? subWorkflows().reopenChild(run, stage) : null;
  if (reopened?.error) { undo(); return fail(reopened.error); }
  // 3. The stages. Decisions, facts and approvals belonged to the outputs being sent back; the reworked outputs need new
  //    ones. A reviewer's findings stay only with the stage sent back (a review loop's target).
  const released = {};
  const release = (s) => { if (waitingOnChild(s)) released[s.id] = s.childRunId; };
  release(stage);
  stage.status = 'rework'; resetAttempt(stage, { keepLoopFeedback: true });
  for (const downstream of cascade) {
    release(downstream);
    downstream.status = 'rework'; downstream.unapprovedInputs = true; resetAttempt(downstream);
  }
  if (reopened?.waiting) stage.status = 'running';
  // 4. The runs those stages no longer wait for: their autopilot pauses, and their record says so.
  for (const [stageId, childId] of Object.entries(released)) subWorkflows().releaseChild(run, stageId, childId, by);
  return { run: applyConditions(run, defs), cascade: cascade.map((s) => s.id), released, ...(reopened?.waiting ? { reopened: reopened.childRunId } : {}) };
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
  const sent = sendBack(run, defs, target.id, { by });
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

// A workflow as a run keeps it: a copy with each stage's Word template filled in, so later edits to the workflow, or
// deleting it, don't change the run.
function snapshotPipeline(pipeline) {
  return { ...JSON.parse(JSON.stringify(pipeline)), stages: pipeline.stages.map((stage) => ({ ...stage, wordTemplate: stageWordTemplate(pipeline.id, stage) })) };
}

function snapshotRunPipeline(run) {
  if (!run) return run;
  if (run.pipelineDefinition) return run;
  const pipeline = store.pipelines.get(run.pipelineId);
  if (pipeline) {
    run.pipelineDefinition = snapshotPipeline(pipeline);
    store.runs.save(run);
  }
  return run;
}

// The workflow a run follows, and a stage's name in it.
const runPipeline = (run) => run.pipelineDefinition || store.pipelines.get(run.pipelineId);
const stageName = (run, id) => runPipeline(run)?.stages.find((d) => d.id === id)?.name || id;

// Apply conditions after a stage action, recording in the run's log the stages they skip or bring back.
function applyAndAudit(run, defs) {
  const before = statusesOf(run);
  applyConditions(run, defs);
  auditConditionChanges(run, before);
  return run;
}

/**
 * Create a run of a saved workflow: check it, make the folder `Lifecycle/<name>/`, save the run and record `created`.
 * Shared by POST /api/runs and the Apply of a "start a run" proposal from chat (`lumen_propose_run`).
 * @param {object} input
 * @param {string} input.pipelineId  a saved workflow's id
 * @param {string} input.name        the run name (cleaned as cleanRunName does; it names the folder)
 * @param {string} [input.workspace] the project folder; Settings' folder when missing or not a folder
 * @param {string[]} input.sources   existing files inside the project folder
 * @param {boolean} [input.autopilot] "Run automatically until a gate": needs the person's name in Settings
 * @param {object} [input.inputs]    the run settings the workflow declares ({ id: value }; run-inputs.js): a required
 *   one left empty, a value over 200 characters, one outside its choices or a name the workflow lacks is refused
 * @param {string} [input.by]        who created it, for the run's record (the name in Settings by default)
 * @param {object} [input.parent]    for the run of a stage that runs another workflow (sub-workflows.js):
 *   { runId, stageId, dir, autopilotBy }. The run is made in `dir` (Lifecycle/<run>/<stage>/) and remembers its parent;
 *   with autopilot, its approvals name `autopilotBy` (the person who started the parent's autopilot).
 * @param {object} [input.definition] a new version of a run (plan 26): the earlier run's copy of its workflow, used
 *   instead of the saved workflow `pipelineId` names, so both versions follow the same stages
 * @param {string} [input.previousRunId] a new version of a run: the earlier run (stored as `previousRunId`)
 * @returns {{ run: object } | { status: number, error: string }} the saved run, or why it wasn't created (nothing was
 *   changed). Conditions on run settings are applied at once. Autopilot starts nothing here: call `advance(run.id)`
 *   afterwards. A copy of each source document is kept in the run's `.sources/` folder (`run.sourceCopies`).
 */
function createRun({ pipelineId, name: rawName, workspace: folder, sources, autopilot = false, inputs: given, by = personName(), parent = null, definition = null, previousRunId = null } = {}) {
  const fail = (status, error) => ({ status, error });
  const pipeline = definition && typeof definition === 'object' ? definition : typeof pipelineId === 'string' && pipelineId ? store.pipelines.get(pipelineId) : null;
  if (!pipeline) return fail(400, 'Choose a pipeline.');
  const { error: pipelineError } = validatePipeline(pipeline, pipeline.id);
  if (pipelineError) return fail(400, `This workflow needs attention before it can be run: ${pipelineError}`);
  if (isDriveRoot(folder)) return fail(400, WHOLE_DRIVE);
  const workspace = resolveWorkspaceSync(folder);
  const name = cleanRunName(rawName);
  if (!name) return fail(400, 'Enter a valid run name.');
  if (!Array.isArray(sources) || !sources.length || sources.some((p) => !workspaceFile(p, workspace))) return fail(400, 'Choose existing source files in your project folder.');
  const settings = cleanRunInputs(pipeline.inputs, given);
  if (settings.error) return fail(400, settings.error);
  const hasSettings = Object.keys(settings.inputs).length > 0;
  const starter = String(parent?.autopilotBy || store.settings.get().userName || '').trim();
  if (autopilot === true && !starter) return fail(400, 'Set your name in Settings before running automatically. Approvals made by autopilot name you.');
  const dir = parent?.dir || path.join(workspace, 'Lifecycle', name);
  if (fs.existsSync(dir)) return fail(409, parent ? "The folder for this stage's workflow run already exists." : 'A lifecycle folder with that name already exists.');
  const lifecycle = path.dirname(dir);
  if (fs.existsSync(lifecycle) && !inside(fs.realpathSync(lifecycle), fs.realpathSync(workspace))) return fail(400, 'The lifecycle folder must be inside your project folder.');
  fs.mkdirSync(dir, { recursive: true });
  if (!inside(fs.realpathSync(dir), fs.realpathSync(workspace))) return fail(400, 'The lifecycle folder must be inside your project folder.');
  const run = { id: store.id(), pipelineId: pipeline.id, pipelineDefinition: snapshotPipeline(pipeline), name, workspace, sources: sources.map((p) => path.resolve(workspace, p)), createdAt: Date.now(),
    stages: pipeline.stages.map((s) => ({ id: s.id, status: 'pending', outputPath: path.join(dir, s.output) })),
    ...(hasSettings ? { inputs: settings.inputs } : {}),
    ...(parent ? { parentRunId: parent.runId, parentStageId: parent.stageId } : {}),
    ...(previousRunId ? { previousRunId } : {}),
    ...(autopilot === true ? { autopilot: { by: starter, at: Date.now() } } : {}) };
  // The sources as they are now, so a later version of this run can compare them with its own (plan 26).
  // A child run's sources are its parent's outputs, never re-baselined on their own: no copies.
  const copies = parent ? {} : keepSources(run, dir);
  if (Object.keys(copies).length) run.sourceCopies = copies;
  store.runs.save(run);
  audit(run, 'created', { by, pipeline: pipeline.id, pipelineName: pipeline.name, stages: run.stages.length, sources: run.sources.length, ...(hasSettings ? { inputs: settings.inputs } : {}), ...(parent ? { parentRun: parent.runId, parentStage: parent.stageId } : {}), ...(previousRunId ? { previousRun: previousRunId } : {}) });
  if (run.autopilot) audit(run, 'autopilot', { by: starter, action: 'on' });
  // Run settings are known from the start, so a stage that runs only on other values isn't needed. Conditions on
  // decisions and facts stay open until those stages are approved.
  if (run.pipelineDefinition.stages.some((d) => d.when)) {
    const before = JSON.stringify(statusesOf(run));
    applyAndAudit(run, run.pipelineDefinition.stages);
    if (JSON.stringify(statusesOf(run)) !== before) return { run: store.runs.save(run) };
  }
  return { run };
}

/**
 * Start one stage of a run in its own chat. The stage becomes `running` and its turn runs in the background
 * (startRunTurn). Shared by the Start button (POST .../stages/<id>/start), autopilot (advance) and the Apply of a
 * "start a stage" proposal from chat (`lumen_start_stage`), so all of them keep the same approval-gate rules.
 * @param {object} run       the run as saved now (read it just before calling; this saves it)
 * @param {string} stageId
 * @param {object} [options]
 * @param {boolean} [options.override] start although a stage it starts after isn't approved or skipped: only a
 *   person's explicit choice on the run page. Autopilot and chat never pass it.
 * @param {string} [options.by]   who started it, for the run's record (the name in Settings by default)
 * @param {boolean} [options.auto] started by autopilot (recorded as `auto: true`)
 * @returns {{ run: object } | { status: number, error: string }} the saved run, or why the stage can't start now
 *   (nothing was changed).
 */
function startStage(run, stageId, { override = false, by = personName(), auto = false } = {}) {
  const pipeline = runPipeline(run);
  const stage = run.stages.find((s) => s.id === stageId), def = pipeline?.stages.find((s) => s.id === stageId);
  if (!stage || !def) return { status: 404, error: 'Stage not found.' };
  // A person does this stage: there is nothing to start (person-stages.js).
  if (isPersonStage(def)) return { status: 409, error: `A person does "${def.name}": choose its file or mark it as done on the run page.` };
  const deps = stageDeps(pipeline.stages, stage.id).map((d) => run.stages.find((s) => s.id === d)).filter(Boolean);
  const inputs = stageInputs(run, pipeline.stages, stage.id);
  const gateOpen = deps.every((s) => ['approved', 'skipped'].includes(s.status));
  if (!['pending', 'rework'].includes(stage.status) || (stage.conversationId && running.has(stage.conversationId))) return { status: 409, error: 'This stage cannot be started now.' };
  if (!gateOpen && override !== true) return { status: 409, error: 'Approve the stages this one starts after, or explicitly override the approval gate.' };
  if (deps.some((s) => s.status === 'running' || running.has(s.conversationId))) return { status: 409, error: 'Wait for the stages this one starts after to finish first.' };
  if (inputs.some((s) => !workspaceFile(s.outputPath, run.workspace))) return { status: 400, error: 'An earlier stage output is missing.' };
  if (!run.sources.every((p) => workspaceFile(p, run.workspace))) return { status: 400, error: 'A source file is missing from your project folder.' };
  // Another workflow: starting the stage creates that workflow's run (sub-workflows.js), which records the start.
  if (isWorkflowStage(def)) return subWorkflows().startChild(run, stage, def, { inputs, by, auto, waitingFor: gateOpen ? [] : deps.filter((s) => !['approved', 'skipped'].includes(s.status)).map((s) => s.id) });
  if (!agentFor(def.assistantId, store)) return { status: 400, error: 'The stage assistant is missing.' };
  // A reviewer sent this stage back: its findings are pinned and the instructions say to address them.
  const feedback = stage.loopFeedback && workspaceFile(stage.loopFeedback.file, run.workspace) ? stage.loopFeedback : null;
  // A file a person provided that Lumen couldn't copy as it is (a Word file read as text, a PDF it only names) is pinned too.
  const provided = inputs.filter((s) => s.provided?.file && s.provided.how !== 'copied').map((s) => path.resolve(run.workspace, s.provided.file)).filter((p) => workspaceFile(p, run.workspace));
  const pinned = [...new Set([...run.sources, ...inputs.map((s) => s.outputPath), ...provided, ...(feedback ? [feedback.file] : [])])];
  const c = stage.conversationId && store.conversations.get(stage.conversationId) || store.conversations.create({ assistantId: def.assistantId, workspace: run.workspace, access: 'edit', pinned_files: pinned, title: `${run.name}: ${def.name}` });
  // The chat knows its stage (stage-chats.js), so a chat turn needn't look through every run to find it.
  c.workspace = run.workspace; c.access = 'edit'; c.pinned_files = pinned; c.lifecycle = { runId: run.id, stageId: stage.id }; store.conversations.save(c);
  stage.conversationId = c.id; stage.status = 'running'; resetAttempt(stage, { keepLoopFeedback: true }); stage.unapprovedInputs = inputs.some((s) => s.status !== 'approved' || !!s.unapprovedInputs);
  store.runs.save(run);
  if (!gateOpen) audit(run, 'override', { stage: stage.id, by, kind: 'start', waitingFor: deps.filter((s) => !['approved', 'skipped'].includes(s.status)).map((s) => s.id) });
  audit(run, 'started', { stage: stage.id, by, round: stage.round || 1, unapprovedInputs: stage.unapprovedInputs, ...(feedback ? { feedback: true } : {}), ...(auto ? { auto: true } : {}) });
  // Run settings go in last, so a value is never read as another placeholder. The file lists go in through functions, so
  // a "$" in a run or file name stays as it is ("$&", "$'" and "$$" are patterns in a replacement string).
  const prompt = fillInputs(def.prompt.replaceAll('{{sources}}', () => run.sources.map((p) => JSON.stringify(path.relative(run.workspace, p))).join(', ')).replaceAll('{{prev}}', () => inputs.map((s) => JSON.stringify(path.relative(run.workspace, s.outputPath))).join(', ')), pipeline.inputs, run.inputs);
  startRunTurn(run, stage, `${prompt}\n\nSave your final output as a Markdown file at ${JSON.stringify(path.relative(run.workspace, stage.outputPath))}.${stage.unapprovedInputs ? ' Clearly label it as based on unapproved inputs.' : ''}${requiresPrompt(def.requires)}${feedback ? `

A reviewer sent this back. ${feedbackNote(run, feedback.file)}` : ''}${def.choices ? decisionPrompt(def.choices) : ''}`);
  return { run };
}

/**
 * Approve a stage in review. One code path for a person (POST .../approve) and for autopilot: it stamps the output,
 * keeps the approved version in `.history/`, records the approval and applies conditions to later stages.
 * Approving a reviewer with its review-loop choice sends work back instead (see loopBack).
 * @param {object} run       the run as saved now (read it just before calling; this saves it)
 * @param {string} stageId
 * @param {object} options
 * @param {string} options.by  the approver: the name in Settings, or for autopilot the person who started it
 * @param {object|null} [options.counted] facts just counted in the output (countStageFacts); undefined keeps the
 *   stage's facts as they are
 * @param {'again'|'move-on'} [options.loop] the answer when a review loop's rounds are used up
 * @param {string} [options.overrideReason] approve anyway although a check on the counted facts blocks it
 * @param {boolean} [options.auto] autopilot's approval: stamped "Approved automatically on … (autopilot started by
 *   <by>)", recorded with `auto: true`. Autopilot only calls this for stages autoApproveBlocker allows, so it never
 *   loops or overrides.
 * @returns {{ run: object, looped?: boolean } | { status: number, error: string, data?: object }} the saved run (with
 *   `looped` when work was sent back), or why it can't be approved: 409 `{ loopLimit: true }` when the loop's rounds
 *   are used up, 409 `{ gateBlocked: true, blockers }` when a check blocks it.
 */
function approveStage(run, stageId, { by, counted, loop, overrideReason, auto = false } = {}) {
  const pipeline = runPipeline(run);
  const stage = run.stages.find((s) => s.id === stageId), def = pipeline?.stages.find((s) => s.id === stageId);
  if (!stage || !def) return { status: 404, error: 'Stage not found.' };
  if (stage.status !== 'review' || running.has(stage.conversationId)) return { status: 409, error: 'The stage must be ready for review.' };
  if (!workspaceFile(stage.outputPath, run.workspace)) return { status: 400, error: 'The output file is missing.' };
  const name = String(by || '').trim();
  if (!name) return { status: 400, error: 'Set your name in Settings before approving.' };
  if (def.choices && !def.choices.includes(stage.decision)) return { status: 400, error: "Choose this stage's decision before approving." };
  // An output carried forward from an earlier version of the run (rebaseline.js) builds on the stages it starts after
  // in this version, so those are approved first.
  if (stage.carriedFrom) {
    const waiting = stageDeps(pipeline.stages, stage.id).map((d) => run.stages.find((s) => s.id === d)).filter((s) => s && !['approved', 'skipped'].includes(s.status));
    if (waiting.length) return { status: 409, error: `Approve ${waiting.map((s) => `"${stageName(run, s.id)}"`).join(', ')} first: this stage was carried forward on top of ${waiting.length === 1 ? 'it' : 'them'}.` };
  }
  // Conditions on this stage's facts and the gate read the facts just counted.
  if (counted !== undefined) setFacts(stage, counted);
  // Approving the loop choice of a reviewer sends the stage it builds on back, with the reviewer's findings. Once the
  // rounds are used up, the person says whether to loop anyway or move on.
  const state = def.choices && loopState(run, pipeline.stages, stage);
  let movedOn = false;
  if (state) {
    if (auto) return { status: 409, error: 'Sending work back for another round needs a person.' };
    const blocked = loop === 'move-on' && state.atLimit ? '' : loopBlocker(pipeline.stages, state);
    if (blocked) return { status: 409, error: blocked };
    if (state.atLimit && !['again', 'move-on'].includes(loop)) return { status: 409, error: state.round === 1 ? 'This review allows one round. Continue anyway, or move on?' : `This has been sent back ${state.round - 1} ${state.round === 2 ? 'time' : 'times'}. Continue anyway, or move on?`, data: { loopLimit: true } };
    if (loop === 'move-on' && state.atLimit) movedOn = true;
    else {
      const before = statusesOf(run);
      const looped = loopBack(run, pipeline.stages, stage, name, state.atLimit ? 'sent-back-anyway' : 'sent-back');
      if (looped.error) return { status: 409, error: looped.error };
      audit(run, 'sent-back', { stage: state.to, by: name, loop: true, from: stage.id, round: state.target.round, findings: path.relative(run.workspace, stage.outputPath).split(path.sep).join('/'), cascade: looped.cascade, ...(Object.keys(looped.released).length ? { childRuns: looped.released } : {}), ...(state.atLimit ? { loopLimit: 'again' } : {}) });
      auditConditionChanges(run, before);
      // Work went back for rework: autopilot waits for a person.
      pauseAutopilot(looped.run, `${stageName(run, state.to)} needs attention`, state.to);
      return { run: store.runs.save(looped.run), looped: true };
    }
  }
  // Checks on counted facts block approval until a person approves anyway with a reason (gate-override.js). Sending
  // work back above isn't an approval, so it isn't blocked.
  const gate = passGate(gateBlockers(pipeline, stage), { reason: auto ? undefined : overrideReason, by: name });
  if (!gate.ok) { store.runs.save(run); return { status: gate.status, error: gate.error, ...(gate.data ? { data: gate.data } : {}) }; }
  recordGate(stage, gate, { unchecked: !!stage.factsUncounted && hasApprovalChecks(pipeline, stage.id) });
  if (movedOn) recordLoopOutcome(run, pipeline.stages, stage, name, 'moved-on');
  delete stage.loopFeedback; // an author who fixed things in its chat no longer needs the reviewer's note
  stage.approvedBy = name; stage.approvedAt = Date.now();
  if (auto) stage.approvedAuto = true; else delete stage.approvedAuto;
  // The stamp is the only change to the output file. If it or anything after it fails before the run is saved as
  // approved (a file held open by Word or OneDrive), the output goes back to how it was, so a stage still in review never
  // carries an approval stamp. The caller sees the error.
  const unstamped = fs.readFileSync(stage.outputPath);
  let hash;
  try {
    stampApproved(run, stage, name, stage.approvedAt, { auto });
    hash = fileHash(stage.outputPath);
  } catch (e) { restoreOutput(stage, unstamped); throw e; }
  stage.status = 'approved'; stage.version = (stage.version || 0) + 1;
  // Saved first, then recorded: the record never says approved for a stage the run doesn't have as approved.
  let saved;
  try { saved = store.runs.save(run); } catch (e) { restoreOutput(stage, unstamped); throw e; }
  // The record: an override first, then the approval with the hash of the stamped output, kept as version n.
  if (gate.override) audit(saved, 'override', { stage: stage.id, by: name, kind: 'gate', reason: gate.override.reason, blocked: gate.override.blocked });
  keepVersion(saved, stage, stage.version);
  audit(saved, 'approved', { stage: stage.id, by: name, version: stage.version, approvedAt: stage.approvedAt, hash, ...(stage.decision ? { decision: stage.decision } : {}), ...(stage.gateUnchecked ? { unchecked: true } : {}), ...(movedOn ? { loopLimit: 'move-on' } : {}), ...(auto ? { auto: true } : {}) });
  return { run: store.runs.save(applyAndAudit(saved, pipeline.stages)) };
}

// Put a stage's output back as it was before an approval that failed part-way (best effort: the error that stopped the
// approval is the one reported).
function restoreOutput(stage, contents) {
  try { if (!fs.readFileSync(stage.outputPath).equals(contents)) fs.writeFileSync(stage.outputPath, contents); } catch (e) { console.error('Restoring the output after a failed approval failed:', e); }
}

// ------------------------------------------------------------------ autopilot (plan 22; rules in autopilot.js)

// Pause autopilot on a run, recording why (the caller saves the run). Does nothing when autopilot is off or already
// paused; returns whether it paused. Only a person resumes it (setAutopilot).
function pauseAutopilot(run, reason, stageId = null) {
  if (!run?.autopilot || run.autopilotPaused) return false;
  run.autopilotPaused = { at: Date.now(), reason, ...(stageId ? { stage: stageId } : {}) };
  audit(run, 'autopilot', { by: 'Lumen', action: 'paused', reason, ...(stageId ? { about: stageId } : {}) });
  return true;
}

/**
 * Turn autopilot on for a run (or resume it after a pause) or off: a person's action, recorded in the run's log.
 * Turning it on needs the person's name in Settings, since autopilot's approvals name them. The caller saves the run
 * and then calls advance(run.id).
 * @returns {{ run: object, changed: boolean } | { status: number, error: string }}
 */
function setAutopilot(run, on, by = String(store.settings.get().userName || '').trim()) {
  if (!on) {
    if (!run.autopilot) return { run, changed: false };
    delete run.autopilot; delete run.autopilotPaused;
    audit(run, 'autopilot', { by: by || personName(), action: 'off' });
    return { run, changed: true };
  }
  if (!by) return { status: 400, error: 'Set your name in Settings before running automatically. Approvals made by autopilot name you.' };
  if (run.autopilot && !run.autopilotPaused) return { run, changed: false };
  const action = run.autopilot ? 'resumed' : 'on';
  run.autopilot = { by, at: Date.now() };
  delete run.autopilotPaused;
  audit(run, 'autopilot', { by, action });
  return { run, changed: true };
}

// Whether the AI engine in Settings can run a stage. Asking a CLI engine takes a moment, so the answer is kept for a minute.
let engineSeen = { id: '', at: 0, ok: false };
async function engineReady() {
  const id = store.settings.get().providerId;
  const provider = registry.get(id);
  if (!provider) return false;
  if (typeof provider.detect !== 'function') return true;
  if (engineSeen.id === id && Date.now() - engineSeen.at < 60_000) return engineSeen.ok;
  const d = await provider.detect().catch(() => ({ available: false }));
  engineSeen = { id, at: Date.now(), ok: d?.available !== false };
  return engineSeen.ok;
}

// Runs whose next autopilot step is being worked out, and those asked again meanwhile.
const advancing = new Set(), advanceAgain = new Set();

/**
 * Autopilot's next step for a run (plan 22). With `run.autopilot` on and not paused, it approves every stage in review
 * that doesn't need a person (autoApproveBlocker in autopilot.js) through approveStage, as autopilot's approval named
 * after the person who started it, then starts each pending stage whose inputs are approved or skipped (startStage,
 * never with override), keeping at most MAX_RUNNING stages of the run running. It pauses autopilot when an approval or
 * a start fails, or when the AI engine isn't available.
 * Call it after any change to a stage's status. It is safe to call twice or at the same time: calls for one run run
 * one after another, it reads the saved run each time, and a stage only starts from `pending`. Nothing calls it at
 * start-up: after a restart a run continues on the next change, and reading the run (the run page, through
 * nudgeAutopilot) counts as one.
 * @param {string} runId
 * @returns {Promise<object|null>} the run as saved afterwards
 */
async function advance(runId) {
  if (advancing.has(runId)) { advanceAgain.add(runId); return store.runs.get(runId); }
  advancing.add(runId);
  try {
    do { advanceAgain.delete(runId); await advanceOnce(runId); } while (advanceAgain.has(runId));
    // The run of a stage that runs another workflow: once it is done, its output goes back to that stage, whether or
    // not autopilot is on (sub-workflows.js).
    await subWorkflows().returnToParent(runId);
  } catch (e) {
    console.error('Autopilot failed:', e);
  } finally { advancing.delete(runId); }
  return store.runs.get(runId);
}

const piloting = (run) => !!run?.autopilot && !run.autopilotPaused;

// An approval or start that throws (a file held open by another program, a full disk) counts as one that failed, so
// autopilot pauses with the reason instead of stopping silently with the stage left as it was.
function attempt(step) {
  try { return step(); } catch (e) { console.error('Autopilot step failed:', e); return { status: 500, error: e.message || String(e) }; }
}
// Pause autopilot because of one stage, reading the run as saved (the failed step may have changed the copy in hand).
function pauseFor(runId, stageId, what) {
  try {
    const fresh = store.runs.get(runId);
    if (fresh && pauseAutopilot(fresh, `${stageName(fresh, stageId)} ${what}`, stageId)) store.runs.save(fresh);
  } catch (e) { console.error('Pausing autopilot failed:', e); }
}

// The stages of a run autopilot may start: pending, or sent back for rework (by a review loop, a person or a cascade)
// without having failed, whose stages they start after are approved or skipped, and that aren't running. A stage that
// failed (it has an error) waits for a person to run it again. A person does a person stage, so autopilot never starts one.
const readyStages = (run, pipeline) => run.stages.filter((s) => restartable(s) && !(s.conversationId && running.has(s.conversationId))
  && !isPersonStage(pipeline.stages.find((d) => d.id === s.id))
  && stageDeps(pipeline.stages, s.id).every((d) => ['approved', 'skipped'].includes(run.stages.find((x) => x.id === d)?.status)));
// The stages of a run an agent is working on now. A stage waiting for another workflow's run doesn't hold a place.
const busyStages = (run) => run.stages.filter((s) => s.status === 'running' && !waitsOnChild(s)).length;

/**
 * Whether autopilot is about to act on a run: it is working on it now, a stage in review is about to be approved by
 * itself (or its facts are being counted first), or a stage is ready to start. The run page keeps refreshing meanwhile,
 * since the routes answer before autopilot's next step is done.
 */
function autopilotBusy(run) {
  if (!piloting(run)) return false;
  if (advancing.has(run.id)) return true;
  const pipeline = runPipeline(run);
  if (!pipeline) return false;
  // A stage whose chat is replying right now waits for the reply (chat.js advances afterwards).
  return run.stages.some((s) => s.status === 'review' && !running.has(s.conversationId) && (() => { const b = autoApproveBlocker(run, pipeline, s); return !b.reason || b.wait; })())
    || (readyStages(run, pipeline).length > 0 && busyStages(run) < MAX_RUNNING);
}

/** Run advance(runId) after the caller has answered: errors are logged, never thrown. */
function advanceLater(runId) {
  setImmediate(() => { advance(runId).catch((e) => console.error('Autopilot failed:', e)); });
}

/**
 * On a read of a run (GET /api/runs/<id>, which the run page polls while `autopilotBusy`): when autopilot is about to
 * act but isn't working on the run, let it take that step after the answer. So the page never says autopilot is about
 * to act while nothing will make it act (a change saved by a route that doesn't advance, or while Lumen was closed:
 * opening the run page then counts as the next change). Does nothing while autopilot is off or paused.
 */
function nudgeAutopilot(run) {
  if (run && !advancing.has(run.id) && autopilotBusy(run)) advanceLater(run.id);
}

async function advanceOnce(runId) {
  let run = store.runs.get(runId);
  if (!piloting(run)) return;
  const pipeline = runPipeline(run);
  if (!pipeline) { pauseAutopilot(run, 'The workflow definition is missing'); store.runs.save(run); return; }
  // 1. Approve what doesn't need a person; an approval can settle conditions and make more stages ready.
  for (let again = true; again;) {
    again = false;
    for (const stage of run.stages) {
      if (stage.status !== 'review' || running.has(stage.conversationId) || autoApproveBlocker(run, pipeline, stage).reason) continue;
      const r = attempt(() => approveStage(run, stage.id, { by: run.autopilot.by, auto: true }));
      if (r.error) { pauseFor(runId, stage.id, `couldn't be approved automatically: ${r.error}`); return; }
      run = r.run; again = true;
      break;
    }
  }
  // 2. Start the stages that are ready, keeping at most MAX_RUNNING running.
  const ready = () => readyStages(run, pipeline);
  if (!ready().length || busyStages(run) >= MAX_RUNNING) return;
  const engineOk = await engineReady();
  // Read again after waiting: the run may have changed meanwhile.
  run = store.runs.get(runId);
  if (!piloting(run)) return;
  if (!engineOk) { pauseAutopilot(run, 'The AI engine is not available. Check Settings'); store.runs.save(run); return; }
  for (const stage of ready()) {
    if (busyStages(run) >= MAX_RUNNING) break;
    const r = attempt(() => startStage(run, stage.id, { by: run.autopilot.by, auto: true }));
    if (r.error) { pauseFor(runId, stage.id, `couldn't start: ${r.error}`); return; }
    run = r.run;
  }
}

// Record the decision in a stage's reply. A reply without one keeps the earlier decision, if any, and a decision a
// person set is never replaced by the agent. A decision that differs from the one the stage had goes in the run record.
// A reply in the stage's chat (`fromChat`) may have changed the output without restating the decision: the earlier
// decision is kept for the person to see but marked `decisionNotRestated`, so autopilot doesn't approve on it.
function noteDecision(run, stage, text, { fromChat = false } = {}) {
  if (stage.decisionBy) return;
  const choices = (run.pipelineDefinition || store.pipelines.get(run.pipelineId))?.stages.find((d) => d.id === stage.id)?.choices;
  const { choice, reason } = choices ? readDecision(text, choices) : {};
  if (choice) {
    const changed = choice !== stage.decision || (reason || '') !== (stage.decisionReason || '');
    stage.decision = choice; delete stage.decisionBy; delete stage.decisionNotRestated;
    if (reason) stage.decisionReason = reason; else delete stage.decisionReason;
    if (changed) audit(run, 'decided', { stage: stage.id, by: 'agent', choice, reason: reason || '' });
  } else if (fromChat && stage.decision) stage.decisionNotRestated = true;
}

// Record in the run's log that a stage's turn ended: the status it reached and the hash of its output then.
function auditFinished(run, stage, via) {
  audit(run, 'finished', { stage: stage.id, by: 'agent', status: stage.status, via, hash: stage.status === 'review' ? fileHash(stage.outputPath) : '', ...(stage.status !== 'review' && stage.error ? { error: stage.error.slice(0, 200) } : {}) });
}

// A file another program holds open (Word, Excel, OneDrive while it syncs) can't be written for a moment.
const fileHeld = (e) => e?.code === 'EBUSY' || e?.code === 'EPERM';
const closeAndRetry = (file) => `Close ${path.basename(file)} in Word or Excel, then continue in the stage chat or run the stage again.`;

/**
 * Run a stage's turn (or, with `isCheck`, its traceability check) in the background, then record how it ended:
 * turnEnded when the reply finished, turnFailed when the turn itself failed. Recording never throws: anything
 * unexpected is logged, and a stage it leaves `running` goes to rework the next time the run is read (reconcileRun).
 */
function startRunTurn(run, stage, prompt, isCheck = false) {
  const conversationId = isCheck ? stage.gateConversationId : stage.conversationId;
  runTurn({ conversationId, message: prompt })
    .then(({ message }) => turnEnded(run.id, stage.id, conversationId, isCheck, message), (e) => turnFailed(run.id, stage.id, conversationId, isCheck, e))
    .catch((e) => console.error('Recording the end of a lifecycle turn failed:', e));
}

// Record how a stage's traceability check ended. Its findings go on the stage only while the check is still the stage's
// own (`gateConversationId`), so findings never land on a later attempt at the output; the run's log has every check.
function endCheck(run, stage, conversationId, summary, { by, outcome }) {
  if (stage.gateConversationId === conversationId) { stage.checkRunning = false; stage.checkSummary = summary; }
  audit(run, 'check', { stage: stage.id, by, outcome, hash: textHash(summary) });
}

async function turnEnded(runId, stageId, conversationId, isCheck, message) {
  const fresh = store.runs.get(runId);
  const s = fresh?.stages.find((x) => x.id === stageId);
  if (!s) return;
  // A Contoso agent answered through its regular twin because Microsoft Foundry isn't set up (plan 32): the run says so.
  if (message.fallback) audit(fresh, 'fallback', { stage: s.id, from: message.fallback.from, to: message.fallback.to, ...(isCheck ? { check: true } : {}) });
  if (isCheck) {
    endCheck(fresh, s, conversationId, message.error || (message.stopped ? 'Check stopped.' : message.content || 'The check returned no findings.'), { by: 'agent', outcome: message.error ? 'failed' : message.stopped ? 'stopped' : 'done' });
    store.runs.save(fresh);
    // Autopilot waits for a running check before it approves a stage by itself: it can take its next step now.
    advanceLater(runId);
    return;
  }
  s.status = !message.error && !message.stopped && workspaceFile(s.outputPath, fresh.workspace) ? 'review' : 'rework';
  s.error = message.error || (message.stopped ? 'The stage was stopped.' : s.status === 'rework' ? 'The stage did not create its output file.' : '');
  if (s.status === 'review') {
    // The "unapproved inputs" label goes on or comes off. A file another program holds open can't be changed just now.
    try { if (s.unapprovedInputs) labelUnapproved(s); else clearUnapproved(s); } catch (e) {
      if (!fileHeld(e)) throw e;
      s.status = 'rework'; s.error = closeAndRetry(s.outputPath);
    }
  }
  // A reviewer's findings given to this attempt are used up once its output is ready for review.
  if (s.status === 'review') delete s.loopFeedback;
  auditFinished(fresh, s, 'run');
  noteDecision(fresh, s, message.content);
  // A stage that needs rework (stopped, failed, no output) pauses autopilot until a person resumes it.
  if (s.status === 'rework') pauseAutopilot(fresh, `${stageName(fresh, s.id)} needs attention`, s.id);
  // The stage is saved as in review first (it is no longer running), then its facts are counted and added.
  const count = s.status === 'review';
  if (count) markCounting(fresh, s);
  store.runs.save(fresh);
  if (!count) return;
  try { await recountStage(runId, stageId, s.conversationId); } catch (e) { console.error('Counting stage facts failed:', e); }
  // Autopilot approves the stage if it doesn't need a person, and starts what is ready next.
  await advance(runId);
}

function turnFailed(runId, stageId, conversationId, isCheck, e) {
  console.error('Lifecycle turn failed:', e);
  const text = e?.message || String(e);
  const fresh = store.runs.get(runId);
  const s = fresh?.stages.find((x) => x.id === stageId);
  if (!s) return;
  if (isCheck) endCheck(fresh, s, conversationId, `Check failed: ${text}`, { by: 'Lumen', outcome: 'failed' });
  else {
    s.status = 'rework'; s.error = text;
    audit(fresh, 'finished', { stage: s.id, by: 'Lumen', status: 'rework', via: 'run', error: s.error.slice(0, 200) });
    pauseAutopilot(fresh, `${stageName(fresh, s.id)} needs attention`, s.id);
  }
  store.runs.save(fresh);
  if (isCheck) advanceLater(runId);
}

// Text files compared line by line, Word documents paragraph by paragraph (intent 85).
const TEXT_DIFF = /\.(md|markdown|txt|csv)$/i, WORD_DIFF = /\.docx$/i;
/** What diffFiles compares for this pair: 'tasks' (Project XML), 'lines', 'paragraphs' or 'cells' (Excel). */
const diffKind = (a, b) => (/\.xml$/i.test(a) && /\.xml$/i.test(b) ? 'tasks' : TEXT_DIFF.test(a) && TEXT_DIFF.test(b) ? 'lines' : WORD_DIFF.test(a) && WORD_DIFF.test(b) ? 'paragraphs' : 'cells');

/**
 * Line-by-line comparison of two lists of strings (lines or paragraphs): the longest common subsequence after the
 * common start and end are set aside. A run of removed items next to a run of added ones is paired as changed items.
 * When the middle is too large to compare (over 4 million pairs), it counts as all removed and all added. Pure.
 * @returns {{ n: number, change: 'added'|'removed'|'changed', before: string, after: string }[]} up to `limit` rows;
 *   `n` is the item's number in the "after" list (in the "before" list for a removed item)
 */
function sequenceDiff(left, right, limit = 500) {
  let s = 0;
  while (s < left.length && s < right.length && left[s] === right[s]) s++;
  let e = 0;
  while (e < left.length - s && e < right.length - s && left[left.length - 1 - e] === right[right.length - 1 - e]) e++;
  const a = left.slice(s, left.length - e), b = right.slice(s, right.length - e);
  const ops = []; // [type, index in left, index in right]
  if (a.length && b.length && a.length * b.length <= 4e6) {
    const w = b.length + 1, len = new Int32Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { ops.push(['same', i, j]); i++; j++; } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) ops.push(['del', i++, j]); else ops.push(['add', i, j++]);
    }
    while (i < a.length) ops.push(['del', i++, j]);
    while (j < b.length) ops.push(['add', i, j++]);
  } else { a.forEach((_, i) => ops.push(['del', i, 0])); b.forEach((_, j) => ops.push(['add', a.length, j])); }
  const rows = [];
  for (let k = 0; k < ops.length && rows.length < limit;) {
    if (ops[k][0] === 'same') { k++; continue; }
    const dels = [], adds = [];
    while (k < ops.length && ops[k][0] !== 'same') { (ops[k][0] === 'del' ? dels : adds).push(ops[k]); k++; }
    for (let x = 0; x < Math.max(dels.length, adds.length); x++) {
      const d = dels[x], ad = adds[x];
      if (d && ad) rows.push({ n: s + ad[2] + 1, change: 'changed', before: a[d[1]], after: b[ad[2]] });
      else if (d) rows.push({ n: s + d[1] + 1, change: 'removed', before: a[d[1]], after: '' });
      else rows.push({ n: s + ad[2] + 1, change: 'added', before: '', after: b[ad[2]] });
    }
  }
  return rows.slice(0, limit);
}

async function diffFiles(a, b) {
  const changes = [];
  const add = (sheet, cell, before, after) => { if (before !== after && changes.length < 500) changes.push({ sheet, cell, before, after }); };
  const kind = diffKind(a, b);
  if (kind === 'lines' || kind === 'paragraphs') {
    const read = kind === 'lines'
      ? (f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
      : (f) => require('../../tools/docx').docxToText(f).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    const label = kind === 'lines' ? 'Line' : 'Paragraph';
    return sequenceDiff(read(a), read(b)).map((r) => ({ sheet: '', cell: `${label} ${r.n}`, change: r.change, before: r.before, after: r.after }));
  }
  if (kind === 'tasks') {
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
    if (!/\.xlsx$/i.test(a) || !/\.xlsx$/i.test(b)) throw new Error('Choose two files of the same kind: Excel workbooks, Project XML plans, Word documents, or text, Markdown or CSV files.');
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

module.exports = { DEFAULT_PIPELINES, REASON_MAX, advance, advanceLater, autopilotBusy, nudgeAutopilot, resetAttempt, applyAndAudit, applyConditions, approveStage, auditFinished, createRun, pauseAutopilot, runPipeline, setAutopilot, snapshotPipeline, stageName, startStage, cleanReason, clearDecision, conditionRulesOut, countStageFacts, decisionPrompt, dependsOn, factInputs, feedbackNote, loopBack, loopBlocker, loopState, loopTarget, noteDecision, recordLoopOutcome, recountStage, markCounting, sendBack, setFacts, clearFacts, stampApproved, readDecision, stageDependents, stageDeps, stageInputs, diffFiles, reconcileRun, snapshotRunPipeline, stageWordTemplate, startRunTurn, validatePipeline, diffKind, sequenceDiff };
