// Lifecycle pipelines are copied from defaults/pipelines.json into data/ on first run, so stages added to a built-in
// pipeline in a later version (such as the optional "tests" stage) never reach an existing install. migratePipelines
// adds those new stages to a saved pipeline that is still the built-in one (same id), once:
//   - stages already in the saved pipeline are never changed, so the user's own edits are kept;
//   - each saved pipeline records the built-in stage ids it has been offered in `defaultStagesSeen`, so a stage the
//     user removes later is not added back;
//   - pipelines saved before that record existed are treated as having been offered the first-release stages, so a
//     first-release stage the user removed stays removed and only the stages added since then are offered.
// It also corrects built-in stages whose shipped definition was fixed later (OUTDATED_STAGES): a saved stage that still
// matches an earlier shipped definition exactly (an empty `wordTemplate`, as the editor saves every stage, counts as
// none) is replaced by the current one; a stage the user changed is kept.
// Whole built-in workflows (a new id in defaults/pipelines.json) are not added here: lib/store.js adds them once on
// start-up and keeps a list of the ones the user deleted, so a deleted workflow is never brought back.
// It is pure: it returns new objects and never touches the files.

const crypto = require('crypto');

const FIRST_RELEASE_STAGES = { aidlc: ['refine', 'functional', 'technical', 'stories'] };

// Built-in stages corrected after they shipped: pipeline id → stage id → the hashes (stageHash) of earlier shipped
// definitions. The five workflows of plans 19-27 first shipped with prompts naming tools whose inputs the sample sources
// don't have, and Change request triage's Stories stage didn't build on the impact assessment.
const OUTDATED_STAGES = {
  'change-triage': { arch: ['20b832e63069e509'], adr: ['cb1508a2aa2c261c', '52222039f5e95dd5'], stories: ['a479f147f9020f68'] },
  release: { readiness: ['b705af59b23d5400'], cutover: ['8c07379ed005fa27', 'abafd8ca28a8b04d'], runbook: ['6303ad42067a2ce0'], hypercare: ['8dfc1bd13e7cbdaf', 'c78eeb8da9b9e7f8'] },
  architecture: { review: ['8e035ca2ce40c038'], controls: ['d7cb417befd472a7'], adrs: ['bed11da273519f5e', 'f11c39b992f7625d'] },
  'data-mapping': { mapping: ['0cd9a27e7d9695f9', 'e6b3f2f768cca247'], code: ['229273795e8d91e0'], readiness: ['2522fb69b24f1200'], profile: ['50fbea324d331504'] },
  'change-training': { impacts: ['f19fb41ee8c1110f'], training: ['5a52a723e9b44cc3'], bilingual: ['70823718e78805bc'] },
};

// A stage definition as JSON with its keys sorted, so the order they were saved in doesn't matter.
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));
const stageHash = (stage) => crypto.createHash('sha256').update(canonical(stage)).digest('hex').slice(0, 16);
// Saving a workflow in the editor gives every stage `wordTemplate: ''` (no template), so a stage the person didn't change
// is also compared without it.
const asShipped = (stage) => { if (stage?.wordTemplate !== '') return stage; const { wordTemplate, ...rest } = stage; return rest; };
const isOutdated = (pipelineId, stage) => { const old = OUTDATED_STAGES[pipelineId]?.[stage.id] || []; return old.includes(stageHash(stage)) || old.includes(stageHash(asShipped(stage))); };

function migratePipelines(saved, defaults) {
  const added = [], corrected = [];
  let changed = false;
  const pipelines = (Array.isArray(saved) ? saved : []).map((p) => {
    const d = (defaults || []).find((x) => x && p && x.id === p.id);
    if (!d || !Array.isArray(d.stages) || !Array.isArray(p.stages)) return p;
    const seen = Array.isArray(p.defaultStagesSeen) ? p.defaultStagesSeen : (FIRST_RELEASE_STAGES[p.id] || []);
    let fixed = false;
    const stages = p.stages.map((s) => {
      const now = s && d.stages.find((ds) => ds && ds.id === s.id);
      if (!now || !isOutdated(p.id, s)) return s;
      fixed = true; corrected.push({ pipelineId: p.id, stageId: s.id });
      return { ...now };
    });
    const has = (sid) => stages.some((s) => s && s.id === sid);
    d.stages.forEach((ds, i) => {
      if (!ds || !ds.id || has(ds.id) || seen.includes(ds.id)) return;
      // Put it after the nearest earlier built-in stage the pipeline still has, else before the nearest later one, else at the end.
      let at = -1;
      for (let j = i - 1; j >= 0 && at < 0; j--) { const k = stages.findIndex((s) => s && s.id === d.stages[j].id); if (k >= 0) at = k + 1; }
      for (let j = i + 1; j < d.stages.length && at < 0; j++) { const k = stages.findIndex((s) => s && s.id === d.stages[j].id); if (k >= 0) at = k; }
      stages.splice(at < 0 ? stages.length : at, 0, { ...ds });
      added.push({ pipelineId: p.id, stageId: ds.id });
    });
    const record = [...new Set([...seen, ...d.stages.map((s) => s && s.id).filter(Boolean)])];
    const same = Array.isArray(p.defaultStagesSeen) && p.defaultStagesSeen.length === record.length && record.every((x) => p.defaultStagesSeen.includes(x));
    if (stages.length === p.stages.length && same && !fixed) return p;
    changed = true;
    return { ...p, stages, defaultStagesSeen: record };
  });
  return { pipelines, changed, added, corrected };
}

module.exports = { migratePipelines, FIRST_RELEASE_STAGES, OUTDATED_STAGES, stageHash };
