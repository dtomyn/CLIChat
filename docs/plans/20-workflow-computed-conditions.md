# Plan 20: Conditions and gates from computed facts

**Size:** large (two sessions)
**Files:** new `lib/server/stage-facts.js`, `lib/server/lifecycle.js`, `lib/server/routes/runs.js`, `public/js/runs.js`, `tools/traceability.js` (reuse), `intents/34-guided-lifecycle-runs.md`, `test/stage-facts.test.js`, `test/workflow-decisions.test.js`
**Needs first:** nothing.

## Intent
As a delivery lead, I want a stage to run, or a gate to block, based on facts Lumen counts in the outputs, such as
requirements with no design or open questions left, so that the workflow's route rests on cited evidence and not only
on what an agent said.

## Why
The project rule is that facts are computed in code with cited sources, and the AI writes only labelled narrative.
Decisions today come from the agent's `Decision:` line, which a person confirms. That works, but it is still the agent's
claim. A check like "every REQ-xx in the requirements is mentioned in the functional design" can be counted. The
[intent 34](../../intents/34-guided-lifecycle-runs.md) Limits also note that conditions can't combine several decisions or read a stage's output.

## Design

### 1. Stage facts (`lib/server/stage-facts.js`)
Facts are computed when a stage goes to `review`, and again on demand. Each fact has a value and its sources (`file:line`).
| Fact | Meaning |
|---|---|
| `uncoveredIds` | IDs (pattern set for each workflow, default `\b(BR|RR|REQ|FD|TD|US)-\d+\b`) in the stage's inputs that its output never mentions |
| `newIds` | IDs in the output that trace to nothing in the inputs |
| `openQuestions` | Lines under a heading named *Open questions* / *Assumptions* / *TBD*, or lines containing `TBD` / `TODO` |
| `wordCount`, `sections` | Basic shape, for output checks ([plan 24](24-workflow-stage-kinds.md)) |
| `trace` | When a traceability workbook is pinned, the summary from `traceability.analyze()` (orphans, gaps), with `Sheet!Cell` refs |
Facts are stored on the stage as `stage.facts = { computedAt, values, refs }`.

### 2. Conditions
- `when` gains a computed form: `{ fact: 'uncoveredIds', of: '<stage id>', op: '>' | '=' | '<', value: 0 }`.
- `when` gains combined forms: `{ all: [cond, …] }` and `{ any: [cond, …] }`, where each cond is a decision condition or a fact condition.
- A deciding stage can also have an **else** route: `when: { stage, otherwise: true }` runs when the decision is none
  of those named by the other stages that depend on it.
- `conditionRulesOut` becomes a small evaluator. `validatePipeline` checks that every referenced stage is above, and that every fact name and operator is known.

### 3. Gates
- A workflow's `gateCheck` gains `blockOn: [factCondition]`. While the condition holds, **Approve** shows the facts and needs
  **Approve anyway** with a reason, which is recorded as `stage.gateOverride = { by, at, reason }`.
- The AI traceability check stays advisory, as it is today. The computed gate is the blocking one.

### 4. UI
- The stage panel gets a **Facts** box: "3 requirements not covered: REQ-04, REQ-07, REQ-12". Each ID links to its line.
- Editor: **Runs only when** offers *a decision*, *a fact*, or *all/any of…*.

## Steps
1. `stage-facts.js` with the ID pattern, the open-question scan and tests on fixture Markdown.
2. Compute facts in `startRunTurn` and in the stage-chat follow-up path (`lib/server/chat.js`) when a stage goes to `review`.
3. Extend the `when` validation and evaluator, keeping the existing decision-only shape working unchanged.
4. Add the blocking gate and the override. Then the UI.
5. Update intent 34 and its Limits.

## Acceptance checks
- A functional design that misses REQ-07 shows it under Facts with the file and line where REQ-07 appears in the inputs.
- A stage set to run when `uncoveredIds > 0` is skipped once the design covers everything and the stage is approved.
- A blocked gate can't be approved without a reason. The reason and name are stored.
- Workflows saved before this plan behave exactly as before.

## Decisions to confirm with the owner
- The default ID pattern, and whether each workflow can set its own. **Default:** each workflow can, with a sensible built-in pattern.

## Out of scope
Natural-language conditions judged by the AI. That is exactly what this plan replaces with counted facts.
