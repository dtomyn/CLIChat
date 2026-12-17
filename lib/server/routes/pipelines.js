// Lumen server: Lifecycle workflow definitions.
const store = require('../../store');
const { json, send } = require('../http-util');
const { DEFAULT_PIPELINES, stageWordTemplate, validatePipeline } = require('../lifecycle');
const { runsUsingMessage, unfinishedRunsUsing } = require('../sub-workflows');
const { draftPipeline } = require('../pipeline-draft');

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  if (resource === 'pipelines') {
    if (m === 'GET' && !rid) return send(res, 200, store.pipelines.all().map((p) => ({ ...p, builtin: DEFAULT_PIPELINES.some((d) => d.id === p.id), stages: p.stages.map((s) => ({ ...s, wordTemplate: stageWordTemplate(p.id, s) })) })));
    // "Draft it" (intent 77): a suggested workflow for the editor to fill in; nothing is saved.
    if (m === 'POST' && rid === 'draft' && !action) {
      const { description } = await json(req); // outside the try: a bad request is answered as such (server.js)
      try { return send(res, 200, await draftPipeline(description)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (m === 'POST' && !rid) {
      const { pipeline, error } = validatePipeline(await json(req));
      if (error) return send(res, 400, { error });
      if (store.pipelines.all().length >= 100) return send(res, 400, { error: 'You can save up to 100 workflows.' });
      return send(res, 200, store.pipelines.upsert({ ...pipeline, id: store.id() }));
    }
    if (m === 'PUT' && rid) {
      if (!store.pipelines.get(rid)) return send(res, 404, { error: 'Workflow not found.' });
      const { pipeline, error } = validatePipeline(await json(req), rid);
      if (error) return send(res, 400, { error });
      const existing = store.pipelines.get(rid);
      // upsert merges into the saved workflow, and validatePipeline leaves out run settings and an ID pattern the person
      // removed, so they are cleared explicitly (undefined is dropped when saved).
      return send(res, 200, store.pipelines.upsert({ inputs: undefined, idPattern: undefined, ...pipeline, ...(existing?.defaultStagesSeen ? { defaultStagesSeen: existing.defaultStagesSeen } : {}) }));
    }
    if (m === 'DELETE' && rid) {
      if (!store.pipelines.get(rid)) return send(res, 404, { error: 'Workflow not found.' });
      if (DEFAULT_PIPELINES.some((p) => p.id === rid)) return send(res, 400, { error: 'Built-in workflows cannot be deleted. You can still customize or duplicate them.' });
      // A workflow another workflow runs as one of its stages stays until that stage is changed.
      const user = store.pipelines.all().find((p) => p.id !== rid && (p.stages || []).some((s) => s.kind === 'workflow' && s.pipelineId === rid));
      if (user) return send(res, 400, { error: `"${user.name}" runs this workflow as one of its stages. Change that stage first.` });
      // An unfinished run keeps the workflow as it was when it started, so a stage of it may still run this one.
      const using = unfinishedRunsUsing(rid, store.runs.list());
      if (using.length) return send(res, 400, { error: runsUsingMessage(using) });
      store.pipelines.remove(rid);
      return send(res, 200, { ok: true });
    }
  }
};
