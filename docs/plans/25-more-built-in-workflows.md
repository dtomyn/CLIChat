# Plan 25: More built-in workflows

**Size:** medium (one session, plus a check of each workflow against the real engine)
**Files:** `defaults/pipelines.json`, `lib/pipeline-migrate.js` (only if existing installs should get them), `samples/` via `scripts/make-*.js`, new intents for each workflow or a section in `intents/34-guided-lifecycle-runs.md`, `test/pipeline-defaults.test.js`
**Needs first:** nothing. Each workflow below uses agents that already exist in `agents/`.

## Intent
As a delivery lead, I want ready-made workflows for the other delivery phases, and one that shows a decision, so that
I can run governed hand-offs beyond requirements without designing a workflow from scratch.

## Why
Only one workflow ships (`aidlc`, "Requirements to stories"), and it uses neither decisions nor branches. The agents for
release, architecture, data and security work already exist, but users would have to wire them together themselves.
A built-in workflow that makes a decision is also the best way to show off that feature (see `film/make_workflow.py`).

## Workflows

| id | Name | Stages (agent) | Shows |
|---|---|---|---|
| `change-triage` | Change request triage | Assess the change (**Change Impact Analyst**, choices *Minor* / *Major*) → *Major only:* Architecture review (**Architecture Reviewer**) → *Major only:* ADR (**ADR & Reuse Advisor**) → Stories (**Story Writer**) → Test cases (**Test Designer**, optional) | Decisions, conditions |
| `release` | Release readiness to hypercare | Readiness check (**Release Readiness**, choices *Go* / *No go*) → *Go:* Cutover plan (**Cutover Coordinator**) → *Go:* Runbook (**Runbook Writer**) → *Go:* Hypercare plan (**Hypercare Analyst**) | Go/no-go branch |
| `architecture` | Architecture review to decisions | Review (**Architecture Reviewer**) ∥ Security controls (**Security Control Mapper**) → ADRs (**ADR & Reuse Advisor**, after both) → Gate pack (**Gate Pack Assembler**) | Side-by-side stages, waiting on two |
| `data-mapping` | Source to target | Profile (**Data Profiler**) → Mapping (**Mapping Analyst**) → Pipeline code (**Data Engineer**) → Pipeline readiness (**Pipeline & Environment Readiness**) | Long sequential chain |
| `change-training` | Change impact to training | Impacts (**Change Impact Analyst**) → Training materials (**Training Content**) → Bilingual review (**Bilingual Reviewer**, optional) | Optional stage |

Each prompt references `{{sources}}`/`{{prev}}`, names its output (`01-…md` numbering), and points at the matching
skill's tools. Word templates are set only where a sample template exists.

## Steps
1. Write the five definitions. `validatePipeline` must accept each one (a test loops over `defaults/pipelines.json`).
2. Decide whether existing installs get them. `defaults/` is copied only on first run, so add a one-time migration
   in `lib/pipeline-migrate.js` that adds missing built-in workflow *ids* and never touches existing ones.
3. Add a small sample source for each (a change request, a release checklist…) via the samples script, so each can be tried at once.
4. Run each workflow once with the real engine. Adjust prompts where an agent ignores the output path or the decision line.
5. Document them in intent 34 (the table of built-in workflows), or as one new intent each.

## Acceptance checks
- Every built-in workflow passes `validatePipeline`, and every agent it names exists in `agents/`.
- A fresh install lists all six workflows. An existing install gains the five new ones once, and a deleted one is not brought back.
- In `change-triage`, approving *Minor* skips Architecture review and ADR.

## Decisions to confirm with the owner
- Whether to add workflows to existing installs automatically. **Default:** yes, once, with the same "never re-add a
  removed one" rule that `migratePipelines` already applies to stages.
