# Plan 24: Run settings, output checks, person stages and sub-workflows

**Size:** large (three sessions, one for each phase)
**Files:** `lib/server/lifecycle.js`, `lib/server/routes/runs.js`, `lib/server/routes/pipelines.js`, `public/js/runs.js`, `public/app.css`, `intents/34-guided-lifecycle-runs.md`, `test/workflow-stage-kinds.test.js`
**Needs first:** nothing. Phase C uses [plan 22](22-workflow-autopilot.md)'s `startStage` refactor if it has been done.

## Intent
As someone who designs workflows, I want stages that take settings at run start, check their own output, wait for a
person's input, or run a whole other workflow, so that one workflow can describe real delivery work and not only a chain of agents.

## Why
Every stage today is "an agent writes a Markdown file". Real lifecycles have:
- steps that change from run to run (release name, audience, a regulator);
- outputs that must have certain sections;
- steps done by people (SME interviews, sponsor sign-off);
- smaller workflows reused inside bigger ones.

## Phase A: Run settings
- A workflow can declare `inputs: [{ id, label, required, choices? }]`, for example `release`, `audience` or `region`.
- Run setup shows them as fields. Their values are stored in `run.inputs` and filled into stage instructions as `{{input.release}}`.
- Validation: ids are simple names, there are at most 10, and each value is at most 200 characters with control characters removed.
- Conditions ([plan 20](20-workflow-computed-conditions.md)) may test a run setting: `{ input: 'region', is: ['EU'] }`.

## Phase B: Output checks
- A stage can list `requires: { headings: ['Scope', 'Open questions'], ids: 'FD-\\d+' , minWords }`.
- They are checked in code when the stage reaches `review`. Failures show on the stage, and **Approve** is refused
  until they are fixed or overridden with a reason (recorded, as in plan 20).
- The agent is told about the required headings in its prompt, so failures should be rare.

## Phase C: Person stages
- `kind: 'person'`: there is no agent and no chat. The stage shows its instructions and an **Upload or choose the file** control
  (inside the project folder, saved as the stage's output name), or a **Mark as done** box with a note.
- It goes to `review` when the file exists, and is approved like any other stage. Later stages use it as an input.
- Typical uses: "SME interview notes", "Sponsor sign-off letter".

## Phase D: Sub-workflows
- `kind: 'workflow', pipelineId`: starting the stage creates a child run with the parent's sources plus the stage's
  inputs, saved under `Lifecycle/<run>/<stage>/`.
- The child's last approved output becomes the parent stage's output. The parent stage goes to `review` when every child
  stage is approved or skipped.
- Sending the parent stage back sends the child's final stage back. Nesting is limited to one level, and a workflow can't contain itself.

## Acceptance checks
- `{{input.release}}` is replaced in every stage prompt, and a required setting left empty blocks run creation.
- A stage missing a required heading can't be approved without an override reason.
- A person stage reaches review when its file is uploaded, and the next agent stage gets that file pinned.
- A parent stage with a child workflow shows the child's progress, and approval follows the child's final approval.

## Decisions to confirm with the owner
- Whether uploads for person stages should copy the file in or only point at an existing file in the project folder.
  **Default:** point at an existing file, so no new upload route is needed.

## Out of scope
Stages that call external systems directly (Jira, ServiceNow). Azure DevOps hand-off already exists after approval.
