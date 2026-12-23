// Lumen front-end: Guided lifecycle runs and the workflow editor.
import { icon } from './icons.js';
import { $, $$, api, baseName, esc, extOf, toast, truncatedNote } from './utils.js';
import { highlight, md } from './markdown.js';
import { S, agentIdNow, agentOptionsHTML } from './state.js';
import { go, setNav } from './router.js';
import { pinnedAgentIds, refreshConvs } from './sidebar.js';
import { modal } from './modal.js';
import { chooseWorkspaceFiles } from './composer.js';
import { lumenOnlyBadge } from './home.js';
import { adoReady } from './connections.js';

async function renderRuns() {
  S.view = 'runs'; setNav('runs');
  try { [S.pipelines, S.runs] = await Promise.all([api('/api/pipelines'), api('/api/runs?summary=1')]); }
  catch (e) { toast(e.message, 'alert'); return; }
  if (S.view !== 'runs') return;
  $('#view').innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><div><h1>Lifecycle ${lumenOnlyBadge()}</h1><p>Build reusable delivery workflows, then run them with review and approval at each stage.</p></div>
      <button class="btn primary" data-new-pipeline>${icon('plus')}Create workflow</button></div>
    <h2>Workflows</h2>
    <div class="workflow-list">${S.pipelines.length ? S.pipelines.map((p) => `<article class="workflow-card">
      <div class="workflow-info"><span class="workflow-emoji">${esc(p.emoji || '🔄')}</span><div><h3>${esc(p.name)}</h3><p>${p.stages.length} ${p.stages.length === 1 ? 'stage' : 'stages'}${p.inputs?.length ? ` · ${p.inputs.length} run ${p.inputs.length === 1 ? 'setting' : 'settings'}` : ''}${p.gateCheck?.assistantId ? ' · traceability check' : ''}${p.gateCheck?.blockOn?.length ? ' · approval checks' : ''}</p></div></div>
      <div class="workflow-actions"><button class="btn primary sm" data-start-pipeline="${esc(p.id)}">Start</button><button class="btn soft sm" data-edit-pipeline="${esc(p.id)}">${icon('edit')}Customize</button>
      <button class="btn ghost sm" data-copy-pipeline="${esc(p.id)}">${icon('copy')}Duplicate</button>${p.builtin ? '' : `<button class="btn ghost sm" data-delete-pipeline="${esc(p.id)}" title="Delete workflow">${icon('trash')}</button>`}</div>
    </article>`).join('') : '<p>No workflows yet. Create one to get started.</p>'}</div>
    <h2 class="lifecycle-runs-heading">Your runs</h2>
    <div class="lifecycle-list">${S.runs.length ? S.runs.map((r) => {
      // Each run as GET /api/runs?summary=1 sums it up (runSummary in lib/server/routes/runs.js).
      const c = r.counts || {};
      const waiting = r.waitingNames || r.waitingForYou || [];
      const pilot = r.autopilot === 'on' ? ' · runs automatically' : r.autopilot === 'paused' ? ' · autopilot paused' : '';
      // The run of a stage that runs another workflow says which run it is part of.
      const part = r.parentRun ? `<br><span class="muted">${r.parentRun.replaced || r.parentRun.released ? 'Was part of' : 'Part of'} the run ${esc(r.parentRun.name)} (stage ${esc(r.parentRun.stageName)})</span>` : '';
      return `<button class="starter" data-run="${esc(r.id)}"><span><b>${esc(r.name)}</b> · ${c.approved || 0}/${c.total || 0} approved${c.skipped ? ` · ${c.skipped} skipped` : ''}${pilot}${waiting.length ? `<br><span class="run-waiting">Waiting for you: ${esc(waiting.join(', '))}</span>` : ''}${part}</span>${icon('right')}</button>`;
    }).join('') : '<p>No runs yet.</p>'}</div></div></div>`;
  updateRunsBadge();
  $('#view').onclick = (e) => {
    const b = e.target.closest('[data-run],[data-new-pipeline],[data-start-pipeline],[data-edit-pipeline],[data-copy-pipeline],[data-delete-pipeline]');
    if (!b) return;
    if (b.dataset.run) return go(`run/${b.dataset.run}`);
    if ('newPipeline' in b.dataset) return openPipelineEditor();
    if (b.dataset.startPipeline) return startNewRun(b.dataset.startPipeline);
    if (b.dataset.editPipeline) return openPipelineEditor(S.pipelines.find((p) => p.id === b.dataset.editPipeline));
    if (b.dataset.copyPipeline) return openPipelineEditor(S.pipelines.find((p) => p.id === b.dataset.copyPipeline), true);
    if (b.dataset.deletePipeline) return modal({ title: 'Delete this workflow?', sub: 'Existing runs will keep their saved workflow. This workflow will no longer be available for new runs.', actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, run: async () => {
      await api(`/api/pipelines/${encodeURIComponent(b.dataset.deletePipeline)}`, { method: 'DELETE' });
      await renderRuns(); toast('Workflow deleted', 'trash');
    } }] });
  };
}

// Mirrors lib/server/conditions.js and stage-facts.js. A `when` is one condition ({ stage, is }, { stage, otherwise },
// or { fact, of, op, value }) or { all: [...] } / { any: [...] } of several.
const FACTS = {
  uncoveredIds: 'IDs from the inputs that the output never mentions',
  newIds: 'IDs in the output that trace to nothing in the inputs',
  openQuestions: 'open questions, assumptions or TBDs in the output',
  wordCount: 'words in the output',
  sections: 'headings in the output',
  traceGaps: 'coverage gaps in the pinned traceability workbook',
  traceOrphans: 'untraced items in the pinned traceability workbook',
};
const FACT_SHORT = { uncoveredIds: 'uncovered IDs', newIds: 'new IDs', openQuestions: 'open questions', wordCount: 'words', sections: 'headings', traceGaps: 'trace gaps', traceOrphans: 'untraced items' };
const OPS = { '>': 'more than', '=': 'exactly', '<': 'fewer than' };
const COND_MAX = 8;
const isFactCond = (c) => !!c && typeof c === 'object' && 'fact' in c;
// A condition on a run setting ({ input, is }): a value given when the run started (lib/server/run-inputs.js).
const isInputCond = (c) => !!c && typeof c === 'object' && 'input' in c;
const INPUTS_MAX = 10;
const whenKind = (w) => (Array.isArray(w?.all) ? 'all' : Array.isArray(w?.any) ? 'any' : '');
const whenParts = (w) => (!w ? [] : whenKind(w) ? w[whenKind(w)] : [w]);
// The stages a condition reads: the deciding stages, and the stages whose facts it counts.
const whenStages = (w) => [...new Set(whenParts(w).map((c) => (isFactCond(c) ? c.of : c.stage)).filter(Boolean))];
const factHolds = (facts, c) => {
  const v = facts?.values?.[c.fact];
  return typeof v !== 'number' ? null : c.op === '>' ? v > c.value : c.op === '<' ? v < c.value : v === c.value;
};
// Rebuild a `when` from a list of conditions: none, one, or all/any of several.
const joinWhen = (parts, kind = 'all') => (!parts.length ? undefined : parts.length === 1 ? parts[0] : { [kind === 'any' ? 'any' : 'all']: parts });

// Mirrors stageDeps in lib/server/lifecycle.js: without `after`, a stage follows the one above it, and a stage that
// runs only when (`when`) also starts after the stages its condition reads.
function stageDeps(defs, id) {
  const i = defs.findIndex((s) => s.id === id);
  if (i < 0) return [];
  const deps = ownDeps(defs, id);
  const read = whenStages(defs[i].when).filter((x) => defs.slice(0, i).some((s) => s.id === x) && !deps.includes(x));
  return read.length ? [...deps, ...read] : deps;
}

// What a stage starts after by its own "Starts after" setting, leaving out the stage whose decision it runs on.
function ownDeps(defs, id) {
  const i = defs.findIndex((s) => s.id === id);
  if (i < 0) return [];
  return Array.isArray(defs[i].after) ? defs[i].after.filter((x) => defs.slice(0, i).some((s) => s.id === x)) : i ? [defs[i - 1].id] : [];
}

// "Runs only when" must point at a stage above, and only at choices it still offers. A deciding stage whose choices
// were emptied keeps the conditions that point at it, so clearing the box by mistake doesn't lose them; saving then
// asks for the choices back.
// A condition that counts facts must point at a stage above too. A condition on a run setting must name a setting the
// workflow still has, and only values among its choices when it lists them.
function tidyConditions(stages, inputs = []) {
  stages.forEach((st, i) => {
    if (!st.when) return;
    const above = stages.slice(0, i);
    const kept = whenParts(st.when).filter((c) => (isInputCond(c) ? inputs.some((d) => d.id === c.input) : above.some((p) => p.id === (isFactCond(c) ? c.of : c.stage)))).map((c) => {
      if (isInputCond(c)) {
        const def = inputs.find((d) => d.id === c.input);
        return def.choices?.length ? { ...c, is: (c.is || []).map((x) => def.choices.find((ch) => ch.toLowerCase() === String(x).toLowerCase())).filter(Boolean) } : c;
      }
      if (isFactCond(c) || c.otherwise) return c;
      const decider = above.find((p) => p.id === c.stage);
      return decider.choices?.length ? { ...c, is: [...new Set((c.is || []).filter((x) => decider.choices.includes(x)))] } : c;
    });
    const when = joinWhen(kept, whenKind(st.when));
    if (when) st.when = when; else delete st.when;
  });
}

// Checks that block approval may only name stages that still exist.
function tidyGate(pipeline) {
  const g = pipeline.gateCheck;
  if (!g?.blockOn) return;
  g.blockOn = g.blockOn.filter((c) => !c.of || pipeline.stages.some((s) => s.id === c.of));
  if (!g.blockOn.length) delete g.blockOn;
  if (!g.assistantId && !g.blockOn) pipeline.gateCheck = null;
}

// "Sends work back" must point at a stage this one builds on, and at a choice it still offers. As with conditions, a
// stage whose choices were emptied keeps its loop, so saving asks for the choices back.
function tidyLoops(stages) {
  stages.forEach((st) => {
    if (!st.loops) return;
    const deps = new Map(stages.map((x) => [x.id, stageDeps(stages, x.id)]));
    if (!upstream(deps, st.id).has(st.loops.to) || (st.choices?.length && !st.choices.includes(st.loops.choice))) delete st.loops;
  });
}

// The stages `id` builds on, directly or through other stages, in workflow order.
function builtOn(stages, id) {
  const found = upstream(new Map(stages.map((x) => [x.id, stageDeps(stages, x.id)])), id);
  return stages.filter((x) => found.has(x.id));
}

// When a stage's choices were reworded (same number of lines), conditions that named the old wording follow it.
function renameChoices(stages, before) {
  for (const st of stages) {
    const old = before.find((b) => b.id === st.id)?.choices;
    if (!old || !st.choices || old.length !== st.choices.length) continue;
    const renamed = new Map(old.map((c, n) => [c, st.choices[n]]).filter(([a, b]) => a !== b && !st.choices.includes(a)));
    if (!renamed.size) continue;
    for (const other of stages) for (const c of whenParts(other.when)) if (!isFactCond(c) && c.stage === st.id && c.is) c.is = c.is.map((x) => renamed.get(x) || x);
    if (st.loops && renamed.has(st.loops.choice)) st.loops.choice = renamed.get(st.loops.choice);
  }
}

// "A or B" for the choices a stage runs on.
const choiceList = (list) => list.map((c) => `<b>${esc(c)}</b>`).join(' or ');

// A condition in a few words, for the flow diagram: "if Major", "if uncovered IDs > 0", "if all of 2".
function whenShort(when) {
  const parts = whenParts(when);
  if (parts.length > 1) return `if ${whenKind(when) === 'any' ? 'any' : 'all'} of ${parts.length}`;
  const c = parts[0];
  if (!c) return '';
  if (isInputCond(c)) return `if ${c.input} is ${(c.is || []).join(' / ')}`;
  if (isFactCond(c)) return `if ${FACT_SHORT[c.fact] || c.fact} ${c.op} ${c.value}`;
  return c.otherwise ? 'if anything else' : c.is?.length ? `if ${c.is.join(' / ')}` : '';
}

// A condition in plain words (HTML), naming stages with `nameOf` and run settings with `labelOf`.
function whenHTML(when, nameOf, labelOf = (id) => id) {
  return whenParts(when).map((c) => (isInputCond(c) ? `the run setting <b>${esc(labelOf(c.input))}</b> is ${choiceList(c.is || [])}` : isFactCond(c) ?`${esc(nameOf(c.of))} has ${esc(OPS[c.op] || c.op)} ${esc(c.value)} ${esc(FACTS[c.fact] || c.fact)}`
    : c.otherwise ? `${esc(nameOf(c.stage))} decides anything other than the choices other stages run on` : `${esc(nameOf(c.stage))} decides ${choiceList(c.is || [])}`)).join(whenKind(when) === 'any' ? ', or ' : ', and ');
}

// A left-to-right flow diagram: each stage sits one column after the latest stage it starts after,
// so stages that can run at the same time share a column.
function flowHTML(defs, { run = null, selected = '' } = {}) {
  if (!defs.length) return '';
  const W = 168, H = 52, GX = 44, GY = 14, PAD = 8;
  const col = {}, rows = [];
  for (const d of defs) {
    const c = Math.max(-1, ...stageDeps(defs, d.id).map((x) => col[x] ?? -1)) + 1;
    col[d.id] = c; (rows[c] ||= []).push(d.id);
  }
  const tallest = Math.max(...rows.map((r) => r.length));
  let height = tallest * H + (tallest - 1) * GY + PAD * 2;
  const pos = {};
  rows.forEach((ids, c) => ids.forEach((id, r) => {
    const top = (height - (ids.length * H + (ids.length - 1) * GY)) / 2;
    pos[id] = { x: PAD + c * (W + GX), y: top + r * (H + GY) };
  }));
  const width = PAD * 2 + rows.length * W + (rows.length - 1) * GX;
  // A link that skips columns would cut through the cards in between, so it runs in its own lane above or below them
  // (whichever side is nearer its ends). Lanes stack outwards so several long links don't overlap.
  const LANE = 10, used = { above: 0, below: 0 };
  const links = defs.flatMap((d) => stageDeps(defs, d.id).map((from) => {
    const span = col[d.id] - col[from];
    if (span < 2) return { from, to: d.id };
    const between = rows.slice(col[from] + 1, col[d.id]).flat().map((id) => pos[id].y);
    const top = Math.min(...between), bottom = Math.max(...between) + H;
    const mid = (pos[from].y + pos[d.id].y + H) / 2;
    const side = mid - top <= bottom - mid ? 'above' : 'below';
    const lane = side === 'above' ? top - GY / 2 - LANE * used.above++ : bottom + GY / 2 + LANE * used.below++;
    return { from, to: d.id, lane };
  }));
  // Grow the drawing to fit lanes that fall outside the cards.
  const lanes = links.filter((l) => l.lane !== undefined).map((l) => l.lane);
  const shift = Math.max(0, PAD - Math.min(PAD, ...lanes));
  if (shift) { for (const id in pos) pos[id].y += shift; links.forEach((l) => { if (l.lane !== undefined) l.lane += shift; }); }
  height = Math.max(height + shift, ...lanes.map((y) => y + shift + PAD));
  // A review loop curves from the reviewer back over the cards to the stage it sends work back to.
  const loops = defs.filter((d) => d.loops && pos[d.loops.to]);
  const loopTop = Math.min(...Object.values(pos).map((p) => p.y));
  const loopShift = loops.length ? Math.max(0, 34 + 10 * loops.length - loopTop) : 0;
  if (loopShift) { for (const id in pos) pos[id].y += loopShift; links.forEach((l) => { if (l.lane !== undefined) l.lane += loopShift; }); height += loopShift; }
  const loopEdges = loops.map((d, n) => {
    const a = pos[d.id], b = pos[d.loops.to], x1 = a.x + W / 2, x2 = b.x + W / 2, lane = Math.min(a.y, b.y) - 30 - 8 * n;
    const names = `${d.name} → ${defs.find((x) => x.id === d.loops.to)?.name || d.loops.to}`;
    return `<g class="flow-loop"><path d="M${x1} ${a.y} C${x1} ${lane} ${x2} ${lane} ${x2} ${b.y - 4}" marker-end="url(#flowArrow)"><title>${esc(names)}: on "${esc(d.loops.choice)}", sends work back (up to ${d.loops.max} rounds)</title></path></g>`;
  }).join('');
  const edges = links.map(({ from, to, lane }) => {
    const d = defs.find((x) => x.id === to);
    const a = pos[from], b = pos[to], x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mx = (x1 + x2) / 2;
    const q = GX / 2;
    const path = lane === undefined ? `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2 - 4} ${y2}`
      : `M${x1} ${y1} C${x1 + q / 2} ${y1} ${x1 + q / 2} ${lane} ${x1 + q} ${lane} L${x2 - q} ${lane} C${x2 - q / 2} ${lane} ${x2 - q / 2} ${y2} ${x2 - 4} ${y2}`;
    const names = `${defs.find((x) => x.id === from)?.name || from} → ${d.name}`;
    // A link that exists only because of "Runs only when" can't be removed by clicking it.
    const reads = whenStages(d.when).includes(from);
    const fixed = reads && !ownDeps(defs, d.id).includes(from);
    return `<g class="flow-edge${reads ? ' cond' : ''}"><path d="${path}" marker-end="url(#flowArrow)"/>${run ? '' : fixed ? `<path class="flow-edge-hit" d="${path}"><title>${esc(names)}: runs only when this stage's result allows it. Change "Runs only when" to remove it.</title></path>` : `<path class="flow-edge-hit" d="${path}" data-link-from="${esc(from)}" data-link-to="${esc(d.id)}"><title>${esc(names)}: click to remove this link</title></path>`}</g>`;
  }).join('');
  const nodes = defs.map((d, i) => {
    const s = run?.stages.find((x) => x.id === d.id);
    const { x, y } = pos[d.id];
    const status = s?.status || '';
    const label = d.name.length > 22 ? `${d.name.slice(0, 21)}…` : d.name;
    const cond = whenShort(d.when);
    const person = kindOf(d) === 'person';
    const flow = kindOf(d) === 'workflow';
    const kid = flow && run?.childRuns?.[d.id];
    const sub = status ? (status === 'skipped' && s.skippedBy === 'condition' ? 'not needed' : s.decision && status === 'approved' ? `approved · ${s.decision}` : person && ['pending', 'rework'].includes(status) ? `${status} · a person` : kid && status === 'running' ? `running · ${kid.approved + kid.skipped}/${kid.total}` : status) : cond || (d.optional ? 'optional' : person ? 'done by a person' : flow ? 'another workflow' : (d.output || ''));
    return `<g class="flow-node${status ? ` st-${esc(status)}` : ''}${d.id === selected ? ' selected' : ''}${d.optional || d.when ? ' optional' : ''}" data-flow-id="${esc(d.id)}" ${run ? `data-stage="${esc(d.id)}" tabindex="0" role="button"` : ''} transform="translate(${x} ${y})">
      <title>${esc(d.name)}${d.optional ? ' (optional)' : ''}${cond ? ` (${esc(cond)})` : ''}${status ? ` · ${esc(status)}` : ''}</title>
      ${run ? '' : `<line class="flow-mark flow-mark-before" x1="${-GX / 2}" y1="-6" x2="${-GX / 2}" y2="${H + 6}"/><line class="flow-mark flow-mark-after" x1="${W + GX / 2}" y1="-6" x2="${W + GX / 2}" y2="${H + 6}"/>`}
      <rect width="${W}" height="${H}" rx="10"/><text x="12" y="21" class="flow-name">${i + 1}. ${esc(label)}</text>
      <text x="12" y="39" class="flow-sub">${esc(sub.length > 26 ? `${sub.slice(0, 25)}…` : sub)}</text>
      ${run ? '' : `<circle class="flow-handle" cx="${W}" cy="${H / 2}" r="6"><title>Drag to another stage to make it start after this one</title></circle>`}</g>`;
  }).join('');
  return `<div class="flow-diagram"><svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Workflow diagram">
    <defs><marker id="flowArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z"/></marker></defs>
    <g class="flow-edges">${edges}${loopEdges}</g>${nodes}<path class="flow-temp" d=""/></svg></div>`;
}

// Drag-and-drop in the editor's diagram. `where` is 'before' or 'after' the target (in sequence) or 'with' it (side by
// side). The moved stage is first taken out of the flow (stages that followed it inherit what it started after), then
// placed, and the list is re-ordered so every stage still comes after the stages it starts after.
function moveStage(stages, moved, target, where) {
  if (moved === target) return stages;
  const deps = new Map(stages.map((st) => [st.id, stageDeps(stages, st.id)]));
  const uniq = (a) => [...new Set(a)];
  const own = deps.get(moved);
  for (const [id, d] of deps) if (id !== moved && d.includes(moved)) deps.set(id, uniq([...d.filter((v) => v !== moved), ...own]));
  const others = [...deps.keys()].filter((id) => id !== moved && id !== target);
  if (where === 'with') {
    deps.set(moved, [...deps.get(target)]);
    for (const id of others) if (deps.get(id).includes(target)) deps.set(id, uniq([...deps.get(id), moved]));
  } else if (where === 'after') {
    deps.set(moved, [target]);
    for (const id of others) if (deps.get(id).includes(target)) deps.set(id, uniq(deps.get(id).map((v) => v === target ? moved : v)));
  } else {
    deps.set(moved, [...deps.get(target)]);
    deps.set(target, [moved]);
  }
  const rank = new Map(stages.map((st, i) => [st.id, i]));
  rank.set(moved, rank.get(target) + (where === 'before' ? -0.5 : 0.5));
  return orderStages(stages, deps, rank);
}

// Every stage `id` starts after, directly or through other stages.
function upstream(deps, id, seen = new Set()) {
  for (const v of deps.get(id) || []) if (!seen.has(v)) { seen.add(v); upstream(deps, v, seen); }
  return seen;
}

// Make `to` also start after `from`. Returns null when that would make a loop.
function linkStages(stages, from, to) {
  const deps = new Map(stages.map((st) => [st.id, stageDeps(stages, st.id)]));
  if (from === to || upstream(deps, from).has(to)) return null;
  if (deps.get(to).includes(from)) return stages;
  deps.set(to, [...deps.get(to), from]);
  return orderStages(stages, deps, new Map(stages.map((st, i) => [st.id, i])), false);
}

// Remove one link; a stage left with none starts from the source files.
function unlinkStages(stages, from, to) {
  const deps = new Map(stages.map((st) => [st.id, stageDeps(stages, st.id)]));
  deps.set(to, deps.get(to).filter((v) => v !== from));
  return orderStages(stages, deps, new Map(stages.map((st, i) => [st.id, i])), false);
}

// Turn a dependency map back into a stage list: optionally drop links already implied by another one (d after a and c,
// where c is already after a, becomes d after c), order stages so each follows what it starts after (keeping `rank`
// order where free), and store `after` only where it differs from "the stage above".
function orderStages(stages, deps, rank, reduce = true) {
  if (reduce) for (const [id, d] of [...deps]) deps.set(id, d.filter((v) => !d.some((w) => w !== v && upstream(deps, w).has(v))));
  const order = [], left = new Set(deps.keys());
  while (left.size) {
    const next = [...left].filter((id) => deps.get(id).every((d) => !left.has(d))).sort((a, b) => rank.get(a) - rank.get(b))[0];
    if (!next) return stages; // a loop: keep the workflow unchanged rather than break it
    order.push(next); left.delete(next);
  }
  return order.map((id, i) => {
    const st = { ...stages.find((x) => x.id === id) }, fallback = i ? [order[i - 1]] : [];
    // `deps` came from stageDeps, which adds the stage whose decision this one runs on: keep that out of `after`.
    const d = deps.get(id).filter((v) => !whenStages(st.when).includes(v) || ownDeps(stages, id).includes(v));
    if (d.length === fallback.length && d.every((x) => fallback.includes(x))) delete st.after; else st.after = d;
    return st;
  });
}

// What a stage's output must have, in plain words (mirrors describeRequires in lib/server/output-checks.js).
function describeRequires(r) {
  if (!r) return '';
  return [r.headings?.length && `${r.headings.length === 1 ? 'the heading' : 'headings'} ${r.headings.map((h) => `"${h}"`).join(', ')}`,
    r.ids && `IDs matching ${r.ids}`, r.minWords && `at least ${r.minWords} words`].filter(Boolean).join('; ');
}

// Ready choices for an ID pattern (intent 77), so nobody has to write a regular expression for the usual cases. The
// usual IDs are lib/server/stage-facts.js's DEFAULT_ID_PATTERN.
const USUAL_IDS = '\\b(BR|RR|REQ|FD|TD|US)-\\d+\\b', REQ_IDS = '\\bREQ-\\d+\\b';
const ID_CHOICES = { usual: 'BR-1, REQ-12, FD-3 … (the usual IDs)', req: 'Only requirement IDs (REQ-…)', other: 'Something else' };

// An ID pattern as a list of ready choices plus a pattern box shown only for "Something else". `none` adds a "no IDs"
// choice (a stage's "Output must have"); without it an empty pattern means the usual IDs (the workflow's ID pattern).
// A saved pattern that is not exactly one of the ready ones opens as "Something else", so it is saved back unchanged.
function idPatternHTML(value, { choiceAttr, boxAttr, label, none = '' }) {
  const v = value || '';
  const pick = !v ? (none ? 'none' : 'usual') : v === REQ_IDS ? 'req' : none && v === USUAL_IDS ? 'usual' : 'other';
  const options = { ...(none ? { none } : {}), ...ID_CHOICES };
  return `<label>${label}<select class="select" ${choiceAttr}>${Object.entries(options).map(([k, text]) => `<option value="${k}" ${pick === k ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>
    <input class="input pipeline-id-box" ${boxAttr} maxlength="200" aria-label="ID pattern, written as a regular expression" value="${esc(pick === 'other' ? v : '')}" placeholder="FD-\\d+" ${pick === 'other' ? '' : 'hidden'}>`;
}

// Read an ID pattern back from its choice and box.
function readIdPattern(el, choiceSel, boxSel, none) {
  const pick = $(choiceSel, el)?.value;
  if (pick === 'other') return ($(boxSel, el)?.value || '').trim();
  return pick === 'req' ? REQ_IDS : pick === 'usual' && none ? USUAL_IDS : '';
}

// "Output must have" on a stage: headings, IDs and a length Lumen checks in the output before it can be approved.
function requiresEditorHTML(s) {
  const r = s.requires || {};
  return `<fieldset class="pipeline-after pipeline-requires"><legend>Output must have</legend>
    <label>Headings <span class="muted">(one per line, up to 20)</span><textarea class="input" data-req-headings rows="2" placeholder="Scope&#10;Open questions">${esc((r.headings || []).join('\n'))}</textarea></label>
    <div class="pipeline-id-pick">${idPatternHTML(r.ids, { choiceAttr: 'data-req-ids-choice', boxAttr: 'data-req-ids', label: 'IDs', none: 'No IDs needed' })}</div>
    <label>Minimum words <span class="muted">(optional)</span><input class="input" type="number" min="0" max="100000" step="1" data-req-words value="${esc(r.minWords || '')}" placeholder="0"></label>
    <p class="pipeline-help">Lumen checks the output when it is ready for review, and tells the agent about the headings. While something is missing, approving needs a reason, which is recorded with your name.</p></fieldset>`;
}

// Read "Output must have" back: only the parts that are filled in, or nothing.
function readRequires(el) {
  const headings = ($('[data-req-headings]', el)?.value || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const ids = readIdPattern(el, '[data-req-ids-choice]', '[data-req-ids]', true);
  const raw = ($('[data-req-words]', el)?.value || '').trim(), words = Number(raw);
  const minWords = raw === '' ? 0 : Number.isFinite(words) ? Math.max(0, Math.round(words)) : 0;
  const r = { ...(headings.length ? { headings } : {}), ...(ids ? { ids } : {}), ...(minWords ? { minWords } : {}) };
  return Object.keys(r).length ? r : null;
}

// Who does a stage (mirrors lib/server/stage-kinds.js): an agent (no `kind`), a person, or another workflow.
const kindOf = (def) => (def?.kind === 'person' || def?.kind === 'workflow' ? def.kind : 'agent');

// One-line summary shown in a collapsed stage header.
function stageSummary(s) {
  const agent = kindOf(s) === 'agent' && S.assistants.find((a) => a.id === agentIdNow(s.assistantId));
  const other = kindOf(s) === 'workflow' && S.pipelines.find((p) => p.id === s.pipelineId);
  return [s.name, kindOf(s) === 'person' ? 'done by a person' : kindOf(s) === 'workflow' ? `runs ${other ? `"${other.name}"` : 'another workflow'}` : agent && `${agent.emoji || ''} ${agent.name}`.trim(), s.output, s.optional && 'optional', s.gate === false && 'approved automatically under autopilot', s.choices?.length && 'makes a decision', s.when && `runs only ${whenShort(s.when) || 'on a decision'}`, s.loops && 'sends work back', s.requires && 'checks its output'].filter(Boolean).join(' · ');
}

// The fact, comparison and number of a fact condition (in "Runs only when" and in the checks that block approval).
const factControlsHTML = (c) => `<select class="select" data-cond-fact aria-label="What Lumen counts">${Object.entries(FACTS).map(([k, label]) => `<option value="${k}" ${c.fact === k ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
  <select class="select" data-cond-op aria-label="Comparison">${Object.entries(OPS).map(([k, label]) => `<option value="${esc(k)}" ${c.op === k ? 'selected' : ''}>${label}</option>`).join('')}</select>
  <input class="input" type="number" min="0" step="1" data-cond-value aria-label="Number" value="${esc(c.value ?? 0)}">`;

// One "Runs only when" condition: a stage's decision (its choices, or anything else), a count in a stage's output, or a
// run setting's value.
function condRowHTML(c, above, deciders, inputs = []) {
  const fact = isFactCond(c), setting = isInputCond(c), source = setting ? `i:${c.input}` : fact ? `f:${c.of}` : `d:${c.stage}`;
  const decider = !fact && !setting && above.find((p) => p.id === c.stage);
  const input = setting && inputs.find((d) => d.id === c.input);
  const options = `${inputs.length ? `<optgroup label="Run settings">${inputs.map((d) => `<option value="i:${esc(d.id)}" ${source === `i:${d.id}` ? 'selected' : ''}>Run setting "${esc(d.label)}" is…</option>`).join('')}</optgroup>` : ''}
    ${deciders.length ? `<optgroup label="Decisions">${deciders.map((p) => `<option value="d:${esc(p.id)}" ${source === `d:${p.id}` ? 'selected' : ''}>${esc(p.name)} decides…</option>`).join('')}</optgroup>` : ''}
    ${above.length ? `<optgroup label="Counts in an output">${above.map((p) => `<option value="f:${esc(p.id)}" ${source === `f:${p.id}` ? 'selected' : ''}>${esc(p.name)}'s output has…</option>`).join('')}</optgroup>` : ''}`;
  const detail = setting ? (input?.choices?.length
    ? input.choices.map((x) => `<label class="pipeline-check"><input type="checkbox" data-cond-in="${esc(x)}" ${(c.is || []).some((v) => String(v).toLowerCase() === x.toLowerCase()) ? 'checked' : ''}> ${esc(x)}</label>`).join('')
    : `<input class="input pipeline-cond-values" data-cond-values aria-label="Values, separated by commas" placeholder="Values, separated by commas" maxlength="2000" value="${esc((c.is || []).join(', '))}">`)
    : fact ? factControlsHTML(c)
    : decider?.choices?.length ? `${decider.choices.map((x) => `<label class="pipeline-check"><input type="checkbox" data-cond-is="${esc(x)}" ${c.is?.includes(x) ? 'checked' : ''} ${c.otherwise ? 'disabled' : ''}> ${esc(x)}</label>`).join('')}<label class="pipeline-check" title="Runs when the decision is none of the choices that other stages run on"><input type="checkbox" data-cond-otherwise ${c.otherwise ? 'checked' : ''}> Anything else</label>`
    : `<span class="muted">${esc(decider?.name || 'That stage')} has no decision choices now. Add them back, or remove this condition.</span>`;
  return `<div class="pipeline-cond" data-cond-row data-cond-was="${esc(JSON.stringify(c))}"><select class="select" data-cond-source aria-label="Condition">${options}</select>${detail}<button class="btn ghost sm" type="button" data-remove-cond title="Remove this condition">${icon('trash')}</button></div>`;
}

// The "Runs only when" box for stage `i`: always runs, or one or more conditions that must all (or any) hold. The first
// stage has it only when the workflow has run settings.
function whenEditorHTML(stages, i, inputs = []) {
  const s = stages[i], above = stages.slice(0, i);
  if (!above.length && !inputs.length) return '';
  const parts = whenParts(s.when);
  const deciders = above.filter((p) => p.choices?.length || parts.some((c) => !isFactCond(c) && !isInputCond(c) && c.stage === p.id));
  return `<fieldset class="pipeline-after pipeline-when"><legend>Runs only when</legend>
    ${parts.length > 1 ? `<label class="pipeline-check">Runs when <select class="select" data-when-combine aria-label="How the conditions combine"><option value="all" ${whenKind(s.when) !== 'any' ? 'selected' : ''}>all of these hold</option><option value="any" ${whenKind(s.when) === 'any' ? 'selected' : ''}>any of these holds</option></select></label>` : ''}
    ${parts.map((c) => condRowHTML(c, above, deciders, inputs)).join('') || '<span class="muted">Always runs.</span>'}
    ${parts.length < COND_MAX ? `<button class="btn ghost sm" type="button" data-add-cond>${icon('plus')}${parts.length ? 'Add another condition' : 'Add a condition'}</button>` : ''}</fieldset>`;
}

// Read one condition row back. A decision row shows no boxes while its stage has no choices: keep what was ticked.
function readCondRow(row) {
  const [kind, id] = (($('[data-cond-source]', row) || {}).value || '').split(/:(.*)/s);
  if (!id) return null;
  const was = JSON.parse(row.dataset.condWas || 'null');
  if (kind === 'i') {
    // Switching to a run setting from another condition (or another setting) starts with no values.
    if (!(isInputCond(was) && was.input === id)) return { input: id, is: [] };
    const boxes = $$('[data-cond-in]', row), text = $('[data-cond-values]', row);
    const is = boxes.length ? boxes.filter((x) => x.checked).map((x) => x.dataset.condIn)
      : text ? [...new Set(text.value.split(',').map((x) => x.trim()).filter(Boolean))] : [];
    return { input: id, is };
  }
  if (kind === 'f') {
    const n = Number($('[data-cond-value]', row)?.value);
    return { fact: $('[data-cond-fact]', row)?.value || 'uncoveredIds', of: id, op: $('[data-cond-op]', row)?.value || '>', value: Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0 };
  }
  if ($('[data-cond-otherwise]', row)?.checked) return { stage: id, otherwise: true };
  const boxes = $$('[data-cond-is]', row);
  if (!boxes.length && was && !isFactCond(was) && was.stage === id) return { ...was };
  return { stage: id, is: boxes.filter((x) => x.checked).map((x) => x.dataset.condIs) };
}

// One check that blocks approval: which stage's output (or every stage's) and the count it checks.
const blockRowHTML = (c, stages) => `<div class="pipeline-cond" data-block-row><select class="select" data-block-of aria-label="Which stage">
  <option value="">Any stage's output has…</option>${stages.map((p) => `<option value="${esc(p.id)}" ${c.of === p.id ? 'selected' : ''}>${esc(p.name)}'s output has…</option>`).join('')}</select>
  ${factControlsHTML(c)}<button class="btn ghost sm" type="button" data-remove-block title="Remove this check">${icon('trash')}</button></div>`;

function readBlockRow(row) {
  const n = Number($('[data-cond-value]', row).value);
  const of = $('[data-block-of]', row).value;
  return { fact: $('[data-cond-fact]', row).value, ...(of ? { of } : {}), op: $('[data-cond-op]', row).value, value: Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0 };
}

// A run setting's name as used in {{input.<name>}}, made from its label when none is typed: "Release name" → "release-name".
function inputIdFrom(label) {
  const id = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
  return !id ? '' : /^[a-z]/.test(id) ? id : `s-${id}`.slice(0, 32);
}

// "Run settings": what a run asks for when it starts (release, audience, region), filled into instructions as
// {{input.<name>}} and usable in "Runs only when".
function runSettingsHTML(pipeline) {
  const list = pipeline.inputs || [];
  return `<fieldset class="pipeline-after pipeline-inputs"><legend>Run settings</legend>
    ${list.map((d) => `<div class="pipeline-input-row" data-input-row data-input-was="${esc(d.id)}">
      <label>Label<input class="input" data-input-label maxlength="80" value="${esc(d.label || '')}" placeholder="Release name"></label>
      <label>Name in instructions<input class="input" data-input-id maxlength="32" value="${esc(d.id || '')}" placeholder="release"></label>
      <label class="pipeline-check"><input type="checkbox" data-input-required ${d.required ? 'checked' : ''}> Required</label>
      <button class="btn ghost sm" type="button" data-remove-input title="Remove this run setting">${icon('trash')}</button>
      <label class="pipeline-input-choices">Choices <span class="muted">(optional, one per line; leave empty for free text)</span><textarea class="input" data-input-choices rows="2" placeholder="EU&#10;UK">${esc((d.choices || []).join('\n'))}</textarea></label>
      <span class="muted pipeline-input-hint">Insert it with its chip above a stage's instructions (it is stored as <code>{{input.${esc(d.id || 'name')}}}</code>).</span>
    </div>`).join('') || '<span class="muted">None: runs ask only for a name and source files.</span>'}
    ${list.length < INPUTS_MAX ? `<button class="btn ghost sm" type="button" data-add-input>${icon('plus')}Add a run setting</button>` : ''}
    <p class="pipeline-help">Asked for when a run starts, such as a release name, an audience or a region. Each one gets a chip above every stage's instructions, and "Runs only when" can test it.</p>
  </fieldset>`;
}

// Read the run settings back; a setting with no name takes one made from its label.
function readInputs(wrap) {
  return $$('[data-input-row]', wrap).map((row) => {
    const label = $('[data-input-label]', row).value.trim();
    const id = $('[data-input-id]', row).value.trim() || inputIdFrom(label);
    const choices = $('[data-input-choices]', row).value.split('\n').map((x) => x.trim()).filter(Boolean);
    return { id, label: label || id, ...($('[data-input-required]', row).checked ? { required: true } : {}), ...(choices.length ? { choices } : {}), was: row.dataset.inputWas || '' };
  }).filter((d) => d.id || d.label);
}

// What is set under a stage's "More options", counted for its label ("More options · 2 in use"), so a setting that is
// in use is never hidden without a sign. The output filename always has a value, so it is not counted.
const moreInUse = (s) => [s.wordTemplate, Array.isArray(s.after), s.when, s.optional, s.requires, s.choices?.length, s.loops].filter(Boolean).length;
const moreLabel = (s) => { const n = moreInUse(s); return `More options${n ? ` · ${n} in use` : ''}`; };

// The short line under a stage's name when it has a condition, sends work back or checks its output.
function stageNote(s, stages) {
  const nameOf = (id) => stages.find((x) => x.id === id)?.name || 'an earlier stage';
  return [s.when && `Runs only ${whenShort(s.when) || 'on a decision'}`, s.loops && `Sends work back to ${nameOf(s.loops.to)}`, s.requires && `Checks its output: ${describeRequires(s.requires)}`].filter(Boolean).join(' · ');
}

// Chips above a stage's instructions: each inserts a placeholder at the cursor, so nobody types {{…}} by hand.
const chipsHTML = (i, inputs = []) => [['{{sources}}', 'Source files'], ...(i ? [['{{prev}}', "Earlier stages' outputs"]] : []), ...inputs.map((d) => [`{{input.${d.id}}}`, d.label || d.id])]
  .map(([tok, label]) => `<button class="chip" type="button" data-insert="${esc(tok)}" title="Insert where the cursor is">+ ${esc(label)}</button>`).join('');

// A new stage's output filename follows its name ("Security review" as stage 3 → "03-security-review.md") until the
// filename is edited.
const outputFor = (i, name) => `${String(i + 1).padStart(2, '0')}-${String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'stage'}.md`;
// A new stage's instructions start with what it works from: the source files for the first stage, the outputs of the
// stages it starts after for the others.
const newPrompt = (i) => `From ${i ? '{{prev}}' : '{{sources}}'}: `;

// The one-line summary of "Checks and run settings".
function checksSummary(p) {
  const n = p.inputs?.length || 0, b = p.gateCheck?.blockOn?.length || 0;
  return [n && `${n} run ${n === 1 ? 'setting' : 'settings'}`, p.gateCheck?.assistantId && 'traceability check', b && `${b} ${b === 1 ? 'check blocks' : 'checks block'} approval`, p.idPattern && 'own ID pattern'].filter(Boolean).join(' · ') || 'none set';
}

// The workflow editor (intent 77): each stage shows its basics, and everything else is under its "More options"; the
// workflow's run settings and checks are under "Checks and run settings". Closed <details> stay in the page, so the form
// is read back whole whether or not they are open. `view` holds what the dialog remembers between redraws: whether this
// is a new workflow (the "Describe your process" box), the text in that box, and which sections are open.
function pipelineEditorHTML(pipeline, collapsed = new Set(), view = {}) {
  const more = view.more || new Set();
  return `<div class="pipeline-editor">
    ${view.isNew ? `<div class="magic-box pipeline-draft"><label for="pipelineDescribe">${icon('spark')}Describe your process</label>
      <div class="magic-row"><textarea class="input" id="pipelineDescribe" rows="2" maxlength="2000" placeholder="e.g. Turn a vendor's proposal into requirements, have security review them, then write user stories">${esc(view.describe || '')}</textarea><button class="btn grad" type="button" data-draft-pipeline>${icon('spark')}Draft it</button></div>
      <p class="pipeline-help">Lumen suggests the stages and fills in the form below. Nothing is saved until you create the workflow.</p></div>` : ''}
    <div class="pipeline-editor-top"><label>Workflow name<input class="input" id="pipelineName" maxlength="80" value="${esc(pipeline.name)}"></label><label>Icon<input class="input" id="pipelineEmoji" maxlength="8" value="${esc(pipeline.emoji || '🔄')}"></label></div>
    <div class="section-label"><span>Flow</span></div>
    <p class="pipeline-help">Optional: drag a stage onto another one to put it before, after (the edges) or alongside it (the middle); drag from the dot on a stage's right edge to connect two stages; click a link to remove it. "Starts after" under a stage's More options does the same.</p>
    <div id="pipelineFlow">${flowHTML(pipeline.stages)}</div>
    <div class="section-label"><span>Stages, in order</span><div class="pipeline-stage-tools"><button class="btn ghost sm" type="button" data-collapse-all="${pipeline.stages.every((s) => collapsed.has(s.id)) ? '0' : '1'}">${pipeline.stages.every((s) => collapsed.has(s.id)) ? 'Expand all' : 'Collapse all'}</button><button class="btn soft sm" type="button" data-add-stage>${icon('plus')}Add stage</button></div></div>
    <div class="pipeline-stage-list">${pipeline.stages.map((s, i) => {
      const note = stageNote(s, pipeline.stages);
      return `<section class="pipeline-stage${collapsed.has(s.id) ? ' collapsed' : ''}" data-stage-index="${i}" data-stage-id="${esc(s.id)}">
      <div class="pipeline-stage-head"><button class="pipeline-stage-toggle" type="button" data-toggle-stage aria-expanded="${collapsed.has(s.id) ? 'false' : 'true'}" title="Show or hide this stage's settings"><span class="pipeline-chevron" aria-hidden="true">▾</span><b>Stage ${i + 1}</b><span class="pipeline-stage-summary">${esc(stageSummary(s))}</span></button><div><button class="btn ghost sm" type="button" data-move-stage="-1" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button><button class="btn ghost sm" type="button" data-move-stage="1" ${i === pipeline.stages.length - 1 ? 'disabled' : ''} title="Move down">↓</button><button class="btn ghost sm" type="button" data-remove-stage title="Remove stage">${icon('trash')}</button></div></div>
      <div class="pipeline-stage-body">
      <label>Stage name<input class="input" data-stage-field="name" maxlength="80" value="${esc(s.name)}"></label>
      <p class="pipeline-stage-note" data-stage-note ${note ? '' : 'hidden'}>${esc(note)}</p>
      <label>Done by<select class="select" data-stage-field="kind"><option value="agent" ${kindOf(s) === 'agent' ? 'selected' : ''}>An agent</option><option value="person" ${kindOf(s) === 'person' ? 'selected' : ''}>A person (they provide a file or mark it as done)</option><option value="workflow" ${kindOf(s) === 'workflow' ? 'selected' : ''}>Another workflow (it runs as a run of its own)</option></select></label>
      ${kindOf(s) === 'workflow' ? (() => {
        // Workflows nest one level: this one can't run itself, nor a workflow that runs another workflow.
        const usable = S.pipelines.filter((p) => p.id !== pipeline.id && !(p.stages || []).some((x) => kindOf(x) === 'workflow'));
        return `<label>Workflow<select class="select" data-stage-field="pipelineId">${s.pipelineId && usable.some((p) => p.id === s.pipelineId) ? '' : '<option value="">Choose a workflow</option>'}${usable.map((p) => `<option value="${esc(p.id)}" ${p.id === s.pipelineId ? 'selected' : ''}>${esc(p.emoji || '')} ${esc(p.name)}</option>`).join('')}</select></label>
      <p class="pipeline-help">That workflow runs as a run of its own, with this run's source files, the outputs of the stages this one starts after, and the run settings it shares by name. Its last approved output comes back here for you to review.</p>`;
      })() : ''}
      ${kindOf(s) === 'agent' ? `<label>Agent<select class="select" data-stage-field="assistantId">${agentOptionsHTML(s.assistantId, pinnedAgentIds())}</select></label>` : ''}
      ${kindOf(s) === 'person' ? '<p class="pipeline-help">There is no agent and no chat: the run page shows these instructions and waits for a person to choose a file in the project folder, or to mark the stage as done with a note.</p>' : ''}
      <div class="pipeline-field"><label for="stagePrompt-${esc(s.id)}">${kindOf(s) === 'person' ? 'Instructions for the person' : kindOf(s) === 'workflow' ? 'Notes <span class="muted">(optional: the other workflow has its own instructions)</span>' : 'Instructions'}</label>
        <div class="pipeline-chips" data-chips="${i}" role="group" aria-label="Insert into the instructions">${chipsHTML(i, pipeline.inputs || [])}</div>
        <textarea class="input" id="stagePrompt-${esc(s.id)}" data-stage-field="prompt" rows="3" maxlength="8000">${esc(s.prompt)}</textarea></div>
      <label class="pipeline-check" title="When a run is set to run automatically until a gate, a stage that doesn't need a person's approval is approved by Lumen once its output is ready, unless a check, a missing decision or unapproved inputs need a person."><input type="checkbox" data-stage-field="gate" ${s.gate === false ? '' : 'checked'}> Needs a person's approval <span class="muted">(untick to let autopilot approve it)</span></label>
      <details class="pipeline-more" data-more ${more.has(s.id) ? 'open' : ''}><summary data-more-label>${esc(moreLabel(s))}</summary>
      <div class="pipeline-more-body">
      <label>Output filename<input class="input" data-stage-field="output" maxlength="120" value="${esc(s.output)}" placeholder="01-deliverable.md"></label>
      <p class="pipeline-help">The Markdown file this stage saves in the run's folder.</p>
      <label>Word template path <span class="muted">(optional, relative to the project folder)</span><input class="input" data-stage-field="wordTemplate" maxlength="240" value="${esc(s.wordTemplate || '')}" placeholder="Templates/Design Template.dotx"></label>
      <p class="pipeline-help">Used by "Save as Word" once the stage is approved. Leave empty for Lumen's built-in Word styles.</p>
      ${i ? `<fieldset class="pipeline-after pipeline-starts"><legend>Starts after</legend>${pipeline.stages.slice(0, i).map((p) => whenStages(s.when).includes(p.id)
        ? `<label class="pipeline-check" title="Always starts after this stage because its condition reads this stage's result"><input type="checkbox" data-after="${esc(p.id)}" ${ownDeps(pipeline.stages, s.id).includes(p.id) ? 'data-own="1"' : ''} checked disabled> ${esc(p.name)} <span class="muted">(its condition)</span></label>`
        : `<label class="pipeline-check"><input type="checkbox" data-after="${esc(p.id)}" ${stageDeps(pipeline.stages, s.id).includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}<span class="muted" data-after-hint>${stageDeps(pipeline.stages, s.id).length ? '' : 'None: starts from the source files'}</span>
        <p class="pipeline-help">By default a stage starts after the one above it. Tick other stages to run stages side by side, or untick them all to work from the source files only.</p></fieldset>` : ''}
      ${whenEditorHTML(pipeline.stages, i, pipeline.inputs || [])}
      <label class="pipeline-check"><input type="checkbox" data-stage-field="optional" ${s.optional ? 'checked' : ''}> Optional stage (can be skipped)</label>
      <p class="pipeline-help">An optional stage can be skipped during a run. The stages after it then use what it would have used.</p>
      ${requiresEditorHTML(s)}
      ${kindOf(s) === 'workflow' ? '' : `<label>Decision choices <span class="muted">(optional, one per line)</span><textarea class="input" data-stage-field="choices" rows="2" placeholder="Needs security review&#10;No security review">${esc((s.choices || []).join('\n'))}</textarea></label>
      <p class="pipeline-help">Lets the agent choose the route: it ends by picking one, you confirm or change it when you approve, and later stages can run only on certain choices (or on anything else).</p>`}
      ${(() => {
        // Work can't be sent back to a stage that runs another workflow (send that stage back by hand).
        const back = builtOn(pipeline.stages, s.id).filter((p) => kindOf(p) !== 'workflow');
        if (kindOf(s) === 'workflow' || !back.length || !(s.choices?.length || s.loops)) return '';
        const loop = s.loops;
        return `<fieldset class="pipeline-after pipeline-loop"><legend>Sends work back</legend>${s.choices?.length ? `<select class="select" data-loop-choice aria-label="Decision that sends work back"><option value="">Doesn't send work back</option>${s.choices.map((c) => `<option value="${esc(c)}" ${loop?.choice === c ? 'selected' : ''}>When approved as "${esc(c)}"</option>`).join('')}</select>
          <select class="select" data-loop-to aria-label="Stage to send work back to">${back.map((p) => `<option value="${esc(p.id)}" ${loop?.to === p.id ? 'selected' : ''}>Back to ${esc(p.name)}</option>`).join('')}</select>
          <label class="pipeline-check">up to <input class="input" type="number" min="1" max="5" data-loop-max value="${esc(loop?.max || 3)}"> rounds</label>` : `<span class="muted">Add decision choices again, or this stage will not send work back.</span>`}
          <p class="pipeline-help">Approving with that choice sends the stage it builds on back for another round, with the reviewer's findings, up to the number of rounds you set.</p></fieldset>`;
      })()}
      </div></details>
      </div>
    </section>`;
    }).join('')}</div>
    <details class="pipeline-checks" data-checks ${view.checks ? 'open' : ''}><summary>Checks and run settings <span class="muted" data-checks-summary>· ${esc(checksSummary(pipeline))}</span></summary>
    <div class="pipeline-checks-body">
    ${runSettingsHTML(pipeline)}
    <section class="pipeline-gate">
      <label class="pipeline-check"><input type="checkbox" id="pipelineGateEnabled" ${pipeline.gateCheck?.assistantId ? 'checked' : ''}> Include a traceability check at review</label>
      <p class="pipeline-help">An agent checks each stage's output against the approved output before it, and reports gaps for the reviewer. It is advice only.</p>
      <div id="pipelineGateFields" ${pipeline.gateCheck?.assistantId ? '' : 'hidden'}>
        <label>Check agent<select class="select" id="pipelineGateAgent">${agentOptionsHTML(pipeline.gateCheck?.assistantId, pinnedAgentIds())}</select></label>
        <label>Check instructions<textarea class="input" id="pipelineGatePrompt" rows="3" maxlength="8000">${esc(pipeline.gateCheck?.prompt || 'Check the previous approved output against the current stage. Report gaps and findings only; do not change any files.')}</textarea></label>
      </div>
      <fieldset class="pipeline-after pipeline-block"><legend>Block approval while</legend>
        ${(pipeline.gateCheck?.blockOn || []).map((c) => blockRowHTML(c, pipeline.stages)).join('') || '<span class="muted">Nothing: counts never block approval.</span>'}
        ${(pipeline.gateCheck?.blockOn || []).length < 10 ? `<button class="btn ghost sm" type="button" data-add-block>${icon('plus')}Add a check</button>` : ''}
        <p class="pipeline-help">Lumen counts these in each stage's output when it is ready for review. While a check holds, approving needs a reason, which is recorded with your name. The traceability check above stays advisory.</p>
      </fieldset>
      <div class="pipeline-id-pick">${idPatternHTML(pipeline.idPattern, { choiceAttr: 'id="pipelineIdChoice"', boxAttr: 'id="pipelineIdPattern"', label: 'IDs Lumen counts' })}</div>
      <p class="pipeline-help">The IDs Lumen looks for when it counts IDs in this workflow's documents, for "Runs only when" and for the checks above.</p>
    </section>
    </div></details>
  </div>`;
}

function openPipelineEditor(existing = null, duplicate = false) {
  const firstAgent = S.assistants.find((a) => a.id === 'requirements-refiner') || S.assistants[0];
  const pipeline = existing ? JSON.parse(JSON.stringify(existing)) : {
    name: 'New workflow', emoji: '🔄', stages: [{ id: `stage-${Date.now().toString(36)}`, name: 'First stage', assistantId: firstAgent?.id || '', output: outputFor(0, 'First stage'), prompt: newPrompt(0) }],
    gateCheck: null,
  };
  if (duplicate) { delete pipeline.id; delete pipeline.defaultStagesSeen; pipeline.name = `${pipeline.name} (copy)`.slice(0, 80); }
  const isEdit = !!pipeline.id;
  // Existing workflows open with stages collapsed so the diagram and the list fit on screen; new ones open expanded.
  const collapsed = new Set(existing && pipeline.stages.length > 1 ? pipeline.stages.map((s) => s.id) : []);
  // What the dialog remembers between redraws (see pipelineEditorHTML), and the stages whose output filename still
  // follows their name: stages added in this dialog, until their filename is edited.
  const view = { isNew: !existing, describe: '', more: new Set(), checks: false };
  let autoOutput = new Set(existing ? [] : pipeline.stages.map((s) => s.id));
  const remember = (wrap) => {
    const details = $$('[data-more]', wrap);
    if (!details.length && !$('[data-checks]', wrap)) return;
    view.more = new Set(details.filter((d) => d.open).map((d) => d.closest('.pipeline-stage').dataset.stageId));
    view.checks = !!$('[data-checks]', wrap)?.open;
    view.describe = $('#pipelineDescribe', wrap)?.value ?? view.describe;
  };
  const readForm = (wrap) => {
    pipeline.name = $('#pipelineName', wrap).value.trim();
    pipeline.emoji = $('#pipelineEmoji', wrap).value.trim();
    const before = pipeline.stages;
    pipeline.stages = $$('.pipeline-stage', wrap).map((el, i) => ({
      id: el.dataset.stageId,
      // The deciding stage's box is ticked and locked; it counts here only if the stage starts after it anyway.
      ...(i ? { after: $$('[data-after]', el).filter((x) => x.disabled ? x.dataset.own : x.checked).map((x) => x.dataset.after) } : {}),
      name: $('[data-stage-field="name"]', el).value.trim(),
      // Who does it: an agent keeps no `kind` (as older workflows); other kinds keep no agent.
      // A stage switched back to an agent gets the agent it had, or the first one, until one is chosen.
      ...(($('[data-stage-field="kind"]', el)?.value || 'agent') === 'agent' ? { assistantId: $('[data-stage-field="assistantId"]', el)?.value || before.find((b) => b.id === el.dataset.stageId)?.assistantId || firstAgent?.id || '' } : { kind: $('[data-stage-field="kind"]', el).value }),
      ...($('[data-stage-field="kind"]', el)?.value === 'workflow' ? { pipelineId: $('[data-stage-field="pipelineId"]', el)?.value ?? before.find((b) => b.id === el.dataset.stageId)?.pipelineId ?? '' } : {}),
      output: $('[data-stage-field="output"]', el).value.trim(),
      prompt: $('[data-stage-field="prompt"]', el).value.trim(),
      wordTemplate: $('[data-stage-field="wordTemplate"]', el).value.trim(),
      ...($('[data-stage-field="optional"]', el).checked ? { optional: true } : {}),
      // Only "doesn't need a person" is saved; a stage without `gate` needs one.
      ...($('[data-stage-field="gate"]', el).checked ? {} : { gate: false }),
      ...((list) => list.length ? { choices: list } : {})(($('[data-stage-field="choices"]', el)?.value || '').split('\n').map((x) => x.trim()).filter(Boolean)),
      ...((when) => when ? { when } : {})(joinWhen($$('[data-cond-row]', el).map(readCondRow).filter(Boolean), $('[data-when-combine]', el)?.value)),
      ...((requires) => requires ? { requires } : {})(readRequires(el)),
      // No loop controls are shown while the stage has no choices: keep the loop it had.
      ...((choice, to, max, was) => choice ? { loops: { choice, to, max: Math.min(5, Math.max(1, Math.round(Number(max)) || (max === '' ? 3 : 1))) } } : !$('[data-loop-choice]', el) && was ? { loops: was } : {})(
        $('[data-loop-choice]', el)?.value, $('[data-loop-to]', el)?.value, $('[data-loop-max]', el)?.value, $('[data-stage-field="kind"]', el)?.value === 'workflow' ? null : before.find((b) => b.id === el.dataset.stageId)?.loops),
    }));
    renameChoices(pipeline.stages, before);
    // Run settings: conditions follow a setting whose name was changed.
    const inputs = readInputs(wrap);
    const renamed = new Map(inputs.filter((d) => d.was && d.was !== d.id).map((d) => [d.was, d.id]));
    for (const st of pipeline.stages) for (const c of whenParts(st.when)) if (isInputCond(c) && renamed.has(c.input)) c.input = renamed.get(c.input);
    pipeline.inputs = inputs.map(({ was, ...d }) => d);
    if (!pipeline.inputs.length) delete pipeline.inputs;
    tidyConditions(pipeline.stages, pipeline.inputs || []);
    tidyLoops(pipeline.stages);
    // Keep the default "after the stage above" implicit, so moving a stage keeps a sequential workflow sequential.
    pipeline.stages.forEach((st, i) => {
      if (!st.after) return;
      const fallback = i ? [pipeline.stages[i - 1].id] : [];
      const wasDefault = !Array.isArray(before.find((b) => b.id === st.id)?.after);
      if (wasDefault && st.after.length === fallback.length && st.after.every((x) => fallback.includes(x))) delete st.after;
    });
    // The traceability check by an agent and the checks that block approval are saved together as the gate.
    const blockOn = $$('[data-block-row]', wrap).map(readBlockRow);
    const check = $('#pipelineGateEnabled', wrap).checked;
    pipeline.gateCheck = check || blockOn.length ? {
      ...(check ? { assistantId: $('#pipelineGateAgent', wrap).value, prompt: $('#pipelineGatePrompt', wrap).value.trim() } : {}),
      ...(blockOn.length ? { blockOn } : {}),
    } : null;
    const idPattern = readIdPattern(wrap, '#pipelineIdChoice', '#pipelineIdPattern', false);
    if (idPattern) pipeline.idPattern = idPattern; else delete pipeline.idPattern;
  };
  let flowDragged = false;
  const bindFlowDrag = (wrap) => {
    const flow = $('#pipelineFlow', wrap);
    let drag = null;
    const clear = () => $$('.flow-node', flow).forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-with', 'drop-link', 'drop-bad'));
    const toSvg = (svg, x, y) => { const pt = svg.createSVGPoint(); pt.x = x; pt.y = y; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
    const end = () => {
      if (!drag) return;
      drag.ghost?.remove(); drag.node.classList.remove('dragging'); flow.classList.remove('is-dragging', 'is-linking'); clear();
      $('.flow-temp', flow)?.setAttribute('d', '');
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', end);
      drag = null;
    };
    flow.addEventListener('pointerdown', (e) => {
      const node = e.target.closest('.flow-node');
      if (!node || e.button !== 0) return;
      drag = { id: node.dataset.flowId, node, x: e.clientX, y: e.clientY, started: false, target: null, link: !!e.target.closest('.flow-handle') };
      if (drag.link) e.preventDefault();
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', end);
    });
    function move(e) {
      if (!drag) return;
      if (!drag.started) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
        drag.started = true;
        drag.ghost = document.createElement('div');
        drag.ghost.className = 'flow-ghost';
        document.body.append(drag.ghost);
        if (drag.link) flow.classList.add('is-linking'); else { drag.node.classList.add('dragging'); flow.classList.add('is-dragging'); }
      }
      const name = pipeline.stages.find((x) => x.id === drag.id)?.name || '';
      clear(); drag.target = null;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('#pipelineFlow .flow-node');
      let label = name;
      if (drag.link) {
        const svg = $('svg', flow), h = $('.flow-handle', drag.node).getBoundingClientRect();
        const a = toSvg(svg, h.left + h.width / 2, h.top + h.height / 2), b = toSvg(svg, e.clientX, e.clientY), mx = (a.x + b.x) / 2;
        $('.flow-temp', flow).setAttribute('d', `M${a.x} ${a.y} C${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`);
        label = `Connect ${name} to…`;
        if (over && over !== drag.node) {
          const tname = pipeline.stages.find((x) => x.id === over.dataset.flowId)?.name || '';
          const ok = !!linkStages(pipeline.stages, drag.id, over.dataset.flowId);
          over.classList.add(ok ? 'drop-link' : 'drop-bad');
          drag.target = ok ? { id: over.dataset.flowId, where: 'link' } : null;
          label = ok ? `${tname} starts after ${name}` : `Can't connect: ${tname} comes before ${name}`;
        }
      } else if (over && over !== drag.node) {
        const r = $('rect', over).getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
        const where = f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'with';
        over.classList.add(`drop-${where}`);
        drag.target = { id: over.dataset.flowId, where };
        const tname = pipeline.stages.find((x) => x.id === drag.target.id)?.name || '';
        label = `${name} → ${where === 'with' ? 'alongside' : where} ${tname}`;
      }
      drag.ghost.textContent = label;
      drag.ghost.style.left = `${e.clientX + 14}px`; drag.ghost.style.top = `${e.clientY + 14}px`;
    }
    function up() {
      if (!drag) return;
      const { started, target, id } = drag;
      end();
      if (!started) return;
      flowDragged = true; setTimeout(() => { flowDragged = false; }, 0);
      if (!target) return;
      readForm(wrap);
      pipeline.stages = target.where === 'link' ? linkStages(pipeline.stages, id, target.id) : moveStage(pipeline.stages, id, target.id, target.where);
      redraw(wrap);
    }
  };
  // "Draft it": the engine's suggestion replaces the name, the icon and the stages; nothing is saved yet.
  const draft = async (wrap, button) => {
    const box = $('#pipelineDescribe', wrap), text = box.value.trim();
    if (!text) { box.focus(); return; }
    button.disabled = true; button.innerHTML = '<span class="spinner"></span>Drafting…';
    try {
      const d = await api('/api/pipelines/draft', { method: 'POST', body: { description: text } });
      if (!wrap.isConnected) return;
      readForm(wrap);
      Object.assign(pipeline, { name: d.name, emoji: d.emoji, stages: d.stages });
      autoOutput = new Set(pipeline.stages.map((s) => s.id));
      collapsed.clear();
      $$('[data-more]', wrap).forEach((x) => { x.open = false; });
      redraw(wrap);
      toast('Drafted. Check each stage before you save.', 'spark');
    } catch (err) {
      toast(err.message, 'alert');
      button.disabled = false; button.innerHTML = `${icon('spark')}Draft it`;
    }
  };
  // Put a placeholder where the cursor is in that stage's instructions (at the end if they were never clicked into).
  const insertAtCursor = (ta, text) => {
    const used = ta.dataset.touched === '1';
    const at = used ? ta.selectionStart ?? ta.value.length : ta.value.length, end = used ? ta.selectionEnd ?? at : at;
    const put = !used && at && !/\s/.test(ta.value[at - 1]) ? ` ${text}` : text;
    ta.value = ta.value.slice(0, at) + put + ta.value.slice(end);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = at + put.length;
  };
  // The parts of a stage and of "Checks and run settings" that show what is in use, after a change.
  const refreshSigns = (wrap) => {
    for (const el of $$('.pipeline-stage', wrap)) {
      const st = pipeline.stages.find((x) => x.id === el.dataset.stageId);
      if (!st) continue;
      $('.pipeline-stage-summary', el).textContent = stageSummary(st);
      $('[data-more-label]', el).textContent = moreLabel(st);
      const note = stageNote(st, pipeline.stages), line = $('[data-stage-note]', el);
      line.textContent = note; line.hidden = !note;
    }
    $('[data-checks-summary]', wrap).textContent = `· ${checksSummary(pipeline)}`;
  };
  const redraw = (wrap) => {
    remember(wrap);
    tidyConditions(pipeline.stages, pipeline.inputs || []);
    tidyLoops(pipeline.stages);
    tidyGate(pipeline);
    pipeline.stages.forEach((st, i) => { if (autoOutput.has(st.id)) st.output = outputFor(i, st.name); });
    $('.modal-body', wrap).innerHTML = pipelineEditorHTML(pipeline, collapsed, view);
    bindFlowDrag(wrap);
    $('#pipelineGateEnabled', wrap).addEventListener('change', (e) => { $('#pipelineGateFields', wrap).hidden = !e.target.checked; });
    $('.pipeline-editor', wrap).addEventListener('click', (e) => {
      const chip = e.target.closest('[data-insert]');
      if (chip) return insertAtCursor($('[data-stage-field="prompt"]', chip.closest('.pipeline-stage')), chip.dataset.insert);
      const drafting = e.target.closest('[data-draft-pipeline]');
      if (drafting) return draft(wrap, drafting);
      const toggle = e.target.closest('[data-toggle-stage]');
      if (toggle) {
        const el = toggle.closest('.pipeline-stage'), open = el.classList.toggle('collapsed') === false;
        if (open) collapsed.delete(el.dataset.stageId); else collapsed.add(el.dataset.stageId);
        toggle.setAttribute('aria-expanded', String(open));
        const all = $('[data-collapse-all]', wrap), every = $$('.pipeline-stage', wrap).every((x) => x.classList.contains('collapsed'));
        all.dataset.collapseAll = every ? '0' : '1'; all.textContent = every ? 'Expand all' : 'Collapse all';
        return;
      }
      const hit = e.target.closest('#pipelineFlow [data-link-from]');
      if (hit) {
        readForm(wrap);
        pipeline.stages = unlinkStages(pipeline.stages, hit.dataset.linkFrom, hit.dataset.linkTo);
        return redraw(wrap);
      }
      const node = e.target.closest('#pipelineFlow .flow-node');
      if (node && flowDragged) return;
      if (node) {
        const el = $$('.pipeline-stage', wrap)[$$('#pipelineFlow .flow-node', wrap).indexOf(node)];
        if (el?.classList.contains('collapsed')) $('[data-toggle-stage]', el).click();
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const button = e.target.closest('[data-add-stage],[data-move-stage],[data-remove-stage],[data-collapse-all],[data-add-cond],[data-remove-cond],[data-add-block],[data-remove-block],[data-add-input],[data-remove-input]');
      if (!button) return;
      readForm(wrap);
      const stageEl = button.closest('.pipeline-stage'), st = stageEl && pipeline.stages.find((x) => x.id === stageEl.dataset.stageId);
      if ('addCond' in button.dataset || 'removeCond' in button.dataset) {
        const parts = [...whenParts(st.when)];
        if ('removeCond' in button.dataset) parts.splice($$('[data-cond-row]', stageEl).indexOf(button.closest('[data-cond-row]')), 1);
        else {
          // A new condition starts from the nearest deciding stage above, or else from counts in the stage just above
          // (the first stage, which has no stage above, from the first run setting).
          const above = pipeline.stages.slice(0, pipeline.stages.indexOf(st));
          const decider = [...above].reverse().find((p) => p.choices?.length);
          parts.push(decider ? { stage: decider.id, is: [] } : above.length ? { fact: 'uncoveredIds', of: above[above.length - 1].id, op: '>', value: 0 } : { input: pipeline.inputs[0].id, is: [] });
        }
        const when = joinWhen(parts, whenKind(st.when));
        if (when) st.when = when; else delete st.when;
      } else if ('addBlock' in button.dataset || 'removeBlock' in button.dataset) {
        const blockOn = [...(pipeline.gateCheck?.blockOn || [])];
        if ('removeBlock' in button.dataset) blockOn.splice($$('[data-block-row]', wrap).indexOf(button.closest('[data-block-row]')), 1);
        else blockOn.push({ fact: 'uncoveredIds', op: '>', value: 0 });
        const check = pipeline.gateCheck?.assistantId ? { assistantId: pipeline.gateCheck.assistantId, prompt: pipeline.gateCheck.prompt } : null;
        pipeline.gateCheck = check || blockOn.length ? { ...check, ...(blockOn.length ? { blockOn } : {}) } : null;
      } else if ('addInput' in button.dataset || 'removeInput' in button.dataset) {
        const list = [...(pipeline.inputs || [])];
        if ('removeInput' in button.dataset) list.splice($$('[data-input-row]', wrap).indexOf(button.closest('[data-input-row]')), 1);
        else {
          let n = list.length + 1;
          while (list.some((d) => d.id === `setting-${n}`)) n++;
          list.push({ id: `setting-${n}`, label: `Setting ${n}` });
        }
        if (list.length) pipeline.inputs = list; else delete pipeline.inputs;
      } else if (button.dataset.collapseAll) {
        if (button.dataset.collapseAll === '1') pipeline.stages.forEach((st) => collapsed.add(st.id)); else collapsed.clear();
      } else if ('addStage' in button.dataset) {
        const n = pipeline.stages.length + 1, id = `stage-${Date.now().toString(36)}`;
        pipeline.stages.push({ id, name: `Stage ${n}`, assistantId: firstAgent?.id || '', output: outputFor(n - 1, `Stage ${n}`), prompt: newPrompt(n - 1) });
        autoOutput.add(id);
      } else {
        const index = Number(button.closest('.pipeline-stage').dataset.stageIndex);
        if ('removeStage' in button.dataset) pipeline.stages.splice(index, 1);
        else {
          const next = index + Number(button.dataset.moveStage);
          if (next >= 0 && next < pipeline.stages.length) [pipeline.stages[index], pipeline.stages[next]] = [pipeline.stages[next], pipeline.stages[index]];
        }
      }
      // A stage can only start after stages above it.
      pipeline.stages.forEach((st, i) => { if (st.after) st.after = st.after.filter((x) => pipeline.stages.slice(0, i).some((p) => p.id === x)); });
      redraw(wrap);
    });
    $('.pipeline-editor', wrap).addEventListener('focusin', (e) => { if (e.target.matches('[data-stage-field="prompt"]')) e.target.dataset.touched = '1'; });
    // A new stage's output filename follows its name until the filename is edited.
    $('.pipeline-editor', wrap).addEventListener('input', (e) => {
      const stageEl = e.target.closest('.pipeline-stage');
      if (!stageEl) return;
      if (e.target.matches('[data-stage-field="output"]')) autoOutput.delete(stageEl.dataset.stageId);
      else if (e.target.matches('[data-stage-field="name"]') && autoOutput.has(stageEl.dataset.stageId)) $('[data-stage-field="output"]', stageEl).value = outputFor(Number(stageEl.dataset.stageIndex), e.target.value.trim());
    });
    // Refresh the diagram as dependencies and names change.
    $('.pipeline-editor', wrap).addEventListener('change', (e) => {
      // An ID pattern's box is shown only for "Something else".
      if (e.target.matches('[data-req-ids-choice],#pipelineIdChoice')) {
        const box = e.target.closest('.pipeline-id-pick').querySelector('.pipeline-id-box');
        box.hidden = e.target.value !== 'other';
        if (!box.hidden) box.focus();
      }
      if (!e.target.matches('[data-after],[data-stage-field],[data-cond-source],[data-cond-is],[data-cond-otherwise],[data-cond-fact],[data-cond-op],[data-cond-value],[data-cond-in],[data-cond-values],[data-when-combine],[data-loop-choice],[data-loop-to],[data-loop-max],[data-input-label],[data-input-id],[data-input-required],[data-input-choices],[data-req-headings],[data-req-ids],[data-req-ids-choice],[data-req-words],[data-block-of],#pipelineGateEnabled,#pipelineIdChoice,#pipelineIdPattern')) return;
      readForm(wrap);
      // Choices and conditions change which controls other stages show, so draw the whole editor again.
      if (e.target.matches('[data-cond-source],[data-cond-otherwise],[data-stage-field="choices"],[data-stage-field="kind"],[data-input-choices]')) return redraw(wrap);
      refreshSigns(wrap);
      // A run setting's label or name: show the placeholder its instructions use (the rest is drawn again on the next change).
      const inputRow = e.target.closest('[data-input-row]');
      if (inputRow) {
        const id = $('[data-input-id]', inputRow).value.trim() || inputIdFrom($('[data-input-label]', inputRow).value);
        $('.pipeline-input-hint code', inputRow).textContent = `{{input.${id || 'name'}}}`;
        // Each run setting has a chip above every stage's instructions.
        $$('[data-chips]', wrap).forEach((c) => { c.innerHTML = chipsHTML(Number(c.dataset.chips), pipeline.inputs || []); });
        return;
      }
      $('#pipelineFlow', wrap).innerHTML = flowHTML(pipeline.stages);
      const box = e.target.closest('.pipeline-starts');
      if (box) $('[data-after-hint]', box).textContent = $$('[data-after]', box).some((x) => x.checked) ? '' : 'None: starts from the source files';
    });
  };
  modal({ title: isEdit ? 'Customize workflow' : 'Create workflow', sub: view.isNew ? 'Describe your process and let Lumen draft the stages, or add them yourself.' : 'Configure the stages and review checks for your delivery process.', wide: true, className: 'modal-workflow',
    body: pipelineEditorHTML(pipeline, collapsed, view),
    actions: [{ label: 'Cancel' }, { label: isEdit ? 'Save workflow' : 'Create workflow', primary: true, run: async (wrap) => {
      readForm(wrap);
      const method = isEdit ? 'PUT' : 'POST';
      const url = isEdit ? `/api/pipelines/${encodeURIComponent(pipeline.id)}` : '/api/pipelines';
      const saved = await api(url, { method, body: pipeline });
      S.pipelines = await api('/api/pipelines');
      await renderRuns();
      toast(isEdit ? 'Workflow saved' : 'Workflow created');
      return saved;
    } }],
    onOpen: redraw,
  });
}

// The run setup's fields for a workflow's run settings: a list when it has choices, otherwise a line of text.
function runInputsHTML(pipeline) {
  const list = pipeline.inputs || [];
  if (!list.length) return '';
  return `<div class="section-label"><span>Run settings</span></div><div class="run-inputs">${list.map((d) => `<label>${esc(d.label)}${d.required ? ' <span class="muted">(required)</span>' : ''}${d.choices?.length
    ? `<select class="select" data-run-input="${esc(d.id)}"><option value="">${d.required ? 'Choose…' : 'Not set'}</option>${d.choices.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>`
    : `<input class="input" data-run-input="${esc(d.id)}" maxlength="200">`}</label>`).join('')}</div>
    <p class="pipeline-help">Stage instructions use these values, and some stages may run only for certain values.</p>`;
}

async function startNewRun(pipelineId) {
  try {
    const pipeline = S.pipelines.find((p) => p.id === pipelineId);
    if (!pipeline) throw new Error('The lifecycle pipeline is not available.');
    const list = await api(`/api/folder/files?workspace=${encodeURIComponent(S.settings.workspace)}&all=1`), { files } = list;
    modal({ title: `Start ${pipeline.name}`, sub: 'Choose a unique run name and the source documents in your project folder.', wide: true,
      body: `<label>Run name<input class="input" id="runName" maxlength="80"></label>${runInputsHTML(pipeline)}<div class="section-label"><span>Source files</span></div>${truncatedNote(list)}<div class="file-picker">${files.map((f, i) => `<label><input type="checkbox" name="run-source" value="${i}"> ${esc(f.rel)}</label>`).join('') || 'No files found.'}</div>
        <label class="pipeline-check run-autopilot-choice"><input type="checkbox" id="runAutopilot"> Run automatically until a gate</label>
        <p class="pipeline-help">Ready stages start by themselves, and stages that don't need a person's approval (${pipeline.stages.filter((s) => s.gate === false).length} of ${pipeline.stages.length} in this workflow) are approved automatically. The run waits for you at every other stage, and pauses if a stage needs attention.</p>`,
      actions: [{ label: 'Cancel' }, { label: 'Create run', primary: true, run: async (el) => {
        const name = $('#runName', el).value.trim();
        const sources = $$('input[name="run-source"]:checked', el).map((x) => files[+x.value].path);
        if (!name || !sources.length) { toast('Enter a name and choose source files', 'alert'); return false; }
        // Run settings: the server checks them again (required, choices, length).
        const inputs = Object.fromEntries($$('[data-run-input]', el).map((x) => [x.dataset.runInput, x.value.trim()]).filter(([, v]) => v));
        const empty = (pipeline.inputs || []).find((d) => d.required && !Object.hasOwn(inputs, d.id));
        if (empty) { toast(`Fill in "${empty.label}"`, 'alert'); return false; }
        const run = await api('/api/runs', { method: 'POST', body: { pipelineId: pipeline.id, name, sources, workspace: S.settings.workspace, autopilot: $('#runAutopilot', el).checked, ...(pipeline.inputs?.length ? { inputs } : {}) } });
        go(`run/${run.id}`);
      } }] });
  } catch (e) { toast(e.message, 'alert'); }
}

// "Lifecycle/Run/01-requirements.md:12" → { file, line }. A Word file's refs have no line.
const splitRef = (at) => { const m = /^(.*):(\d+)$/.exec(String(at)); return m ? { file: m[1], line: Number(m[2]) } : { file: String(at), line: 0 }; };
const refPlace = (at) => { const { file, line } = splitRef(at); return `${baseName(file)}${line ? `:${line}` : ''}`; };
// An ID or item that opens the file it was found in, with its file:line next to it. The app opens files in their own
// program, which can't jump to a line, so the line is shown rather than followed.
const fileLink = (label, file, line, place) => `<span class="fact-item"><button class="fact-ref" type="button" data-run-file="${esc(file)}" title="Open ${esc(baseName(file))}${line ? ` (see line ${line})` : ''}">${esc(label)}</button> <span class="muted">${esc(place)}</span></span>`;
const refLink = (label, at, more = []) => { const { file, line } = splitRef(at); return fileLink(label, file, line, [at, ...more].map(refPlace).join(', ')); };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const SHOWN = 30;
const listHTML = (items, render) => `${items.slice(0, SHOWN).map(render).join('')}${items.length > SHOWN ? `<span class="muted">and ${items.length - SHOWN} more</span>` : ''}`;

// The Facts box: what Lumen counted in this stage's output, each item linked to where it was found.
function factsHTML(stage, def) {
  const f = stage.facts;
  // Sent back, the output is about to change (and loses its stamp), so its counts are no longer shown.
  if (!['review', 'approved'].includes(stage.status)) return '';
  const again = stage.status === 'review' ? ' <button class="btn ghost sm" type="button" data-run-action="facts">Count again</button>' : '';
  if (stage.counting && !f) return '<div class="run-facts"><h3>Facts</h3><p class="muted">Counting…</p></div>';
  if (!f) return stage.factsUncounted ? `<div class="run-facts"><h3>Facts</h3><p class="run-error">Facts could not be counted in this output, so the conditions and checks that read them don't apply to it.${again}</p></div>` : '';
  const v = f.values || {}, r = f.refs || {};
  // The stage's output checks, made with the facts: what is missing (a heading written as plain text links to its line).
  const checks = def?.requires && Array.isArray(f.checks) ? (f.checks.length
    ? `<li class="run-checks-failed"><b>Output checks:</b> ${plural(f.checks.length, 'check fails', 'checks fail')}<ul class="fact-questions">${f.checks.map((c) => `<li>The output has ${c.at ? refLink(c.text, c.at) : esc(c.text)}</li>`).join('')}</ul></li>`
    : `<li><b>Output checks:</b> passed (${esc(describeRequires(def.requires))})</li>`) : '';
  const ids = (list) => listHTML(list || [], (x) => refLink(x.id, x.at[0], x.at.slice(1)));
  const rows = [
    ...(checks ? [checks] : []),
    `<li><b>${plural(v.uncoveredIds ?? 0, 'ID', 'IDs')}</b> from the inputs not mentioned in the output${v.uncoveredIds ? `: <span class="fact-list">${ids(r.uncoveredIds)}</span>` : ''}</li>`,
    `<li><b>${plural(v.newIds ?? 0, 'new ID', 'new IDs')}</b> that trace to nothing in the inputs${v.newIds ? `: <span class="fact-list">${ids(r.newIds)}</span>` : ''}</li>`,
    `<li><b>${plural(v.openQuestions ?? 0, 'open question', 'open questions')}</b>, assumptions or TBDs${v.openQuestions ? `:<ul class="fact-questions">${listHTML(r.openQuestions || [], (q) => `<li>${refLink(q.text, q.at)}</li>`)}</ul>` : ''}</li>`,
    `<li>${plural(v.wordCount ?? 0, 'word', 'words')} · ${plural(v.sections ?? 0, 'heading', 'headings')}</li>`,
  ];
  if (r.trace) {
    const t = r.trace, cell = (x) => fileLink(x.id, t.workbook, 0, `${x.at}${x.text ? ` · ${x.text}` : ''}`);
    rows.push(`<li>Traceability workbook <b>${esc(baseName(t.workbook))}</b> (suggested ${esc(t.rag)}): ${plural(v.traceGaps ?? 0, 'coverage gap', 'coverage gaps')}, ${plural(v.traceOrphans ?? 0, 'untraced item', 'untraced items')}${(t.gaps?.length || t.orphans?.length) ? `<ul class="fact-questions">${listHTML([...(t.gaps || []), ...(t.orphans || [])], (x) => `<li>${cell(x)}</li>`)}</ul>` : ''}</li>`);
  }
  return `<div class="run-facts"><h3>Facts</h3><ul>${rows.join('')}</ul>
    <p class="muted">${stage.counting ? 'Counting again…' : `Counted by Lumen on ${esc(new Date(f.computedAt).toLocaleString())}${again}`}</p></div>`;
}

// A run's value for a setting. Only the run's own values count, so a setting called "constructor" reads nothing inherited.
const inputValue = (run, id) => (run.inputs && Object.hasOwn(run.inputs, id) ? run.inputs[id] : '');

// Why a stage that runs only when … isn't needed in this run.
function notNeededHTML(def, run, nameOf, labelOf = (id) => id) {
  const parts = whenParts(def.when);
  const src = (id) => run.stages.find((s) => s.id === id);
  const one = (c) => {
    if (isInputCond(c)) return inputValue(run, c.input) ? `the run setting <b>${esc(labelOf(c.input))}</b> is <b>${esc(inputValue(run, c.input))}</b>` : `the run setting <b>${esc(labelOf(c.input))}</b> was left empty`;
    const s = isFactCond(c) ? src(c.of) : src(c.stage);
    if (s?.status === 'skipped') return parts.length === 1 && !isFactCond(c) ? 'that stage was skipped' : `${esc(nameOf(s.id))} was skipped`;
    if (isFactCond(c)) return `${esc(nameOf(c.of))} has ${esc(s?.facts?.values?.[c.fact] ?? 'no count of')} ${esc(FACTS[c.fact] || c.fact)}`;
    return parts.length === 1 ? `the decision was <b>${esc(s?.decision || '')}</b>` : `${esc(nameOf(c.stage))} decided <b>${esc(s?.decision || '')}</b>`;
  };
  return parts.map(one).join('; ');
}

// A path in the project folder as the person reads it ("Lifecycle/Run/01-requirements.md").
const relIn = (run, p) => { const ws = String(run.workspace || '').replace(/[\\/]+$/, ''); const s = String(p || ''); return (s.toLowerCase().startsWith(`${ws.toLowerCase()}\\`) || s.toLowerCase().startsWith(`${ws.toLowerCase()}/`) ? s.slice(ws.length + 1) : s).split('\\').join('/'); };

// A stage's instructions with its placeholders filled as the agent would get them (mirrors startStage): the source
// files, the outputs of the stages it starts after (looking through skipped ones), and the run settings.
function filledInstructions(def, run, pipeline) {
  const inputsOf = (id, seen = new Set()) => stageDeps(pipeline.stages, id).flatMap((d) => {
    if (seen.has(d)) return [];
    seen.add(d);
    const s = run.stages.find((x) => x.id === d);
    return !s ? [] : s.status === 'skipped' ? inputsOf(d, seen) : [s];
  });
  const quote = (list) => list.map((p) => JSON.stringify(relIn(run, p))).join(', ');
  return String(def.prompt || '').replaceAll('{{sources}}', quote(run.sources || [])).replaceAll('{{prev}}', quote(inputsOf(def.id).map((s) => s.outputPath)))
    .replace(/\{\{input\.([^{}\s]{1,64})\}\}/g, (all, key) => ((pipeline.inputs || []).some((d) => d.id === key) ? (inputValue(run, key) || '(not set)') : all));
}

// A person stage on the run page: what to do, and once the stages it starts after are approved (`open`), the controls to
// choose the file or mark it as done. After that, who provided what.
// A stage that runs another workflow: which workflow, and how far its run has got, with a link to it.
function childHTML(run, def, stage) {
  const kid = run.childRuns?.[stage.id];
  const other = S.pipelines.find((p) => p.id === def.pipelineId);
  const name = kid?.workflow || other?.name || 'another workflow';
  if (!kid) {
    return `<div class="run-child"><p>This stage runs the workflow <b>${esc(name)}</b> as a run of its own${['pending', 'rework'].includes(stage.status) ? ', with this run\'s source files and the outputs of the stages it starts after' : ''}.</p>${def.prompt ? `<p class="muted">${esc(def.prompt)}</p>` : ''}</div>`;
  }
  const pilot = kid.autopilot === 'on' ? ' · runs automatically' : kid.autopilot === 'paused' ? ' · autopilot paused' : '';
  return `<div class="run-child"><p>This stage runs the workflow <b>${esc(name)}</b> as the run <a href="#/run/${esc(kid.id)}">${esc(kid.name)}</a>: ${kid.approved} of ${kid.total} stages approved${kid.skipped ? `, ${kid.skipped} skipped` : ''}${pilot}.</p>
    ${kid.waitingForYou.length && stage.status === 'running' ? `<p class="run-waiting">Waiting for you there: ${esc(kid.waitingForYou.join(', '))}</p>` : ''}
    ${stage.status === 'running' ? '<p class="muted">When every stage of that run is approved or skipped, its last approved output comes back here for you to review.</p>' : ''}
    ${['pending', 'rework'].includes(stage.status) ? '<p class="muted">This stage no longer waits for that run. Running it again starts a new run of the workflow.</p>' : ''}
    <a class="btn soft sm" href="#/run/${esc(kid.id)}">Open that run</a></div>`;
}

function personHTML(run, pipeline, def, stage, open) {
  const p = stage.provided;
  const when = p ? esc(new Date(p.at).toLocaleString()) : '';
  const how = { converted: ' (its text was saved as the output)', linked: ' (the output names it)', 'in-place': ' (the output file itself)' }[p?.how] || '';
  const given = p && ['review', 'approved'].includes(stage.status)
    ? `<p class="run-provided">${p.how === 'note' ? `Marked as done by ${esc(p.by)} on ${when}.` : `Provided by ${esc(p.by)} on ${when} from <button class="fact-ref" type="button" data-run-file="${esc(p.file)}" title="Open ${esc(baseName(p.file))}">${esc(p.file)}</button>${how}.`}</p>` : '';
  return `<div class="run-person"><h3>What to do</h3><div class="md">${md(filledInstructions(def, run, pipeline))}</div>
    ${open ? `<div class="run-person-actions"><button class="btn primary" type="button" data-person-file>Choose the file…</button>
      <span class="muted">Choose a file in the project folder. Lumen saves it as this stage's output, ${esc(def.output)}.</span></div>
      <label class="run-person-note">Or mark it as done with a note<textarea class="input" id="personNote" rows="3" maxlength="4000" placeholder="What was done, and where the result is kept"></textarea></label>
      <div class="run-person-actions"><button class="btn soft" type="button" data-person-done>Mark as done</button></div>` : ''}
    ${given}</div>`;
}

// The run page's tab (Stages or History), kept per run while the page refreshes.
const runTabs = new Map();

// File cards for files Lumen saved beside the run (run record, gate pack); clicking one opens it.
const fileCardsHTML = (files) => `<div class="file-cards">${files.map((f) => `<div><button class="file-card" data-open-file="${esc(f)}" title="Open ${esc(f)}"><span class="file-icon">${esc(extOf(f))}</span><span class="file-info"><b>${esc(baseName(f))}</b><small>Saved beside the run · Click to open</small></span></button></div>`).join('')}</div>`;
function showSavedFiles(title, sub, files, workspace, extra = '') {
  modal({ title, sub, wide: true, body: `${extra}${fileCardsHTML(files)}`, actions: [{ label: 'Done', primary: true }],
    onOpen: (wrap) => wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-open-file]');
      if (b) api('/api/folder/open', { method: 'POST', body: { path: b.dataset.openFile, workspace } }).catch((err) => toast(err.message, 'alert'));
    }) });
}

// The History tab: every event in the run's record, grouped by stage, newest last. An approval after the first one can
// be compared with version 1.
async function historyHTML(run) {
  const h = await api(`/api/runs/${encodeURIComponent(run.id)}/history`);
  if (!h.events.length) return '<p class="muted">Lumen has no record of this run yet. Runs started before the run record was added are recorded from now on.</p>';
  const item = (e, s) => {
    const compare = s && e.event === 'approved' && e.detail?.version > 1 && s.versions.includes(1) && s.versions.includes(e.detail.version)
      ? ` <button class="btn ghost sm" type="button" data-compare-stage="${esc(s.id)}" data-compare-to="${esc(e.detail.version)}">Compare with v1</button>` : '';
    const cascaded = s && e.stage !== s.id ? ` <span class="muted">(because ${esc(h.stages.find((x) => x.id === e.stage)?.name || e.stage)} was sent back)</span>` : '';
    return `<li class="run-event ev-${esc(e.event)}"><time datetime="${esc(new Date(e.at).toISOString())}">${esc(new Date(e.at).toLocaleString())}</time><span class="run-event-by">${esc(e.byLabel)}</span><span class="run-event-text">${esc(e.text)}${cascaded}${compare}</span></li>`;
  };
  const ofStage = (s) => h.events.filter((e) => e.stage === s.id || (e.event === 'sent-back' && (e.detail?.cascade || []).includes(s.id)));
  const runEvents = h.events.filter((e) => !e.stage);
  return `<div class="run-history">
    ${runEvents.length ? `<section><h3>The run</h3><ol class="run-timeline">${runEvents.map((e) => item(e, null)).join('')}</ol></section>` : ''}
    ${h.stages.map((s) => { const list = ofStage(s); return `<section><h3>${esc(s.name)} <span class="muted">· ${esc(s.status)}${s.versions.length ? ` · ${s.versions.length} approved ${s.versions.length === 1 ? 'version' : 'versions'} kept` : ''}</span></h3>${list.length ? `<ol class="run-timeline">${list.map((e) => item(e, s)).join('')}</ol>` : '<p class="muted">Nothing yet.</p>'}</section>`; }).join('')}
  </div>`;
}

// Compare an approved version of a stage's output with version 1, line by line (approval stamps left out).
async function compareVersions(run, stageId, to, name) {
  try {
    const r = await api(`/api/runs/${encodeURIComponent(run.id)}/compare?stage=${encodeURIComponent(stageId)}&from=1&to=${encodeURIComponent(to)}`);
    const d = r.diff;
    modal({ title: `${name}: version 1 → version ${to}`, sub: d.tooLarge ? 'The output is too large to compare line by line.' : `${d.added} ${d.added === 1 ? 'line' : 'lines'} added, ${d.removed} removed`, wide: true,
      body: d.tooLarge ? '' : d.added || d.removed ? `<div class="ap-diff"><pre>${d.lines.map((l) => `<span class="dl ${l.t === '+' ? 'add' : l.t === '-' ? 'del' : l.t === '…' ? 'gap' : ''}">${esc(l.t === '…' ? `   ⋯ ${l.s}` : `${l.t} ${l.s}`)}</span>`).join('')}</pre></div>` : '<p>The two versions are the same.</p>',
      actions: [{ label: 'Done', primary: true }] });
  } catch (e) { toast(e.message, 'alert'); }
}

// The Lifecycle rail badge: how many stages wait in review for a person, across runs (`waitingForYou` from
// GET /api/runs?summary=1).
function updateRunsBadge() {
  const el = $('#runsBadge');
  if (!el) return;
  const n = (S.runs || []).reduce((sum, r) => sum + (r.waitingForYou || []).length, 0);
  el.hidden = !n;
  el.textContent = n > 99 ? '99+' : String(n);
  el.closest('[data-nav]')?.setAttribute('title', n ? `Lifecycle runs (Lumen only): ${n} ${n === 1 ? 'stage waits' : 'stages wait'} for you` : 'Lifecycle runs (Lumen only)');
}
// Refresh the runs (and the badge) in the background; the app polls this. Nothing happens while the tab is hidden. With
// the run list open it is redrawn when a run changed, unless a dialog is open over it. Only the runs' summaries are read.
async function pollRuns() {
  if (document.hidden) return;
  try {
    const before = JSON.stringify(S.runs || []);
    S.runs = await api('/api/runs?summary=1');
    updateRunsBadge();
    if (S.view === 'runs' && JSON.stringify(S.runs) !== before && !document.querySelector('.modal')) renderRuns();
  } catch { /* the next poll tries again */ }
}

// "Run automatically until a gate" on the run page: on, paused (with why) or off, and the buttons to change it.
function autopilotHTML(run) {
  if (!run.autopilot) return `<div class="run-autopilot"><span class="muted">Stages start when you start them.</span><button class="btn soft sm" type="button" data-autopilot="on" title="Ready stages start by themselves, and stages that don't need a person's approval are approved automatically">Run automatically until a gate</button></div>`;
  const since = `Started by ${esc(run.autopilot.by)} on ${esc(new Date(run.autopilot.at).toLocaleString())}`;
  if (run.autopilotPaused) return `<div class="run-autopilot paused"><span><b>Autopilot paused:</b> ${esc(run.autopilotPaused.reason)}<br><span class="muted">${since} · Nothing starts by itself until you resume it.</span></span><button class="btn primary sm" type="button" data-autopilot="on">Resume</button><button class="btn ghost sm" type="button" data-autopilot="off">Turn off</button></div>`;
  return `<div class="run-autopilot on"><span><b>Runs automatically until a gate.</b> Ready stages start by themselves; it waits for you at stages that need a person's approval.<br><span class="muted">${since}</span></span><button class="btn ghost sm" type="button" data-autopilot="off">Turn off</button></div>`;
}

// ------------------------------------------------------------------ versions of a run (plan 26, lib/server/rebaseline.js)

const runLink = (r) => (r?.id ? `<a href="#/run/${esc(r.id)}">${esc(r.name || 'the earlier version')}</a>` : '');
const idsText = (ids, max = 12) => `${ids.slice(0, max).join(', ')}${ids.length > max ? ` and ${ids.length - max} more` : ''}`;

// Under the run's title: the version it is a new version of (with what changed in the sources), and newer versions.
function versionsHTML(run) {
  const parts = [];
  if (run.previousRunId) {
    const i = run.impact;
    const changes = i ? [i.changed.length ? `${idsText(i.changed)} changed` : '', i.added.length ? `${idsText(i.added)} added` : '', i.removed.length ? `${idsText(i.removed)} removed` : ''].filter(Boolean) : [];
    parts.push(`<p class="run-versions">A new version of ${run.previousRun?.missing ? 'a run that is no longer saved' : runLink(run.previousRun)}.${i ? ` In the sources: ${changes.length ? `${esc(changes.join('; '))}.` : 'no IDs changed.'}${i.dependent?.length ? ` ${esc(idsText(i.dependent))} ${i.dependent.length === 1 ? 'depends' : 'depend'} on them.` : ''}` : ''}</p>`);
  }
  if (run.nextRuns?.length) parts.push(`<p class="run-versions">Newer ${run.nextRuns.length === 1 ? 'version' : 'versions'}: ${run.nextRuns.map(runLink).join(', ')}.</p>`);
  return parts.join('');
}

// A stage of a new version: carried forward (with the earlier approval beside it), or what the changes reach and, when
// they don't, the Carry forward button.
function carriedHTML(run, pipeline, stage, depsOf) {
  const nameOf = (sid) => pipeline.stages.find((d) => d.id === sid)?.name || sid;
  const prev = run.previousRun;
  const c = stage.carriedFrom;
  if (c && ['review', 'approved'].includes(stage.status)) {
    const waiting = depsOf(stage.id).filter((s) => !['approved', 'skipped'].includes(s.status));
    const approval = `version ${esc(c.version)}, approved ${c.auto ? `automatically (autopilot started by ${esc(c.approvedBy)})` : `by ${esc(c.approvedBy)}`}${c.approvedAt ? ` on ${esc(new Date(c.approvedAt).toLocaleString())}` : ''}`;
    return `<div class="run-carried"><p><b>Carried forward from an approved version:</b> ${prev?.id === c.runId ? runLink(prev) : runLink({ id: c.runId, name: 'the earlier version' })}, ${approval.endsWith('.') ? approval : `${approval}.`}</p>
      ${stage.status === 'review' ? `<p class="muted">The changes to the sources don't reach this output. It still needs your approval in this version${waiting.length ? `, once ${esc(waiting.map((s) => nameOf(s.id)).join(', '))} ${waiting.length === 1 ? 'is' : 'are'} approved here` : ''}.</p>` : ''}</div>`;
  }
  if (!run.impact || stage.status !== 'pending' || !(prev?.approved || []).includes(stage.id)) return '';
  const hit = run.impact.stages?.[stage.id];
  if (hit?.mentions?.length) return `<div class="run-carried reached"><p><b>Reached by the changes:</b> its approved output in ${runLink(prev)} is reached by ${esc(idsText(hit.mentions))}, so it runs again.</p></div>`;
  const waiting = depsOf(stage.id).filter((s) => !['approved', 'skipped'].includes(s.status) && !(s.carriedFrom && s.status === 'review'));
  return `<div class="run-carried"><p>The changes don't reach this stage's approved output in ${runLink(prev)}. You can carry it forward instead of running it again; you still approve it here.</p>
    ${waiting.length ? `<p class="muted">Approve ${esc(waiting.map((s) => nameOf(s.id)).join(', '))} in this version first, or carry ${waiting.length === 1 ? 'it' : 'them'} forward.</p>` : '<button class="btn soft" type="button" data-run-action="carry">Carry forward</button>'}</div>`;
}

// "Start a new version of this run": choose the updated sources, see the impact preview, choose what to carry forward.
async function startNewVersion(run) {
  let files, list;
  try { list = await api(`/api/folder/files?workspace=${encodeURIComponent(run.workspace)}&all=1`); ({ files } = list); } catch (e) { toast(e.message, 'alert'); return; }
  const was = new Set((run.sources || []).map((p) => p.toLowerCase()));
  modal({ title: 'Start a new version of this run', sub: `Choose the updated source files. Lumen then shows which approved outputs of "${run.name}" the changes reach, before anything starts.`, wide: true,
    body: `${truncatedNote(list)}<div class="file-picker">${files.map((f, i) => `<label><input type="checkbox" name="version-source" value="${i}" ${was.has(String(f.path).toLowerCase()) ? 'checked' : ''}> ${esc(f.rel)}</label>`).join('') || 'No files found.'}</div>`,
    actions: [{ label: 'Cancel' }, { label: 'See the impact', primary: true, run: async (el) => {
      const sources = $$('input[name="version-source"]:checked', el).map((x) => files[+x.value].path);
      if (!sources.length) { toast('Choose the source files', 'alert'); return false; }
      const plan = await api(`/api/runs/${encodeURIComponent(run.id)}/rebaseline`, { method: 'POST', body: { preview: true, sources } });
      showImpact(run, sources, plan);
    } }] });
}

function showImpact(run, sources, plan) {
  const line = (label, ids) => (ids.length ? `<li><b>${label}:</b> ${esc(idsText(ids, 30))}</li>` : '');
  const ids = [line('Changed', plan.changed), line('Added', plan.added), line('Removed', plan.removed)].join('');
  const row = (s) => {
    const was = s.status === 'approved' ? `Approved v${esc(s.version)}${s.approvedBy ? ` by ${esc(s.approvedBy)}` : ''}` : esc(s.status);
    const reach = s.reached ? `Reached by ${esc(idsText(s.mentions))}${s.introduces.length ? `; ${esc(idsText(s.introduces))} ${s.introduces.length === 1 ? 'depends' : 'depend'} on ${s.mentions.length === 1 ? 'it' : 'them'}` : ''}` : s.status === 'approved' ? 'Not reached' : '—';
    return `<tr><td>${esc(s.name)}</td><td>${was}</td><td>${reach}</td><td>${s.carry ? `<label class="pipeline-check"><input type="checkbox" data-carry="${esc(s.id)}" checked> Carry forward</label>` : `<span class="muted">${esc(s.why)}</span>`}</td></tr>`;
  };
  modal({ title: `Start "${plan.name}"`, sub: `The same workflow as "${run.name}", with the source files you chose. Worked out by Lumen from the IDs in the sources and the approved outputs.`, wide: true,
    body: `${plan.notes.map((n) => `<p class="run-error">${esc(n)}</p>`).join('')}
      <div class="run-impact"><p><b>In the sources</b></p>${ids ? `<ul>${ids}</ul>` : '<p class="muted">No IDs were added, removed or changed.</p>'}
      ${plan.dependent.length ? `<p>${esc(idsText(plan.dependent, 30))} ${plan.dependent.length === 1 ? 'depends' : 'depend'} on changed requirements.</p>` : ''}</div>
      <div class="table-wrap"><table class="insights-table run-impact-table"><thead><tr><th>Stage</th><th>In ${esc(run.name)}</th><th>What the changes reach</th><th>In the new version</th></tr></thead><tbody>${plan.stages.map(row).join('')}</tbody></table></div>
      <p class="pipeline-help">A stage carried forward gets its approved output from "${esc(run.name)}", marked as carried forward, and waits for your approval. The other stages run again.</p>`,
    actions: [{ label: 'Cancel' }, { label: `Create ${plan.name}`, primary: true, run: async (el) => {
      const carry = $$('[data-carry]:checked', el).map((x) => x.dataset.carry);
      const r = await api(`/api/runs/${encodeURIComponent(run.id)}/rebaseline`, { method: 'POST', body: { sources, carry } });
      for (const n of r.notCarried || []) toast(n.why, 'alert');
      toast(`${r.run.name} created${r.carried.length ? `, with ${r.carried.length} ${r.carried.length === 1 ? 'stage' : 'stages'} carried forward` : ''}`);
      go(`run/${r.run.id}`);
    } }] });
}

let runTimer = null;
async function renderRun(id, selected = null) {
  clearTimeout(runTimer);
  S.view = 'run'; setNav('runs');
  try {
    const run = await api(`/api/runs/${encodeURIComponent(id)}`);
    if (location.hash.replace(/^#\/?/, '') !== `run/${id}`) return;
    const pipeline = run.pipelineDefinition || S.pipelines.find((p) => p.id === run.pipelineId);
    if (!pipeline) throw new Error('The pipeline definition is missing.');
    // The badge counts what this run waits for now (a run new to the list counts too); the run list reads the runs'
    // summaries again when it opens.
    const waits = run.waitingForYou || [];
    S.runs = (S.runs || []).some((r) => r.id === run.id) ? S.runs.map((r) => (r.id === run.id ? { ...r, waitingForYou: waits } : r)) : [{ id: run.id, name: run.name, waitingForYou: waits }, ...(S.runs || [])];
    updateRunsBadge();
    const stage = run.stages.find((s) => s.id === selected) || run.stages.find((s) => !['approved', 'skipped'].includes(s.status)) || run.stages[run.stages.length - 1];
    const def = pipeline.stages.find((s) => s.id === stage.id);
    const depsOf = (sid) => stageDeps(pipeline.stages, sid).map((d) => run.stages.find((s) => s.id === d)).filter(Boolean);
    const gateOpen = (sid) => depsOf(sid).every((s) => ['approved', 'skipped'].includes(s.status));
    // A person does a person stage, so "Start all ready stages" leaves it out.
    const ready = run.stages.filter((s) => s.status === 'pending' && gateOpen(s.id) && kindOf(pipeline.stages.find((d) => d.id === s.id)) !== 'person');
    const isPerson = kindOf(def) === 'person';
    const isFlow = kindOf(def) === 'workflow';
    const personTurn = isPerson && ['pending', 'rework'].includes(stage.status) && gateOpen(stage.id);
    const nameOf = (sid) => pipeline.stages.find((d) => d.id === sid)?.name || sid;
    const labelOf = (key) => (pipeline.inputs || []).find((d) => d.id === key)?.label || key;
    // The run settings given when the run started (older runs and workflows without settings have none).
    const settings = (pipeline.inputs || []).filter((d) => inputValue(run, d.id));
    // A review loop this stage is part of, either as the reviewer or as the stage it sends work back to.
    const loopDef = pipeline.stages.find((d) => d.loops && (d.id === stage.id || d.loops.to === stage.id));
    const loopRound = loopDef && (run.stages.find((s) => s.id === loopDef.loops.to)?.round || 1);
    const loopHere = def.loops && stage.decision === def.loops.choice && run.stages.find((s) => s.id === def.loops.to);
    const loopLimit = loopHere && (loopHere.round || 1) >= def.loops.max;
    // Mirrors gateBlockers in lib/server/conditions.js: the workflow's checks on counted facts that hold for this stage.
    // Approving the loop choice sends work back instead of approving, so it isn't blocked.
    const tab = runTabs.get(id) || 'stages';
    // A gate pack needs every stage approved, except optional or skipped ones (mirrors gatePackBlocker on the server).
    const packWaiting = run.stages.filter((s) => !['approved', 'skipped'].includes(s.status) && !pipeline.stages.find((d) => d.id === s.id)?.optional);
    const history = tab === 'history' ? await historyHTML(run) : '';
    if (location.hash.replace(/^#\/?/, '') !== `run/${id}`) return;
    // Mirrors gateBlockers on the server: the gate checks that hold, then the output checks the output fails.
    const blockers = stage.status === 'review' && !loopHere ? [...(pipeline.gateCheck?.blockOn || []).filter((c) => (!c.of || c.of === stage.id) && factHolds(stage.facts, c) === true)
      .map((c) => `${OPS[c.op]} ${c.value} ${FACTS[c.fact]} (now ${stage.facts.values[c.fact]})`), ...(def.requires ? (stage.facts?.checks || []).map((c) => c.text) : [])] : [];
    $('#view').innerHTML = `<div class="page"><div class="page-inner">
      <a href="#/runs" data-back-runs>← Lifecycle runs</a><h1>${esc(run.name)}</h1><p>${esc(pipeline.name)} · ${esc(run.workspace)}</p>
      ${versionsHTML(run)}
      ${run.parentRun ? (run.parentRun.replaced
        ? `<p class="run-parent">Was part of the run <a href="#/run/${esc(run.parentRun.id)}">${esc(run.parentRun.name)}</a>, as its stage "${esc(run.parentRun.stageName)}". That stage has started a newer run of this workflow since, so this run's output no longer goes back there.</p>`
        : run.parentRun.released
          ? `<p class="run-parent">Was part of the run <a href="#/run/${esc(run.parentRun.id)}">${esc(run.parentRun.name)}</a>, as its stage "${esc(run.parentRun.stageName)}". That stage was sent back and no longer waits for this run, so this run's output doesn't go back there. Running the stage again there starts a new run of this workflow.</p>`
        : `<p class="run-parent">Part of the run <a href="#/run/${esc(run.parentRun.id)}">${esc(run.parentRun.name)}</a>, as its stage "${esc(run.parentRun.stageName)}". When every stage here is approved or skipped, the last approved output goes back there.${run.parentRun.locked ? ` It is there now: to change it, send back "${esc(run.parentRun.stageName)}" in that run.` : ''}</p>`) : ''}
      ${settings.length ? `<p class="run-settings">Run settings: ${settings.map((d) => `${esc(d.label)} <b>${esc(inputValue(run, d.id))}</b>`).join(' · ')}</p>` : ''}
      ${autopilotHTML(run)}
      ${flowHTML(pipeline.stages, { run, selected: stage.id })}
      <div class="run-record-bar"><div class="run-tabs" role="tablist"><button type="button" role="tab" class="run-tab${tab === 'stages' ? ' active' : ''}" aria-selected="${tab === 'stages'}" data-run-tab="stages">Stages</button><button type="button" role="tab" class="run-tab${tab === 'history' ? ' active' : ''}" aria-selected="${tab === 'history'}" data-run-tab="history">History</button></div>
        <div class="run-record-actions">${run.stages.some((s) => s.status === 'approved') && !run.parentRunId ? '<button class="btn soft sm" type="button" data-run-rebaseline title="When the source files change: a new version of this run, with an impact preview and the approved stages that the changes do not reach carried forward">Start a new version</button>' : ''}<button class="btn soft sm" type="button" data-run-record title="Saves run-record.md and a Word copy beside the run's outputs">Save run record</button><button class="btn soft sm" type="button" data-run-gate-pack ${packWaiting.length ? `disabled title="Approve ${esc(packWaiting.map((s) => pipeline.stages.find((d) => d.id === s.id)?.name || s.id).join(', '))} first"` : 'title="Builds a gate pack from the approved outputs and the approvals Lumen recorded"'}>Build gate pack</button></div></div>
      ${tab === 'history' ? history : `
      ${ready.length > 1 ? `<div class="run-actions"><button class="btn soft" data-start-ready>Start all ${ready.length} ready stages</button></div>` : ''}
      <h2>${esc(def.name)}</h2><p>Status: <b>${esc(stage.status)}</b>${personTurn ? ' · <span class="run-waiting">Waiting for you</span>' : ''}${stage.unapprovedInputs ? ' · Based on unapproved inputs' : ''}</p>
      ${loopDef ? `<p class="run-round">Round ${loopRound} of ${loopDef.loops.max} · review loop: ${esc(nameOf(loopDef.id))} sends work back to ${esc(nameOf(loopDef.loops.to))}</p>` : ''}
      ${stage.loopFeedback && ['pending', 'rework'].includes(stage.status) ? `<p>Sent back by ${esc(nameOf(stage.loopFeedback.from))}. Its findings are in <b>${esc(baseName(stage.loopFeedback.file))}</b>; ${isPerson ? 'address them, then provide the file again' : 'run this stage again to address them'}.</p>` : ''}
      ${isPerson ? personHTML(run, pipeline, def, stage, personTurn) : ''}
      ${isFlow ? childHTML(run, def, stage) : ''}
      ${carriedHTML(run, pipeline, stage, depsOf)}
      ${stage.error ? `<p class="run-error">${esc(stage.error)}</p>` : ''}
      ${stage.approvedAt ? (stage.approvedAuto ? `<p class="run-auto-approved">Approved automatically on ${esc(new Date(stage.approvedAt).toLocaleString())} (autopilot started by ${esc(stage.approvedBy)})</p>` : `<p>Approved by ${esc(stage.approvedBy)} on ${esc(new Date(stage.approvedAt).toLocaleString())}</p>`) : ''}
      ${stage.status === 'review' && run.autopilotWhy?.[stage.id] ? `<p class="run-waiting">Autopilot left this stage for you: ${esc(run.autopilotWhy[stage.id])}</p>` : ''}
      ${stage.status === 'review' && run.autopilot && !run.autopilotPaused && def.gate === false && !(run.waitingForYou || []).includes(stage.id) ? '<p class="muted">Autopilot approves this stage once Lumen has counted the facts in its output.</p>' : ''}
      ${stage.gateUnchecked && stage.status === 'approved' ? '<p class="run-override">Approved without the checks that block approval: Lumen couldn\'t count the facts in this output.</p>' : ''}
      ${stage.gateOverride && stage.status === 'approved' ? `<p class="run-override">Approved anyway by ${esc(stage.gateOverride.by)} although ${esc((stage.gateOverride.blocked || []).join('; ') || 'a check blocked it')}.<br><span class="run-reason"><b>Reason:</b> ${esc(stage.gateOverride.reason)}</span></p>` : ''}
      ${def.when ? `<p>Runs only when ${whenHTML(def.when, nameOf, labelOf)}.${stage.skippedBy === 'condition' ? ` Not needed in this run because ${notNeededHTML(def, run, nameOf, labelOf)}.` : ''}${stage.included ? ' You added it back to this run.' : ''}</p>` : ''}
      ${def.choices && stage.status === 'review' ? `<p class="run-decision"><label>Decision <select class="select" data-decision>${stage.decision ? '' : '<option value="">Choose…</option>'}${def.choices.map((c) => `<option value="${esc(c)}" ${c === stage.decision ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <span class="muted">${stage.decision ? `${stage.decisionBy ? `Set by ${esc(stage.decisionBy)}` : 'Chosen by the agent'}. Change it if you disagree; it takes effect when you approve.${loopHere ? ` Approving sends work back to <b>${esc(nameOf(def.loops.to))}</b>${loopLimit ? ' (the rounds are used up, so you will be asked first)' : ' for another round'}.` : ''}` : isPerson ? 'Choose a decision before approving.' : "The agent didn't state a decision. Choose one before approving."}</span>
        ${stage.decision && stage.decisionReason ? `<br><span class="run-reason"><b>Reason:</b> ${esc(stage.decisionReason)}</span>` : ''}</p>`
        : def.choices && stage.decision && stage.status !== 'running' ? `<p>Decision: <b>${esc(stage.decision)}</b> (${stage.decisionBy ? `set by ${esc(stage.decisionBy)}` : 'chosen by the agent'})${stage.decisionReason ? `<br><span class="run-reason"><b>Reason:</b> ${esc(stage.decisionReason)}</span>` : ''}</p>` : ''}
      <div class="run-actions">
        ${['pending', 'rework'].includes(stage.status) && !isPerson ? `<button class="btn primary" data-run-action="start">${stage.status === 'rework' ? (isFlow ? 'Start a new run of it' : 'Run again') : isFlow ? 'Start its workflow' : 'Start stage'}</button>` : ''}
        ${def.optional && ['pending', 'rework'].includes(stage.status) ? '<button class="btn soft" data-run-action="skip">Skip optional stage</button>' : ''}
        ${stage.status === 'skipped' ? '<button class="btn soft" data-run-action="include">Add this stage to the run</button>' : ''}
        ${stage.conversationId && stage.status !== 'skipped' ? `<button class="btn soft" data-open-chat="${esc(stage.conversationId)}">Open stage chat</button>` : ''}
        ${['review', 'approved'].includes(stage.status) ? `<button class="btn soft" data-run-file="${esc(stage.outputPath)}">Open output</button>` : ''}
        ${stage.status === 'review' ? `${pipeline.gateCheck?.assistantId ? `<button class="btn soft" data-run-action="check" ${stage.checkRunning ? 'disabled' : ''}>${stage.checkRunning ? 'Checking…' : 'Traceability check'}</button>` : ''}<button class="btn primary" data-run-action="approve">${blockers.length ? 'Approve anyway…' : 'Approve'}</button>` : ''}
        ${stage.status === 'approved' ? `<button class="btn soft" data-run-word title="${def.wordTemplate ? `Uses ${esc(def.wordTemplate)}` : "Uses Lumen's built-in Word styles"}">${def.wordTemplate ? 'Save as Word (program template)' : 'Save as Word'}</button>` : ''}
        ${['review', 'approved'].includes(stage.status) ? '<button class="btn soft" data-run-action="rework">Send back</button>' : ''}
        ${stage.status === 'running' && isFlow && stage.childRunId ? '<button class="btn soft" data-run-action="rework" data-stop-waiting title="The stage goes back for rework and that run\'s autopilot pauses. Running the stage again starts a new run of the workflow.">Stop waiting for this run</button>' : ''}
        ${stage.status === 'approved' && adoReady() ? `<button class="btn soft" data-run-ado="${stage.id === 'stories' ? 'workitems' : 'wiki'}">${icon(stage.id === 'stories' ? 'board' : 'book')}${stage.id === 'stories' ? 'Create work items in Azure DevOps' : 'Publish to the Azure DevOps wiki'}</button>` : ''}
      </div>
      ${blockers.length ? `<p class="run-blocked">Approval is blocked while the output has ${esc(blockers.join('; '))}. Fix the output and count again, or approve anyway with a reason.</p>` : ''}
      ${factsHTML(stage, def)}
      ${stage.checkSummary ? `<div class="run-findings"><h3>Traceability findings</h3><div class="md">${md(stage.checkSummary)}</div>${stage.gateConversationId ? `<button class="btn ghost sm" data-open-chat="${esc(stage.gateConversationId)}">Open check chat</button>` : ''}</div>` : ''}
      ${!gateOpen(stage.id) && ['pending', 'rework'].includes(stage.status) && (isPerson || stage.status === 'pending') ? `<p>Waiting for approval of ${depsOf(stage.id).filter((s) => !['approved', 'skipped'].includes(s.status)).map((s) => esc(pipeline.stages.find((d) => d.id === s.id)?.name || s.id)).join(', ')}. ${isPerson ? 'Then this stage waits for you.' : 'Starting now requires an explicit override and the output will be labelled.'}</p>` : ''}`}
      </div></div>`;
    highlight($('#view'));
    $('#view').onclick = async (e) => {
      const b = e.target.closest('[data-autopilot],[data-back-runs],[data-start-ready],[data-stage],[data-run-action],[data-open-chat],[data-run-file],[data-run-ado],[data-run-word],[data-run-tab],[data-run-record],[data-run-gate-pack],[data-compare-stage],[data-person-file],[data-person-done],[data-run-rebaseline]'); if (!b) return;
      if ('backRuns' in b.dataset) return go('runs');
      if ('runRebaseline' in b.dataset) return startNewVersion(run);
      // A person stage: the chosen file, or "Mark as done" with the note, becomes its output (the server checks both).
      if ('personFile' in b.dataset || 'personDone' in b.dataset) {
        const provide = async (body) => {
          try { await api(`/api/runs/${id}/stages/${stage.id}/provide`, { method: 'POST', body }); } catch (err) { toast(err.message, 'alert'); return false; }
          toast(body.note ? 'Marked as done' : 'File saved as the output');
          renderRun(id, stage.id);
        };
        if ('personDone' in b.dataset) {
          const note = $('#personNote').value.trim();
          if (!note) { toast('Write a note to mark the stage as done', 'alert'); return; }
          b.disabled = true;
          if (await provide({ note }) === false) b.disabled = false;
          return;
        }
        return chooseWorkspaceFiles(run.workspace, `Choose the file for ${def.name}`, (files) => provide({ file: files[0].path }), false).catch((err) => toast(err.message, 'alert'));
      }
      if (b.dataset.autopilot) {
        b.disabled = true;
        try {
          await api(`/api/runs/${id}/autopilot`, { method: 'POST', body: { on: b.dataset.autopilot === 'on' } });
          await refreshConvs();
        } catch (err) { toast(err.message, 'alert'); }
        return renderRun(id, stage.id);
      }
      if (b.dataset.runTab) { runTabs.set(id, b.dataset.runTab); return renderRun(id, stage.id); }
      if (b.dataset.compareStage) return compareVersions(run, b.dataset.compareStage, Number(b.dataset.compareTo), nameOf(b.dataset.compareStage));
      if ('runRecord' in b.dataset || 'runGatePack' in b.dataset) {
        const record = 'runRecord' in b.dataset;
        b.disabled = true;
        try {
          const r = await api(`/api/runs/${id}/${record ? 'record' : 'gate-pack'}`, { method: 'POST', body: {} });
          if (record) showSavedFiles('Run record saved', 'Every approval, override and decision in this run, with who made it and when.', r.files, run.workspace);
          else {
            for (const w of r.warnings || []) toast(w, 'alert');
            showSavedFiles(r.ready ? 'Gate pack ready' : 'Gate pack built, with open items', r.summary, r.files, run.workspace,
              r.openItems.length ? `<p><b>Open items</b></p><ul class="run-pack-items">${r.openItems.map((o) => `<li><b>${esc(o.type)}</b> · ${esc(o.item)}: ${esc(o.detail)}</li>`).join('')}</ul>` : '');
          }
          if (tab === 'history') renderRun(id, stage.id);
        } catch (err) { toast(err.message, 'alert'); }
        b.disabled = false;
        return;
      }
      if ('startReady' in b.dataset) {
        b.disabled = true;
        const failed = [];
        for (const s of ready) { try { await api(`/api/runs/${id}/stages/${s.id}/start`, { method: 'POST', body: {} }); } catch (err) { failed.push(err.message); } }
        if (failed.length) toast(failed[0], 'alert');
        await refreshConvs();
        return renderRun(id, stage.id);
      }
      if (b.dataset.runAdo) {
        b.disabled = true;
        try {
          const r = await api(`/api/runs/${id}/stages/${stage.id}/azure-devops`, { method: 'POST', body: { target: b.dataset.runAdo } });
          await refreshConvs();
          toast('Lumen is preparing the changes. You approve them in the chat.', 'spark');
          return go(`c/${r.conversationId}`);
        } catch (err) { toast(err.message, 'alert'); b.disabled = false; return; }
      }
      if (b.dataset.stage) { runTabs.set(id, 'stages'); return renderRun(id, b.dataset.stage); }
      if (b.dataset.openChat) return go(`c/${b.dataset.openChat}`);
      if (b.dataset.runFile) return api('/api/folder/open', { method: 'POST', body: { path: b.dataset.runFile, workspace: run.workspace } }).catch((err) => toast(err.message, 'alert'));
      if ('runWord' in b.dataset) {
        b.disabled = true;
        try {
          const r = await api(`/api/runs/${id}/stages/${stage.id}/word`, { method: 'POST', body: {} });
          if (r.warning) toast(r.warning, 'alert');
          modal({ title: 'Saved as Word', sub: `${r.name}${r.template ? ` · ${r.template}` : ''}`, actions: [{ label: 'Close' }, { label: 'Open', primary: true, run: () => api('/api/folder/open', { method: 'POST', body: { path: r.path, workspace: run.workspace } }) }] });
        } catch (err) { toast(err.message, 'alert'); }
        b.disabled = false;
        return;
      }
      const operation = b.dataset.runAction;
      const act = async (override = false, extra = {}) => {
        await api(`/api/runs/${id}/stages/${stage.id}/${operation}`, { method: 'POST', body: { override, ...extra } });
        if (operation === 'start' || operation === 'check') await refreshConvs();
        if (operation === 'rework' && stage.conversationId) return go(`c/${stage.conversationId}`);
        renderRun(id, stage.id);
      };
      if ('stopWaiting' in b.dataset) {
        return modal({ title: 'Stop waiting for this run?', sub: `${def.name} goes back for rework${run.childRuns?.[stage.id] ? `, and the run ${run.childRuns[stage.id].name} pauses its autopilot` : ''}. Its output no longer comes back here. Running the stage again starts a new run of the workflow.`,
          actions: [{ label: 'Cancel' }, { label: 'Stop waiting', primary: true, run: async () => { try { await act(); } catch (err) { toast(err.message, 'alert'); return false; } } }] });
      }
      if (operation === 'start' && !gateOpen(stage.id)) {
        return modal({ title: 'Use unapproved inputs?', sub: 'The output will be labelled as based on unapproved inputs.', actions: [{ label: 'Cancel' }, { label: 'Start anyway', primary: true, run: () => act(true) }] });
      }
      // A gate check on the counted facts holds: approving (or moving on from a review loop) needs a reason, recorded with the person's name.
      const askOverride = (blocked, extra = {}) => modal({ title: 'Approve anyway?', sub: `Approval is blocked while the output has ${blocked.join('; ')}. Your reason is recorded with your name.`,
        body: '<label>Your reason<textarea class="input" id="overrideReason" rows="3" maxlength="300"></textarea></label>',
        actions: [{ label: 'Cancel' }, { label: 'Approve anyway', primary: true, run: async (el) => {
          const reason = $('#overrideReason', el).value.trim();
          if (!reason) { toast('Give a reason to approve anyway', 'alert'); return false; }
          try { await act(false, { ...extra, overrideReason: reason }); } catch (err) { toast(err.message, 'alert'); return false; }
        } }] });
      // Asked when the rounds are used up, before approving or when the server says so (the page was out of date).
      const askLoop = (title) => modal({ title, sub: `Continue anyway and send work back to ${nameOf(def.loops.to)} once more, or move on and approve it as it is? Either answer is recorded.`,
        actions: [{ label: 'Cancel' }, { label: 'Move on', run: async () => {
          // Moving on approves the reviewer, so a check that blocks approval asks for a reason, sent with the same answer.
          try { await act(false, { loop: 'move-on' }); } catch (err) {
            if (!err.data?.gateBlocked) throw err;
            askOverride(err.data.blockers.map((x) => x.text), { loop: 'move-on' });
          }
        } }, { label: 'Continue anyway', primary: true, run: () => act(false, { loop: 'again' }) }] });
      const limitTitle = (sent) => sent ? `This has been sent back ${sent} ${sent === 1 ? 'time' : 'times'}` : 'This review allows one round';
      if (operation === 'approve' && loopLimit) return askLoop(limitTitle(loopRound - 1));
      if (operation === 'approve' && blockers.length) return askOverride(blockers);
      b.disabled = true;
      try { await act(); } catch (err) {
        b.disabled = false;
        if (err.data?.loopLimit && def.loops) { await renderRun(id, stage.id); return askLoop(err.message.split(/\. (?=Continue)/)[0]); }
        // The page was out of date: the server counted again and found a check that blocks.
        if (err.data?.gateBlocked) { await renderRun(id, stage.id); return askOverride(err.data.blockers.map((x) => x.text)); }
        toast(err.message, 'alert');
      }
    };
    $('#view').onchange = async (e) => {
      if (!e.target.matches('[data-decision]') || !e.target.value) return;
      const decision = e.target.value;
      const select = e.target;
      const save = async (reason = '') => {
        try { await api(`/api/runs/${id}/stages/${stage.id}/decide`, { method: 'POST', body: { decision, ...(reason ? { reason } : {}) } }); } catch (err) { toast(err.message, 'alert'); return false; }
        renderRun(id, stage.id);
      };
      // Choosing a first decision just records it; changing one asks why, next to the reason it replaces.
      if (!stage.decision || decision === stage.decision) return save();
      // The choice only counts once it is saved: however the dialog is dismissed, the list shows the saved one again.
      select.value = stage.decision;
      modal({ title: 'Why are you changing it?', sub: `Changing the decision from "${stage.decision}" to "${decision}". Your reason is recorded with your name.`,
        body: `${stage.decisionReason ? `<p class="run-reason"><b>${stage.decisionBy ? `${esc(stage.decisionBy)}'s reason` : "The agent's reason"}:</b> ${esc(stage.decisionReason)}</p>` : ''}<label>Your reason <span class="muted">(optional)</span><textarea class="input" id="decisionReason" rows="3" maxlength="300"></textarea></label>`,
        actions: [{ label: 'Cancel', run: () => { renderRun(id, stage.id); } }, { label: 'Change decision', primary: true, run: async (el) => (await save($('#decisionReason', el).value.trim())) }] });
    };
    $('#view').onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.flow-node[data-stage]')) { e.preventDefault(); runTabs.set(id, 'stages'); renderRun(id, e.target.dataset.stage); } };
    // Refresh while something is running, but not under an open Decision list: redrawing would close it.
    // A stage the person picked stays picked; otherwise the page follows the run to the stage that needs attention now
    // (autopilot may have approved the one shown and stopped at a gate).
    const refresh = () => {
      if (S.view !== 'run') return;
      // A note being written for a person stage would be lost too.
      if (document.activeElement?.matches?.('[data-decision],#personNote') || $('#personNote')?.value) runTimer = setTimeout(refresh, 2000);
      else renderRun(id, selected);
    };
    // Autopilot takes its next step after the page has its answer, so keep refreshing while it is about to act.
    // A stage that runs another workflow waits on that run, which takes longer: check it less often.
    if (run.autopilotBusy || run.stages.some((s) => (s.status === 'running' && !s.childRunId) || s.checkRunning || s.counting)) runTimer = setTimeout(refresh, 2000);
    else if (run.stages.some((s) => s.status === 'running')) runTimer = setTimeout(refresh, 5000);
  } catch (e) { toast(e.message, 'alert'); }
}

// The "See changes" table for /api/diff's answer { kind, changes }: text line by line (or paragraph by paragraph) with
// Added / Removed / Changed, otherwise sheet and cell (or task and field). Also "See what changed" on the Program map's
// Possibly out of date tab.
function diffTableHTML(result) {
  const text = result.kind === 'lines' || result.kind === 'paragraphs';
  const what = result.kind === 'lines' ? 'line' : 'paragraph';
  const row = (c) => text
    ? `<tr class="diff-${esc(c.change || 'changed')}"><td>${esc(c.cell)}</td><td>${esc(c.change === 'added' ? 'Added' : c.change === 'removed' ? 'Removed' : 'Changed')}</td><td class="diff-text">${esc(c.before)}</td><td class="diff-text">${esc(c.after)}</td></tr>`
    : `<tr><td>${esc(c.sheet)}</td><td>${esc(c.cell)}</td><td>${esc(c.before)}</td><td>${esc(c.after)}</td></tr>`;
  const head = text ? `<th>${result.kind === 'lines' ? 'Line' : 'Paragraph'}</th><th>Change</th><th>Before</th><th>After</th>` : '<th>Sheet / section</th><th>Cell / field</th><th>Before</th><th>After</th>';
  const none = text ? `<p>No ${what}s were added, removed or changed.</p>` : '<p>No cell or task changes found.</p>';
  return result.changes.length ? `<div class="diff-table"><table><thead><tr>${head}</tr></thead><tbody>${result.changes.map(row).join('')}</tbody></table></div>` : none;
}

// The before/after comparison of a reply's file: Excel cell by cell, Project XML task fields, and (intent 85) text,
// Markdown and CSV line by line, Word paragraph by paragraph. `conversation`: the chat, so the reply's own "before" copy
// is found.
async function showDiff(file, mid, workspace, conversation) {
  try {
    const r = await api(`/api/file-pair?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(file)}&message=${encodeURIComponent(mid || '')}&conversation=${encodeURIComponent(conversation || '')}`);
    const compare = async (other) => {
      const currentIsOriginal = !/ \(updated\)\.[^.]+$/i.test(file) && / \(updated\)\.[^.]+$/i.test(other);
      const a = currentIsOriginal ? file : other, b = currentIsOriginal ? other : file;
      const result = await api(`/api/diff?workspace=${encodeURIComponent(workspace)}&a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
      modal({ title: 'File changes', sub: `${baseName(a)} → ${baseName(b)} · Up to 500 changes${result.kind === 'paragraphs' ? ' · Text only, not formatting' : ''}`, wide: true,
        body: diffTableHTML(result), actions: [{ label: 'Done', primary: true }] });
    };
    if (r.pair) await compare(r.pair);
    else await chooseWorkspaceFiles(workspace, r.created ? 'This reply created this file. Compare it with…' : 'Compare with…', (files) => compare(files[0].path), false);
  } catch (e) { toast(e.message, 'alert'); }
}
// ---------------------------------------------------------------- assistants page

export { diffTableHTML, pollRuns, renderRun, renderRuns, showDiff, startNewRun, updateRunsBadge };
