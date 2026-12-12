# Plan 19: Review loops in workflows

**Size:** medium (one to two sessions)
**Files:** `lib/server/lifecycle.js`, `lib/server/routes/runs.js`, `public/js/runs.js`, `public/app.css`, `intents/34-guided-lifecycle-runs.md`, `test/workflow-loops.test.js`, `e2e/` (one spec)
**Needs first:** nothing. Builds on decisions and conditions (`choices`, `when`).

## Intent
As a delivery lead, I want a reviewer stage to send work back to the stage that wrote it, with its findings attached,
so that an author agent and a critic agent can improve a design over a few rounds before a person has to step in.

## Why
Today a decision can only switch later stages on or off. The [intent 34](../../intents/34-guided-lifecycle-runs.md) Limits say
conditions "can't … send a run back to an earlier stage". Real reviews are loops: the Architecture Reviewer finds gaps,
the Technical Designer fixes them, and the reviewer looks again. Right now a person has to do that hand-off by hand,
copying findings between chats.

## Design

### 1. Workflow definition
- A stage with `choices` may add `loops: { choice, to, max }`. When the approved decision is `choice`, the run
  goes back to stage `to` instead of moving forward.
  - `to` must be a stage **above** the reviewer that the reviewer depends on, directly or through other stages. Check it with `stageDeps`.
  - `max` is 1 to 5 rounds (default 3).
- Validation goes in `validatePipeline`. The 400 messages follow the existing style, for example
  `"Architecture review" can only send work back to a stage it starts after.`
- Editor: under **Decision choices**, a **Sends work back** row lets you pick a choice and a target stage. The flow
  diagram (`flowHTML`) draws the loop as a curved dashed arrow back up to the target.

### 2. Run behaviour
- When a person **approves** the reviewer with the loop choice, the server runs the existing **Send back**
  (`rework`) on `to`. That moves `to` and everything between it and the reviewer to `rework`, including the reviewer.
- It then adds a feedback message to `to`'s stage chat. The message quotes the reviewer's output path and
  says "Address the findings in <file>, then save the output again." The reviewer's output is pinned to that chat.
- Each loop adds 1 to `stage.round` on the target. The run page shows "Round 2 of 3" on both stages.
- When `round` reaches `max`, the loop choice is no longer applied automatically. Approval then shows the dialog "This has been
  sent back 3 times. Continue anyway, or move on?" Both answers are recorded.
- A loop never starts a stage by itself. A person still presses **Run again**, unless autopilot ([plan 22](22-workflow-autopilot.md)) is on.
- Approving the reviewer with a non-loop choice works as it does today.

### 3. Stored data
- New fields `stage.round` and `stage.loopHistory: [{ at, by, from, findings }]`. Older runs lack them and default to round 1.
- The feedback prompt and the reviewer's output path are kept, so the run record ([plan 23](23-workflow-run-record.md)) can show each round.

## Steps
1. Add `loops` validation and a `loopTarget(defs, stageId, decision)` helper, with unit tests for invalid targets.
2. In the `approve` route, apply the loop: reuse the rework code (pull it out of the route into `sendBack(run, defs, id)`
   first), increase the round, and post the feedback turn with `runTurn` without waiting for it.
3. Show the round counter and the loop arrow in `renderRun` / `flowHTML`, and add the editor row.
4. Update intent 34: Behaviour, Limits and Acceptance criteria.

## Acceptance checks
- A reviewer that approves "Needs changes" sends the designer back to `rework`, with a feedback message in its chat
  that names the review file.
- After `max` rounds, approving with the loop choice asks the person instead of looping again.
- Stages on other branches are unaffected. A loop to a stage the reviewer doesn't depend on is refused on save.

## Decisions to confirm with the owner
- Should the loop send-back keep the target's earlier approval stamp in its file history (v1, v2…) or overwrite it?
  **Default:** overwrite, as Send back does today. Plan 23 keeps the history.

## Out of scope
Loops chosen by the agent without a person approving the decision. Loops across two workflows.
