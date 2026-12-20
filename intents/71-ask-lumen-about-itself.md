# 71 — Ask Lumen about its own agents, prompts and features

## Intent
As a business user with many agents, prompts and workflows, I want to ask Lumen in plain language what it has and
how to use it ("which agent handles RAID logs?", "do I have a prompt for status reports?", "what runs every week?"),
so that I don't have to browse the sidebar and prompt gallery to find the right one. I also want to ask where a
lifecycle run is up to, or to start a run or a stage, without leaving the chat (plan 27).

## Where
Any chat, with any agent. The **Ask about Lumen** skill is switched on for every chat automatically, so it
doesn't need to be added to an agent.

## Inputs & controls
- A question typed in the chat. No setup is needed.
- It works with every **What can Lumen do?** setting, including **Just chat**. It reads Lumen's own library,
  never the user's files.
- **Apply** / **Discard** on a **Lifecycle** Approve card in the reply, when the AI proposed starting a run or a stage
  (only with **Can edit files**, and never in a scheduled prompt). Then **Open the run** opens the run page.

## Behaviour (as implemented)
- Each chat turn adds the `lumen-guide` skill, which provides the `lumen` tool server.
- Tools: `lumen_overview` (counts, most used, never-used prompts, categories), `lumen_list_agents` (filter by words
  or skill), `lumen_list_prompts` (filter by words or agent), `lumen_list_workflows`, `lumen_list_schedules`,
  `lumen_list_skills` (built-in skills and your own, which are marked as made by the person using this computer),
  `lumen_get_item` (full agent instructions, prompt wording, workflow stages or schedule)
  and `lumen_how_to` (searches these intent guides, without their Source sections). The same server has
  `read_skill_file`, used by your own skills ([101](101-add-your-own-skills.md)).
- Lifecycle runs (plan 27), read from the saved runs: `lumen_list_runs` (each run's workflow, progress, each stage's
  status in plain words such as "ready to start" or "ready for review", who approved it and whether autopilot did,
  whether the run runs automatically, "waiting for you" stages, its project folder and whether that is this chat's
  (`inThisChatsProjectFolder`), and its link `#/run/<id>`; filter by words) and
  `lumen_get_run` (one run by id or name; runs in different project folders can share a name, so a name finds the run
  in this chat's project folder first, and words of a name the newest run whose name has them, in this folder first: also each decision with its reason and who made it, the counted facts,
  approvals given despite a blocking check, what a stage's output lacks (`outputLacks`, from its output checks), output
  files relative to the project folder, its sources, and the run settings it was given). `lumen_overview`
  also counts runs and stages waiting for a person.
- Proposals (plan 27; `writeTools`, so only with **Can edit files**): `lumen_propose_run` (workflow by id or exact name,
  run name, source files relative to the chat's project folder, optional `autopilot`, optional `inputs` with the
  workflow's run settings, a one-line reason) checks the workflow, cleans the name as the run setup does, checks the run
  settings as the run setup does (a required one missing, a value outside its choices or over 200 characters, or a name the
  workflow lacks is refused; `cleanRunInputs` in `lib/server/run-inputs.js`), checks each file is inside the project folder and that
  `Lifecycle/<name>/` doesn't exist yet. `lumen_start_stage` (run, stage by id or name) checks the stage is `pending` or
  `rework`, that the stages it starts after are approved or skipped, and that the run is in the chat's project folder;
  otherwise it says who needs to approve what on the run page (or that the run is in another folder). Neither creates or starts anything: each stages a proposal in `data/lumen-pending/<chat>/lp-<id>.json`
  (24 hours) and returns `{"pending": "lp-…"}`, which the engine turns into an Approve card, the same way as Azure
  DevOps changes ([39](39-approve-ado-changes.md)). The card shows the workflow, run name, folder, source files, stages,
  each run setting ("Run setting: <label>", or "not set") and whether it runs automatically (or the stage, its agent, or
  "Runs the workflow <name>" for a stage that runs another workflow, the run's folder and where the stage is now). Its title and rows are worked out on
  the server from the proposal's request, the same values Apply uses (`describeProposal`), never from text the tool wrote.
- **Apply** (`POST /api/chat/<id>/approvals/lp-…`, `lib/server/workflow-decisions.js`) creates the run through the
  same `createRun` as the run setup (named after the person in Settings; autopilot needs that name) and, with
  autopilot, lets it advance just after answering; or starts the stage through `startStage`, never with `override`. A
  run is created only in the chat's own project folder: a request for another folder is refused. Likewise a stage is
  started only when its run is in the chat's project folder (409 "This chat's project folder isn't the folder of the run
  …"). If the run changed
  meanwhile (a stage was sent back, the folder now exists, no name is set), the error shows and the card stays
  pending. **Discard** creates nothing. Either way the outcome is told to the AI on the chat's next turn. **Apply all**
  doesn't include these cards, and isn't shown on them (only on Azure DevOps cards).
- There is no tool to approve, decide, send back, skip or override a stage; the tool descriptions say these are done
  by a person on the run page and give its link. The tool server hides the proposal tools when the chat can't edit
  files, the turn is a scheduled prompt, or the chat is one a lifecycle stage (or its check) runs in
  (`LUMEN_NO_PROPOSALS=1`); those turns filter them out of the allowed tools as well. Only the `office` and `ado`
  tools' results become file cards.
- Usage (number of chats per agent, runs per prompt, last used) is counted from saved chats. A prompt counts as
  used when it was started from the prompt gallery or by a schedule.
- Word filters require every word to match, and matches in the name rank first.
- The skill tells the AI to answer from these tools, not from memory, and to name items exactly as they appear
  in the app.
- In **Just chat**, other skills' file tools stay off. Only the `lumen` tools load.

## Outputs
A normal chat reply. Progress shows lines such as "Looking through your prompts matching “raid”", "Checking lifecycle
runs" or "Preparing a new run for your approval". A proposal adds an Approve card; once applied it says "Created the
run "<name>"" (or "Started "<stage>" in the run "<name>"") with an **Open the run** link.

## Acceptance criteria
- Asking "which agents use Excel?" lists the agents whose skills include `excel`.
- A prompt started twice from the gallery shows 2 uses and the date it was last used.
- "How do I schedule a prompt?" answers from the scheduling guide.
- In **Just chat** the reply can still list agents and prompts, but the AI cannot open project files.
- The tools never change agents, prompts, schedules or settings.
- "Where is the Payments run up to?" answers from `lumen_get_run` with each stage's status and who approved it.
- Asking to start a run shows an Approve card, and nothing is created until **Apply**; **Discard** creates nothing.
- No tool can approve, decide, send back, skip or override, and no tool takes an `override` (checked by a test).
- Tests: `test/workflow-from-chat.test.js` (no such tools; proposals only with edit access and never when scheduled;
  validation; nothing created before Apply; Apply creates the run with the right sources and a run link, twice is
  refused, Apply all skips it; Discard; autopilot from chat; the run tools' statuses, approvers and waiting stages;
  `lumen_start_stage` refuses before the inputs are approved, and Apply refuses after a send-back and stays pending;
  the stage card shows the run's folder, and a run in another folder is refused by the tool and by Apply; a run name
  shared by runs in two project folders finds the one in this chat's folder;
  proposals are removed with their chat) and `e2e/workflow-from-chat.spec.js` (the Approve card, Apply, and **Open the
  run**).

## Limits
- The AI can suggest a new agent or prompt but can't create one. Use **Build an agent** or **Save prompt**. Its only
  changes are proposals to start a lifecycle run or stage, which a person applies.
- Approving stages from chat, and starting runs from Microsoft 365 Copilot or VS Code exports, are out of scope.
- Usage counts only cover chats that are still saved. Deleting a chat removes its usage.
- With GitHub Copilot in **Just chat**, the engine may expose only web tools, so ask in **Read my files** mode.
- How-to answers are only as current as the `intents/` guides.

## Source
- [tools/lumen-mcp.js](../tools/lumen-mcp.js): the tools (`runRow`, `findRun`, `proposeRun`, `proposeStageStart`, `PROPOSAL_TOOLS`)
- [lib/workflow-proposals.js](../lib/workflow-proposals.js): staged proposals; [lib/server/workflow-decisions.js](../lib/server/workflow-decisions.js): Apply and Discard
- [lib/server/routes/chat.js](../lib/server/routes/chat.js): `/api/chat/<id>/approvals` for `lp-` ids; [public/js/ado-approvals.js](../public/js/ado-approvals.js): the card (`batchable`)
- [providers/claude-cli.js](../providers/claude-cli.js), [providers/copilot-cli.js](../providers/copilot-cli.js): `proposalTool` turns the pending id into an Approve card
- [skills/lumen-guide/SKILL.md](../skills/lumen-guide/SKILL.md): the skill
- [lib/skills.js](../lib/skills.js): the `lumen` server wiring (`LUMEN_CONVERSATION_ID`, `LUMEN_WORKSPACE`, `LUMEN_NO_PROPOSALS`), the Just chat rule and the scheduled-prompt filter
- [lib/server/chat.js](../lib/server/chat.js): `runTurn` adds `skills.GUIDE` to every chat
- [lib/tool-labels.js](../lib/tool-labels.js): `lumenLabel`, `pendingChangeSet`, `proposalTool`, `LUMEN_PROPOSAL_TOOLS`
- [test/lumen-guide.test.js](../test/lumen-guide.test.js), [test/workflow-from-chat.test.js](../test/workflow-from-chat.test.js), [e2e/workflow-from-chat.spec.js](../e2e/workflow-from-chat.spec.js)
