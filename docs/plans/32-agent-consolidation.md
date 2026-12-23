# Plan 32: Fewer, clearer agents

**Size:** large (three to four sessions, in phases that each ship on their own)
**Files:** new `defaults/retired-agents.json`, new `lib/retired-agents.js`; changes to `agents/*.json` (merged,
renamed or removed), `skills/ms-project/SKILL.md`, `skills/release-cutover/SKILL.md`, `skills/data-engineering/SKILL.md`,
`skills/security-saa/SKILL.md`, `skills/architecture/SKILL.md`, `skills/integration-design/SKILL.md`, `lib/store.js`,
`lib/builtin-updates.js`, `lib/builtin-agents.js`, `lib/server/chat.js`, `lib/pipeline-migrate.js`,
`lib/server/exports.js`, `defaults/pipelines.json`, `defaults/recipes.json`, `defaults/prompts.json`,
`public/js/state.js`, `public/js/agents.js`, `public/js/home.js`, `tour/chapters/02-chat-and-stream.json`,
`tour/chapters/06-agents.json`; tests `test/retired-agents.test.js` (new), `test/builtin-updates.test.js`,
`test/pipeline-migrate.test.js`, `test/release.test.js`, `test/governance.test.js`, `test/openapi.test.js`,
`test/data.test.js`, `test/controls.test.js`, `test/team-library.test.js`; intents `76`, `81`, `04`, `24` and a new
`intents/102-retired-agents.md`
**Needs first:** nothing.

## Intent
As a business user opening the Agents page, I want one agent per kind of job, each clearly different from the next,
so that I can pick the right helper without comparing near-identical cards. When an agent I used is merged into
another, my old chats, workflows and prompts keep working and tell me where it went.

## Why
Lumen ships **63 built-in agents**: 40 that run on the installed AI engine and 23 `contoso-*` agents that run in
Microsoft Foundry. Skills, not agents, hold the capability (the tools), and 22 skills sit behind those 40 agents.
An assessment of the catalogue found four problems:

1. **Foundry twins.** 22 of the 23 Contoso agents do the same job as a regular agent (intent 76 calls each one the
   "native twin"). They only differ in where they run.
2. **Persona-only agents.** Writing Polisher and Requirements Coach have no skills. Data Explorer has only `excel`,
   which turns on by itself when a .xlsx or .csv is attached, so it is Lumen with a spreadsheet. These work better as
   prompts.
3. **Agents that share one skill.** Several groups run on exactly the same skills and differ only in which starter
   prompt you'd pick: Architecture Reviewer and ADR Advisor; Interface Designer and API Designer; Data Profiler and
   Mapping Analyst; four Release agents on `release-cutover`; three Security agents on `security-saa`.
4. **Tool rules that live in the agent, not the skill.** Ask the Plan, Cutover Coordinator, CAE Evidence and Data
   Profiler are mostly "call this tool, report exactly what it returns, never estimate". Those rules only apply when
   that agent is chosen. Lumen and the user's own agents use the same tools without them.

Problem 4 makes problem 3 hard to fix today: merging two agents means one set of instructions has to carry the rules
of both. Moving the rules into the skills first lets the merged agents stay short.

## Target catalogue

Regular agents go from 40 to **27** (26 if D5 folds Gate Pack Assembler in). No tool goes away: every tool stays in
its skill.

| Kind of job | Today | After | How |
|---|---|---|---|
| Everyday | Lumen, Program guide, Writing Polisher, Data Explorer | Lumen, Program guide | Writing Polisher and Data Explorer become prompts (Phase 3) |
| Analysis | Requirements Coach | (none) | Becomes prompts; its story writing is Story Writer's job and its gap-finding is Requirements Refiner's |
| Projects and plans | Project Partner, Schedule Analyst, Ask the Plan, Budget Controller | Project Partner, Schedule Analyst, Budget Controller | Ask the Plan's rules move into `ms-project`; its starters join Schedule Analyst |
| Delivery lifecycle | Refiner, Functional, Technical, Story Writer, Traceability | unchanged | Each is a gated stage with "don't do the next stage" rules |
| Quality | Test Designer, Test Planner, Defect Triage | unchanged | Different outputs (cases, strategy, triage) |
| Change and training | Change Impact Analyst, Training Content, Bilingual Reviewer | unchanged | |
| Release | Release Readiness, Cutover Coordinator, Runbook Writer, Hypercare Analyst | **Release Manager** (`release-readiness`), **Runbook & Hypercare** (`runbook-writer`) | Before go-live and on the night, then operations after it |
| Architecture | Architecture Reviewer, ADR Advisor, Gate Pack Assembler, Inventory Keeper | **Architecture Advisor** (`architecture-reviewer`), Gate Pack Assembler | ADR Advisor and Inventory Keeper merge in; inventory upkeep also becomes a scheduled prompt |
| Security | Control Mapper, Security Documentation, CAE Evidence | **Security Assessor** (`security-control-mapper`) | Map controls, write the SDD, check evidence: one flow, one skill |
| Data | Data Profiler, Mapping Analyst, Data Engineer | **Data Engineer** (`data-engineer`) | Profile, map, then build: one flow, one skill |
| Integration | Interface Designer, API Designer | **Integration Designer** (`interface-designer`) | ICDs and OpenAPI, same skills |
| Azure DevOps, Engineering | Backlog Helper, Developer Copilot, Test Automation Copilot, Pipeline Readiness | unchanged | |

The surviving agent keeps its **id** (shown in brackets) so most references need no change; only its name, tagline,
instructions and starters change.

## Decisions (recommended; confirm with the owner before building)

| # | Question | Recommendation | Why |
|---|---|---|---|
| D1 | What happens to a retired agent's saved copy? | **Unchanged by the user** (its fingerprint matches the one `builtin-updates` recorded): removed at start-up. **Customized**: kept, turned into the user's own agent (`builtin: false`, category **My agents**), with a one-time notice: "Lumen no longer ships *ADR Advisor*. Your changed copy is kept under My agents. Its work is now done by *Architecture Advisor*." | Never throw away a user's edits; never leave a stale built-in that no longer gets updates. |
| D2 | Old chats, workflow runs, schedules and prompts that name a retired id | **Resolve at use time through an alias map** (`defaults/retired-agents.json`: `{ "adr-advisor": "architecture-reviewer", … }`). Stored data is not rewritten, except shipped workflows, which `pipeline-migrate.js` already upgrades. | Rewriting every chat file is slow and risky. Today a missing id silently falls back to Lumen (`lib/server/chat.js`); the alias gives the right agent instead. |
| D3 | A customized copy (D1) still exists under the old id | The user's copy wins over the alias: the id resolves to their agent. | They kept it on purpose. |
| D4 | Persona agents: prompts or a skill? | **Prompts** in `defaults/prompts.json`, under the categories they had ("Writing", "Analysis"). Requirements Coach's process-map starter becomes a prompt for Lumen. | They carry no tools, so a skill adds nothing. Prompts are where users already look for "make this email more confident". |
| D5 | Fold Gate Pack Assembler into Architecture Advisor too? | **No, keep it.** It builds a pack from approved work and is a stage in the architecture workflow. | Distinct output, used as a workflow stage. Revisit after Phase 4. |
| D6 | Sidebar default (fresh install shows Requirements Coach, Project Partner, Schedule Analyst, Ask the Plan) | **Requirements Refiner, Project Partner, Schedule Analyst, Story Writer.** | Two of today's four are retired. |
| D7 | Foundry twins | **Decided (owner): they stay separate agents, hidden unless Foundry is set up.** No merging into the regular agents and no aliases for `contoso-*` ids. Phase 5 covers the remaining details. | The twins run a different engine with different inputs and results; hiding them until Foundry is set up removes the clutter for everyone else. |
| D8 | Merged agents' instructions | **At most about 900 characters**, the size of the longest agents today. Each job's rules go in the skill (Phase 2); the agent says who it is, the order of the flow, and which starter does what. | Long merged instructions dilute every rule in them. |

## Design

### Retired agents (`lib/retired-agents.js`, `defaults/retired-agents.json`)
- `defaults/retired-agents.json`: `{ "<old id>": { "to": "<new id>", "since": "<version>", "kind": "merged" | "prompt" } }`.
  For `kind: "prompt"`, `to` is the agent that runs the replacement prompts (`lumen`, `requirements-refiner`).
- `resolveAgentId(id, store) → id`: the id itself when the store has it (this covers D3); else the alias's `to`,
  followed at most 3 steps, so that A → B → C works when B is later retired too; else `'lumen'` (today's behaviour).
- `retire(store, recorded) → { removed: [id], kept: [id] }`: runs once at start-up after `builtinUpdates.sync`. It
  uses the same fingerprint test as `builtin-updates.plan` (`fingerprint(mine) === recorded.agents[id]`, or no
  `updatedAt` on an install from before fingerprints). A removed id is added to `<collection>.removed.json` so that
  `store.js` never seeds it back. A kept copy gets `builtin: false` and `category: 'My agents'`, and its id is noted in
  `data/builtins.json` under `retiredNotice` so the notice shows once.
- `lib/server/chat.js`: `teamLibrary.agent(conv.assistantId)` → `teamLibrary.agent(resolveAgentId(conv.assistantId))`.
  The same call goes wherever a stored agent id is turned into an agent: workflow stages (`assistantId`,
  `checkAgent`), recipes, schedules and the M365 Copilot export.
- **Restore defaults** (`store.js`) leaves retired ids out of the restored set.

### Skills take the tool rules (Phase 2)
Each rule moves word for word into the skill's SKILL.md, under a heading named after the tool, so it applies to every
agent that has the skill:

| Skill | Rules moved from |
|---|---|
| `ms-project` | Ask the Plan: `query_plan` first with combined filters, say which filters were used, never estimate or round, ask when the question is ambiguous |
| `release-cutover` | Cutover Coordinator: `cutover_status` with a time, lead with rating · done/total · projected finish, `snapshot: true`, never change the run-sheet. Runbook Writer and Hypercare Analyst: their output rules |
| `security-saa` | CAE Evidence and Security Documentation: how evidence findings and the SDD are reported |
| `data-engineering` | Data Profiler: report findings exactly, the masking rules, never read raw rows to get around them. Mapping Analyst: the review-first STTM rules |
| `architecture` | ADR Advisor: ADR format and reuse-before-build. Inventory Keeper: the inventory rules |
| `integration-design` | API Designer: the OpenAPI standards, the mock and stubs |

The agents keep working unchanged during Phase 2, because a rule now appears in both places. Phase 4 then removes it
from the agent.

## Tasks

Test-first: write the test, see it fail, make it pass. Run `npm test` after each task, and `npm run test:e2e` after
Tasks 4, 6 and 7.

### Phase 1: retirement without retiring anything
**Task 1: alias map and resolution.** `test/retired-agents.test.js`:
- `resolveAgentId('adr-advisor')` with no saved `adr-advisor` returns `'architecture-reviewer'`.
- When the store has a saved `adr-advisor`, it returns `'adr-advisor'` (D3).
- A → B → C returns C; a loop returns `'lumen'`; an unknown id returns `'lumen'`.
- Every `to` in `defaults/retired-agents.json` names a shipped agent, and no retired id is still shipped.

Ship with an empty map, so nothing changes yet.

**Task 2: start-up retirement.** Tests on a temp data folder: an unchanged copy is removed and listed in
`assistants.removed.json`; a customized copy is kept with `builtin: false`, `category: 'My agents'` and a pending
notice; a second start-up does nothing; Restore defaults does not bring back a retired id.

**Task 3: every lookup goes through `resolveAgentId`.** Tests: a chat whose `assistantId` is retired runs with the
target agent's instructions and skills; a workflow stage and a schedule naming a retired id do the same. Add the
notice to the Agents page (`public/js/agents.js`) and to the chat header of an old chat ("*ADR Advisor* is now part of
*Architecture Advisor*").

### Phase 2: rules into skills
**Task 4.** Move the rules in the table above. Test (new `test/skills-rules.test.js`): each listed SKILL.md
contains the moved headings, and `promptFor` includes them for any agent with that skill, including Lumen.

### Phase 3: personas become prompts
**Task 5.** Add the prompts (each starter of Writing Polisher, Requirements Coach and Data Explorer becomes one,
reworded where needed). Retire the three agents in `defaults/retired-agents.json` (`kind: "prompt"`). Update the
sidebar default (D6), `defaults/recipes.json` (the recipes that name `writing-polisher` or `requirements-coach`), the
tour chapters `02-chat-and-stream.json` and `06-agents.json`, and `test/team-library.test.js`. Test: a fresh install
lists none of the three; the new prompts exist and name an agent that is shipped.

### Phase 4: merges
**Task 6.** One group per commit, in this order: Release, Security, Data, Integration, Architecture, then Ask the Plan
into Schedule Analyst. For each group:
- rewrite the surviving agent (name, tagline, instructions within D8, the union of starters cut to four or five);
- add the retired ids to `defaults/retired-agents.json`;
- update `defaults/pipelines.json` and add a `pipeline-migrate.js` step for saved shipped workflows (test in
  `test/pipeline-migrate.test.js`: a saved workflow from before the change gets the new `assistantId`; one the user
  edited keeps theirs and still runs, through the alias);
- update `defaults/recipes.json`, `lib/server/exports.js` (demo and sample agent lists), `public/js/home.js` (the data
  sample starts with `data-engineer`), and the domain tests that name the old ids (`release`, `controls`, `data`,
  `openapi`, `governance`, `builtin-updates`).

Test per group: no shipped file other than `retired-agents.json` names a retired id (a grep-style test over
`agents/`, `defaults/`, `lib/`, `public/` and `tour/`).

**Task 7: docs and counts.** Update intent 76 (the count of 62, the categories in use, the sidebar default), intent 81
(retired built-ins), intents 04 and 24 (Ask the Plan, the demo agents), `CATEGORIES` and `AGENT_CATEGORIES` if a
category ends up empty (Analysis), and write `intents/102-retired-agents.md`. Films and their recordings are left
alone: they are regenerated by `scripts/make-*.js` and `film/`, and a recorded answer naming an old agent still plays.

### Phase 5: Foundry agents stay separate and hidden until set up
Decided by the owner: the 23 `contoso-*` agents are **not** merged into the regular agents. They stay as they are,
and are hidden unless the Microsoft Foundry project address is set up (`foundryReady()`). Today that already holds
for **All**, the category tabs, the sidebar default and the agent pickers (intent 76).

**Task 8.** Close the remaining gaps once the open questions below are answered, and add tests in
`e2e/` for the hidden state (no Foundry address: no Contoso card outside the agreed places, no Contoso agent in any
picker) and the shown state (address set: the cards and pickers list them). Phases 1–4 don't touch the Contoso
files, except that each one's `category` keeps matching its regular twin's category after a merge (a test checks
every Contoso agent's category is in `CATEGORIES`).

Open questions (asked one at a time; answers recorded here):
- Q1: while Foundry is not set up, does the **Microsoft Foundry** tab on the Agents page (with its "Add the address in
  Settings" link) still show, or is it hidden too? **Answer: hide it too.** `agentTabs` (`public/js/agents.js`) leaves
  the tab out unless `foundryReady()`, like any empty tab. The search exception for that tab in intent 76 goes away, and
  so does its **Open Settings** link: the only way in is **Settings → Microsoft Foundry project**, which stays. If the
  tab is open when Foundry stops being ready (address removed), the page falls back to **All**. Tests: no Foundry tab
  and no Contoso card anywhere on the Agents page, search included, without an address; the tab and its 23 cards with
  one. Update intents 73 and 76.
- Q2: while Foundry is not set up, do Contoso agents the user pinned or used before still show in the sidebar and in
  the pickers (as the current agent of a chat, workflow stage or guided task)? **Answer: hide them everywhere.**
  `pinnedAgentIds` (sidebar, recently used included) and `pickableAgents` / `agentOptionsHTML` (`public/js/state.js`)
  leave out every Foundry agent unless `foundryReady()`, with no exception for pinned or current. Pins are kept in
  settings, not removed, so they come back when Foundry is set up again. Old chats with a Contoso agent still open and
  can be read. Tests: with a pinned and a recently used Contoso agent and no address, neither is in the sidebar or any
  picker; with an address, both are back.
- Q3: while Foundry is not set up, what happens when someone sends in an old Contoso chat, or a workflow stage or
  scheduled prompt that names a Contoso agent runs? **Answer: use the regular twin.**
  - Each `contoso-*.json` gains `foundry.fallback: "<regular agent id>"` (table below). `lib/server/chat.js`: when the
    agent has `foundry.agent` and Foundry is not ready, run the turn with
    `resolveAgentId(foundry.fallback)` instead, on the chat's normal engine. `resolveAgentId` (Phase 1) means a
    fallback named before a Phase 4 merge still lands on the merged agent. The stored `assistantId` is not changed, so
    the chat goes back to the Contoso agent once Foundry is set up.
  - Changing engine already replays the history through `historyPrompt` when the engine has no saved conversation
    for the chat, so the twin sees the earlier turns. Attached files go to the twin as normal attachments; the
    `foundry.inputs` rules don't apply.
  - The reply starts with a note, stored on the message so it stays visible: "Microsoft Foundry isn't set up, so
    *Schedule Analyst* answered instead of *Schedule Variance (Contoso)*." Workflow stages and scheduled runs put the
    same line in the stage output and the run record.
  - Phase 1's check that every retired-agent target is shipped also checks every `foundry.fallback`.
  - Tests: no address → the turn runs with the fallback's instructions and skills, the note is stored, and
    `assistantId` is unchanged; with an address → Foundry runs as today; a fallback that names a retired id resolves
    to its replacement; a workflow stage and a schedule fall back in the same way.

| Contoso agent | Fallback (regular agent, id as it ships today) |
|---|---|
| business-requirements-refinement, functional-design, technical-design, story-writing, requirements-traceability | requirements-refiner, functional-designer, technical-designer, story-writer, traceability-analyst |
| architecture-review, architecture-decision-reuse, technical-inventory-maintenance | architecture-reviewer, adr-advisor, inventory-keeper (all resolve to Architecture Advisor after Phase 4) |
| gate-pack-assembly | gate-pack-assembler |
| security-control-mapping, security-documentation, cae-evidence | security-control-mapper, security-documentation, cae-evidence (all resolve to Security Assessor) |
| schema-mapping | mapping-analyst (resolves to Data Engineer) |
| interface-documentation | interface-designer |
| integrated-plan-qa, schedule-variance, delivery-scenario | ask-the-plan (resolves to Schedule Analyst), schedule-analyst, schedule-analyst |
| program-status-report, raid-capture, ado-to-plan-progress | project-partner |
| ado-backlog-qa-update | backlog-helper |
| knowledge-layer, knowledge-publishing-freshness | program-guide (it answers from the program's own documents through `program-knowledge`). Default; change on review. |

## Risks
- **Merged agents do each job less well.** D8 and Phase 2 address this. Check by running each old agent's starters
  against the merged agent with the `lumen-scratch` server before retiring the old one.
- **M365 Copilot and VS Code exports** made before the change still name the old agents. They live outside Lumen and
  are not changed; intent 102 says so.
- **Team library** (`lib/team-library.js`): a shared agent that is a customized copy of a retired built-in behaves
  like any user agent. Covered by D1 and D3.
- **The real `data/` folder.** Verify with `lumen-scratch` (throw-away data) first, then on a copy of a real data
  folder through `LUMEN_DATA`.
