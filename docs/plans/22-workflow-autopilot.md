# Plan 22: Autopilot up to the next gate

**Size:** medium (one to two sessions)
**Files:** `lib/server/lifecycle.js`, `lib/server/routes/runs.js`, `public/js/runs.js`, `public/js/main.js` (rail badge), `public/index.html`, `public/app.css`, `intents/34-guided-lifecycle-runs.md`, `test/workflow-autopilot.test.js`
**Needs first:** nothing. Works better with [plan 20](20-workflow-computed-conditions.md) (computed gates).

## Intent
As a delivery lead, I want ready stages to start on their own and only the stages I mark as gates to wait for me, so
that a long workflow runs while I do other work and I'm only called back when my judgement is needed.

## Why
Today "Nothing starts by itself: a person still starts each stage." In a 6-stage workflow with side-by-side branches,
that means a lot of clicking, and it means checking back to see whether a stage has finished. Most organisations care
about a few named gates (for example, design sign-off), not every hand-off.

## Design

### 1. Settings
- In the workflow editor, each stage gets **Needs a person's approval** (`gate: true`). The default is on, so existing workflows
  behave as they do now.
- Run setup (`startNewRun`) gets **Run automatically until a gate** (`run.autopilot`), which is off by default.
- Stages with `gate: false` are **auto-approved** when they reach `review`, as long as:
  - the computed facts don't block them ([plan 20](20-workflow-computed-conditions.md)),
  - they made a decision (when they have choices), and
  - none of their inputs were unapproved.
  The stamp reads `> Approved automatically on <time> (autopilot started by <name>)`.

### 2. Engine
- Pull the `start` route body out into `startStage(run, defs, stageId, { override, by })` so the route and the autopilot
  share one set of gate rules.
- After any save that changes a stage status (`startRunTurn` completion, approve, skip, include), call `advance(run)`.
  It starts every `pending` stage whose dependencies are `approved`/`skipped`, but only when `run.autopilot` is on.
- Safety limits:
  - at most 3 stages running at once in a run;
  - autopilot pauses itself on any `rework` (with "Autopilot paused: <stage> needs attention"), on a failure, and when the
    engine is not available;
  - it never overrides an approval gate.
- Scheduled runs: none in this plan. A run is still started by a person.

### 3. Telling the person
- The **Lifecycle** rail item shows a count badge of stages waiting in `review` that need a person. The count comes from
  `GET /api/runs`, which the app already polls.
- The run list shows "Waiting for you: Functional design" on each run.
- No system notifications in this plan: the app has none today, and adding them is a separate decision.

## Steps
1. Refactor `startStage` out of the route without changing behaviour. The existing lifecycle tests must stay green.
2. Add the `gate` field and `run.autopilot`, with `advance()` and auto-approval for stages that aren't gates.
3. Add the pause rules and the rail badge.
4. Update intent 34 (Behaviour, Limits: "Stages never start by themselves" becomes conditional).

## Acceptance checks
- With autopilot on, a 3-stage workflow whose middle stage is a gate runs stage 1, auto-approves it, starts stage 2, and stops at review.
- With autopilot off, behaviour is identical to today.
- A stage that ends in `rework` pauses the run, and nothing else starts.
- Auto-approved stamps are clearly different from a person's approval.

## Decisions to confirm with the owner
- Should auto-approval be allowed at all, or should autopilot only *start* stages and leave every approval to a
  person? **Default:** allow it only for stages explicitly marked not to need a person.

## Out of scope
Running a workflow on a schedule. That can come later through `lib/scheduler.js` once autopilot is proven.
