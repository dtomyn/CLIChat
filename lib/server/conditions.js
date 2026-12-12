// Lumen server: "Runs only when" conditions and approval gates for lifecycle stages. A condition reads an approved
// decision or a fact counted in an approved stage's output (see stage-facts.js); several can be combined with all/any.
// This file validates them in a workflow and evaluates them on a run.
//
// Condition shapes (`when` on a stage):
//   { stage, is: [choice, …] }         the stage above decided one of these choices
//   { stage, otherwise: true }         it decided none of the choices other stages run on (an else route)
//   { fact, of, op, value }            a fact counted in stage `of` compares (op '>' | '=' | '<') with a whole number
//   { input, is: [value, …] }         the run setting `input` (run-inputs.js) was given one of these values
//   { all: [cond, …] } / { any: [cond, …] }   several of the above (not nested)
// A gate check (`gateCheck.blockOn` on a workflow) is a fact condition; `of` is optional there and means every stage.
// A stage's output checks (`requires`, output-checks.js) block approval alongside the gate checks (gateBlockers).
const { FACTS, OPS } = require('./stage-facts');
const { CHOICES_MAX, VALUE_MAX: INPUT_VALUE_MAX, cleanText, inputMatches } = require('./run-inputs');

const COMBINE_MAX = 8, BLOCK_MAX = 10, VALUE_MAX = 1000000;

const isFact = (c) => !!c && typeof c === 'object' && 'fact' in c;
const isInput = (c) => !!c && typeof c === 'object' && 'input' in c;
const combiner = (when) => (when && typeof when === 'object' ? (Array.isArray(when.all) ? 'all' : Array.isArray(when.any) ? 'any' : '') : '');

// The single conditions in a `when`, whether it is one condition or all/any of several.
const conditionParts = (when) => (!when || typeof when !== 'object' ? [] : combiner(when) ? when[combiner(when)] : [when]);

// The stages a `when` reads: the deciding stages, and the stages whose facts it counts.
const conditionStages = (when) => [...new Set(conditionParts(when).map((c) => (isFact(c) ? c.of : c?.stage)).filter((x) => typeof x === 'string'))];

// Stages run in list order unless a stage names the stages it starts `after`; stages that share inputs can then run
// in parallel. Without `after`, a stage depends on the stage directly above it (older workflows stay sequential).
// A stage that runs only when (`when`) also starts after the stages its condition reads: the deciding stage, or the
// stage whose facts it counts. Kept here, free of the store, so autopilot's rules and the tool servers can use it.
function stageDeps(defs, id) {
  const i = defs.findIndex((s) => s.id === id);
  if (i < 0) return [];
  const earlier = (x) => defs.slice(0, i).some((s) => s.id === x);
  const deps = Array.isArray(defs[i].after) ? defs[i].after.filter(earlier) : i ? [defs[i - 1].id] : [];
  const read = conditionStages(defs[i].when).filter((x) => earlier(x) && !deps.includes(x));
  return read.length ? [...deps, ...read] : deps;
}

// Check a fact condition. `label` names what it belongs to in messages; `stages` are the stages it may count from.
function cleanFact(c, stages, label, requireOf) {
  if (!Object.hasOwn(FACTS, c.fact)) return { error: `Choose a fact Lumen counts for ${label}.` };
  if (!Object.hasOwn(OPS, c.op)) return { error: `Choose "more than", "exactly" or "fewer than" for ${label}.` };
  if (!Number.isInteger(c.value) || c.value < 0 || c.value > VALUE_MAX) return { error: `Enter a whole number of 0 or more for ${label}.` };
  let of;
  if (requireOf || (c.of !== undefined && c.of !== null && c.of !== '')) {
    of = stages.find((s) => s.id === c.of)?.id;
    if (!of) return { error: requireOf ? `${label} can only use counts from a stage listed above it.` : `Each check that blocks approval must name a stage in this workflow, or every stage.` };
  }
  return { cond: { fact: c.fact, ...(of ? { of } : {}), op: c.op, value: c.value } };
}

// Check a condition on a run setting against the workflow's (validated) settings.
function cleanInput(c, inputs, label) {
  const def = (inputs || []).find((d) => d.id === c.input);
  if (!def) return { error: `${label} runs only on a run setting the workflow doesn't have${typeof c.input === 'string' && c.input ? ` ("${c.input}")` : ''}. Add it under Run settings, or change the condition.` };
  const list = Array.isArray(c.is) ? c.is.map((x) => (typeof x === 'string' || typeof x === 'number' ? cleanText(x) : '')) : [];
  if (!list.length || list.length > CHOICES_MAX || list.some((x) => !x || x.length > INPUT_VALUE_MAX)) return { error: `Give at least one value of "${def.label}" that ${label} runs on.` };
  const values = def.choices ? list.map((x) => def.choices.find((ch) => ch.toLowerCase() === x.toLowerCase())) : list;
  if (values.some((x) => !x)) return { error: `${label} can only run on a value that "${def.label}" offers.` };
  if (new Set(values.map((x) => x.toLowerCase())).size !== values.length) return { error: `List each value of "${def.label}" that ${label} runs on once.` };
  return { cond: { input: def.id, is: values } };
}

// Check one decision, fact or run-setting condition of the stage named `stageName`, against the stages listed above it
// and the workflow's run settings.
function cleanCondition(c, above, stageName, inputs) {
  const label = `"${stageName}"`;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return { error: `Choose what ${label} runs on.` };
  if (combiner(c)) return { error: `The conditions of ${label} can't be grouped inside each other.` };
  if (isFact(c)) return cleanFact(c, above, label, true);
  if (isInput(c)) return cleanInput(c, inputs, label);
  const decider = above.find((s) => s.id === c.stage);
  if (!decider) return { error: `${label} can only depend on the decision of a stage listed above it.` };
  if (!decider.choices) return { error: `${label} runs only on a decision of "${decider.name}", which has no decision choices. Add them back, or set ${label} to always run.` };
  if (c.otherwise === true) return { cond: { stage: decider.id, otherwise: true } };
  if (!Array.isArray(c.is) || !c.is.length) return { error: `Tick at least one decision of "${decider.name}" that ${label} runs on.` };
  if (c.is.some((x) => !decider.choices.includes(x)) || new Set(c.is).size !== c.is.length) return { error: `${label} can only depend on a decision that "${decider.name}" offers.` };
  return { cond: { stage: decider.id, is: [...c.is] } };
}

// Validate a stage's `when` against the (already validated) stages above it and the workflow's run settings (`inputs`):
// { when } with the cleaned condition, or { error }. A group of one condition is stored as that condition.
function validateWhen(when, above, stageName, inputs = []) {
  const kind = combiner(when);
  if (!kind) {
    const one = cleanCondition(when, above, stageName, inputs);
    return one.error ? one : { when: one.cond };
  }
  const list = when[kind];
  if (!list.length || list.length > COMBINE_MAX) return { error: `Give "${stageName}" between 1 and ${COMBINE_MAX} conditions.` };
  const parts = [];
  for (const c of list) {
    const one = cleanCondition(c, above, stageName, inputs);
    if (one.error) return one;
    parts.push(one.cond);
  }
  return { when: parts.length === 1 ? parts[0] : { [kind]: parts } };
}

// Validate a workflow's `gateCheck.blockOn` against all its stages: { blockOn } (possibly empty) or { error }.
function validateBlockOn(list, stages) {
  if (list === undefined || list === null) return { blockOn: [] };
  if (!Array.isArray(list) || list.length > BLOCK_MAX) return { error: `Add up to ${BLOCK_MAX} checks that block approval.` };
  const blockOn = [];
  for (const c of list) {
    if (!isFact(c)) return { error: 'Each check that blocks approval needs a fact, a comparison and a number.' };
    const one = cleanFact(c, stages, 'each check that blocks approval', false);
    if (one.error) return one;
    blockOn.push(one.cond);
  }
  return { blockOn };
}

// Whether a fact condition holds on counted facts: true or false, or null when that fact wasn't counted.
function factHolds(facts, c) {
  const v = facts?.values?.[c.fact];
  if (typeof v !== 'number') return null;
  return c.op === '>' ? v > c.value : c.op === '<' ? v < c.value : v === c.value;
}

// The choices that other stages run on (by a decision condition naming `deciderId`), for an "otherwise" route.
function namedChoices(defs, deciderId, selfId) {
  return defs.filter((d) => d.id !== selfId).flatMap((d) => conditionParts(d.when)).filter((c) => !isFact(c) && c.stage === deciderId && Array.isArray(c.is)).flatMap((c) => c.is);
}

// One condition on a run: true or false once the stage it reads is approved (or skipped, which counts as false), and
// null while it isn't known yet. A fact that wasn't counted stays null, so a stage is never skipped on a guess. A run
// setting is known from the start: a value left empty matches nothing.
function evaluateOne(run, defs, c, selfId) {
  if (isInput(c)) return inputMatches(run.inputs, c.input, c.is);
  const s = run.stages.find((x) => x.id === (isFact(c) ? c.of : c.stage));
  if (!s) return null;
  if (s.status === 'skipped') return false;
  if (s.status !== 'approved') return null;
  if (isFact(c)) return factHolds(s.facts, c);
  if (c.otherwise) return !namedChoices(defs, c.stage, selfId).includes(s.decision);
  return Array.isArray(c.is) && c.is.includes(s.decision);
}

// A stage's `when` on a run: true, false or null (not known yet). "All" is false as soon as one part is false; "any" is
// true as soon as one part is true.
function evaluateWhen(run, defs, def) {
  const kind = combiner(def.when);
  const values = conditionParts(def.when).map((c) => evaluateOne(run, defs, c, def.id));
  if (kind === 'any') return values.includes(true) ? true : values.every((v) => v === false) ? false : null;
  return values.includes(false) ? false : values.every((v) => v === true) ? true : null;
}

// Whether a stage's condition has been settled against it (so the stage isn't needed in this run).
const conditionRulesOut = (run, def, defs = run.pipelineDefinition?.stages || []) => !!def?.when && evaluateWhen(run, defs, def) === false;

// "more than 0 IDs from the inputs that the output never mentions"
const describeFact = (c) => `${OPS[c.op] || c.op} ${c.value} ${FACTS[c.fact] || c.fact}`;

// A `when` in plain words, e.g. "Triage decides Major, and Design has more than 0 open questions …". `inputs` (the
// workflow's run settings) names the settings a condition tests.
function describeWhen(when, defs, inputs = []) {
  const nameOf = (id) => defs.find((d) => d.id === id)?.name || id;
  const labelOf = (id) => (inputs || []).find((d) => d.id === id)?.label || id;
  const one = (c) => (isInput(c) ? `the run setting "${labelOf(c.input)}" is ${(c.is || []).join(' or ')}`
    : isFact(c) ? `${nameOf(c.of)} has ${describeFact(c)}` : c.otherwise ? `${nameOf(c.stage)} decides anything else` : `${nameOf(c.stage)} decides ${(c.is || []).join(' or ')}`);
  return conditionParts(when).map(one).join(combiner(when) === 'any' ? ', or ' : ', and ');
}

// The gate checks that apply to a stage: those naming it, and those naming no stage.
const gateChecks = (pipeline, stageId) => (pipeline?.gateCheck?.blockOn || []).filter((c) => !c.of || c.of === stageId);

// Whether anything checks approving this stage: a gate check on its facts, or its own output checks (`requires`).
const hasApprovalChecks = (pipeline, stageId) => gateChecks(pipeline, stageId).length > 0 || !!pipeline?.stages?.find((d) => d.id === stageId)?.requires;

// What blocks approving this stage now, from its counted facts: the gate checks that hold
// ([{ fact, op, value, of?, actual, text }]), then the output checks the stage's output failed ([{ check, text, at? }],
// found with the facts by output-checks.js). Facts that weren't counted block nothing.
function gateBlockers(pipeline, stage) {
  const holding = gateChecks(pipeline, stage.id).filter((c) => factHolds(stage.facts, c) === true)
    .map((c) => ({ ...c, actual: stage.facts.values[c.fact], text: `${describeFact(c)} (now ${stage.facts.values[c.fact]})` }));
  const requires = pipeline?.stages?.find((d) => d.id === stage.id)?.requires;
  const failed = requires && Array.isArray(stage.facts?.checks) ? stage.facts.checks.map((f) => ({ check: f.check, text: f.text, ...(f.at ? { at: f.at } : {}) })) : [];
  return failed.length ? [...holding, ...failed] : holding;
}

// validateFactCondition(c, stages, label, requireOf) → { cond } | { error }: one fact condition, for other checks to reuse.
module.exports = { conditionParts, conditionRulesOut, conditionStages, describeFact, describeWhen, evaluateWhen, factHolds, gateBlockers, gateChecks, hasApprovalChecks, isFact, isInput, stageDeps, validateBlockOn, validateFactCondition: cleanFact, validateWhen };
