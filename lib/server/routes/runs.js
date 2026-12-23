// Lumen server: Guided lifecycle runs and their stages.
const fs = require('fs');
const path = require('path');
const store = require('../../store');
const { agentFor } = require('../../retired-agents');
const skills = require('../../skills');
const mdExport = require('../../../tools/md-export');
const { json, send } = require('../http-util');
const { REASON_MAX, advanceLater, applyAndAudit, autopilotBusy, approveStage, conditionRulesOut, countStageFacts, createRun, factInputs, nudgeAutopilot, pauseAutopilot, reconcileRun, sendBack, setAutopilot, setFacts, snapshotRunPipeline, stageDependents, stageDeps, stageName, stageWordTemplate, startRunTurn, startStage } = require('../lifecycle');
const { inside, workspaceFile, writableFile } = require('../workspace');
const { runTurn, running } = require('../chat');
const { stripStamp } = require('../stage-output');
const { waitingView } = require('../autopilot');
const { fillInputs } = require('../run-inputs');
const { audit, auditConditionChanges, fileHash, personName, readAudit, statusesOf } = require('../run-audit');
const { buildRunGatePack, compareVersions, gatePackBlocker, runHistory, runRecordMarkdown } = require('../run-record');
const { provideStage } = require('../person-stages');
const { childLock, familyView, parentRunView } = require('../sub-workflows');
const { carryForward, planRebaseline, planView, rebaselineRun, versionsView } = require('../rebaseline');

// A run as the API sends it: with the stages that wait for a person (`waitingForYou`, and `autopilotWhy`),
// `autopilotBusy` while autopilot is about to act (the run page keeps refreshing), and the runs of stages that run
// another workflow or the run this one is part of (`childRuns`, `parentRun`); none of them stored. For the run list,
// the run page and the Lifecycle badge.
const withWaiting = (run) => (run ? { ...run, ...waitingView(run, run.pipelineDefinition || store.pipelines.get(run.pipelineId)), ...familyView(run), ...(autopilotBusy(run) ? { autopilotBusy: true } : {}) } : run);
// Answer with the run, then (with autopilot on) let autopilot take its next step: the answer never waits for it, nor
// for the check that the AI engine is available. A run that is a stage of another run takes the step too, so that once
// it is done its output goes back to that run.
function replyAndAdvance(res, run) {
  send(res, 200, withWaiting(run));
  if ((run?.autopilot && !run.autopilotPaused) || run?.parentRunId) advanceLater(run.id);
}
// What the run list and the Lifecycle badge show of a run (GET /api/runs?summary=1, which the app polls every half
// minute): no copy of the workflow, no facts and no stage details. `counts`: stages by status; `waitingForYou`: the ids
// of the stages that wait for a person, and `waitingNames` their names; `autopilot`: 'on', 'paused' or 'off'.
function runSummary(run) {
  const pipeline = run.pipelineDefinition || store.pipelines.get(run.pipelineId);
  const { waitingForYou } = waitingView(run, pipeline);
  const counts = { total: run.stages.length };
  for (const status of ['pending', 'running', 'review', 'rework', 'approved', 'skipped']) counts[status] = run.stages.filter((s) => s.status === status).length;
  const parentRun = parentRunView(run);
  return {
    id: run.id, name: run.name, pipelineId: run.pipelineId, workflow: pipeline?.name || '', createdAt: run.createdAt || null, updatedAt: run.updatedAt || null,
    counts, waitingForYou, waitingNames: waitingForYou.map((id) => pipeline?.stages.find((d) => d.id === id)?.name || id),
    autopilot: run.autopilot ? (run.autopilotPaused ? 'paused' : 'on') : 'off', ...(parentRun ? { parentRun } : {}),
  };
}
const relPath = (run, file) => path.relative(run.workspace, file).split(path.sep).join('/');
// Word refuses a file it has open: say so instead of failing.
const busy = (e) => e.code === 'EBUSY' || e.code === 'EPERM';

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  if (resource === 'runs') {
    if (!rid && m === 'GET') {
      const summary = url.searchParams.get('summary') === '1';
      return send(res, 200, store.runs.list().map((run) => { const r = reconcileRun(snapshotRunPipeline(run)); return summary ? runSummary(r) : withWaiting(r); }));
    }
    if (!rid && m === 'POST') {
      const body = await json(req);
      const r = createRun({ pipelineId: body.pipelineId, name: body.name, workspace: body.workspace, sources: body.sources, autopilot: body.autopilot === true, inputs: body.inputs });
      if (r.error) return send(res, r.status, { error: r.error });
      return replyAndAdvance(res, r.run);
    }
    let run = snapshotRunPipeline(store.runs.get(rid));
    if (!run) return send(res, 404, { error: 'Run not found.' });
    // The run page also gets the links between versions of the run (`previousRun`, `nextRuns`; rebaseline.js). While it
    // says autopilot is about to act, the page keeps reading the run, and each read makes sure autopilot does act.
    if (m === 'GET' && !action) {
      const r = withWaiting(reconcileRun(run));
      send(res, 200, { ...r, ...versionsView(r) });
      return nudgeAutopilot(store.runs.get(rid));
    }
    // "Start a new version of this run" (plan 26): `preview: true` answers the impact preview and changes nothing;
    // otherwise "<name> v2" is created, carrying forward the stages listed in `carry` that can be.
    if (m === 'POST' && action === 'rebaseline' && !sub) {
      const body = await json(req);
      const fresh = store.runs.get(rid) || run;
      if (body.preview === true) {
        const plan = planRebaseline(fresh, body.sources);
        return plan.error ? send(res, plan.status, { error: plan.error }) : send(res, 200, planView(plan));
      }
      const r = rebaselineRun(fresh, { sources: body.sources, carry: body.carry, by: personName() });
      if (r.error) return send(res, r.status, { error: r.error });
      return send(res, 200, { run: withWaiting(r.run), carried: r.carried, notCarried: r.notCarried });
    }
    // "Run automatically until a gate": turn autopilot on, resume it after a pause, or turn it off.
    if (m === 'POST' && action === 'autopilot' && !sub) {
      const body = await json(req);
      const fresh = store.runs.get(rid) || run;
      const r = setAutopilot(fresh, body.on === true);
      if (r.error) return send(res, r.status, { error: r.error });
      const saved = r.changed ? store.runs.save(r.run) : r.run;
      return replyAndAdvance(res, saved);
    }
    // The run's record: its History timeline, a comparison of two approved versions, the saved run record and a gate pack.
    const runPipeline = () => run.pipelineDefinition || store.pipelines.get(run.pipelineId);
    if (m === 'GET' && action === 'history') return send(res, 200, runHistory(run, runPipeline(), readAudit(run.id)));
    if (m === 'GET' && action === 'compare') {
      const stage = run.stages.find((s) => s.id === url.searchParams.get('stage'));
      const from = Number(url.searchParams.get('from')), to = Number(url.searchParams.get('to'));
      if (!stage || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1) return send(res, 400, { error: 'Choose a stage and two of its versions.' });
      const r = compareVersions(run, stage, from, to);
      return send(res, r.error ? 404 : 200, r);
    }
    if (m === 'POST' && action === 'record') {
      const pipeline = runPipeline(), by = personName();
      const dir = path.dirname(run.stages[0].outputPath);
      if (!fs.existsSync(dir) || !inside(fs.realpathSync(dir), fs.realpathSync(run.workspace))) return send(res, 400, { error: "The run's folder is missing from your project folder." });
      const text = runRecordMarkdown(run, pipeline, readAudit(run.id), { by });
      const mdFile = path.join(dir, 'run-record.md'), docFile = path.join(dir, 'run-record.docx');
      // Writing follows a link, so a run record that is a link leading out of the project folder is refused.
      if (![mdFile, docFile].every((f) => writableFile(f, run.workspace))) return send(res, 400, { error: 'The run record files lead outside your project folder. Remove them, then try again.' });
      try {
        fs.writeFileSync(mdFile, text);
        const r = await mdExport.toDocx(text, { title: `${run.name}: run record`, properties: { Run: run.name, Workflow: pipeline?.name || '', 'Saved at': new Date().toISOString(), 'Saved by': by } });
        fs.writeFileSync(docFile, r.buffer);
      } catch (e) { return send(res, busy(e) ? 409 : 500, { error: busy(e) ? 'Close the run record in Word and try again.' : `Couldn't save the run record: ${e.message}` }); }
      audit(run, 'exported', { by, kind: 'run-record', file: relPath(run, mdFile), hash: fileHash(mdFile) });
      return send(res, 200, { files: [mdFile, docFile] });
    }
    if (m === 'POST' && action === 'gate-pack') {
      const pipeline = runPipeline(), by = personName();
      if (!pipeline) return send(res, 400, { error: 'The workflow definition is missing.' });
      const blocked = gatePackBlocker(run, pipeline);
      if (blocked) return send(res, 409, { error: blocked });
      try {
        const r = await buildRunGatePack(run, pipeline, readAudit(run.id));
        audit(run, 'exported', { by, kind: 'gate-pack', file: relPath(run, r.files[0]), ready: r.ready, approvals: r.approvals.length, openItems: r.openItems.length });
        return send(res, 200, { ready: r.ready, summary: r.summary, files: r.files, approvals: r.approvals, openItems: r.openItems, missing: r.missing, warnings: r.warnings });
      } catch (e) { return send(res, e.friendly ? 400 : busy(e) ? 409 : 500, { error: e.friendly ? e.message : busy(e) ? 'Close the gate pack files and try again.' : `Couldn't build the gate pack: ${e.message}` }); }
    }
    if (m === 'POST' && action === 'stages' && sub && parts[4]) {
      const body = await json(req);
      // Approving (and "Count again") counts the facts in the output as it is now. Counting reads files, so it happens
      // before the run is read again below and never holds a stale copy of the run.
      let counted;
      if (['approve', 'facts'].includes(parts[4])) {
        const before = store.runs.get(rid) || run, s = before.stages.find((x) => x.id === sub);
        if (s?.status === 'review' && !running.has(s.conversationId)) counted = await countStageFacts(before, s);
      }
      // Re-read after the body arrives: parallel stages may have finished and saved the run meanwhile.
      run = store.runs.get(rid) || run;
      const stage = run.stages.find((s) => s.id === sub), pipeline = run.pipelineDefinition || store.pipelines.get(run.pipelineId);
      const def = pipeline?.stages.find((s) => s.id === sub);
      if (!stage || !def) return send(res, 404, { error: 'Stage not found.' });
      const operation = parts[4];
      const deps = stageDeps(pipeline.stages, stage.id).map((d) => run.stages.find((s) => s.id === d)).filter(Boolean);
      const gateOpen = deps.every((s) => ['approved', 'skipped'].includes(s.status));
      if (operation === 'start') {
        // Only a person on the run page can override the approval gate (`override`); see startStage.
        const r = startStage(run, stage.id, { override: body.override === true, by: personName() });
        return r.error ? send(res, r.status, { error: r.error }) : send(res, 200, withWaiting(r.run));
      }
      if (operation === 'skip') {
        if (!def.optional || !['pending', 'rework'].includes(stage.status) || (stage.conversationId && running.has(stage.conversationId))) return send(res, 409, { error: 'Only an optional stage that has not started can be skipped.' });
        if (!gateOpen) return send(res, 409, { error: 'Approve the stages this one starts after before skipping it.' });
        stage.status = 'skipped'; stage.error = ''; delete stage.unapprovedInputs; delete stage.skippedBy; delete stage.included;
        audit(run, 'skipped', { stage: stage.id, by: personName() });
        return replyAndAdvance(res, store.runs.save(applyAndAudit(run, pipeline.stages)));
      }
      // A run whose result went back to the run it is part of can't change it from here (sub-workflows.js).
      const locked = ['include', 'rework'].includes(operation) ? childLock(run) : '';
      if (locked) return send(res, 409, { error: locked });
      if (operation === 'carry') {
        // A new version of a run: take this stage's approved output from the earlier version (rebaseline.js).
        const r = carryForward(run, stage.id, { by: personName() });
        return r.error ? send(res, r.status, { error: r.error }) : replyAndAdvance(res, r.run);
      }
      if (operation === 'provide') {
        // A person stage: the file a person chose in the project folder, or "Mark as done" with a note (person-stages.js).
        const r = provideStage(run, stage.id, { file: body.file, note: body.note, by: personName() });
        return r.error ? send(res, r.status, { error: r.error }) : send(res, 200, withWaiting(r.run));
      }
      if (operation === 'include') {
        if (stage.status !== 'skipped' || stageDependents(run, pipeline.stages, stage.id).some((s) => !['pending', 'skipped'].includes(s.status))) return send(res, 409, { error: 'This stage cannot be added back after a later stage has started.' });
        // Adding back a stage that a decision rules out is the person's call, so the condition no longer skips it
        // (also when it was skipped by hand in between).
        if (stage.skippedBy === 'condition' || conditionRulesOut(run, def, pipeline.stages)) stage.included = true;
        stage.status = 'pending'; delete stage.skippedBy;
        audit(run, 'included', { stage: stage.id, by: personName(), ...(stage.included ? { overridesCondition: true } : {}) });
        return replyAndAdvance(res, store.runs.save(applyAndAudit(run, pipeline.stages)));
      }
      if (operation === 'approve') {
        // The same approval as autopilot's (approveStage): stamp, kept version, record, conditions.
        const r = approveStage(run, stage.id, { by: String(store.settings.get().userName || '').trim(), counted, loop: body.loop, overrideReason: body.overrideReason });
        if (r.error) return send(res, r.status, { error: r.error, ...r.data });
        // Work sent back round a loop has paused autopilot; an approval lets it take its next step.
        return r.looped ? send(res, 200, withWaiting(r.run)) : replyAndAdvance(res, r.run);
      }
      if (operation === 'decide') {
        // A person confirms or changes the agent's decision while the stage is in review; it takes effect on approval.
        if (!def.choices) return send(res, 400, { error: 'This stage does not make a decision.' });
        if (stage.status !== 'review' || running.has(stage.conversationId)) return send(res, 409, { error: 'The stage must be ready for review.' });
        if (!def.choices.includes(body.decision)) return send(res, 400, { error: "Choose one of this stage's decisions." });
        const reason = typeof body.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim() : '';
        if (reason.length > REASON_MAX) return send(res, 400, { error: `Keep the reason to ${REASON_MAX} characters or fewer.` });
        // A reason belongs to the choice it explains: confirming the same choice keeps it, changing the choice replaces it.
        if (reason || body.decision !== stage.decision) { if (reason) stage.decisionReason = reason; else delete stage.decisionReason; }
        const changedFrom = stage.decision && stage.decision !== body.decision ? stage.decision : '';
        stage.decision = body.decision; stage.decisionBy = String(store.settings.get().userName || '').trim() || 'you';
        audit(run, 'decided', { stage: stage.id, by: stage.decisionBy, choice: stage.decision, reason: stage.decisionReason || '', ...(changedFrom ? { changedFrom } : {}) });
        return send(res, 200, store.runs.save(run));
      }
      if (operation === 'facts') {
        // "Count again": recount the facts of a stage in review, after its output was changed outside Lumen.
        if (stage.status !== 'review' || running.has(stage.conversationId)) return send(res, 409, { error: 'The stage must be ready for review.' });
        setFacts(stage, counted);
        store.runs.save(run);
        if (counted === null) return send(res, 500, { error: "Lumen couldn't count the facts in this output." });
        // With the facts counted, autopilot may now approve the stage (it can't while they are uncounted).
        return replyAndAdvance(res, run);
      }
      if (operation === 'rework') {
        // Also "Stop waiting for this run" on a stage waiting for the run of another workflow (`stopped`, `childRun`).
        const before = statusesOf(run), by = personName();
        const sent = sendBack(run, pipeline.stages, stage.id, { by });
        if (sent.error) return send(res, sent.status || 409, { error: sent.error });
        const { [stage.id]: childRun, ...childRuns } = sent.released;
        audit(run, 'sent-back', { stage: stage.id, by, from: before[stage.id], cascade: sent.cascade, ...(childRun ? { stopped: true, childRun } : {}), ...(Object.keys(childRuns).length ? { childRuns } : {}) });
        auditConditionChanges(run, before);
        // Rework pauses autopilot until a person resumes it.
        pauseAutopilot(sent.run, `${stageName(run, stage.id)} needs attention`, stage.id);
        return send(res, 200, withWaiting(store.runs.save(sent.run)));
      }
      if (operation === 'word') {
        if (stage.status !== 'approved') return send(res, 409, { error: 'Approve the stage before saving it as Word.' });
        if (!workspaceFile(stage.outputPath, run.workspace)) return send(res, 400, { error: 'The output file is missing.' });
        const rel = stageWordTemplate(pipeline.id, def);
        const template = rel ? path.resolve(run.workspace, rel) : null;
        if (template && !inside(template, run.workspace)) return send(res, 400, { error: 'The Word template must be inside your project folder.' });
        const text = stripStamp(fs.readFileSync(stage.outputPath, 'utf8'));
        const version = `${stage.version || 1}.0`, date = new Date(stage.approvedAt).toISOString().slice(0, 10);
        const target = stage.outputPath.replace(/\.(md|markdown)$/i, '') + '.docx';
        if (!writableFile(target, run.workspace)) return send(res, 400, { error: `${path.basename(target)} leads outside your project folder. Remove it, then try again.` });
        try {
          const r = await mdExport.toDocx(text, { title: `${run.name}: ${def.name}`, template, fields: { version, date, approver: stage.approvedBy },
            properties: { Version: version, Approver: stage.approvedBy, 'Approved at': new Date(stage.approvedAt).toISOString(), Source: path.relative(run.workspace, stage.outputPath).split(path.sep).join('/') } });
          fs.writeFileSync(target, r.buffer);
          audit(run, 'exported', { stage: stage.id, by: personName(), kind: 'word', file: relPath(run, target), version: stage.version || 1 });
          return send(res, 200, { path: target, name: path.basename(target), template: r.template ? rel : '', warning: r.warning });
        } catch (e) { return send(res, e.code === 'EBUSY' || e.code === 'EPERM' ? 409 : 500, { error: e.code === 'EBUSY' || e.code === 'EPERM' ? `Close ${path.basename(target)} in Word and try again.` : `Couldn't save the Word file: ${e.message}` }); }
      }
      if (operation === 'check') {
        if (!pipeline.gateCheck?.assistantId) return send(res, 400, { error: 'This workflow has no traceability check.' });
        if (stage.status !== 'review' || stage.checkRunning) return send(res, 409, { error: 'The stage must be ready for review.' });
        const checkInputs = factInputs(run, pipeline.stages, stage.id);
        if (![...checkInputs, stage.outputPath].every((p) => workspaceFile(p, run.workspace))) return send(res, 400, { error: 'A source or output file is missing.' });
        if (!agentFor(pipeline.gateCheck.assistantId, store)) return send(res, 400, { error: 'The traceability assistant is missing.' });
        const c = store.conversations.create({ assistantId: pipeline.gateCheck.assistantId, workspace: run.workspace, access: 'read', pinned_files: [...checkInputs, stage.outputPath], title: `${run.name}: ${def.name} traceability`, lifecycle: { runId: run.id, stageId: stage.id, check: true } });
        stage.gateConversationId = c.id; stage.checkRunning = true; stage.checkSummary = ''; store.runs.save(run);
        const prompt = fillInputs(pipeline.gateCheck.prompt.replaceAll('{{prev}}', () => checkInputs.map((p) => JSON.stringify(path.relative(run.workspace, p))).join(', ')).replaceAll('{{current}}', () => JSON.stringify(path.relative(run.workspace, stage.outputPath))), pipeline.inputs, run.inputs);
        startRunTurn(run, stage, prompt, true);
        return send(res, 200, run);
      }
      if (operation === 'azure-devops') {
        // Hand an approved stage to Azure DevOps: design stages are published to the wiki, the story stage becomes work items.
        // The chat ends in Approve cards; nothing is written until a person clicks Apply.
        if (stage.status !== 'approved') return send(res, 409, { error: 'Approve the stage first.' });
        if (!workspaceFile(stage.outputPath, run.workspace)) return send(res, 400, { error: 'The output file is missing.' });
        if (!skills.adoReady(store.settings.get().ado)) return send(res, 400, { error: 'Connect Azure DevOps in Settings › Connections first.' });
        const target = body.target === 'workitems' ? 'workitems' : 'wiki';
        // A stage done by a person or by another workflow has no agent of its own: Lumen publishes it.
        const assistantId = target === 'workitems' ? 'story-writer' : def.assistantId || 'lumen';
        if (!agentFor(assistantId, store)) return send(res, 400, { error: 'The stage assistant is missing.' });
        const out = JSON.stringify(path.relative(run.workspace, stage.outputPath));
        const prompt = target === 'workitems'
          ? `Turn the approved backlog in ${out} into Azure DevOps work items.\n\n1. Call ado_describe_work_item_type to learn this project's epic, feature and story types and required fields.\n2. Search for existing epics and features with the same titles, and reuse them instead of proposing duplicates.\n3. Propose missing epics and features first with ado_propose_work_items. Stories need their parent's number, so propose stories (with parentId) only after their parents have been applied. Tell me when I need to click Apply before you continue.\n4. Tag each story with the FD/TD IDs it implements, and put its Given/When/Then criteria in acceptanceCriteria.\n\nAsk me for any required value you can't take from the file. Don't invent owners, estimates or sprints.`
          : `Publish the approved ${def.name.toLowerCase()} in ${out} to the Azure DevOps wiki.\n\n1. Look for an existing page for it (ado_search_wiki or ado_list_wiki_pages). If there is one, read it and keep its path; otherwise use "/Lifecycle/${run.name}/${def.name}".\n2. Propose the page with ado_propose_wiki_page, keeping the Markdown, IDs and tables exactly as in the file. Pass the etag when updating.\n3. Tell me what you proposed. It is applied only when I click Apply.`;
        const c = store.conversations.create({ assistantId, workspace: run.workspace, access: 'edit', pinned_files: [stage.outputPath], skills: ['azure-devops'], title: `${run.name}: ${def.name} → Azure DevOps` });
        audit(run, 'exported', { stage: stage.id, by: personName(), kind: 'azure-devops', target });
        runTurn({ conversationId: c.id, message: prompt }).catch((e) => console.error('Azure DevOps hand-off failed:', e));
        return send(res, 200, { conversationId: c.id });
      }
      return send(res, 404, { error: 'Unknown stage action.' });
    }
  }
};
