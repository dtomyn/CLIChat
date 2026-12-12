# Plan 21: Reasons for decisions

**Size:** small (half a session)
**Files:** `lib/server/lifecycle.js` (`readDecision`, `decisionPrompt`, `noteDecision`), `lib/server/routes/runs.js` (`decide`, `approve`), `lib/server/chat.js`, `public/js/runs.js`, `intents/34-guided-lifecycle-runs.md`, `test/workflow-decisions.test.js`
**Needs first:** nothing.

## Intent
As an approver, I want to see why the agent made a decision, and record my own reason when I change it, so that
anyone looking at the run later understands why the workflow took the route it did.

## Why
The **Decision** list shows *what* was chosen ("Chosen by the agent" / "Set by <name>") but not *why*. Reviewers have
to search the reply for the reasoning. If they overrule the agent, nothing records their reason. This is cheap to add,
and it makes the run record ([plan 23](23-workflow-run-record.md)) and the gate pack much more useful.

## Design
- `decisionPrompt` also asks for one line `Because: <one sentence>` straight after the `Decision:` line.
- `readDecision` returns `{ choice, reason }`. The reason is the `Because:` line that follows the chosen `Decision:`
  line, trimmed to 300 characters with Markdown marks removed. A missing reason is allowed.
- New stage field `decisionReason`. It is cleared wherever `decision` is cleared today: on start, on Send back, and on a
  cascaded send-back.
- `decide` accepts an optional `reason` (up to 300 characters). When a person changes the agent's choice, the panel asks
  "Why are you changing it?" and shows the agent's reason for comparison.
- Approval copies the decision and reason into the output stamp's second line:
  `> Decision: No security review. Because: no personal data is stored.`
  `stampOutput` and the stamp-removal regexes in `routes/runs.js` must handle the two-line stamp.

## Steps
1. Parse `Because:` in `readDecision`, with tests (Markdown marks, missing line, a reason that belongs to an earlier `Decision:`).
2. Store it, clear it alongside `decision`, and accept `reason` in `decide`.
3. Show it in the Decision panel and the stamp.
4. Update intent 34.

## Acceptance checks
- An agent reply ending `Decision: No security review` / `Because: no personal data` shows that reason in review.
- A person who changes the decision can enter a reason, and it is recorded with their name.
- Send back clears the reason. Old runs without a reason still render.

## Out of scope
Asking for a reason on every approval (not only decisions). Plan 23 can add approval comments.
