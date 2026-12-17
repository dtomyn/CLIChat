# 77 — A simpler workflow builder

## Intent
As a delivery lead setting up a workflow, I want to describe the stages in plain words and see only the settings I
need, so that I can build a working workflow without learning every option first.

## Where
**Lifecycle › Create workflow**, **Customize** and **Duplicate**: the one workflow dialog (`openPipelineEditor` and
`pipelineEditorHTML` in `public/js/runs.js`). The rules of what a workflow may hold are in
[34](34-guided-lifecycle-runs.md).

## Inputs & controls
| Control | Effect |
|---|---|
| **Describe your process** box and **Draft it** (new workflows only: **Create workflow**, not **Customize** or **Duplicate**) | Asks the AI engine for a draft and fills the form with it. Nothing is saved until **Create workflow**. |
| Stage basics, always shown: **Stage name**, **Done by**, the **Agent** / **Workflow** list, **Instructions**, **Needs a person's approval** | As before. A person stage has no agent list, so it shows four. |
| Line under **Stage name** | Shown when the stage has a condition, sends work back or checks its output, e.g. "Runs only if uncovered IDs > 0 · Sends work back to Design". |
| **More options** on each stage, closed by default, labelled with how many are in use ("More options · 2 in use") | Opens the stage's other settings: **Output filename**, **Word template path**, **Starts after**, **Runs only when**, **Optional stage**, **Output must have**, **Decision choices**, **Sends work back**. Each has one line of help beside it. |
| Chips above **Instructions**: **+ Source files**, **+ Earlier stages' outputs** (not on the first stage), one per run setting (its label) | Insert `{{sources}}`, `{{prev}}` or `{{input.<name>}}` where the cursor is in that stage's instructions; at the end (after a space) if the box was never clicked into. |
| **IDs** under **Output must have** | **No IDs needed**, **BR-1, REQ-12, FD-3 … (the usual IDs)**, **Only requirement IDs (REQ-…)** or **Something else**; only **Something else** shows the pattern box. |
| **Checks and run settings** for the workflow, closed by default, with a one-line summary ("· 1 run setting · traceability check", or "· none set") | Opens **Run settings**, **Include a traceability check at review**, **Block approval while** and **IDs Lumen counts**. |
| **IDs Lumen counts** | **BR-1, REQ-12, FD-3 … (the usual IDs)**, **Only requirement IDs (REQ-…)** or **Something else** (shows the pattern box). |

## Behaviour (as implemented)
- **Two levels.** Each stage shows its basics; everything else is in a closed `<details>` **More options**. Its label
  counts what is in use: a Word template, its own **Starts after** (`after` saved), a condition, optional, **Output must
  have**, decision choices, and a loop (the output filename always has a value and is not counted). A stage with a
  condition, a loop or an output check also shows a short line under its name (`stageNote`, using `whenShort` and
  `describeRequires`). The label, the line, the collapsed stage's summary (`stageSummary`) and the **Checks and run
  settings** summary update as settings change (`refreshSigns`). Measured on **Requirements to stories** with every
  stage expanded: 5 controls per stage and 67 visible controls in the dialog (107 before), with the sections closed.
- **Nothing hidden is lost.** Closed `<details>` stay in the page, so `readForm` reads every field whether or not its
  section is open. Which sections are open is remembered when the dialog redraws (adding a condition, a stage or a run
  setting), so the one being worked on stays open. Opening a built-in workflow and saving it unchanged writes the same
  record (a workflow without a gate keeps `gateCheck: null`, as before).
- **Help where it is needed.** The paragraph of about 1,300 characters above the stages is gone. Each control under
  **More options** and **Checks and run settings** has one line of help beside it, from the sentences of that
  paragraph; the **Flow** help says the diagram is optional, since **Starts after** makes the same links.
- **Output filename fills itself in.** The first stage of a new workflow, each stage added with **Add stage** and each
  drafted stage get `NN-<stage name as a slug>.md` (`outputFor`: lower case, runs of other characters become `-`, up
  to 60 characters, `stage` when empty; `NN` is the stage's position). The filename follows the name as it is typed and
  when the stage moves, until the filename itself is edited. Stages of a saved workflow never change their filename.
- **Chips, not syntax.** Placeholders are stored as `{{sources}}`, `{{prev}}` and `{{input.<name>}}` as before. A new
  stage's instructions start `From {{sources}}: ` (the first stage) or `From {{prev}}: ` (later stages). The chips for
  run settings follow the settings as they are added, renamed or removed. A run setting's row says it is inserted with
  its chip and shows its placeholder.
- **ID patterns.** The two regular-expression fields have ready choices. For a stage's **Output must have**, the usual
  IDs are saved as `\b(BR|RR|REQ|FD|TD|US)-\d+\b` and requirement IDs as `\bREQ-\d+\b`; **No IDs needed** saves no
  `ids`. For the workflow, the usual IDs save no `idPattern` (the built-in pattern). A saved pattern that is not
  exactly one of the ready ones opens as **Something else** with the pattern in the box, so it is saved back unchanged.
- **Draft it.**
  - `POST /api/pipelines/draft { description }` (`draftPipeline` in `lib/server/pipeline-draft.js`) asks the engine
    in Settings (`complete`) for minified JSON: a name, an emoji, and 2 to 8 stages, each with a name, an agent id chosen
    only from this install's agents (those in the store that are not hosted in Microsoft Foundry; shared team agents are
    not in the store) and instructions. The description is cut to 2,000 characters.
  - `checkDraft` takes the first `{…}` of the answer. Not JSON, fewer than 2 or more than 8 stages, or a stage that is
    not an object, refuses the draft. Each stage gets the id `stage-<n>`, its name (cut to 80 characters; "Stage <n>"
    when empty), the agent it named or **Lumen** when that agent doesn't exist, and the filename rule above. Stages run
    one after another and each needs a person's approval (any approval flag, condition, `after`, loop, check or choice in
    the answer is ignored). Instructions that don't mention `{{sources}}` (first stage) or `{{prev}}` (later stages)
    start with `From {{sources}}: ` / `From {{prev}}: `; a `{{input.<name>}}` placeholder becomes its plain name, since
    no run settings are drafted. The result is checked by `validatePipeline`, the same check as saving; a failure
    refuses the draft. An emoji longer than 8 characters becomes 🔄.
  - The route answers 400 "Describe your process first." for an empty description and 400 "Lumen couldn't draft that.
    Describe it differently, or add the stages yourself." when the engine fails or its answer is refused.
  - The dialog replaces the name, icon and stages with the draft (run settings and checks typed so far stay), opens
    every stage and closes **More options**, and says "Drafted. Check each stage before you save." Nothing is saved
    until **Create workflow**; **Cancel** leaves the workflow list as it was.
- **The diagram** stays and is optional. Opening an existing workflow keeps the rule that its stages start collapsed
  when there is more than one; a new one opens expanded.

## Outputs
The same workflow record as before (`data/pipelines.json`). No new stored fields. Which sections are open and which
filenames follow their stage's name live only in the open dialog.

## Acceptance criteria
- `e2e/workflow-stage-kinds.spec.js` › Customize shows each stage's basics and a closed "More options": on
  **Requirements to stories** with every stage expanded, each stage has five visible controls and a closed **More
  options**; **Checks and run settings** is closed; the long help paragraph and the **Describe your process** box are
  not shown.
- `e2e/workflow-stage-kinds.spec.js` › a stage with a condition…: **More options · 1 in use** and "Runs only if
  uncovered IDs > 0" under the name; clicking **+ Source files** with the cursor in the instructions inserts
  `{{sources}}` there, and it is saved.
- `e2e/workflow-stage-kinds.spec.js` › a new stage's output filename follows its name…: renaming a new stage "Security
  review" sets `02-security-review.md`; after the filename is edited, renaming leaves it; **Only requirement IDs** and
  **Something else** save `\bREQ-\d+\b` and the typed pattern.
- `e2e/workflow-stage-kinds.spec.js` › opening and saving each built-in workflow without changes writes the same record;
  `test/pipeline-editor.test.js` › the six built-in workflows saved back unchanged keep the same record (the server half).
- `e2e/workflow-stage-kinds.spec.js` › "Draft it" fills the form…: with the test engine, **Draft it** fills
  "Vendor onboarding" and three stages, each with an agent that exists and **Needs a person's approval** ticked;
  **Cancel** leaves the workflow list unchanged; created, the stage whose agent doesn't exist is saved with `lumen`.
- `test/pipeline-editor.test.js` › a drafted workflow runs its stages one after another…, › a draft that is not JSON,
  or has too few or too many stages, is refused in plain words, › POST /api/pipelines/draft returns a draft from the
  engine and saves nothing.
- The other editor specs (`e2e/workflow-facts.spec.js`, `e2e/workflow-loops.spec.js`, the run-settings, output-check,
  person-stage and workflow-stage tests in `e2e/workflow-stage-kinds.spec.js`) open **More options** or **Checks and
  run settings** before using the controls inside.

## Decisions
- **Gates in a draft:** every drafted stage needs a person's approval; the person unticks what autopilot may approve
  (the safe default is the slower one). The engine is not asked whether a person approves each stage.
- **A dialog, not a page:** the builder stays a dialog; the two levels remove most of the crowding.
- **Foundry agents are not offered to the draft**: they need Microsoft Foundry set up, and the stage agent lists hide
  them until it is.
- **More than 8 drafted stages refuse the draft** rather than keeping the first 8, so a long process is never cut short
  without saying so.

## Limits
- The draft sets only names, agents and instructions: no run settings, conditions, decisions, loops, checks, Word
  templates or ID patterns. It replaces any stages already in the form.
- A drafted agent id that exists but is a poor fit is kept; the person checks each stage.
- The first-stage and later-stage instructions start with `From {{sources}}: ` / `From {{prev}}: `; the trailing space
  is trimmed when the dialog redraws, so text typed straight after it may need a space.
- **Starts after** and **Runs only when** are still under **More options** only; the diagram can make links but not
  conditions.
- A filename only follows the name for stages made in the open dialog; reopening a saved workflow does not resume it.
- The test engine always answers the draft prompt with the same three stages (`e2e/start-server.js`); a real engine's
  drafts are not covered by automated tests.

## Source
`public/js/runs.js` (`pipelineEditorHTML`, `openPipelineEditor` with `view`, `remember`, `refreshSigns`, `draft`,
`insertAtCursor`; `moreInUse`, `moreLabel`, `stageNote`, `chipsHTML`, `outputFor`, `newPrompt`, `checksSummary`,
`idPatternHTML`, `readIdPattern`, `USUAL_IDS`, `REQ_IDS`, `requiresEditorHTML`, `readRequires`, `runSettingsHTML`),
`public/app.css` (`.pipeline-more`, `.pipeline-checks`, `.pipeline-chips`, `.pipeline-stage-note`, `.pipeline-id-pick`,
`.pipeline-draft`), `lib/server/pipeline-draft.js` (`draftPipeline`, `checkDraft`, `draftPrompt`, `draftAgents`,
`outputFor`, `UNUSABLE`), `lib/server/routes/pipelines.js` (`POST /api/pipelines/draft`), `lib/server/lifecycle.js`
(`validatePipeline`), `e2e/start-server.js` (the test engine's draft answer), `test/pipeline-editor.test.js`,
`e2e/workflow-stage-kinds.spec.js`, `e2e/workflow-facts.spec.js`, `e2e/workflow-loops.spec.js`.
