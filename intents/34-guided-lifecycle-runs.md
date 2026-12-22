# 34 — Run the lifecycle as stages with approval gates

## Intent
As a delivery lead, I want to run requirements → functional design → technical design → stories → test cases as one
guided run, where each stage is reviewed and approved by a named person before the next one starts, so that the
hand-offs are visible, auditable and never built on unapproved work without saying so.

## Where
- **Lifecycle** in the left rail (`#/runs`, marked **Lumen only**); the page lists saved workflows and runs. A count badge on
  the rail item shows how many stages wait for a person across runs: stages in review, and person stages whose inputs
  are approved (refreshed every 30 seconds).
- **Create workflow**, **Customize**, and **Duplicate** open the workflow editor. A workflow defines its ordered stages,
  stage agent, instructions, Markdown output filename, optional Word template, optional-stage setting, and optional
  traceability check. Built-in workflows can be customized or duplicated; user-created workflows can also be deleted.
- **Start** on a workflow opens the run setup dialog, with **Run automatically until a gate**.
- **From a chat** (plan 27, [71](71-ask-lumen-about-itself.md)): ask where a run is up to, or ask to start a run or a ready
  stage. The AI only proposes it; an Approve card in the chat creates the run (the same `createRun` as the run setup) or
  starts the stage (`startStage`, never overriding the approval gate) when a person clicks **Apply**, then links to the
  run page. Approving, deciding, sending back and skipping stay on the run page.
- The run page (`#/run/<id>`): a flow diagram with one box per stage, coloured by status (click or Enter selects a stage), and the selected stage's actions. Until a stage is picked, the page shows the first stage not yet approved or skipped and, as it refreshes, follows the run to the stage that needs attention now (so it shows the gate autopilot stopped at); a stage the person picked stays shown. **Start all N ready stages** appears when more than one pending stage has its inputs approved.

## Inputs & controls
| Control | Effect |
|---|---|
| **Run name** | Up to 80 characters; `<>:"/\|?*` and control characters are removed, trailing dots/spaces trimmed. Names the folder `Lifecycle/<run name>/`. |
| **Source files** | Checkboxes for every file in the current project folder; at least one is required. |
| **Run settings** (run setup) | One field per run setting the workflow declares: a list when it has choices, a line of text otherwise, marked *(required)* when it must be filled in. **Create run** says "Fill in "<label>"" for an empty required one. |
| **Run settings** (editor, under **Checks and run settings**) | **Add a run setting**: a **Label**, a **Name in instructions** (used as `{{input.<name>}}`; made from the label when left empty), **Required**, and optional **Choices** (one per line). Up to 10. |
| **Run automatically until a gate** (run setup, off by default) | Turns on autopilot for the run: ready stages start by themselves, and stages that don't need a person's approval are approved automatically. Needs your name in Settings. |
| **Run automatically until a gate** / **Resume** / **Turn off** (run page) | Turns autopilot on for an existing run, resumes it after a pause, or turns it off. The bar says who started it and, when paused, why. |
| **Done by** (editor, per stage) | **An agent** (the default), **A person (they provide a file or mark it as done)** or **Another workflow (it runs as a run of its own)**. A person stage has no **Agent** list, and its instructions read **Instructions for the person**. A workflow stage has a **Workflow** list instead (saved workflows other than this one that don't run a workflow themselves), optional **Notes**, and no **Decision choices** or **Sends work back**. |
| **Start its workflow** / **Open that run** (run page, workflow stage) | **Start its workflow** starts the other workflow's run (**Start a new run of it** after the stage went back with an earlier stage). The stage then shows how many of that run's stages are approved, which wait for you there, and links to it. That run's page says which run it is part of, with a link back. |
| **Choose the file…** / **Mark as done** (run page, person stage) | Shown under **What to do** once the stages it starts after are approved or skipped. **Choose the file…** picks a file in the project folder; **Mark as done** needs a note (up to 4,000 characters). Either becomes the stage's output, and the stage goes to review. |
| **Needs a person's approval** (editor, per stage, ticked by default) | Unticked, a run on autopilot approves the stage by itself once its output is ready (saved as `gate: false`). Ticked stages are the gates where the run waits. |
| **Create workflow** / **Customize** / **Duplicate** | Opens the editor to configure workflow details, stage order and instructions, agents, output filenames, templates, optional stages and traceability checks. Each stage shows its basics (**Stage name**, **Done by**, the agent / workflow choice, **Instructions**, **Needs a person's approval**) and puts the rest under **More options**; the workflow's run settings and checks are under **Checks and run settings**. See [77](77-simple-workflow-builder.md). |
| **Describe your process** / **Draft it** (new workflows only) | Fills the form with a draft workflow from the AI engine; nothing is saved until **Create workflow**. See [77](77-simple-workflow-builder.md). |
| Chips above **Instructions** (editor) | **Source files**, **Earlier stages' outputs** (not on the first stage) and one per run setting insert `{{sources}}`, `{{prev}}` or `{{input.<name>}}` at the cursor. |
| **Skip optional stage** / **Add this stage to the run** | Skips an optional stage, or restores it if no later stage has started. After a skip, the stages that start after it use what it would have used. |
| **Start stage** / **Run again** | Starts a `pending` or `rework` stage in its own chat. |
| **Start anyway** (dialog "Use unapproved inputs?") | Overrides the gate when a stage it starts after isn't approved. |
| **Open stage chat** / **Open output** | Opens the stage's chat, or its Markdown output in its app. |
| **Traceability check** | Advisory read-only check of a stage in review (shows **Checking…** while it runs). |
| **Decision** (list on a stage in review) | Shows the choice the stage's agent made, with the agent's reason; pick another to change it. Changing it asks "Why are you changing it?" (optional, up to 300 characters) and shows the reason being replaced. Needed before **Approve** on a stage that makes a decision. |
| **Approve** | Approves a stage in review, and with it the stage's decision. Reads **Approve anyway…** while a check that blocks approval holds. |
| **Approve anyway…** (dialog "Approve anyway?") | Shown while a gate check on the counted facts holds or an output check fails; needs a reason (up to 300 characters), recorded with your name. |
| **Facts** box (stage in review or approved) | **Output checks** (passed, or each check that fails, as "The output has no "Scope" heading"), then what Lumen counted in the output: IDs from the inputs it never mentions, new IDs that trace to nothing, open questions, words and headings, and a pinned traceability workbook's gaps. Each ID or question opens its file; its `file:line` shows next to it. **Count again** recounts a stage in review. |
| **Runs only when** (editor) | **Always runs**, or one or more conditions: *<stage> decides…* (tick choices, or **Anything else**), *<stage>'s output has…* (a fact, **more than** / **exactly** / **fewer than**, a number) or *Run setting "<label>" is…* (tick its choices, or type values separated by commas). With run settings the first stage has the box too. With two or more, **Runs when** *all of these hold* / *any of these holds*. |
| **Output must have** (editor, per stage, under **More options**) | **Headings** (one per line, up to 20), **IDs** (**No IDs needed**, the usual IDs, **Only requirement IDs (REQ-…)**, or **Something else** with a regular expression) and **Minimum words**. Lumen checks the output for them when it is ready for review; while one is missing, approving needs a reason. |
| **Block approval while** (editor, with the traceability check) | Checks on counted facts, for **any stage's output** or one stage's; while one holds, approving needs a reason. |
| **IDs Lumen counts** (editor, under **Checks and run settings**) | **BR-1, REQ-12, FD-3 … (the usual IDs)** (saved as no `idPattern`, meaning `\b(BR|RR|REQ|FD|TD|US)-\d+\b`), **Only requirement IDs (REQ-…)** (`\bREQ-\d+\b`), or **Something else**, which shows a box for a regular expression (up to 200 characters). A saved pattern that is not one of the ready ones opens as **Something else**. |
| **Send back** | Returns a stage in review or approved to `rework` and opens its chat. |
| **Stop waiting for this run** (a stage that runs another workflow, while it waits) | Asks first, then sends the stage back for rework: its output no longer comes back from that run, and that run's autopilot pauses. Running the stage again starts a new run of the workflow. |
| **Sends work back** (editor, under **Decision choices**) | Picks the decision that sends work back, the earlier stage it goes back to, and up to how many rounds (1 to 5, default 3). |
| **Continue anyway** / **Move on** (dialog "This has been sent back N times") | Shown when approving a loop choice after the rounds are used up. |
| **Save as Word** / **Save as Word (program template)** | On approved stages; see [36](36-save-in-program-templates.md). |
| **Publish to the Azure DevOps wiki** / **Create work items in Azure DevOps** | On approved stages when connected; see [39](39-approve-ado-changes.md). |
| **Stages** / **History** (tabs under the flow diagram) | **History** shows the run's record: every event, grouped under **The run** and each stage, with time, who acted (a name, **Agent** or **Lumen**) and what happened. |
| **Compare with v1** (History, on an approval after the first) | Line comparison of the kept version 1 and that version of the output, approval stamps left out. |
| **Save run record** | Writes `run-record.md` and `run-record.docx` beside the run's outputs and shows them as file cards. |
| **Build gate pack** | Enabled once every stage is approved, apart from optional and skipped ones (the tooltip names the stages still to approve). Builds a gate pack from the run; see [56](56-gate-packs.md). |
| **Start a new version** (run page, once a stage is approved; not on a run that is a stage of another run) | Opens "Start a new version of this run": the project folder's files, with this run's sources ticked. **See the impact** shows the impact preview ("Start "<run> v2""): the IDs changed, added and removed in the sources, the IDs that depend on them, and per stage its status here, what the changes reach, and **Carry forward** (ticked) or why it can't be. **Create <run> v2** makes the new version and opens it. |
| **Carry forward** (run page, a pending stage of a new version) | Shown when the changes don't reach the stage's approved output in the earlier version and the stages it starts after are approved, skipped or carried forward. Copies that approved output into this version for you to approve. |

## Behaviour (as implemented)
- **Built-in workflow** `aidlc` ("Requirements to stories", from `defaults/pipelines.json`):
  | Stage | Agent | Output |
  |---|---|---|
  | Refine requirements | **Requirements Refiner** | `01-requirements.md` |
  | Functional design | **Functional Designer** | `02-functional-design.md` (Word template `Templates/FDD Template.dotx`) |
  | Technical design | **Technical Designer** | `03-technical-design.md` (Word template `Templates/TDD Template.dotx`) |
  | Stories | **Story Writer** | `04-stories.md` |
  | Test cases (optional) | **Test Designer** | `05-test-cases.md` |
  The gate check uses **Traceability Analyst**.
- **Workflow editor** (`/api/pipelines`): workflows are validated and saved in `data/pipelines.json`. Stages can be
  added, removed and reordered. Output names must be distinct Markdown filenames; stage agents and prompt lengths are
  validated. Optional stages can be skipped during a run, and may be added back if no stage that depends on them has started.
  Each stage after the first has **Starts after** checkboxes listing the stages above it (saved as `after`, stage ids).
  Without `after` a stage starts after the stage directly above it, so older workflows stay sequential. Ticking
  several stages makes it wait for all of them (fan-in); several stages starting after the same one run side by side
  (fan-out); ticking none makes it start from the sources. `after` may only name earlier stages (400 otherwise) and is
  stored only when it differs from the default. A **Flow** diagram in the editor updates as you change it; it is
  optional, since every link it makes can also be made with **Starts after**. How the editor is laid out (two levels,
  chips, filenames that follow the stage name, **Draft it**) is in [77](77-simple-workflow-builder.md).
- **Decisions and conditions**: a stage can list **Decision choices** (saved as `choices`, 2 to 8 different entries of up
  to 60 characters). A later stage can be set to **Runs only when** that stage decides one or more of them (saved as
  `when: { stage, is }`); it then also starts after the deciding stage. A condition must name a stage above it and
  choices that stage offers (400 otherwise). This is how an agent's result picks which stages, and so which agents, run next.
  In the editor the deciding stage is ticked and locked under **Starts after**, and its dashed link can't be removed
  by clicking it; change **Runs only when** instead. Rewording a choice (same number of lines) carries over to the
  conditions that named it; removing a choice removes it from them; emptying the choices keeps the conditions and
  saving then asks for the choices back.
- **Making a decision**: a stage with choices is told to end its reply with `Decision: <choice>`. The reply's last
  decision line is read (`readDecision`, line by line): `Decision:`, `Final decision:` or `Overall decision:`, after any
  Markdown lead-in or list number; a `## Decision` heading or a bare `Decision:` takes its choice from the next line
  that isn't blank. Lines in code blocks are ignored, and lines in a block quote count only when no other line states a
  decision (an agent quoting an earlier round's verdict doesn't decide again). The line's choice is the longest choice
  its text starts with (ignoring case, Markdown marks, quotes and leading brackets or emoji) followed by the end or a
  character that isn't a letter or digit: "Approve - the design is complete", "<Approve>" and "✅ Approve" read as
  "Approve", but "Approved" and "Go-live" don't match "Approve" and "Go". If the last decision line states no choice,
  there is no decision. The choice is saved as the stage's `decision`; a later reply in the stage chat can replace it.
  A reply in the stage chat that states no decision keeps the earlier one, marked `decisionNotRestated` (autopilot
  then leaves the stage for a person, since the output may have changed); a reply that states one clears the mark. While the stage is in review the **Decision** list shows
  it as "Chosen by the agent", and a person can change it (`decide`, recorded as "Set by <name>"); a decision a person
  set is not replaced by later replies. Sending the stage back clears its decision, so the reworked output needs a new
  one; so does sending back a stage it starts after (directly or indirectly), since the decision was made on those inputs. A stage with choices can't be approved without a decision (400 "Choose this stage's decision before approving.").
  The run page doesn't refresh itself while the **Decision** list has focus.
- **Reasons for decisions**: the stage is also asked to add a line `Because: <one sentence>` straight after its `Decision:`
  line. That line (the next line that isn't blank, or "Because: …" later on the decision line itself; Markdown marks
  removed, cut to 300 characters; none is fine, and a reason that follows an earlier `Decision:` line doesn't count) is saved as `decisionReason` and shown as **Reason** under the Decision list. A person
  changing the decision can give their own reason (`decide` accepts `reason`, 400 over 300 characters); it replaces the
  agent's, and confirming the same choice keeps it. The reason is cleared wherever the decision is: on start, on Send back
  and on a cascaded send-back.
- **Review loops**: a stage with choices can add `loops: { choice, to, max }` (shown in the editor as **Sends work back**).
  `to` must be a stage the reviewer starts after, directly or through other stages (400 "\"<stage>\" can only send work back to
  a stage it starts after."); the choice must be one the stage offers; `max` is a whole number from 1 to 5 (default 3). The
  flow diagram draws a dashed curved arrow from the reviewer back to that stage. When a person **approves** the
  reviewer with the loop choice, the server sends `to` back (the same send back as above, `sendBack` in
  `lib/server/lifecycle.js`), so `to` and every started stage that depends on it (the reviewer included) go to
  `rework` and lose their stamps; the earlier approval of `to` stays in the run record and its approved text in `.history/`
  (see **Run record** below). The reviewer is not
  stamped. The target's chat gets a note "Address the findings in "<review file>", then save the output again." and the
  review file is pinned to it; **Run again** repeats that in the instructions until a run of it reaches review (a run that fails, is stopped or saves no output keeps the findings for the next one). Nothing starts by itself (on autopilot the send-back pauses the run). Each
  loop adds 1 to `round` on the target (older runs have none, meaning round 1) and an entry `{ at, by, from, findings,
  outcome }` to its `loopHistory`. Both stages show "Round N of M" on the run page. Once `round` reaches `max` the loop is
  no longer applied by approving: the server answers 409 `loopLimit` ("This has been sent back N times. Continue anyway, or
  move on?"; "This review allows one round. …" when no send-back has happened yet) unless the request carries `loop: "again"` (loops once more, outcome `sent-back-anyway`) or `loop: "move-on"`
  (approves normally, outcome `moved-on`). Approving the reviewer with another choice works as usual, and stages on
  other branches are unaffected. If the stages can't be sent back now (a later stage or check is running, or `to` was skipped, 409 naming the stage) nothing changes. The target's loop note is dropped when it is approved.
- **Applying a decision**: only an approved decision counts. On approval, each stage whose condition the decision rules
  out becomes `skipped` (shown as "not needed", with the reason); the others stay ready to start. A stage whose
  deciding stage was skipped is not needed either. Sending the deciding stage back returns those stages to `pending`.
  **Add this stage to the run** on a stage that isn't needed overrides the condition for that run. Without autopilot
  nothing starts by itself: a person starts each stage.
- **Facts** (`lib/server/stage-facts.js`): when a stage goes to `review` (after its run, and after a reply in its chat),
  Lumen counts facts in its output and stores `facts: { computedAt, values, refs }` on the stage. `values` holds
  `uncoveredIds` (IDs in the stage's inputs that the output never mentions; the inputs are the outputs of the stages it
  starts after, or the sources when there are none), `newIds` (IDs in the output that the inputs don't have, unless the
  same line, or for a heading the section under it, names an input ID), `openQuestions` (lines under a heading such as
  *Open questions*, *Assumptions* or *TBD*, and any line with `TBD` or `TODO`; table rules, "None." and code blocks don't
  count), `wordCount`, `sections` (headings), and, when an Excel traceability workbook is among the run's sources or
  the stage chat's pinned files, `traceGaps` and `traceOrphans` from `traceability.analyze()` (coverage gaps and untraced
  items). `refs` lists each ID with up to 5 places (`path:line`, relative to the project folder; Word files have no line),
  each question with its place, and the workbook's items with `Sheet!Cell`. IDs match the workflow's `idPattern` (default
  `\b(BR|RR|REQ|FD|TD|US)-\d+\b`) and are compared without case. Lumen's approval stamp and "unapproved inputs" label are
  not counted, but line numbers are the file's own. Text and Markdown files are read; Word files are read without line
  numbers; other files are skipped. When the approval stamp is added, the output's own line numbers move with it.
  After a stage's run or a reply in its chat, the stage is saved as in review first (the chat reply finishes) and
  counted afterwards, marked `counting` meanwhile; the run page shows "Counting…" and polls. Approving counts again,
  and **Count again** (`facts`) recounts a stage in review (409 otherwise). Starting a stage clears its facts. If
  counting fails it is logged, the stage keeps no facts and is marked `factsUncounted` (the Facts box says "Facts could
  not be counted…"; **Count again** answers 500), and the stage still moves on. Conditions on its facts then stay
  unsettled, and a gate check can't apply: approving goes ahead without a reason and records `gateUnchecked`, shown as
  "Approved without the checks that block approval".
- **Conditions on facts and combined conditions** (`lib/server/conditions.js`): besides `{ stage, is }`, `when` can be
  `{ stage, otherwise: true }` (runs when the decision is none of the choices that other stages' conditions name),
  `{ fact, of, op, value }` (`op` is `>`, `=` or `<`; `value` a whole number from 0; `of` a stage above), or `{ all: […] }` /
  `{ any: […] }` of 1 to 8 of those (not nested; a group of one is saved as that condition). Unknown facts or operators,
  stages that aren't above, and decision choices the stage doesn't offer are refused (400). A stage starts after every
  stage its condition reads. A condition is settled only when the stage it reads is approved (its decision or its
  facts at approval) or skipped (false); until then, or when that stage's facts couldn't be counted, the stage stays
  ready, so nothing is skipped on a guess. "All" is false as soon as one part is false, "any" true as soon as one part
  is true. Applying, Send back and **Add this stage to the run** work as for decisions.
- **Gate checks** (`gateCheck.blockOn`): up to 10 fact conditions, each for one stage (`of`) or every stage. A gate can
  have the agent check, the blocking checks, or both; a saved gate without `blockOn` is the agent check alone, as
  before. While a check holds on the counts made at approval, **Approve** answers 409 with `gateBlocked` and the
  `blockers` ("Approval is blocked: more than 0 IDs from the inputs that the output never mentions (now 1). Give a
  reason to approve anyway.") unless the request carries `overrideReason` (400 over 300 characters). Approving anyway
  records `gateOverride: { by, at, reason, blocked }`, shown on the approved stage as "Approved anyway by <name>" with
  the reason. A stage approved without a block has no override. Send back (also cascaded and through a loop) and
  starting the stage again clear it. Approving a reviewer's loop choice sends work back and isn't blocked; **Move on**
  at the round limit is an approval, so a blocked gate asks for the reason there too (sent with `loop: "move-on"`). The
  agent traceability check stays advisory. Lumen finds headings, table rules and its own stamp without patterns that
  slow down on long runs of spaces.
- **Run settings** (plan 24, `lib/server/run-inputs.js`): a workflow may declare `inputs: [{ id, label, required?, choices? }]`
  (at most 10; `id` a simple name of up to 32 letters, digits, `-` or `_` starting with a letter, unique without case;
  `label` 1 to 80 characters, the id when missing; `required` stored only when true; `choices` 1 to 20 different values of
  up to 200 characters, stored only when given; 400 otherwise). A workflow without them has no `inputs` field and behaves
  as before. Stage instructions, and the traceability check's, may say `{{input.<id>}}`; one naming a setting the workflow
  doesn't declare is refused on save (400 "The instructions for "<stage>" use {{input.x}}, but the workflow has no run
  setting called "x". …"). Run setup, `POST /api/runs` (`inputs: { id: value }`) and a run proposed from chat check the
  values the same way (`cleanRunInputs`): control characters become spaces and white space is collapsed, a value is at most
  200 characters, one with choices must be one of them (matched without case, stored as written in the workflow), a
  required one can't be empty, and a name the workflow lacks is refused (400 each, nothing created). Filled-in values are
  stored as `run.inputs` (empty ones are left out; a run without any has no field) and recorded in the `created` event. When
  a stage starts, each `{{input.<id>}}` in its instructions becomes the value, or "(not set)" for an optional one left
  empty, after `{{sources}}` and `{{prev}}` are filled (a value is never read as another placeholder); a placeholder no
  setting declares stays as written. A condition `{ input, is: [values] }` tests a setting (values must be among its
  choices when it has them; 400 for a setting the workflow lacks); it works inside all/any and is settled from the start,
  so creating the run skips the stages whose conditions the settings rule out (recorded as skipped by Lumen), and a person
  can add them back. A run setting left empty matches no value. The run page shows "Run settings: <label> <value> · …"
  under the workflow name, the run record file lists them, the History tab's created event names them, and `lumen_get_run`
  reports them (`runSettings`); `lumen_list_workflows` lists each workflow's `runSettings`.
- **Output checks** (plan 24, `lib/server/output-checks.js`): a stage may set `requires: { headings?, ids?, minWords? }`
  (headings: up to 20 non-empty strings of up to 120 characters, the same heading listed twice is kept once; `ids`: a pattern
  that compiles, is at most 200 characters and doesn't match empty text; `minWords`: a whole number from 0 to 100,000, 0
  meaning none; 400 otherwise, naming the stage). Only the parts given are stored; a stage without them has no `requires`
  field and behaves as before. The stage's instructions end with "The output must have these headings, written exactly
  like this: … Lumen checks this before the output can be approved." (and the IDs and words when set). The checks run when
  the facts are counted (end of the stage's run, a reply in its chat, **Count again**, approving), the same way and never
  failing the transition; they are stored as `facts.checks`: `[{ check: 'heading' | 'ids' | 'minWords', text, heading?,
  at?, actual? }]`, `[]` when all pass. A heading counts when a Markdown heading of any level reads the same once Markdown
  marks, a numbering such as "2.", "2.1" or "3)", a trailing colon or full stop and case are set aside; headings in code
  blocks and Lumen's stamp don't count. A missing heading written as a plain line ("**Open questions**") gets that line as
  `at` ("no "Open questions" heading (line 6 has it as plain text)"), which moves with the stamp on approval. `ids` needs
  at least one match outside code blocks; `minWords` counts words as `wordCount` does. Each failure joins the gate's blockers
  (`gateBlockers`): **Approve** answers 409 `gateBlocked` ("Approval is blocked: no "Scope" heading. Give a reason to approve
  anyway.") until the output is fixed (and counted again) or a person approves anyway with a reason, recorded as
  `gateOverride` and the `override` event as for gate checks. Autopilot leaves such a stage for a person ("A check blocks
  its approval."). If the facts couldn't be counted, the checks can't apply: the approval goes ahead and records
  `gateUnchecked`. The gate pack lists a failure on a stage in review as the open item "Failed output check".
  `lumen_list_workflows` shows each stage's `outputMustHave`, and `lumen_get_run` a stage's `outputLacks`.
- **Person stages** (plan 24, `lib/server/person-stages.js`, `lib/server/stage-kinds.js`): a stage may set `kind: 'person'`.
  It keeps no `assistantId` (one sent is dropped; only a person or workflow stage may leave it out, and a `kind` other than `agent`,
  `person` or `workflow` is refused with 400). Its instructions (1 to 8,000 characters, `{{input.x}}` checked as for any
  stage) are shown to the person under **What to do**, with `{{sources}}`, `{{prev}}` and run settings filled in. There
  is no agent and no chat: **Start** is refused (409 "A person does "<stage>": choose its file or mark it as done on the
  run page."), autopilot never starts one, and **Start all N ready stages** leaves it out. Once the stages it starts after
  are approved or skipped, a `pending` or `rework` person stage is in `waitingForYou` (badge, run list, "Waiting for you"
  on the run page). `POST /api/runs/<id>/stages/<sid>/provide` takes exactly one of `{ file }` (a path inside the project
  folder, checked with `workspaceFile`, up to 25 MB) or `{ note }` (control characters removed, up to 4,000 characters);
  400 otherwise, 409 before its inputs are approved ("Approve "<stage>" first.") or once it has an output. The file
  becomes the stage's Markdown output (`stage.provided.how`): a Markdown or text file is copied, without an approval
  stamp it carries from another stage (`copied`), the
  output file itself is kept (`in-place`), a Word file's text is written (`converted`; a file that isn't really Word is
  refused in plain words), and anything else is named with its SHA-256 (`linked`). A note writes "# <stage>", "Marked as
  done by <name> on <ISO time>." and the note (`note`). An output file that is a link or junction leading out of the
  project folder is refused (400), and one Word holds gives 409 "Close <file> in Word and try again.". The stage then
  goes to review as an agent stage does: its facts
  and output checks are counted, it is labelled when built on unapproved inputs, and it is approved, decided, sent back
  and kept as versions like any stage (with `gate: false` and autopilot on, autopilot approves it once provided). The
  `provided` event records who, how, the chosen file and its hash (or the note's hash) and the output's hash; History
  says "Output provided from <file>" or "Marked as done with a note". `stage.provided = { how, by, at, file?, hash }`.
  Later agent stages get its output pinned as with any stage, plus the chosen file itself when it was `converted` or
  `linked`. Sent back, it waits for the person again. `lumen_list_workflows` shows `doneBy` instead of `agent`,
  `lumen_get_run` shows `providedBy`, and `lumen_start_stage` refuses it.
- **Stages that run another workflow** (plan 24, `lib/server/sub-workflows.js`): a stage may set `kind: 'workflow'` and
  `pipelineId`. On save the workflow must exist and not be the workflow being saved, it may not run a workflow itself, a
  workflow another workflow runs may not gain a workflow stage, and a run setting the other workflow requires must be a
  required run setting here too (settings pass on by name); such a stage keeps no agent, its instructions may be empty,
  it can't have decision choices, and no loop may send work to it (all 400 with plain words). A run setting the other
  workflow offers as choices must have choices here too, each one of those (any case; the child run gets the other
  workflow's spelling): otherwise 400 "\"<other>\" accepts only \"EU\", \"UK\" for the run setting \"region\" (Region). Give
  this workflow's \"region\" choices from that list, so \"<stage>\" can pass it on.", since a value it can't accept
  would stop the child run from starting. Deleting a workflow another
  workflow runs is refused (400), and so is deleting one that a stage of an unfinished run still runs (400 "The run
  \"<name>\" still uses this workflow for one of its stages. Finish that run before deleting it."). A run keeps its workflow as it was when it started, so if the workflow a stage runs is
  gone anyway, **Start** answers 400 "The workflow that \"<stage>\" runs has been deleted. This run keeps its workflow as
  it was when the run started, so it can't use another one: skip this stage, or start a new run." (an optional stage;
  otherwise "… start a new run instead."). **Start** creates a run of the other workflow (read as it is saved at that moment)
  through `createRun`, named "<run> - <stage>", in `Lifecycle/<run>/<stage id>/` (`-2`, `-3` … when that folder is
  taken), with this run's source files plus the outputs of the stages it starts after, only the run settings the other
  workflow declares, and this run's autopilot setting (its approvals then name the person who started this run's
  autopilot). The child run stores `parentRunId`/`parentStageId`; the stage stores `childRunId`, stays `running`
  (without holding one of the three places for stages running at once) and records `started` with `childRun`; the child
  records `created` with `parentRun`. This run's autopilot doesn't drive the child: the child has its own page, its own
  autopilot and its own gates. When every child stage is approved or skipped, the child's last
  approved output, without its approval stamp, is written to this stage's output and the stage goes to review
  (`finished` with `via: 'workflow'` here, `returned` in the child), its facts and output checks are counted, and it is
  approved like any stage (`childStageId` names the child stage it came from). A child whose stages were all skipped
  (conditions ruled them out) has no output: the stage goes to rework with "<child> finished without an output: every
  one of its stages was skipped.". An output file that leads out of the project folder sends it to rework too; one Word
  holds leaves it waiting with "Close <file> in Word: …", and Lumen tries again the next time it reads the parent run.
  Sending the stage back sends the child's
  last approved stage back too (`sent-back` in the child with `parentRun`, child autopilot paused) and the stage waits for
  the same child run again; this happens after this run's own files are written, so a send-back Word blocks leaves the
  child as it was. While its result is in review or approved here, the child's stages can't be sent back or
  added back from the child (409 "This run's result went back to the run …"). When the stage goes back only because an
  earlier stage did, it goes to rework and starting it again makes a new child run. That includes a stage still waiting
  for its child run: sending back a stage it builds on is not refused because of it. **Stop waiting for this run** sends
  a waiting stage back by itself (`POST …/stages/<id>/rework` on a `running` workflow stage). Either way the stage goes to
  `rework` and keeps `childRunId`; the child's autopilot pauses ("The run "<run>" no longer waits for this run") and the
  child records `released` (`parentRun`, `parentStage`); this run's `sent-back` event has `stopped: true` and `childRun`
  for the stage itself (History: "Stopped waiting for the run of its workflow"), or `childRuns` (stage id → child run id)
  for stages that went back with it. The child no longer hands back (its result has nowhere to go) and isn't locked. A child run whose file is gone
  (`store.runs.exists`) sends the stage to rework with an error (and pauses autopilot); a file that can't be read just
  now leaves the stage waiting, and sending it back is refused until it can be read. A child that finished while Lumen was closed hands back the
  next time Lumen reads the parent run (the run list and the Lifecycle badge read it too). The API adds `childRuns` (per stage: id, name, workflow, counts, waiting stage names,
  autopilot) and `parentRun` (id, name, stage, stage name, `locked`, `replaced` once the parent stage has started a
  newer child run, and `released` while the parent stage was sent back and hasn't started a new one; either way the page
  says "Was part of the run …" and that its output no longer goes back) to a run; neither is stored. The run page checks a
  run that waits only on child runs every 5 seconds. `lumen_list_workflows` shows `runsWorkflow`, `lumen_get_run` shows
  `workflowRun` and `partOfRun`.
- **ID pattern**: a workflow may set `idPattern`. It must compile, be at most 200 characters (the guard against slow
  patterns) and not match empty text (400 otherwise). Workflows without one use the default.
- **Creating a run** (`POST /api/runs`): the workflow definition is copied into the run so later edits or deletion
  won't change it; the project folder can't be a whole drive or share (400 "Choose a folder, not a whole drive.",
  also for a run a chat proposes, [02](02-choose-notebook-folder.md)); sources must be existing files inside the
  project folder; a run folder that
  already exists is refused (409); the `Lifecycle` folder must resolve inside the project folder. Runs are saved under
  `data/runs/` and survive a restart.
- **Starting a stage**: allowed only from `pending` or `rework`. If a stage it starts after isn't approved or skipped the
  server refuses (409, "Approve the stages this one starts after, or explicitly override the approval gate.") unless
  `override` is sent; it also waits for those stages if still running, and needs their outputs (looking through skipped
  stages to what they used) and all sources to exist. The stage chat (title `<run>: <stage>`) runs with **Create & edit
  files** and pins the sources plus those outputs; `{{prev}}` lists them comma-separated.
  The prompt fills `{{sources}}` / `{{prev}}` and adds "Save your final output as a Markdown file at …" (and "Clearly
  label it as based on unapproved inputs" when overridden).
- **Statuses**: `pending` → `running` → `review` when the reply ends and the output file exists; otherwise `rework`
  with the reason ("The stage did not create its output file", stopped, or the error). A stage still `running` when
  its chat is no longer active becomes `rework` ("The stage was interrupted…"); one whose output another program holds
  when its turn ends (the "unapproved inputs" label can't be written) becomes `rework` with "Close <file> in Word or Excel,
  then continue in the stage chat or run the stage again.". The page polls every 2 s while a stage or check runs. Run
  and file names go into the instructions exactly as they are (a `$` in them is not read as a pattern).
- **Unapproved inputs**: an overridden stage's output gets `> Based on unapproved inputs` at the top; the label is
  removed when the stage is redone from approved inputs.
- **Traceability check**: only on a stage in `review`; a new **read**-access chat with **Traceability Analyst**,
  pinned to the inputs (outputs of the stages it starts after, or the sources when there are none) and the output. Prompt: "Report gaps and
  findings only; do not change any files." The reply shows under **Traceability findings** with **Open check chat**. It
  is advisory: approving doesn't depend on it. A new message in the stage chat clears the findings, and so does every new
  attempt at the output (starting the stage again, Send back, `resetAttempt`); findings from a check that ends after its
  stage moved on are only recorded in the run's log (`check`). When a check ends, autopilot takes its next step.
- **Approve**: needs your name in Settings (400 "Set your name in Settings before approving."). Records `approvedBy`,
  `approvedAt`, increments `version`, and writes `> Approved by <name> on <ISO time>` as the output's first line
  (replacing an earlier stamp); autopilot's approval writes `> Approved automatically on <ISO time> (autopilot started by
  <name>)` instead (see **Autopilot**). A stage that made a decision adds a second line,
  `> Decision: <choice>. Because: <reason>.` (no `Because` part without a reason). Send back, Save as Word and publishing
  remove both lines; older one-line stamps still work.
- **Send back**: removes the stamp; every stage that depends on it (directly or indirectly) and has started goes to `rework`, loses its stamp and is
  labelled as based on unapproved inputs. Refused while the stage's own traceability check is running (409 "Wait for the
  traceability check to finish first.") or one of those stages or checks is running (a stage that waits for
  another workflow's run isn't working on anything here: it goes back too, see **Stages that run another workflow**).
  Stages on other branches are unaffected. Every stage that goes back forgets its last attempt (`resetAttempt` in
  `lib/server/lifecycle.js`, also used when a stage starts, is provided by a person, starts another workflow or is
  carried forward): its error, decision, gate override, facts, approval, traceability findings, `carriedFrom`, `provided`
  and `childStageId`. A reviewer's findings (`loopFeedback`) stay only on the stage sent back, and on a stage started
  again until that run reaches review. The files are written first; if Word holds one
  of them (or another workflow's run can't take its stage back), every file is put back as it was and the answer is 409
  ("Close <file> in Word and try again."). A reply in the stage chat that leaves the output in place moves the stage back
  to `review`.
- **Chat guards**: an approved stage's chat refuses new messages ("Send this approved stage back before changing
  it."); a stage in review whose dependent stages have started refuses them too ("Send this stage back before changing
  inputs used by later stages."). A stage's chat is stamped `lifecycle: { runId, stageId }` when Lumen makes it (its
  traceability check's chat also has `check: true`), so a chat turn reads that one run instead of every run
  (`lib/server/stage-chats.js`). Stage chats from before the stamp are stamped once, the first time Lumen needs to know
  after it starts (a run file that can't be read is tried again on the next two calls, then left as damaged, so chat
  turns don't keep reading every run); a chat whose stage has moved to another chat, or whose run is gone, belongs to no stage.
- **Autopilot** (plan 22; `lib/server/autopilot.js` for the rules, `advance` in `lib/server/lifecycle.js`): a workflow
  stage may say `gate: false` (**Needs a person's approval** unticked; a missing `gate` means it needs one, so existing
  workflows are unchanged; 400 for a value that isn't true/false). A run may have `autopilot: { by, at }` (from **Run
  automatically until a gate** in the run setup, `POST /api/runs` with `autopilot: true`, or `POST /api/runs/<id>/autopilot`
  with `{ on: true }`; both need your name in Settings, 400 otherwise). Runs without it behave exactly as before.
  After every change to a stage's status (a stage's turn ends and its facts are counted, a reply in its chat, approve,
  skip, add back, turning autopilot on or resuming it, creating the run), `advance(run)`:
  1. approves each stage in review that doesn't need a person, through the same `approveStage` as a person's approval
     (stamp, kept version, `approved` event with `by` = the person who started autopilot and `auto: true`, conditions
     applied; the stage gets `approvedAuto: true`). A stage is left for a person when it is a gate, its facts couldn't be
     counted (`factsUncounted`), a check in `blockOn` holds, it has choices and the agent stated none, a person set its
     decision, a later reply in its chat didn't restate the decision (`decisionNotRestated`), its decision is its review
     loop's choice, or it was built on unapproved inputs. While its facts are being counted (`counting`) or its
     traceability check is running (`checkRunning`) it waits for them, and takes its next step when they end; a stage with no facts and no count under way (Lumen restarted while
     counting) counts as facts that couldn't be counted. If the approval fails part-way (the output file is held open by
     another program, the run can't be saved), the output keeps no stamp, nothing is recorded as approved, the stage
     stays in review for a person and autopilot pauses ("<stage> couldn't be approved automatically: <error>");
  2. starts each stage whose stages it starts after are approved or skipped (`startStage`, never with `override`),
     keeping at most 3 stages of the run running: a `pending` stage, or a `rework` stage that was sent back without
     failing (by a review loop, a person or a cascade; it has no `error`). After a review loop sends work back and a
     person resumes autopilot, the author runs again with the findings, then the reviewer. A stage that failed (stopped,
     no output, interrupted, an error) waits for a person to run it again.
  It pauses (`autopilotPaused: { at, reason, stage }`; `autopilot` stays) when a stage ends in `rework` (failed,
  stopped, no output, interrupted by a restart), when a person sends a stage back (also round a review loop), when an
  automatic approval or start fails, and when the AI engine in Settings isn't available ("Autopilot paused: <stage> needs
  attention", "… The AI engine is not available. Check Settings"). While paused nothing starts or is approved by itself;
  **Resume** is a person's action. Calls for one run queue up and read the saved run each time, so calling `advance`
  twice starts nothing twice. Nothing calls it at start-up: after a restart the run continues only on the next change,
  and opening the run page counts as one.
  The routes (create, approve, skip, add back, **Count again**, carry forward, autopilot on/resume) answer first and let
  autopilot take its step just after, so an answer never waits for the engine check; the run they return has
  `autopilotBusy: true` while autopilot is about to act, and the run page keeps refreshing until it has. Each
  `GET /api/runs/<id>` while `autopilotBusy` and autopilot isn't working on the run lets it take that step too
  (`nudgeAutopilot`), so the page never waits for a step nothing would take: a stage whose facts couldn't be counted is
  approved by autopilot once **Count again** succeeds. The 30-second refresh of the badge reads only a summary of each
  run (`GET /api/runs?summary=1`: id, name, workflow, stage counts by status, `waitingForYou` and `waitingNames`,
  autopilot `on` / `paused` / `off`, `parentRun`, `createdAt`, `updatedAt`; no copy of the workflow, no facts), skips
  hidden tabs, catches up when the tab comes back, and redraws the run list (drawn from the same summaries) when it is
  open and a run changed. `GET /api/runs` without `summary` still returns the full runs.
  `GET /api/runs` and `GET /api/runs/<id>` add `waitingForYou` (stage ids in review that need a person: all of them
  without autopilot; person stages that are ready; and agent stages in `rework` whose inputs are approved or skipped
  that autopilot won't start: autopilot is off or paused, or the stage failed) and `autopilotWhy` (for a stage that doesn't need a person but was left for one, why); neither is
  stored. The run list shows "Waiting for you: <stage>, …" and "runs automatically" / "autopilot paused" on each run; the
  rail badge counts `waitingForYou` across runs. The run page shows "Approved automatically on <time> (autopilot started
  by <name>)" on such a stage, and "Autopilot left this stage for you: <why>".
- **Run record** (`lib/server/run-audit.js`): every stage action appends one line to `data/runs/<run id>.audit.jsonl`:
  `{ at, run, stage, event, by, detail }` (`at` in milliseconds, `stage` null for run-level events, `by` the person's
  name from Settings, "you" when none is set, or `agent` / `Lumen` when no person acted). Lines are only appended
  (`fs.appendFileSync`, one line each), never rewritten; a line that can't be read is skipped. Writing never fails an
  action: an error is logged and the action carries on. `detail` stays small and never holds document text. Events:
  | Event | When | `detail` |
  |---|---|---|
  | `created` | Run created | `pipeline`, `pipelineName`, `stages`, `sources` (counts), `inputs` (the run settings given, when any), `previousRun` (a new version of that run) |
  | `started` | **Start stage** / **Run again**, or autopilot (`by` the person who started it) | `round`, `unapprovedInputs`, `feedback` (a reviewer's findings to address), `auto` (started by autopilot) |
  | `override` | Started before its inputs were approved (`kind: 'start'`, `waitingFor` stage ids), or **Approve anyway** (`kind: 'gate'`, `reason`, `blocked`) | as listed |
  | `finished` | A stage's turn ended (`by: agent`), or Lumen found it interrupted (`by: Lumen`), or the run of its workflow handed back or went missing (`by: Lumen`, `via: 'workflow'`; a missing run is `interrupted` too) | `status` (`review` / `rework`), `via` (`run` / `chat` / `workflow`), `hash` of the output when in review, `error`, `interrupted`, `childRun` |
  | `decided` | The agent's decision (`by: agent`, only when it differs from the stage's current one) or a person's | `choice`, `reason`, `changedFrom` |
  | `approved` | **Approve** (also **Move on**), or autopilot (`by` the person who started it) | `version`, `approvedAt` (the time in the stamp), `hash` (of the stamped output), `decision`, `unchecked`, `loopLimit: 'move-on'`, `auto` (approved automatically) |
  | `sent-back` | **Send back** (`from`: the status it had) or a review loop (`loop: true`, `from` reviewer, `round` the target is now on, `findings` file, `loopLimit: 'again'` after the rounds were used up), or **Stop waiting for this run** (`from: 'running'`, `stopped: true`, `childRun`) | `cascade`: the later stages that went back with it; `childRuns`: those of them that stopped waiting for another workflow's run, with that run's id |
  | `released` | In a run of another workflow's stage: that stage stopped waiting for this run (run-level, `by` the person) | `parentRun`, `parentStage` |
  | `skipped` / `included` | A person skips or adds back a stage (`overridesCondition` when it overrides a condition), or a condition skips it or brings it back (`by: Lumen`, `condition: true`) | as listed |
  | `check` | A traceability check ended (`by: agent`), or Lumen found it interrupted (`by: Lumen`, `outcome: 'stopped'`, `interrupted: true`) | `outcome` (`done` / `stopped` / `failed`), `hash` of the findings |
  | `carried` | A stage of a new version took the earlier run's approved output (**Carry forward**) | `fromRun`, `fromRunName`, `version`, `approvedBy`, `approvedAt`, `auto`, `hash` of the new output |
  | `autopilot` | Turned on (`action: 'on'`, also at creation), resumed (`'resumed'`) or turned off (`'off'`) by a person, or paused by Lumen (`'paused'`, `by: Lumen`) | `action`, `reason` and `about` (the stage) when paused |
| `exported` | **Save as Word** (`kind: 'word'`, `file`, `version`), Azure DevOps hand-off (`kind: 'azure-devops'`, `target`), **Save run record** (`kind: 'run-record'`, `file`, `hash`), **Build gate pack** (`kind: 'gate-pack'`, `file`, `ready`, `approvals`, `openItems`) | as listed |
  Hashes are SHA-256. **Count again** and opening a run aren't recorded. `readAudit(runId)` and `readAllAudits()` read
  the log back (for Insights across runs). Runs from before the record have none until their next action. There is no
  route that deletes a run; if one is added, the run's record stays (append-only), and `readAllAudits()` keeps reading it.
- **Kept versions**: on approval the stamped output is copied to `Lifecycle/<run>/.history/<stage>-v<n>.md`, `n` being
  the stage's approval count (`version`), so earlier approved texts and their stamps survive Send back; the copy's
  SHA-256 matches the `approved` event's `hash`. `GET /api/runs/<id>/history` returns the events with their words and
  the versions kept per stage; `GET /api/runs/<id>/compare?stage=&from=&to=` compares two kept versions (400 for an
  unknown stage or version number, 404 when a version wasn't kept).
- **Run record file** (`POST /api/runs/<id>/record`, `lib/server/run-record.js`): `run-record.md` beside the outputs, and
  `run-record.docx` through `toDocx` (409 when Word has it open). It is computed from the log in code: a table of the
  stages (status, current approved version, approver, time, hash), every approval (also those a later Send back
  withdrew, with the kept copy), every override with its stage, person and reason, every decision with its reason,
  every send-back, and a timeline per stage. An approval autopilot made names its starter as "<name> (autopilot)". Times are UTC; approval times are the stamp's, in full. Saving it again replaces it.
- **Gate pack from a run** (`POST /api/runs/<id>/gate-pack`): 409 ("Approve "<stage>" before building the gate pack.")
  while a stage that isn't optional or skipped isn't approved. Otherwise it calls `assembleGatePack` (`tools/governance.js`)
  directly with the run folder as root: the gate is "<run> gate"; the artefacts are the outputs of the stages not
  skipped, each taken as that exact file (`exact`), optional stages not required; the approvals are each approved
  stage's current `approved` event from the log (approver and the stamp's date as Lumen recorded them, source "Lumen run
  log, version n, approved <time>, SHA-256 <first 12 characters>"). The current event must be for the stage's current
  `version`; if that line never reached the log, an older approval doesn't stand in: the pack falls back to the output's
  stamp and adds the open item "Approval not in the run's record" (as for an approval from before the log). Each
  approved output's SHA-256 is compared with its approval: an output changed since then is replaced in the pack by the
  copy kept in `.history/` (open item "Changed since it was approved"); with no matching copy the output is left out,
  its approval stays open, and both open items are added. An approval autopilot made is recorded as "<name> (autopilot)" and adds the open item "Approved automatically". Other open items: stages not approved (an optional stage
  with no output is listed once, as missing), overrides (approved anyway, approved without checks, built on
  unapproved inputs), moving on at a review loop's limit, and checks that block a stage in review. It writes `Lifecycle/<run>/Gate packs/<run> gate/`
  and the page shows the files as file cards, with the open items.
- **New versions of a run** (plan 26, `lib/server/rebaseline.js`): when the source requirements change, **Start a new
  version** on a run with at least one approved stage (409 "Approve at least one stage before starting a new version of
  this run." otherwise; 400 on a run that is a stage of another run) makes "<run> v2", or the next number when the name
  already ends in " v<n>" (a name whose folder exists moves on to the next number; the base is shortened to keep 80
  characters). `POST /api/runs/<id>/rebaseline` with `{ sources, preview: true }` answers the impact preview and changes
  nothing; with `{ sources, carry: [stage ids] }` it creates the version through `createRun` with the earlier run's copy
  of the workflow (`definition`), its run settings, the chosen sources (1 to 50 files in the project folder, 400
  otherwise) and `previousRunId`, stores the preview as `run.impact` (lists capped at 200), adds the new id to the
  earlier run's `nextRunIds`, and carries forward the listed stages that can be (`{ run, carried, notCarried: [{ id,
  why }] }`). Autopilot is off in the new version.
  - **Source copies**: every run now keeps a copy of each Markdown, text, CSV or Word source (up to 5 MB each, and 25 MB
    for the run: once that is reached the rest aren't copied) as it was when it started, in
    `Lifecycle/<run>/.sources/<n>-<file>` (`run.sourceCopies`: source path → copy), so a source edited in place can
    still be compared. The run of a stage that runs another workflow keeps no copies. For a run from before this, or a
    source that wasn't copied, the files are read as they are now, and the preview says "Lumen has no copy of "<file>" as it was when "<run>" started, so changes made to that file since then
    don't show here." for each chosen source without a copy.
  - **The ID comparison** (`diffIds`, with the ID scan of `stage-facts.js` and the workflow's ID pattern): an ID is added
    or removed when only the new or the old sources have it, and changed when the text it stands in differs. That text
    is, for each place it appears: its line for a list item or table row; its paragraph (the lines up to a blank line,
    heading or item) for prose; and for a heading, its whole section (every line up to the next heading of the same or
    a higher level, deeper headings included; one pass over the document). The places are taken by document name, so
    choosing the same files in another order is not a change. Spaces are evened out; approval stamps, labels and the
    carried-forward note are left out.
  - **The impact preview** (`impactOf`, pure): for each stage, in workflow order, with an approved output in the earlier
    run (the kept copy of its current version, else its output file), the changed IDs its output mentions. A stage also
    counts an ID that a stage it builds on (directly or through others, `stageDependents`) introduced next to a changed
    ID: an ID new in that output (not in the sources or the outputs before it) whose line or paragraph names a changed
    ID. "FD-02 and TD-2 depend on changed requirements." lists those. Other branches don't pass IDs on. An added ID or
    a chosen source file the earlier run didn't start from can't be named by an earlier output, so it reaches the stages
    that read the sources directly (those that start after no other stage, or whose prompt uses `{{sources}}`), listed as
    "REQ-9 added" / "notes.md added".
  - **Carrying forward at the start**: a stage can be carried forward when it was approved in the earlier run, the
    changes don't reach it, and every stage it was really built from is carried forward too (a stage skipped there is
    looked through to the stages it builds on, as a stage's inputs are: `stageInputs`); otherwise the
    preview says why ("Reached by REQ-2, so it runs again.", "Builds on "Design", which isn't carried forward. Once it is
    approved in the new version, you can carry this stage forward there.", "Not approved in …").
  - **Carry forward** (`carryForward`; stage action `carry`, also used at the start): only a `pending` stage of a new
    version whose earlier stage is approved, that the stored impact doesn't reach (409 "<stage> is reached by the changes (…),
    so it needs to be done again."), and whose stages it starts after are approved, skipped or carried forward (in
    review) in this version (409 otherwise). For each stage it is really built from here (a skipped stage is looked
    through) that was done again and approved here (not carried forward), its approved output is compared with the one approved in the earlier run (the same ID comparison); when the
    stage's earlier output mentions an ID that changed or is gone there, 409 ""<stage>" mentions FD-01, which was changed
    or removed in "<stage it starts after>" in this version, so it needs to be done again." (shown on the run page). The earlier approved text, without its stamp, label or an older carried
    note, is written to the output under "> Carried forward from an approved version: "<run>" version <n>, approved by
    <name> on <ISO time>." and a blank line; the stage goes to `review` with `carriedFrom: { runId, version, approvedBy,
    approvedAt, auto? }` and the earlier decision and reason (not a review loop's choice), its facts are counted, and
    `carried` is recorded. Agent, person and workflow stages are carried the same way (no chat and no run of the other
    workflow is made). Facts don't count the note. It needs a person's approval: autopilot never approves it ("It was
    carried forward from an approved version, so a person approves it."), and **Approve** waits until the stages it
    starts after are approved or skipped here (409 "Approve "<stage>" first: this stage was carried forward on top of
    it."). Approved, the stamp goes above the note, which stays. Sent back and started or provided again, the stage loses
    `carriedFrom`.
  - **Run page**: under the title, "A new version of <run>. In the sources: REQ-2 changed; REQ-9 added. FD-02 depends on
    them." and, on the earlier run, "Newer version: <run> v2" (`GET /api/runs/<id>` adds `previousRun` with the stages
    approved there, and `nextRuns`: the run's `nextRunIds`, then any other run whose `previousRunId` is this run; neither
    is stored). A carried stage shows "Carried forward from an approved version:
    <run>, version 1, approved by <name> on <time>." with a link, and while in review "It still needs your approval in
    this version". A pending stage the changes reach says "Reached by the changes: its approved output in <run> is reached
    by …, so it runs again."; one they don't reach offers **Carry forward**, or names the stages to approve first.
- Saved built-in pipelines from before the **Test cases** stage get it once, after **Stories**; a stage the user removed is
  not added back (`lib/pipeline-migrate.js`). A saved built-in stage that still matches, exactly, a definition that
  shipped before it was corrected (`OUTDATED_STAGES`: SHA-256 of the stage with its keys sorted; an empty `wordTemplate`,
  which the workflow editor saves on every stage, counts as none) is replaced by the current one on start-up; a stage the
  user changed (a Word template chosen included) is kept.

## Outputs
- `Lifecycle/<run name>/01-requirements.md` … `05-test-cases.md`, each stamped when approved.
- `Lifecycle/<run name>/.sources/<n>-<file>`, a copy of each readable source as the run started;
  `Lifecycle/<run name>/.history/<stage>-v<n>.md`, one per approval; `run-record.md` / `.docx` when saved;
  `Gate packs/<run name> gate/` when built.
- `data/runs/<run id>.audit.jsonl`, the run's record.
- One chat per stage and per check; the run list shows "<name> · <approved>/<stages> approved", whether the run runs
  automatically, and "Waiting for you: <stage>".

## Acceptance criteria
- `test/lifecycle-context.test.js` › lifecycle gates, checks, override, rework and persisted approvals: a later stage
  can't start before approval (409); the check runs read-only; an overridden stage is labelled; approval stamps the
  file once; an approved stage's chat refuses messages; send back resets later stages; all 5 stages approve and the
  state survives a server restart.
- `test/pipeline-editor.test.js` › workflows can be created, customized and removed without changing existing runs:
  validates a workflow, verifies its run uses the saved snapshot after workflow edits/deletion, and exercises optional
  stage skip/include.
- `test/workflow-decisions.test.js`: choices and conditions are saved and validated; the agent is asked to decide and
  its decision is recorded; approving skips the stages the decision rules out and leaves the rest ready, handing the
  run to a different agent; a person can change the decision before approving; approval is refused without a decision;
  sending the deciding stage back makes a ruled-out stage wait again; a ruled-out stage can be added back, also after
  being skipped by hand in between; sending a stage back clears its decision, and sending back an earlier stage clears
  the decision of a later deciding stage built on it; a follow-up reply can restate the
  agent's decision but never replaces one a person set; a chat reply that doesn't restate it marks it
  `decisionNotRestated` and autopilot leaves the stage for a person; the agent's `Because:` line is read (marks removed,
  missing allowed, an earlier decision's reason ignored), shown in review and stamped as a second line on approval;
  decisions are read however a real engine words the line (extra words, brackets, emoji, list numbers, "Final
  decision", a heading, a reason on the same line), a quoted earlier verdict or a template in a code block doesn't
  override the real one, a compound word isn't a choice, and long runs of dashes or spaces are read quickly; a person's
  reason replaces the agent's and is cut off by Send back.
- `test/stage-facts.test.js` (fixture Markdown in `test/fixtures/stage-facts/`): a functional design that misses REQ-07
  reports it at `requirements.md:11`; FD-09 is the only new ID (a row or heading section naming an input ID traces);
  open questions come from the section and TBD lines, not table rules, "None." or code; counts skip the stamp but keep
  the file's line numbers; a workflow's own pattern is used and IDs compare without case; a custom pattern must compile,
  be short and not match empty text; `stageFacts` reads files, gives project-relative refs and adds a pinned workbook's
  gaps and untraced items with `Sheet!Cell`; `validateWhen` keeps the decision shape unchanged and checks the new
  forms; conditions are settled only by approved or skipped stages, combine with all/any, and an uncounted fact never
  skips; the otherwise route; gate checks block only the stages they name; `passGate` needs a reason and the override is
  recorded and cleared.
- `test/workflow-decisions.test.js` (plan 20 part): a design missing REQ-07 shows it under facts with the stamped
  requirements file and line; a stage set to run when `uncoveredIds > 0` of the design is skipped once the design covers
  everything and is approved, and waits again after Send back; a blocked gate refuses approval (409 `gateBlocked`) until a
  reason is given, stores it with the name, and Send back clears it; approving and **Count again** count the output as it
  is now; a stage chat reply recounts; the otherwise route; combined conditions are saved and the stage starts after every
  stage they read; `idPattern` is saved or refused; a workflow from before this plan saves unchanged; a count that fails
  leaves the stage in review without facts and it can be approved.
- `e2e/workflow-facts.spec.js`: the Facts box names REQ-03 with `reqs.md:7`, the page says approval is blocked, **Approve
  anyway…** needs a reason and the run page then shows "Approved anyway by …"; the editor shows a fact condition and a
  blocking check, and saves a second condition with **any of these holds**; decision conditions edit as before and
  **Anything else** saves `{ stage, otherwise: true }`; **Move on** at a review loop's round limit, with a blocked gate,
  asks for a reason and approves.
- `test/workflow-loops.test.js`: a loop is saved (3 rounds by default) and refused when it points at a stage below, at the
  reviewer itself, at an unknown stage or one on another branch, at a choice the stage doesn't offer, or has rounds
  outside 1 to 5; `loopTarget` names the stage a decision sends back to; approving the loop choice sends the author back
  to `rework` with a note naming the review file, the next run of the author is told about it, a stage on another branch
  is untouched; another choice approves as before; after `max` rounds approval asks, and both answers are recorded; a loop that
  can't send the stages back changes nothing; on autopilot the send-back pauses the run with the author waiting for a
  person, and **Resume** runs the author again with the findings, approves it (`gate: false`) and runs the reviewer;
  `sendBack` refuses a stage whose traceability check is running; a rerun of the author that saves no output keeps the
  findings, and the next run is told about them with the review file pinned.
- `e2e/workflow-loops.spec.js`: the run page shows the loop arrow and "Round 1 of 3"; approving the reviewer sends Design
  back ("Round 2 of 3", "Sent back by Design review"); with the rounds used up the dialog appears and **Move on** approves. The editor shows the **Sends work back** row and the arrow, and keeps
  a changed number of rounds when saved.
- `test/run-audit.test.js`: the log appends and reads back, a missing file is empty and odd lines are skipped; writing
  never throws; appends from four processes at once all arrive whole; sending back an approved stage twice leaves three
  `approved` events and versions 1 to 3 in `.history/` (each copy's hash is the event's, its stamp kept), and v1 compares
  with v3 without stamps; every stage action is recorded with who did it (start override, start, finish, the agent's
  and a person's decision, check, approval, skip, add back, Word, a send-back with its cascade); a stage a decision rules
  out is skipped by Lumen; loop send-backs and both answers at the round limit are recorded; the run record lists every
  override with its stage and person; the gate pack lists exactly the current approvals in the log with matching dates,
  is refused until required stages are approved, and takes the exact approved output, not a stale Word copy beside it;
  an output edited after approval is replaced by its kept copy, or left out with its approval open when there is none; a
  missing approval line isn't replaced by an older approval; a check interrupted by a restart is recorded as stopped.
- `e2e/workflow-record.spec.js`: the History tab shows both approvals and the send-back with the person, **Compare with
  v1** shows the added line, **Save run record** shows two file cards, and **Build gate pack** (disabled until Build is
  approved) shows three, with the approvals from the log in the index.
- `test/workflow-autopilot.test.js`: `gate: false` is saved, `gate` is not stored when true, and a non-boolean is refused;
  with autopilot on, a 3-stage workflow whose middle stage is a gate runs stage 1, approves it automatically (stamp
  "Approved automatically on … (autopilot started by …)", `approved` event with `auto`, kept version), starts stage 2 and
  stops at its review (`waitingForYou`), and after a person approves it the last stage runs and is approved; with
  autopilot off nothing starts or is approved by itself; a stage ending in rework pauses the run, nothing else starts
  or is approved, the failed stage waits for a person (`waitingForYou`) and stays in rework after **Resume**, which
  carries on with the rest; Send back pauses it, the stage waits for a person while paused, and **Resume** runs it again;
  a traceability check still running makes autopilot wait; a missing decision, a person's decision, a loop choice,
  a blocking check, uncounted facts and unapproved inputs leave a stage for a person; at most 3 stages run at once;
  calling `advance` three times at once starts a stage once; an unavailable engine pauses it; turning it on needs a name;
  an interrupted stage after a restart pauses it and nothing starts; the run record, gate pack and published stamp name
  the approval as autopilot's.
- `e2e/workflow-autopilot.spec.js`: **Run automatically until a gate** in the run setup runs Draft, approves it
  automatically ("Approved automatically on … (autopilot started by Priya Shah)"), stops at Sign-off with the rail badge
  at 1 and "Waiting for you: Sign-off" in the run list; approving Sign-off runs and approves Publish and clears the
  badge; the run page turns autopilot on and off; the editor saves **Needs a person's approval** unticked as `gate: false`.
- `test/workflow-stage-kinds.test.js` (run settings): settings are validated (simple names, at most 10, labels, distinct
  choices); values are cleaned and checked (required, 200 characters, choices without case, unknown names); `{{input.x}}`
  is filled in, an empty one reads "(not set)" and an undeclared one stays, linearly; `{ input, is }` validates against the
  settings and evaluates alone and in all/any; instructions naming an undeclared setting are refused and workflows
  without settings save unchanged; a required setting left empty blocks run creation; the values reach every stage prompt,
  the `created` event, History and the run record; a stage for other values is skipped from the start and can be added back;
  a run proposed from chat takes settings, shows them on the card and is created with them.
- `test/workflow-stage-kinds.test.js` (output checks): missing headings, IDs and words are found, with the line of a
  heading written as plain text, code blocks and the stamp left out, and headings compared without marks or numbering;
  checks stay linear on long odd lines; `requires` is validated on save; a stage missing a required heading is told about
  it, refused approval (409 `gateBlocked`), passes after the output is fixed and counted again, and approved anyway with a
  reason records the override with the failure, whose line moves with the stamp; Send back clears it and a passing output
  approves without a reason; autopilot leaves a failing stage for a person and the gate pack lists it; uncounted facts
  approve with `gateUnchecked`; the Lumen guide reports what an output must have and lacks.
- `e2e/workflow-stage-kinds.spec.js`: the editor adds two run settings and a condition on one; run setup refuses an empty
  required setting, the run page shows "Run settings: Release name 2026.1 · Region EU", the UK-only stage is not needed,
  and the stage chat's instructions carry the release name. **Output must have** is saved from the editor; the run page
  shows "Output checks: 1 check fails" and "Approval is blocked while the output has no "Scope" heading.", and **Approve
  anyway…** needs a reason, then shows "Approved anyway by …".
- `test/workflow-stage-kinds.test.js` (person stages): a person stage saves without an agent while an agent stage still
  needs one, and an unknown kind or empty instructions are refused; it isn't waiting before its input is approved and
  refuses a file then; after that it waits for you and can't be started; no file or note, both, a file outside the
  project folder or a missing one are refused; a Markdown file is copied as the output, counted and checked, audited as
  `provided` and approved with a stamp; the next agent stage gets the output pinned and named in its instructions; sent
  back, it waits again and a note becomes the output, whose missing heading then blocks approval; a PDF is named in the
  output and pinned with it, a Word file's text becomes the output, and a broken Word file is refused; autopilot approves
  the stage before it, leaves the person stage waiting without pausing, then approves it and the next stage once it is
  provided; the Lumen guide names who does it and refuses to propose starting it. A setting id such as `constructor`
  reads only the run's own values.
- `e2e/workflow-stage-kinds.spec.js` (person stages): the editor makes a person stage (no **Agent**, **Instructions for
  the person**); the run page shows **What to do** with the sources filled in and "Waiting for you" and no **Start
  stage**; **Choose the file…** turns a chosen file into the output ("Provided by Priya Shah … notes/sme-notes.md"),
  which is approved with a stamp; after **Send back**, **Mark as done** needs a note and saves it as the output.
- `test/workflow-stage-kinds.test.js` (workflow stages): a missing or unchosen workflow, one that runs a workflow, a
  missing required setting, choices and a loop to it are refused, as are a workflow running itself, adding a workflow
  stage to a workflow another one runs, and deleting it; starting it makes a child run in `Lifecycle/<run>/sub` with the
  parent's sources and the approved input, only the declared settings and no autopilot; both runs record it; the parent
  shows the child's progress and the child its parent; the parent waits until every child stage is approved, then gets
  the final output without its stamp, counted and in review; the child is locked meanwhile; approved, the next stage gets
  it pinned; sent back, the child's last stage goes back and the stage waits again, and the reworked output comes back
  from the same child run; with autopilot the child runs, skips, approves and hands back, and the parent finishes; a
  child run that has gone sends the stage to rework, and starting again uses `sub-2`.
- `test/workflow-stage-kinds.test.js` (review fixes): a child whose stages a run setting all ruled out sends the parent
  stage to rework with a reason; a child run file that can't be read is not a missing run, and sending the stage back
  then is refused; a child run replaced by a newer one says so (`replaced`); a person stage copies another stage's
  approved output without its stamp, refuses an output junction (or link, where links can be made) leading outside the
  project folder, and answers 409 "Close p.md in Word" when the output can't be written.
- `test/workflow-autopilot.test.js` › at most three stages of a run run at once: waits until the facts of all five
  stages are counted before reading `waitingForYou` (a stage still counting isn't waiting for anyone yet).
- `test/workflow-insights.test.js` (plan 26, part B): a table row's ID is its line and prose is its paragraph (added,
  removed, changed; a stamp doesn't count); changing REQ-2 reaches the requirements, the functional design (which
  introduces FD-02 for it) and the technical design that mentions FD-02, not the security review or the operations notes
  that mention only FD-01, and an ID introduced on another branch doesn't travel; versions are named v2, v3, skipping
  taken folders; through the API: nothing to version before an approval (409); a source edited in place is compared with
  its kept copy; the preview changes nothing; the new version keeps the workflow copy, links both ways, carries forward
  the security branch with `carriedFrom` and the note, records `carried`, refuses to carry a reached stage, approves a
  carried stage only after the one it builds on, carries the operations notes once the functional design is approved
  there, and a carried stage sent back and run again loses `carriedFrom`; a person stage is carried the same way; a stage
  built on a skipped stage isn't offered for carrying when what the skipped stage builds on runs again.
- `e2e/workflow-insights.spec.js` (plan 26): **Start a new version** with the source ticked, **See the impact** shows
  "Changed: REQ-2", "FD-01 depends on changed requirements", the security review "Not reached" with **Carry forward**
  ticked and the design "Reached by REQ-2"; **Create <run> v2** opens the new version, which says "A new version of …" and
  shows the carried stage with its earlier approval; approving it stamps it above the note; the earlier run links to the
  newer one.
- `e2e/workflow-stage-kinds.spec.js` (workflow stages): the editor makes a stage that runs another workflow (no
  **Agent**, no **Decision choices**); **Start its workflow** shows "0 of 1 stages approved" and "Waiting for you there";
  **Open that run** shows "Part of the run …"; marked as done and approved there, the parent stage is in review with
  that output and is approved; **Send back** puts it back to running with the child stage waiting again.
- `test/workflow-stage-kinds.test.js` (final review fixes): › a stage waiting for its workflow's run goes back with a
  stage it builds on, and can stop waiting; › a send-back that Word blocks changes nothing, and a stage of another
  workflow goes back only after the parent's files; › one reset for every new attempt (traceability findings included,
  unless the check is still running); › a stage that runs another workflow passes on only values that workflow accepts;
  › a stage whose workflow was deleted says to skip it or start a new run, and `unfinishedRunsUsing`/`runsUsingMessage`
  (`lib/server/sub-workflows.js`) list the unfinished runs still using a workflow.
  `test/workflow-autopilot.test.js`: › "Count again" lets autopilot approve a stage whose facts could not be counted;
  › reading a run lets autopilot act when it is about to act but nothing else would make it; › the run list reads a
  summary of each run; › autopilot carries on by itself once a traceability check it waited for has finished; › a "$"
  in the run name or a source file name reaches the instructions as it is; › a stage whose output another program holds
  as its turn ends says which file to close.
- `test/pipeline-migrate.test.js` › a saved pipeline from before the tests stage gets it once, after Stories, without
  touching other stages; › a stage the user removed is not added back; › only built-in pipelines are touched, and odd
  data is tolerated; › the store applies the migration to a saved pipelines file on start-up; › built-in stages that
  shipped with a definition later corrected are replaced, also when saved in the editor, unless the user changed them
  (a Word template counts); › no built-in prompt tells the
  agent to save its output with save_draft_document.

## Decisions
- Outputs are Markdown files in the project folder; approval is a click in Lumen recorded with name and time;
  the traceability check is advisory, not blocking (`docs/plans/06-guided-lifecycle-pipeline.md`).
- Autopilot may approve only stages a workflow explicitly marks as not needing a person (`gate: false`); every other
  stage waits for a person (`docs/plans/22-workflow-autopilot.md`, owner's default).

## Limits
- A decision is one choice from a fixed list, made by the stage's agent and confirmed by a person. Conditions read
  that choice, the facts Lumen counts in an approved stage's output, or a run setting given at the start; they can't judge the text in other ways, and
  groups can't be nested. Only a reviewer's loop sends a run back to an earlier stage, and only when a person approves
  the loop choice; an agent can't loop by itself.
- Facts are counted, not understood: an ID counts as covered when the output mentions it anywhere, and every ID in the
  inputs counts, so a stage whose inputs carry earlier layers' IDs (a technical design reading a functional design that
  cites REQs) reports those as uncovered unless it repeats them. Use a workflow ID pattern, or name the stage in a
  condition or check, to fit. Word sources are read without line numbers; PDFs and other files aren't read. Only the
  first pinned workbook that looks like a traceability matrix is used (up to 3 are tried). A file opens in its own
  program at the top: the line is shown, not jumped to.
- A check that blocks approval can't be made mandatory: a person can always approve anyway with a reason. Output checks
  only look for headings, IDs and a word count; they don't judge what a section says, and an empty section under a
  required heading passes. An `ids` pattern runs on each line of the output; like `idPattern` it is guarded only by its
  length and the compile and empty-match checks.
- **Anything else** treats a choice as named when any other stage's condition names it, even inside an `all` group with
  other parts. If that group's other parts fail, neither that stage nor the "anything else" stage runs on that choice
  (a person can add either back).
- Run settings are one line of plain text each, fixed when the run is created: they can't be changed on a run, and a
  workflow edited later doesn't change a run's settings or its copy of the workflow.
- A loop can't send work back across two workflows.
- A person stage points at a file already in the project folder; there is no upload. A Word file is read as text
  (formatting and pictures are lost; the original is pinned to later stages), and other files (PDF, workbook, picture)
  are only named in the output, so facts and output checks read the output, not the file. A person stage can be
  provided only after the stages it starts after are approved or skipped: there is no "provide anyway".
- Workflows nest one level deep. A stage that runs another workflow can't make a decision or be the target of a loop,
  and it can't be started before the stages it starts after are approved without the usual override. Its result is the
  child's last approved output only; the child's other outputs stay in its own folder. Run settings pass on only by the
  same name.
- A stage that runs another workflow doesn't hold one of its run's three places for stages running at once while it
  waits; the child run has its own limit of three.
- A run of another workflow that its stage stopped waiting for (sent back, or **Stop waiting for this run**) is kept as
  it is, with its autopilot paused; its output never goes back, even if it is finished later. Delete its folder by hand
  if it isn't wanted.
- The child workflow is read as it is saved when the stage starts, not from the copy of the workflow the parent run
  keeps: an edit to it after the parent run started applies to child runs started later.
- A person stage takes a Word file as text only and names any other file (PDF, workbook, picture) with its SHA-256
  rather than reading it.
- The run record isn't signed: it proves which text was approved by its hashes, but someone with access to the data
  folder could still edit it. Each `sent-back` event names the stages that went back with it in `cascade` rather than
  adding an event for each.
- Without autopilot, stages never start by themselves. With it, stages start and non-gate stages are approved only as
  described under **Autopilot**: it never overrides an approval gate, never answers a review loop, never approves anyway
  past a blocking check, and never runs on a schedule (a person creates the run or turns autopilot on). There are no
  notifications outside Lumen; the rail badge is the only signal. An agent can't add stages that the workflow doesn't define.
- A chat can propose starting a run or a ready stage, never approve, decide, send back, skip or start past a gate.
- New versions: the impact preview follows IDs, not meaning. A change that alters no ID's line or paragraph (a new
  sentence under no ID, a renamed heading without an ID) reaches nothing, and an ID mentioned anywhere near a changed
  one counts as affected. An ID's text includes every place it appears, so a change to a paragraph that mentions REQ-2
  in passing marks REQ-2 as changed too. The preview is worked out once, from the earlier run's approved outputs; it isn't
  recomputed against the new version's outputs, so **Carry forward** later still uses it. Conditions on decisions are
  worked out afresh in the new version. Runs from before source copies were kept can't show changes made in place.
- Single-user approval; no external sign-off or Jira sync.

## Built-in workflows
Six workflows ship in `defaults/pipelines.json`. A fresh install has all of them; an existing install gains the missing
ones once on start-up (`lib/store.js`), and one the user deleted is not brought back. Each can be copied and edited.

| Workflow (id) | Stages (agent) | Shows |
|---|---|---|
| Requirements to stories (`aidlc`) | Refine requirements (Requirements Refiner), Functional design (Functional Designer), Technical design (Technical Designer), Stories (Story Writer), Test cases (Test Designer, optional) | Word templates, traceability check |
| Change request triage (`change-triage`) | Assess the change (Change Impact Analyst, decides **Minor** or **Major**), then for Major only: Architecture review (Architecture Advisor), Decision record (Architecture Advisor), then Stories (Story Writer), Test cases (Test Designer, optional) | Decision and conditions: approving Minor skips the two Major-only stages |
| Release readiness to hypercare (`release`) | Readiness check (Release Manager, decides **Go** or **No go**), then for Go only: Cutover plan (Release Manager), Runbook (Runbook & Hypercare), Hypercare plan (Runbook & Hypercare) | Go/no-go branch |
| Architecture review to decisions (`architecture`) | Architecture review (Architecture Advisor) and Security controls (Security Assessor) side by side, then Decision records (Architecture Advisor, after both), Gate pack (Gate Pack Assembler) | Side-by-side stages, a stage waiting on two |
| Source to target (`data-mapping`) | Profile the data (Data Engineer), Mapping (Data Engineer), Pipeline code (Data Engineer), Pipeline readiness (Pipeline & Environment Readiness) | Long sequential chain |
| Change impact to training (`change-training`) | Change impacts (Change Impact Analyst), Training materials (Training Content), Bilingual review (Bilingual Reviewer, optional) | Optional stage |

Small source files to try them are in `samples/workflows/` (made by `scripts/make-workflow-samples.js`); Source to target
uses `samples/data/`. The new workflows set no Word template because no sample template exists for their outputs. A
saved workflow or run whose stage names a retired agent id keeps working: the id resolves to the agent that took over
([102](102-retired-agents.md)).

The prompts name a tool only for the input it reads, and say what to do without it: the release checklist sample is
Markdown, so **Readiness check** reads it and runs `check_readiness` only on a workbook; **Cutover plan**,
**Hypercare plan**, **Security controls** and **Pipeline readiness** use `cutover_status`, `hypercare_trends` /
`analyze_defects`, `analyze_controls` and `lint_pipeline` / `compare_configs` only when a run sheet, defect export,
control catalogue and SCTM, pipeline YAML or environment configs are there; `check_consistency` needs two or more design
documents and `index_adrs` a folder of decision records; **Change impacts** proposes impacts with
`propose_change_impacts` only from interview transcripts. They tell the agent not to make files just to run a tool. The
**Runbook** and **Training materials** stages write their output file directly (`save_draft_document` never replaces a
file, so after a send-back it would leave the old output in place). **Mapping** saves every row as Draft and says a
person marks the agreed rows Approved in the workbook; **Pipeline code** generates code only for Approved rows and,
with none, says so and writes none. In **Change request triage**, **Stories** starts after both **Assess the change** and
**Decision record** (`after: ["assess", "adr"]`), so on Major it gets the impact assessment as well as the decision
record, and on Minor the impact assessment through the skipped stages.

## Source
`lib/server/routes/pipelines.js`, `lib/server/routes/runs.js`, `lib/server/lifecycle.js`, `lib/server/stage-output.js`, `lib/server/routes/chat.js` (`/api/pipelines`, `/api/runs`, stage actions `start`/`skip`/`include`/`approve`/`rework`/`check`/`word`/`azure-devops`,
`decide`, `facts`), `lib/server/stage-facts.js` (`stageFacts`, `countFacts`, `findIds`, `idPatternError`, `FACTS`),
`lib/server/output-checks.js` (`validateRequires`, `outputChecks`, `requiresPrompt`, `describeRequires`, `headingKey`),
`lib/server/person-stages.js` (`provideStage`; route action `provide`), `lib/server/stage-kinds.js` (`kindOf`, `KINDS`,
`runComplete`, `finalStage`), `lib/server/sub-workflows.js` (`startChild`, `returnToParent`, `reopenChild`, `childLock`,
`familyView`, `parentRunView`, `releaseChild`, `passedInputs`, `unfinishedRunsUsing`, `runsUsingMessage`),
`lib/server/run-inputs.js` (`validateInputDefs`, `cleanRunInputs`, `fillInputs`, `unknownPlaceholders`, `inputMatches`, `describeInputs`),
`lib/server/conditions.js` (`validateWhen`, `validateBlockOn`, `evaluateWhen`, `conditionRulesOut`, `conditionStages`, `gateBlockers`, `describeWhen`),
`lib/server/gate-override.js` (`passGate`, `recordGate`, `clearGateOverride`), `lib/server/autopilot.js` (`autoApproveBlocker`, `waitingForYou`, `waitingView`, `restartable`, `isGate`, `MAX_RUNNING`),
`lib/server/lifecycle.js` (`createRun`, `startStage`, `approveStage`, `advance`, `nudgeAutopilot`, `resetAttempt`, `pauseAutopilot`, `setAutopilot`; route `POST /api/runs/<id>/autopilot`), `lib/server/chat.js` (stage chat replies recount facts), `lib/server/stage-chats.js` (`stageOfChat`: a stage chat's `lifecycle` link to its run and stage), `lib/server/routes/runs.js` (`runSummary`, `GET /api/runs?summary=1`),
`lib/server/run-audit.js` (`audit`, `readAudit`, `readAllAudits`, `AUDIT_EVENTS`, `keepVersion`, `keepSources`, `fileHash`), `lib/server/rebaseline.js` (`diffIds`, `impactOf`, `planRebaseline`, `rebaselineRun`, `carryForward`, `versionName`, `versionsView`; route `POST /api/runs/<id>/rebaseline`, stage action `carry`), `lib/server/stage-output.js` (`carriedLine`, `stripCarried`), `lib/server/run-record.js` (`runHistory`,
`compareVersions`, `runRecordMarkdown`, `gatePackManifest`, `buildRunGatePack`, `describeEvent`), `tools/ado/markup.js` (`lineDiff`),
lifecycle and route functions (`countStageFacts`, `setFacts`, `factInputs`, `reconcileRun`, `startRunTurn`, `sendBack`, `loopTarget`, `loopState`, `loopBack`, `applyConditions`, `conditionRulesOut`, `readDecision`, `noteDecision`, `decisionPrompt`, `stageDeps`, `stageInputs`, `stageDependents`, `stampOutput`, `labelUnapproved`, `clearUnapproved`, `handleChat` guards),
`public/js/runs.js` (`renderRuns`, `openPipelineEditor`, `personHTML`, `filledInstructions`, `childHTML`, `requiresEditorHTML`, `readRequires`, `runSettingsHTML`, `readInputs`, `runInputsHTML`, `startNewRun`, `renderRun`, `autopilotHTML`, `updateRunsBadge`, `pollRuns`, `flowHTML`, `whenEditorHTML`, `factsHTML`, `historyHTML`, `compareVersions`, `versionsHTML`, `carriedHTML`, `startNewVersion`, `showImpact`), `tools/lumen-mcp.js` (`describeWhen` for the Lumen guide), `public/index.html` (rail item **Lifecycle** and its badge `#runsBadge`), `public/js/main.js` (polls `/api/runs?summary=1`),
`defaults/pipelines.json`, `lib/pipeline-migrate.js` (`migratePipelines`, `FIRST_RELEASE_STAGES`, `OUTDATED_STAGES`, `stageHash`), `lib/store.js`
(`runs`, `pipelines`).
