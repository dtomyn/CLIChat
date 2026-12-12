// Lumen server: the Workflows section of the Insights page (plan 26, part A). Where lifecycle workflows slow down or get
// sent back, worked out in code from each run's record (run-audit.js): time in each stage, send-back rates and what
// caused them, overrides, decisions and review-loop rounds. Only finished runs count (every stage approved or skipped).
// Every number carries the ids of the runs behind it. Pure and free of the store, so tests run it on fixture logs.
const { runComplete } = require('./stage-kinds');

// The cause of a send-back that came down from the run this run is part of (a stage that runs another workflow).
const PARENT = '@parent';

// Middle value of some numbers (the mean of the two middle ones for an even count), rounded.
function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2);
}
const uniq = (list) => [...new Set(list)];

// Whether a run whose file is gone was finished, from its record alone: every stage it was created with ended approved
// or skipped. The log knows a stage's status from its events (a stage it never mentions isn't finished).
function finishedFromLog(events) {
  const created = events.find((e) => e.event === 'created');
  const total = Number(created?.detail?.stages) || 0;
  if (!total) return false;
  const state = new Map();
  for (const e of events) {
    if (e.event === 'sent-back') for (const id of [e.stage, ...(e.detail.cascade || [])]) if (id) state.set(id, 'rework');
    if (!e.stage) continue;
    if (e.event === 'approved' || e.event === 'skipped') state.set(e.stage, e.event);
    else if (['started', 'included', 'provided', 'carried'].includes(e.event)) state.set(e.stage, e.event);
    else if (e.event === 'finished') state.set(e.stage, e.detail.status || 'rework');
  }
  const done = [...state.values()].filter((s) => s === 'approved' || s === 'skipped').length;
  return state.size === total && done === total;
}

// Median and slowest of some timed samples ({ ms, run }), with the runs behind them; null when there are none.
function timing(samples) {
  if (!samples.length) return null;
  const slowest = samples.reduce((a, b) => (b.ms > a.ms ? b : a));
  return { median: median(samples.map((s) => s.ms)), slowest: { ms: slowest.ms, run: slowest.run }, count: samples.length, runs: uniq(samples.map((s) => s.run)) };
}

/**
 * The Workflows section of the Insights page.
 * @param {object} input
 * @param {{ runId: string, events: object[] }[]} input.audits every run's record (readAllAudits); runs with no record
 *   (from before the record existed) simply add nothing
 * @param {object[]} [input.runs]      the saved runs, for whether each is finished, its workflow and its stage names
 * @param {object[]} [input.pipelines] the saved workflows, for their current names
 * @returns {{ workflows: object[], runNames: Object<string, string> }} one entry per workflow with at least one finished
 *   run (a workflow with none isn't listed at all), and the name of every run an entry links to.
 */
function workflowInsights({ audits = [], runs = [], pipelines = [] } = {}) {
  const runsById = new Map(runs.map((r) => [r.id, r]));
  const flows = new Map(), runNames = {};
  const flowOf = (id, fallback) => {
    if (!flows.has(id)) {
      const current = pipelines.find((p) => p.id === id);
      flows.set(id, { id, name: current?.name || fallback.name || 'Deleted workflow', emoji: current?.emoji || fallback.emoji || '🔄', runs: [], stages: new Map(), names: new Map(), order: [], overrides: { start: [], gate: [] }, latest: -1 });
    }
    return flows.get(id);
  };
  const stageOf = (flow, id) => {
    if (!flow.stages.has(id)) {
      flow.stages.set(id, { id, running: [], waiting: [], approvedIn: new Set(), sentBackIn: new Set(), sentBack: 0, causes: new Map(), choices: new Map(), agent: 0, changed: [], rounds: [] });
    }
    return flow.stages.get(id);
  };

  for (const { runId, events } of audits) {
    if (!events?.length) continue;
    const run = runsById.get(runId);
    const created = events.find((e) => e.event === 'created');
    if (!(run ? runComplete(run) : finishedFromLog(events))) continue;
    const def = run?.pipelineDefinition || null;
    const flow = flowOf(run?.pipelineId || created?.detail.pipeline || 'unknown', { name: def?.name || created?.detail.pipelineName, emoji: def?.emoji });
    flow.runs.push(runId);
    runNames[runId] = run?.name || 'Run (no longer saved)';
    // Stage names and order come from the newest finished run's copy of the workflow.
    const at = run?.createdAt || created?.at || 0;
    if (def?.stages && at > flow.latest) {
      flow.latest = at;
      flow.order = def.stages.map((d) => d.id);
      for (const d of def.stages) flow.names.set(d.id, d.name);
    }

    // One pass over the run's events, oldest first, keeping where each stage stands.
    const runningSince = new Map(), waitingSince = new Map(), approvedNow = new Set(), decidedBy = new Map(), loops = new Map();
    const endWait = (id, at) => {
      if (!waitingSince.has(id)) return;
      stageOf(flow, id).waiting.push({ ms: at - waitingSince.get(id), run: runId });
      waitingSince.delete(id);
    };
    const startWait = (id, at) => { if (!waitingSince.has(id)) waitingSince.set(id, at); };
    for (const e of events) {
      const id = e.stage, d = e.detail || {};
      switch (e.event) {
        case 'started': runningSince.set(id, e.at); waitingSince.delete(id); break;
        case 'finished':
          // A stage Lumen found interrupted by a restart (or whose workflow's run went missing) stopped at an unknown
          // moment: its time isn't counted. Nor is that of a stage whose workflow's run finished without an output it
          // could take. A stage that runs another workflow is otherwise timed from its start until that run finished.
          if (runningSince.has(id) && !d.interrupted && !(d.via === 'workflow' && d.error)) stageOf(flow, id).running.push({ ms: e.at - runningSince.get(id), run: runId });
          runningSince.delete(id);
          if (d.status === 'review') startWait(id, e.at);
          break;
        case 'provided': case 'carried': startWait(id, e.at); break;
        case 'approved': {
          const s = stageOf(flow, id);
          // Autopilot's approvals waited for no one, so they don't count as time waiting for review.
          if (d.auto) waitingSince.delete(id); else endWait(id, e.at);
          approvedNow.add(id);
          s.approvedIn.add(runId);
          if (d.decision) { const c = s.choices.get(d.decision) || { count: 0, runs: [] }; c.count++; c.runs.push(runId); s.choices.set(d.decision, c); }
          break;
        }
        case 'sent-back': {
          // The stage sent back was caused by itself (a person sent it back), by the reviewer whose loop sent it back, or by
          // the run it is part of; the later stages that went back with it were caused by it.
          const hit = [[id, d.loop ? d.from : d.parentRun ? PARENT : id], ...(d.cascade || []).map((x) => [x, id])];
          for (const [sid, cause] of hit) {
            if (!sid) continue;
            endWait(sid, e.at);
            if (!approvedNow.has(sid)) continue;
            approvedNow.delete(sid);
            const s = stageOf(flow, sid);
            s.sentBack++;
            s.sentBackIn.add(runId);
            const c = s.causes.get(cause) || { count: 0, runs: [] };
            c.count++; c.runs.push(runId); s.causes.set(cause, c);
          }
          if (d.loop && id) {
            loops.set(id, (loops.get(id) || 0) + 1);
            // Approving a reviewer's loop choice sends work back instead of approving it, but the choice was still made.
            const choice = def?.stages?.find((x) => x.id === d.from)?.loops?.choice;
            if (choice) { const s = stageOf(flow, d.from), c = s.choices.get(choice) || { count: 0, runs: [] }; c.count++; c.runs.push(runId); s.choices.set(choice, c); }
          }
          break;
        }
        case 'decided': {
          const s = stageOf(flow, id);
          if (e.by === 'agent') s.agent++;
          else if (d.changedFrom && decidedBy.get(id) === 'agent') s.changed.push(runId);
          decidedBy.set(id, e.by === 'agent' ? 'agent' : 'person');
          break;
        }
        case 'override': flow.overrides[d.kind === 'gate' ? 'gate' : 'start'].push(runId); break;
        default: break;
      }
    }
    // Review-loop rounds: each stage a loop sends work back to, in this run (its first round plus one per send-back).
    const targets = new Set([...loops.keys(), ...(def?.stages || []).filter((x) => x.loops?.to).map((x) => x.loops.to)]);
    for (const id of targets) {
      if (run && run.stages.find((s) => s.id === id)?.status !== 'approved') continue;
      stageOf(flow, id).rounds.push({ run: runId, rounds: 1 + (loops.get(id) || 0) });
    }
  }

  const workflows = [...flows.values()].map((flow) => {
    const nameOf = (id) => (id === PARENT ? 'the run it is part of' : flow.names.get(id) || id);
    const ids = [...flow.order.filter((id) => flow.stages.has(id)), ...[...flow.stages.keys()].filter((id) => !flow.order.includes(id))];
    const stages = ids.map((id) => {
      const s = flow.stages.get(id);
      const top = [...s.causes.entries()].sort((a, b) => b[1].count - a[1].count)[0];
      const of = s.approvedIn.size;
      return {
        id, name: nameOf(id),
        running: timing(s.running),
        waiting: timing(s.waiting),
        // Of the runs in which the stage was approved, those in which an approval of it was later sent back.
        sentBack: of ? { rate: Math.round((100 * s.sentBackIn.size) / of), runs: [...s.sentBackIn], of, ofRuns: [...s.approvedIn], approvals: s.sentBack,
          cause: top ? { stage: top[0] === PARENT ? null : top[0], name: nameOf(top[0]), self: top[0] === id, count: top[1].count, runs: uniq(top[1].runs) } : null } : null,
        decisions: s.choices.size || s.agent ? {
          choices: [...s.choices.entries()].map(([choice, c]) => ({ choice, count: c.count, runs: uniq(c.runs) })).sort((a, b) => b.count - a.count),
          agent: s.agent, changed: { count: s.changed.length, runs: uniq(s.changed) },
        } : null,
        rounds: s.rounds.length ? { average: Math.round((10 * s.rounds.reduce((n, r) => n + r.rounds, 0)) / s.rounds.length) / 10, max: Math.max(...s.rounds.map((r) => r.rounds)),
          of: s.rounds.length, ofRuns: s.rounds.map((r) => r.run), runs: s.rounds.filter((r) => r.rounds > 1).map((r) => r.run) } : null,
      };
    }).filter((s) => s.running || s.waiting || s.sentBack || s.decisions || s.rounds);
    const tally = (list) => ({ count: list.length, runs: uniq(list) });
    return { id: flow.id, name: flow.name, emoji: flow.emoji, runs: flow.runs, stages, overrides: { start: tally(flow.overrides.start), gate: tally(flow.overrides.gate) } };
  }).sort((a, b) => b.runs.length - a.runs.length || a.name.localeCompare(b.name));
  return { workflows, runNames };
}

module.exports = { finishedFromLog, median, workflowInsights };
