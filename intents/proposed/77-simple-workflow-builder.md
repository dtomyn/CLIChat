# 77 — A simpler workflow builder (proposed)

**Status:** proposed, not built · **Size:** M–L · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As a delivery lead setting up a workflow, I want to describe the stages in plain words and see only the settings I
need, so that I can build a working workflow without learning every option first.

## Today
**Lifecycle › Create workflow / Customize** opens one dialog (`openPipelineEditor` and `pipelineEditorHTML` in
`public/js/runs.js`). It shows, all at once:

- Workflow name and icon; **Run settings**; a **Flow** diagram that is edited by dragging (`flowHTML`).
- For **every stage**: name, **Done by** (agent, person, another workflow), agent, output filename, instructions,
  Word template path, **Starts after**, **Runs only when** (`whenEditorHTML`), optional, **Needs a person's
  approval**, **Output must have** (headings, an ID pattern, minimum words: `requiresEditorHTML`), **Decision
  choices**, **Sends work back**.
- For the workflow: the traceability check, **Block approval while**, and an **ID pattern**.

One help paragraph of about 1,300 characters explains all of it, including the placeholders `{{sources}}`, `{{prev}}`
and `{{input.<name>}}` that instructions must contain, and two fields ask for a regular expression. An existing
workflow opens with its stages collapsed; a new one opens expanded. Measured on the built-in five-stage
**Requirements to stories** with the stages expanded: 107 controls and about 15,600 characters of text.

The agent builder already has a faster start: **Describe … Draft it** asks the AI engine for a draft
(`draftAssistant` in `lib/server/exports.js`, `POST /api/assistants/draft`) and fills the form, saving nothing until
the user does.

The stored workflow format (`data/pipelines.json`, checked when saved by `lib/server/routes/pipelines.js`) does not
need to change for anything below.

## Where
**Lifecycle › Create workflow** and **Customize**, the same dialog.

## Inputs & controls
| Control | Effect |
|---|---|
| **Describe your process** box and **Draft it** (new workflows only) | Fills the form with a draft workflow. |
| Stage basics, always shown: **Stage name**, **Done by**, the agent / person / workflow choice, **Instructions**, **Needs a person's approval** | As today. |
| **More options** on each stage, closed by default, labelled with how many are in use ("More options · 2 in use") | Shows the stage's other settings. |
| Chips above **Instructions**: **Source files**, **Earlier stages' outputs**, one per run setting | Insert `{{sources}}`, `{{prev}}` or `{{input.<name>}}` at the cursor. |
| **Checks and run settings** for the workflow, closed by default, with a one-line summary | Shows run settings, the traceability check, **Block approval while** and the ID pattern. |

## Behaviour (proposed)
- **Two levels.** Each stage shows its basics. Everything else is under **More options**: output filename, Word
  template, **Starts after**, **Runs only when**, optional, **Output must have**, **Decision choices**, **Sends work
  back**. A setting that is in use is never hidden without a sign: the label counts the options in use, and a stage
  that has a condition, a loop or a check shows a short line under its name (reuse `stageSummary`, `whenShort`).
- **Output filename fills itself in.** A new stage gets `NN-<stage name as a slug>.md`, kept in step with the name
  until the user edits the filename.
- **Help where it is needed.** The long paragraph goes. Each control under **More options** gets one line of help
  beside it, using the sentences from the paragraph.
- **Chips, not syntax.** The placeholders are still stored as `{{sources}}`, `{{prev}}` and `{{input.<name>}}`, but
  the user inserts them with chips (the guided task builder does this with `data-insert` in `openRecipeBuilder`,
  `public/js/prompts.js`). A new agent stage's instructions start with the **Source files** chip's text for stage 1
  and the **Earlier stages' outputs** chip's text for later stages.
- **ID patterns.** The two regular-expression fields move under **More options** / **Checks and run settings** and
  gain a list of ready choices ("BR-1, REQ-12, FD-3 … (the usual IDs)", "Only requirement IDs (REQ-…)", "Something
  else"); only **Something else** shows the pattern box.
- **Draft it.**
  - `POST /api/pipelines/draft { description }` asks the engine's `complete` for JSON: a name, an emoji, and 2 to 8
    stages, each with a name, an agent id chosen only from the agents this install has, instructions, and whether a
    person approves it.
  - The answer is checked the way a saved workflow is checked (the same function `routes/pipelines.js` uses), stages
    run one after another, and an unknown agent id falls back to **Lumen**. Nothing else is set: no conditions, loops,
    checks or run settings.
  - The form is filled and nothing is saved until **Save workflow**. A toast says "Drafted. Check each stage before
    you save."
  - If the engine is not set up or returns nothing usable: "Lumen couldn't draft that. Describe it differently, or add
    the stages yourself."
- **The diagram** stays, and stays optional: every link it can make can also be made with **Starts after**.
- Opening an existing workflow keeps today's rule (stages collapsed when there is more than one).

## Outputs
The same workflow record as today. No new stored fields.

## Acceptance criteria
- Opening **Customize** on **Requirements to stories** and expanding every stage shows, per stage, five controls plus
  a closed **More options**; the long help paragraph is gone.
- A stage with a condition shows "More options · 1 in use" and its condition in the line under the stage name.
- Clicking the **Source files** chip inserts `{{sources}}` at the cursor in that stage's instructions.
- Renaming a new stage "Security review" sets its output to `0N-security-review.md`; after the user edits the
  filename, renaming no longer changes it.
- Saving a workflow that was opened and saved without changes writes the same record as before (no setting is lost
  by being hidden). `test/pipeline-editor.test.js` covers this for the six built-in workflows.
- With the test engine, **Draft it** fills a name and at least two stages, each with an agent that exists, and
  **Cancel** leaves the workflow list unchanged.
- A draft that names an agent id that does not exist is saved with **Lumen** in that stage.

## Build notes
1. Start with the two levels and the per-control help in `pipelineEditorHTML`; keep `readForm` reading every field
   whether or not its section is open (closed `<details>` content is still in the page).
2. Then chips and the filename rule; then the ID pattern choices.
3. Then **Draft it**: a `draftPipeline` beside `draftAssistant`, a route in `lib/server/routes/pipelines.js`, and the
   box at the top of the dialog for new workflows. Give the test engine in `e2e/start-server.js` a fixed answer for
   the draft prompt (its `complete` returns `'Test chat'` today).
4. Tests: extend `test/pipeline-editor.test.js` and `e2e/workflow-stage-kinds.spec.js`; add a unit test for the
   draft check (bad JSON, unknown agent, too many stages).
5. Update [34](../34-guided-lifecycle-runs.md).

## Open questions
- **Should the draft set gates?** Recommended: every drafted stage needs a person's approval, and the user unticks
  what autopilot may approve. The safe default is the slower one.
- **Should the builder become a page instead of a dialog?** Not proposed here. It would give the diagram more room
  but is a larger change; the two levels remove most of the crowding first.

## Touches
`public/js/runs.js` (`pipelineEditorHTML`, `openPipelineEditor`, `requiresEditorHTML`, `whenEditorHTML`),
`public/app.css`, `lib/server/exports.js` or a new `lib/server/pipeline-draft.js`, `lib/server/routes/pipelines.js`,
`e2e/start-server.js`, `test/pipeline-editor.test.js`, `e2e/workflow-stage-kinds.spec.js`, `intents/34`.
