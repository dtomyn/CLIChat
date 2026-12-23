# 102 — Retired built-in agents keep working

## Intent
As a business user opening the Agents page, I want one agent per kind of job, each clearly different from the next, so
that I can pick the right helper without comparing near-identical cards. When an agent I used is merged into another, my
old chats, workflows, schedules and prompts keep working and tell me where it went.

## Where
- No control of its own: it happens at start-up and whenever a stored agent id is used.
- A one-time notice at the top of the **Agents** page when a changed copy of a retired agent was kept.
- A line at the top of an old chat whose agent was retired.
- A line at the top of a reply from a Microsoft Foundry (Contoso) agent's regular twin, while Foundry is not set up.

## Inputs & controls
| Control | Effect |
|---|---|
| **Got it** (on the Agents page notice) | Dismisses the notice for good (`DELETE /api/retired-notice`). |

## Behaviour (as implemented)
- **The alias map.** `defaults/retired-agents.json` maps each retired id to `{ to, since, kind, name, category }`: `to` is the
  agent that does its work now, `kind` is `merged` (folded into another agent) or `prompt` (its starters became
  prompts; `to` is the agent those prompts use), `name` is the old agent's name for the notices, `category` the one it shipped with. Retired so far:

  | Retired | Now | Kind |
  |---|---|---|
  | Writing Polisher, Data Explorer | Lumen (prompts *More confident, still friendly*, *Update for executives*, *Polite follow-up*, *What's in my spreadsheets?*, *Outliers and why*) | prompt |
  | Requirements Coach | Requirements Refiner (prompts *Stories for a feature*, *Gaps and risks*, *Map a process*) | prompt |
  | Ask the Plan | Schedule Analyst | merged |
  | Cutover Coordinator | Release Manager (`release-readiness`) | merged |
  | Hypercare Analyst | Runbook & Hypercare (`runbook-writer`) | merged |
  | Security Documentation, CAE Evidence | Security Assessor (`security-control-mapper`) | merged |
  | Data Profiler, Mapping Analyst | Data Engineer | merged |
  | API Designer | Integration Designer (`interface-designer`) | merged |
  | ADR & Reuse Advisor, Inventory Keeper | Architecture Advisor (`architecture-reviewer`) | merged |

  The agent that takes over keeps its id, so most references needed no change.
- **Resolving an id** (`resolveAgentId(id, store)`): the id itself while the store has it (a copy the user kept wins
  over the alias); else the alias's `to`, followed at most 3 steps (A → B → C when B is retired later); else Lumen.
  It is used for a chat turn (`lib/server/chat.js`), a workflow stage's agent and check agent (saving a workflow,
  starting a stage, the traceability check, the Azure DevOps hand-off), workflow proposal cards, scheduled runs (they
  run as chat turns) and the Microsoft 365 Copilot prompt export. Stored chats, runs, schedules and guided tasks are
  never rewritten; the stored id stays as it was.
- **An agent that doesn't exist** (deleted by the user, or mistyped) is not a retired one. A chat with it is answered by
  Lumen, but a workflow needs its agent (`agentFor` finds none): saving says "Choose an available agent for …" and
  starting the stage or check says its agent is missing, rather than running it with Lumen.
- **In the browser** (`agentIdNow`): a pinned or recently used retired agent shows as the agent that took over, once;
  the person's own tasks and saved prompts for a retired agent are in the tabs under the message box of the new one; and
  an agent list in an editor (`agentOptionsHTML`) always has the agent in use selected, so saving never changes it by
  itself: the new agent for a retired id, a hidden Contoso agent on its own, **Deleted agent** for an unknown id.
- **Insights** shows chats with a retired agent under its old name ([19](19-see-usage-insights.md)).
- **Start-up** (`retire(store)`, right after the built-in update check of [81](81-update-built-ins.md), and again after
  a restore from a backup): for each retired id that is no longer shipped and still saved as a built-in:
  - unchanged by the user (its fingerprint is the one `data/builtins.json` recorded, a copy without a category counting
    as having the shipped one; only when none was recorded, no `updatedAt`): its file is removed and the id is added to `data/assistants.removed.json`, so it is never seeded back;
  - changed by the user, in Lumen or by editing the file: kept as the user's own agent (`builtin: false`, category **My agents**), and its id is added to
    `retiredNotice` in `data/builtins.json`.
  Either way its fingerprint is dropped. A second start finds nothing to do. **Restore defaults** never brings a
  retired agent back (it is not shipped).
- **The Agents page notice** lists each kept copy: "Lumen no longer ships *ADR & Reuse Advisor*. Your changed copy is
  kept under My agents. Its work is now done by *Architecture Advisor*." It shows until **Got it**.
- **An old chat** whose agent was retired (and not kept) shows, above its messages: "*Ask the Plan* is now part of
  *Schedule Analyst*, which answers in this chat." Its badge, colour and the agent pill show the new agent
  (`assistantById` follows the alias in the browser too).
- **Workflows.** Shipped workflows name the new agents (`defaults/pipelines.json`). A saved workflow whose stage is
  still exactly as it shipped gets the new agent at start-up (`OUTDATED_STAGES` in `lib/pipeline-migrate.js`); a stage
  the user changed keeps its old id and still runs, through the alias.
- **Tool rules live in the skills.** The rules that only the retired agents carried ("call `query_plan` with combined
  filters, never estimate", "lead with the rating", "never read raw rows", "every STTM row is Draft", …) moved nearly word for
  word into their skills' `SKILL.md`, under a heading named after the tool, so Lumen and the user's own agents follow
  them too (`test/skills-rules.test.js`).
- **Microsoft Foundry agents** are not merged: they stay separate and are hidden everywhere until the Foundry project
  address is set up ([76](76-agent-catalogue.md)). Each `contoso-*.json` has `foundry.fallback`, the regular agent that
  answers for it meanwhile, resolved like any stored id (so one named before a merge lands on the merged agent). When
  someone sends in an old Contoso chat, or a workflow stage or scheduled run names a Contoso agent, and the address is
  not set up (`configured()` of the Foundry engine), the turn runs with the fallback on the chat's normal engine. The
  reply starts with "Microsoft Foundry isn't set up, so *Schedule Analyst* answered instead of *Schedule Variance
  (Contoso)*.", stored on the message (`fallback: { from, to }`); a workflow stage also writes a `fallback` event to its
  run record. The chat keeps its Contoso agent, so it goes back to Foundry once Foundry is set up.
  Meanwhile the note under the message box names the normal engine, and the web switch is there, as in any other chat.
- **An approval** a Contoso agent is waiting for is never passed to its twin: while the address is not set up,
  **Approve** and **Reject** say to add it in Settings first, nothing is recorded and the card keeps waiting.

## Outputs
- `defaults/retired-agents.json` (shipped); `data/assistants.removed.json` and `data/builtins.json` (`retiredNotice`).
- `GET /api/status` adds `retiredAgents: { <old id>: { name, to } }` (every retired id the install no longer has) and
  `retiredNotice: [{ id, name, to, toName }]`; `DELETE /api/retired-notice` → `{ ok }`.
- A reply's `fallback: { from, to }`; the chat stream's `{ type: 'fallback', from, to }` event; run record event
  `fallback` ("Microsoft Foundry isn't set up, so … answered instead of …").

## Acceptance criteria
- A chat, a workflow stage and a scheduled-style chat that name a retired id run with the new agent's instructions and
  skills; the stored id is unchanged (`test/retired-agents-runtime.test.js`).
- An unchanged saved copy is removed and listed as removed; a changed one is kept under My agents with a pending notice;
  a second start does nothing; Restore defaults brings none back (`test/retired-agents.test.js`).
- Every alias and every `foundry.fallback` names a shipped regular agent, directly or through an alias; no retired id
  still ships; no shipped file other than `retired-agents.json` names a retired id (Contoso fallbacks aside).
- A saved workflow from before a merge gets the new agent; one the user edited keeps theirs
  (`test/pipeline-migrate.test.js`).
- Without a Foundry address a Contoso chat is answered by its twin with the note stored, and with one it runs in
  Foundry; a workflow stage's run record says so (`test/retired-agents-runtime.test.js`).

## Limits
- Exports made before the change (Microsoft 365 Copilot agents, VS Code agent packs) live outside Lumen and still name
  the old agents; they are not changed.
- A guided task or prompt in a team library ([80](80-shared-team-library.md)) that names a retired id is shown with the agent
  that took over when it runs, but the shared file is not changed.
- Films and their recordings are regenerated by `scripts/make-*.js` and `film/`; a recorded answer that names an old
  agent still plays.

## Source
`defaults/retired-agents.json`, `lib/retired-agents.js` (`resolveAgentId`, `agentFor`, `retiredInfo`, `retire`,
`notice`, `clearNotice`), `lib/store.js` (`forget`), `server.js` (start-up), `lib/server/routes/backup.js`,
`lib/server/routes/core.js` (`GET /api/status`, `DELETE /api/retired-notice`), `lib/server/chat.js` (`runTurn`:
alias and Foundry fallback), `lib/server/lifecycle.js`, `lib/server/routes/runs.js`, `lib/server/workflow-decisions.js`,
`lib/server/run-audit.js` / `run-record.js` (`fallback`), `lib/copilot-export.js`, `lib/pipeline-migrate.js`
(`OUTDATED_STAGES`), `providers/foundry-agents.js` (`configured`), `agents/contoso-*.json` (`foundry.fallback`),
`skills/*/SKILL.md` (tool rules), `public/js/state.js` (`retiredAgent`, `assistantById`), `public/js/chat.js`
(`retiredNoteHTML`, `fallbackNoteHTML`), `public/js/streaming.js`, `public/js/agents.js` (`retiredNoticeHTML`),
`public/js/state.js` (`agentIdNow`, `agentOptionsHTML`, `runsInFoundry`), `public/js/sidebar.js`, `public/js/prompt-lab.js`,
`public/js/composer.js`, `lib/server/insights.js`, `test/retired-agents.test.js`, `test/retired-agents-runtime.test.js`,
`test/retired-agents-page.test.js`, `test/skills-rules.test.js`, `e2e/agent-search.spec.js`, `test/pipeline-migrate.test.js`.
