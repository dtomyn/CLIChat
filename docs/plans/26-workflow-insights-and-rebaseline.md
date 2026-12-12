# Plan 26: Workflow insights and re-baselining

**Size:** medium (two sessions, one for each part)
**Files:** `lib/server/insights.js`, `lib/server/routes/core.js` (`/api/insights`), `public/js/insights.js`, `lib/server/routes/runs.js`, `lib/server/lifecycle.js`, `public/js/runs.js`, `intents/19-see-usage-insights.md`, `intents/34-guided-lifecycle-runs.md`, `test/workflow-insights.test.js`
**Needs first:** [plan 23](23-workflow-run-record.md) (the audit log is the data source). Part B uses the ID scan from [plan 20](20-workflow-computed-conditions.md).

## Intent
As a delivery lead, I want to see where workflows slow down or get sent back, and to rerun a finished run when its
source requirements change, so that I can improve the agents and instructions that cause rework, and see which approved
documents a change affects.

## Part A: Insights across runs
A **Workflows** section on the Insights page, worked out from the audit logs (facts, not AI):
| Measure | Shown as |
|---|---|
| Time in each stage (running, waiting for review) | Median and slowest, for each workflow stage |
| Send-back rate | % of approvals later sent back, for each stage, with the most common stage that caused it |
| Overrides | Count of "Start anyway" and gate overrides, for each workflow |
| Decisions | How often each choice was made; how often a person changed the agent's choice |
| Rounds | Average review-loop rounds ([plan 19](19-workflow-review-loops.md)) |
Each number links to the runs behind it. A short "What to look at" note may be written by the AI, labelled as such,
and based only on these numbers.

## Part B: Re-baselining a run
- **Start a new version of this run** on a run that has approved stages:
  - choose updated source files;
  - Lumen creates `<run name> v2`, with the same workflow snapshot and links to v1 (`run.previousRunId`).
- **Impact preview** before any stage starts: compare the IDs in the old and new sources (REQ-xx added, removed, or
  changed text), then follow them through each approved output of v1. The result is "FD-03, FD-07 and TD-12 depend on
  changed requirements". Stages that no changed ID reaches are offered **Carry forward**: their v1 output is copied and
  marked as carried forward from an approved version.
- Carried-forward stages still need a person's approval in v2, with the v1 approval shown beside them.

## Steps
1. Insights aggregation from the audit logs, with tests on fixture logs.
2. The Insights page section.
3. Create run v2 linked to v1, with the ID diff and the reachability walk (`stageDependents` + ID scan).
4. Carry forward, then update intents 19 and 34.

## Acceptance checks
- A stage sent back in 2 of 4 runs shows a 50% send-back rate, linked to those two runs.
- Changing one requirement in v2 marks only the stages whose outputs mention it, and the others can be carried forward.
- Insights show nothing (not zeros) for workflows with no finished runs.

## Out of scope
Comparing performance across different engines or models. Cost tracking for each stage (the usage view already has cost for each chat).
