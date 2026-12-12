# Plan 27: Start and follow workflows from chat

**Size:** small to medium (one session)
**Files:** `tools/lumen-mcp.js`, `lib/tool-labels.js`, `skills/lumen-guide/SKILL.md`, `lib/server/routes/runs.js` (shared helpers), `intents/71-ask-lumen-about-itself.md`, `intents/34-guided-lifecycle-runs.md`, `test/lumen-guide.test.js`
**Needs first:** nothing. Reuses [plan 22](22-workflow-autopilot.md)'s `startStage` if it exists.

## Intent
As a business user, I want to say "start the requirements workflow on these two files" or "where is the Payments run
up to?" in a chat, so that I can run and check workflows without leaving the conversation.

## Why
The Lumen agent can already *list* workflows (`lumen_list_workflows`) but can't start or report on a run. Users ask
about runs in chat anyway. Approvals must stay a deliberate click by a person, so this adds starting and reading only.

## Design
New tools on the `lumen` server. All of them go through the same validation as the HTTP routes. Pull the route bodies into
shared functions; don't call the HTTP API from the tool.
| Tool | Access | Does |
|---|---|---|
| `lumen_list_runs` | read | Runs with workflow, status for each stage, who approved what, and what is waiting for a person |
| `lumen_get_run` | read | One run: stages, decisions (with reasons, [plan 21](21-workflow-decision-reasons.md)), facts ([plan 20](20-workflow-computed-conditions.md)), output paths |
| `lumen_propose_run` | edit | Validates workflow, name and sources, then returns an **approval card**. The run is created only when the person clicks Apply (same pattern as `ado_propose_*`: `{"pending": id}` → `approval` event) |
| `lumen_start_stage` | edit | Proposes starting one ready stage, also through an approval card. **Never** with `override` |
- There are no tools to approve, decide, send back or skip. The tool descriptions say these are done on the run page, and give its link (`#/run/<id>`).
- Disabled for scheduled prompts, like Azure DevOps proposals.
- Friendly labels in `lib/tool-labels.js` ("Checking lifecycle runs", "Preparing a new run").
- A created run appears as a link card in the chat that opens the run page.

## Steps
1. Pull `createRun` and `startStage` out of `routes/runs.js` into `lib/server/lifecycle.js`. Existing tests must stay green.
2. Add the read tools, then the propose tools with approval cards (reuse the change-set approval flow).
3. List the tools in the skill's `readTools`/`writeTools`, and add labels.
4. Update intents 71 and 34.

## Acceptance checks
- "Where is the Payments run up to?" answers from `lumen_get_run` with the stage statuses and who approved each.
- Asking to start a run shows an approval card, and nothing is created until Apply.
- No tool can approve a stage or override a gate, and a test checks that the tool list contains no such tool.

## Out of scope
Approving stages from chat. Starting runs from Microsoft 365 Copilot or VS Code exports.
