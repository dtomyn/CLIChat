// Lumen server: Guided lifecycle runs and their stages.
const fs = require('fs');
const path = require('path');
const store = require('../../store');
const skills = require('../../skills');
const mdExport = require('../../../tools/md-export');
const { json, send } = require('../http-util');
const { REASON_MAX, applyConditions, clearDecision, conditionRulesOut, countStageFacts, decisionPrompt, factInputs, feedbackNote, loopBack, loopBlocker, loopState, recordLoopOutcome, reconcileRun, sendBack, setFacts, clearFacts, snapshotRunPipeline, stampApproved, stageDependents, stageDeps, stageInputs, stageWordTemplate, startRunTurn, validatePipeline } = require('../lifecycle');
const { inside, resolveWorkspace, workspaceFile } = require('../workspace');
const { runTurn, running } = require('../chat');
const { stripStamp } = require('../stage-output');
const { gateBlockers, gateChecks } = require('../conditions');
const { clearGateOverride, passGate, recordGate } = require('../gate-override');
const { audit, auditConditionChanges, fileHash, keepVersion, personName, readAudit, statusesOf } = require('../run-audit');
const { buildRunGatePack, compareVersions, gatePackBlocker, runHistory, runRecordMarkdown } = require('../run-record');

// Apply conditions after a stage action, recording in the run's log the stages they skip or bring back.
function applyAndAudit(run, defs) {
  const before = statusesOf(run);
  applyConditions(run, defs);
  auditConditionChanges(run, before);
  return run;
}
const relPath = (run, file) => path.relative(run.workspace, file).split(path.sep).join('/');
// Word refuses a file it has open: say so instead of failing.
const busy = (e) => e.code === 'EBUSY' || e.code === 'EPERM';

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  if (resource === 'runs') {
    if (!rid && m === 'GET') return send(res, 200, store.runs.list().map((run) => reconcileRun(snapshotRunPipeline(run))));
    if (!rid && m === 'POST') {
      const body = await json(req), pipeline = store.pipelines.get(body.pipelineId);
      if (!pipeline) return send(res, 400, { error: 'Choose a pipeline.' });
      const { error: pipelineError } = validatePipeline(pipeline, pipeline.id);
      if (pipelineError) return send(res, 400, { error: `This workflow needs attention before it can be run: ${pipelineError}` });
      const workspace = resolveWorkspace(body.workspace);
      const name = String(body.name || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 80);
      if (!name || name === '.' || name === '..') return send(res, 400, { error: 'Enter a valid run name.' });
      if (!Array.isArray(body.sources) || !body.sources.length || body.sources.some((p) => !workspaceFile(p, workspace))) return send(res, 400, { error: 'Choose existing source files in your project folder.' });
      const dir = path.join(workspace, 'Lifecycle', name);
      if (fs.existsSync(dir)) return send(res, 409, { error: 'A lifecycle folder with that name already exists.' });
      const lifecycle = path.dirname(dir);
      if (fs.existsSync(lifecycle) && !inside(fs.realpathSync(lifecycle), fs.realpathSync(workspace))) return send(res, 400, { error: 'The lifecycle folder must be inside your project folder.' });
      fs.mkdirSync(dir, { recursive: true });
      if (!inside(fs.realpathSync(dir), fs.realpathSync(workspace))) return send(res, 400, { error: 'The lifecycle folder must be inside your project folder.' });
      const pipelineDefinition = {
        ...JSON.parse(JSON.stringify(pipeline)),
        stages: pipeline.stages.map((stage) => ({ ...stage, wordTemplate: stageWordTemplate(pipeline.id, stage) })),
      };
      const run = { id: store.id(), pipelineId: pipeline.id, pipelineDefinition, name, workspace, sources: body.sources.map((p) => path.resolve(workspace, p)), createdAt: Date.now(),
        stages: pipeline.stages.map((s) => ({ id: s.id, status: 'pending', outputPath: path.join(dir, s.output) })) };
      store.runs.save(run);
      audit(run, 'created', { by: personName(), pipeline: pipeline.id, pipelineName: pipeline.name, stages: run.stages.length, sources: run.sources.length });
      return send(res, 200, run);
    }
    let run = snapshotRunPipeline(store.runs.get(rid));
    if (!run) return send(res, 404, { error: 'Run not found.' });
    if (m === 'GET' && !action) return send(res, 200, reconcileRun(run));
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
      const inputs = stageInputs(run, pipeline.stages, stage.id);
      const gateOpen = deps.every((s) => ['approved', 'skipped'].includes(s.status));
      if (operation === 'start') {
        if (!['pending', 'rework'].includes(stage.status) || (stage.conversationId && running.has(stage.conversationId))) return send(res, 409, { error: 'This stage cannot be started now.' });
        if (!gateOpen && !body.override) return send(res, 409, { error: 'Approve the stages this one starts after, or explicitly override the approval gate.' });
        if (deps.some((s) => s.status === 'running' || running.has(s.conversationId))) return send(res, 409, { error: 'Wait for the stages this one starts after to finish first.' });
        if (inputs.some((s) => !workspaceFile(s.outputPath, run.workspace))) return send(res, 400, { error: 'An earlier stage output is missing.' });
        if (!run.sources.every((p) => workspaceFile(p, run.workspace))) return send(res, 400, { error: 'A source file is missing from your project folder.' });
        if (!store.assistants.get(def.assistantId)) return send(res, 400, { error: 'The stage assistant is missing.' });
        // A reviewer sent this stage back: its findings are pinned and the instructions say to address them.
        const feedback = stage.loopFeedback && workspaceFile(stage.loopFeedback.file, run.workspace) ? stage.loopFeedback : null;
        const pinned = [...run.sources, ...inputs.map((s) => s.outputPath), ...(feedback ? [feedback.file] : [])];
        const c = stage.conversationId && store.conversations.get(stage.conversationId) || store.conversations.create({ assistantId: def.assistantId, workspace: run.workspace, access: 'edit', pinned_files: pinned, title: `${run.name}: ${def.name}` });
        c.workspace = run.workspace; c.access = 'edit'; c.pinned_files = pinned; store.conversations.save(c);
        stage.conversationId = c.id; stage.status = 'running'; stage.error = ''; clearDecision(stage); clearGateOverride(stage); clearFacts(stage); delete stage.loopFeedback; stage.unapprovedInputs = inputs.some((s) => s.status !== 'approved' || !!s.unapprovedInputs);
        store.runs.save(run);
        const by = personName();
        if (!gateOpen) audit(run, 'override', { stage: stage.id, by, kind: 'start', waitingFor: deps.filter((s) => !['approved', 'skipped'].includes(s.status)).map((s) => s.id) });
        audit(run, 'started', { stage: stage.id, by, round: stage.round || 1, unapprovedInputs: stage.unapprovedInputs, ...(feedback ? { feedback: true } : {}) });
        const prompt = def.prompt.replaceAll('{{sources}}', run.sources.map((p) => JSON.stringify(path.relative(run.workspace, p))).join(', ')).replaceAll('{{prev}}', inputs.map((s) => JSON.stringify(path.relative(run.workspace, s.outputPath))).join(', '));
        startRunTurn(run, stage, `${prompt}\n\nSave your final output as a Markdown file at ${JSON.stringify(path.relative(run.workspace, stage.outputPath))}.${stage.unapprovedInputs ? ' Clearly label it as based on unapproved inputs.' : ''}${feedback ? `

A reviewer sent this back. ${feedbackNote(run, feedback.file)}` : ''}${def.choices ? decisionPrompt(def.choices) : ''}`);
        return send(res, 200, run);
      }
      if (operation === 'skip') {
        if (!def.optional || !['pending', 'rework'].includes(stage.status) || (stage.conversationId && running.has(stage.conversationId))) return send(res, 409, { error: 'Only an optional stage that has not started can be skipped.' });
        if (!gateOpen) return send(res, 409, { error: 'Approve the stages this one starts after before skipping it.' });
        stage.status = 'skipped'; stage.error = ''; delete stage.unapprovedInputs; delete stage.skippedBy; delete stage.included;
        audit(run, 'skipped', { stage: stage.id, by: personName() });
        return send(res, 200, store.runs.save(applyAndAudit(run, pipeline.stages)));
      }
      if (operation === 'include') {
        if (stage.status !== 'skipped' || stageDependents(run, pipeline.stages, stage.id).some((s) => !['pending', 'skipped'].includes(s.status))) return send(res, 409, { error: 'This stage cannot be added back after a later stage has started.' });
        // Adding back a stage that a decision rules out is the person's call, so the condition no longer skips it
        // (also when it was skipped by hand in between).
        if (stage.skippedBy === 'condition' || conditionRulesOut(run, def, pipeline.stages)) stage.included = true;
        stage.status = 'pending'; delete stage.skippedBy;
        audit(run, 'included', { stage: stage.id, by: personName(), ...(stage.included ? { overridesCondition: true } : {}) });
        return send(res, 200, store.runs.save(applyAndAudit(run, pipeline.stages)));
      }
      if (operation === 'approve') {
        if (stage.status !== 'review' || running.has(stage.conversationId)) return send(res, 409, { error: 'The stage must be ready for review.' });
        if (!workspaceFile(stage.outputPath, run.workspace)) return send(res, 400, { error: 'The output file is missing.' });
        const name = String(store.settings.get().userName || '').trim();
        if (!name) return send(res, 400, { error: 'Set your name in Settings before approving.' });
        if (def.choices && !def.choices.includes(stage.decision)) return send(res, 400, { error: "Choose this stage's decision before approving." });
        // Conditions on this stage's facts and the gate read the facts just counted.
        if (counted !== undefined) setFacts(stage, counted);
        // Approving the loop choice of a reviewer sends the stage it builds on back, with the reviewer's findings. Once the
        // rounds are used up, the person says whether to loop anyway or move on.
        const loop = def.choices && loopState(run, pipeline.stages, stage);
        let movedOn = false;
        if (loop) {
          const blocked = body.loop === 'move-on' && loop.atLimit ? '' : loopBlocker(pipeline.stages, loop);
          if (blocked) return send(res, 409, { error: blocked });
          if (loop.atLimit && !['again', 'move-on'].includes(body.loop)) return send(res, 409, { error: loop.round === 1 ? 'This review allows one round. Continue anyway, or move on?' : `This has been sent back ${loop.round - 1} ${loop.round === 2 ? 'time' : 'times'}. Continue anyway, or move on?`, loopLimit: true });
          if (body.loop === 'move-on' && loop.atLimit) movedOn = true;
          else {
            const before = statusesOf(run);
            const looped = loopBack(run, pipeline.stages, stage, name, loop.atLimit ? 'sent-back-anyway' : 'sent-back');
            if (looped.error) return send(res, 409, { error: looped.error });
            audit(run, 'sent-back', { stage: loop.to, by: name, loop: true, from: stage.id, round: loop.target.round, findings: relPath(run, stage.outputPath), cascade: looped.cascade, ...(loop.atLimit ? { loopLimit: 'again' } : {}) });
            auditConditionChanges(run, before);
            return send(res, 200, store.runs.save(looped.run));
          }
        }
        // Checks on counted facts block approval until a person approves anyway with a reason (gate-override.js). Sending
        // work back above isn't an approval, so it isn't blocked.
        const gate = passGate(gateBlockers(pipeline, stage), { reason: body.overrideReason, by: name });
        if (!gate.ok) { store.runs.save(run); return send(res, gate.status, { error: gate.error, ...gate.data }); }
        recordGate(stage, gate, { unchecked: !!stage.factsUncounted && gateChecks(pipeline, stage.id).length > 0 });
        if (movedOn) recordLoopOutcome(run, pipeline.stages, stage, name, 'moved-on');
        delete stage.loopFeedback; // an author who fixed things in its chat no longer needs the reviewer's note
        stage.approvedBy = name; stage.approvedAt = Date.now(); stampApproved(run, stage, name, stage.approvedAt); stage.status = 'approved'; stage.version = (stage.version || 0) + 1;
        // The record: an override first, then the approval with the hash of the stamped output, kept as version n.
        if (gate.override) audit(run, 'override', { stage: stage.id, by: name, kind: 'gate', reason: gate.override.reason, blocked: gate.override.blocked });
        keepVersion(run, stage, stage.version);
        audit(run, 'approved', { stage: stage.id, by: name, version: stage.version, approvedAt: stage.approvedAt, hash: fileHash(stage.outputPath), ...(stage.decision ? { decision: stage.decision } : {}), ...(stage.gateUnchecked ? { unchecked: true } : {}), ...(movedOn ? { loopLimit: 'move-on' } : {}) });
        return send(res, 200, store.runs.save(applyAndAudit(run, pipeline.stages)));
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
        return send(res, 200, run);
      }
      if (operation === 'rework') {
        const before = statusesOf(run);
        const sent = sendBack(run, pipeline.stages, stage.id);
        if (sent.error) return send(res, 409, { error: sent.error });
        audit(run, 'sent-back', { stage: stage.id, by: personName(), from: before[stage.id], cascade: sent.cascade });
        auditConditionChanges(run, before);
        return send(res, 200, store.runs.save(sent.run));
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
        if (!store.assistants.get(pipeline.gateCheck.assistantId)) return send(res, 400, { error: 'The traceability assistant is missing.' });
        const c = store.conversations.create({ assistantId: pipeline.gateCheck.assistantId, workspace: run.workspace, access: 'read', pinned_files: [...checkInputs, stage.outputPath], title: `${run.name}: ${def.name} traceability` });
        stage.gateConversationId = c.id; stage.checkRunning = true; stage.checkSummary = ''; store.runs.save(run);
        const prompt = pipeline.gateCheck.prompt.replaceAll('{{prev}}', checkInputs.map((p) => JSON.stringify(path.relative(run.workspace, p))).join(', ')).replaceAll('{{current}}', JSON.stringify(path.relative(run.workspace, stage.outputPath)));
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
        const assistantId = target === 'workitems' ? 'story-writer' : def.assistantId;
        if (!store.assistants.get(assistantId)) return send(res, 400, { error: 'The stage assistant is missing.' });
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
