# 13 — See what files changed and compare before/after

## Intent
As a project manager, I want to see which files Lumen created or changed in a chat and compare a workbook or Project
plan before and after, cell by cell or task by task, so that I can check what the AI actually did before I rely on it.

## Where
- **File cards** under a reply ("Saved to your project folder · Click to open", or "Saved to <folder name>" for a file in
  another of the chat's folders, [02](02-choose-notebook-folder.md)); on `.xlsx`, `.xml`, `.docx`, `.md`, `.markdown`,
  `.txt` and `.csv` cards the button **See changes / Compare with…** (Lumen only). Cards of a reply that changed files
  also have **Undo** / **Redo** ([85](85-undo-file-changes.md)).
- The notebook drawer (**Open notebook** in the chat's **⋯** menu, or the files button in the sidebar): the section
  **Files changed in this chat** above **Recently changed**.
- The dialogs **File changes** and **Compare with…**.

## Inputs & controls
| Control | Effect |
|---|---|
| File card | Opens the file in its app (or shows it in its folder, see [61](61-local-and-private.md)). |
| **See changes / Compare with…** | Compares the file with its pair; with no pair, opens **Compare with…** to pick one notebook file. |
| A row in **Files changed in this chat** ("Go to reply") | Closes the drawer and scrolls to the reply that changed the file. |

## Behaviour (as implemented)
- **Which files count as changed**: files the engine wrote with its own tools (Claude Code Write/Edit/MultiEdit/
  NotebookEdit; Copilot create/edit), files reported by Lumen's tools as `file` events, and replies exported with
  **Export** ([12](12-export-a-reply.md)). Paths are stored on the reply; the finished reply lists only files that
  still exist.
- The drawer lists each changed file once, linked to the last reply that changed it, with its age from
  `POST /api/file-status` or **Missing**.
- **Finding the pair** (`GET /api/file-pair`, with the chat's id as `conversation`), first match wins:
  0. the "before" copy named in the reply's record of its changes ([85](85-undo-file-changes.md)); a file the reply
     created has none: a `<name> (updated).<ext>` copy it created is compared with its original `<name>.<ext>` when
     that exists, and any other new file opens **Compare with…** with the title "This reply created this file. Compare
     it with…";
  1. the snapshot taken for that reply: `<folder>/.lumen/snapshots/<reply id>/<same relative path>`, where `<folder>` is
     the chat folder that holds the file: the notebook, or one of the chat's other folders
     ([02](02-choose-notebook-folder.md)), whose name the app passes as `workspace` (`folderOf`);
  2. for `<name> (updated).<ext>`, the original `<name>.<ext>`;
  3. for an original, its `<name> (updated).<ext>` copy.
- **Snapshots**: when a reply runs with **Create & edit** access, the office tools get a per-reply snapshot folder.
  Before the reply first writes a file with any of Lumen's write tools (`snapshot.beforeWrite` in `tools/snapshot.js`:
  workbooks, plans, Word, PowerPoint, Markdown, HTML and the other files the tools in `tools/*.js` save), an existing
  file is copied there once, so later edits in the same reply still compare against the true original; a new file is
  noted as created. At the start of the turn Lumen also copies the files the chat already points at (attached, pinned,
  saved by the most recent replies; up to 20 MB each and 100 MB / 2 seconds in all), so a file the engine's own file
  tools rewrite has a copy too
  ([85](85-undo-file-changes.md)). A file in one of the
  chat's other folders keeps its copy in that folder's own `.lumen/snapshots/<reply id>/`, so each folder keeps its
  history (`test/extra-folders-tools.test.js` › an update in another folder keeps its "See changes" copy in that
  folder). The snapshot folder must stay inside the folder that holds the file, even through links. Project plan updates are always written to an
  "(updated)" copy, so they pair by name ([24](24-update-plan-and-track-changes.md)).
- **Applied drafts**: when a person clicks **Apply** on an Approve card for a drafted update to a Markdown or text section
  ([98](98-stale-document-alerts.md)), the `<name> (updated).<ext>` file (or the newer `<name> (updated) (n).<ext>` copy
  it went onto) is added to that reply's record of changes (and its "before" copy kept, once per reply), so it appears in
  **Files changed in this chat**, **See changes** compares it with the original, and **Undo** removes it, as for any
  file the reply wrote. Applies on one chat run one at a time, together with its Undo and Redo, so two Applies clicked at
  once both land in the record and the "before" copy is the file as it was before the first. Apply is refused while
  any reply in that chat is still running ("Wait for the reply to finish, then click Apply."), since that reply's
  record is written when it ends, whichever reply it is.
- **Order**: the "(updated)" file is shown as "after"; otherwise the pair (snapshot or chosen file) is "before" and the
  clicked file "after".
- **Compare** (`GET /api/diff`, which also returns `kind`: `cells`, `tasks`, `lines` or `paragraphs`): both files must
  be existing files inside the notebook ("Choose two existing files in your project folder."); two files of one kind,
  otherwise "Choose two files of the same kind: Excel workbooks, Project XML plans, Word documents, or text, Markdown or
  CSV files.".
  - Text, Markdown and CSV (`.txt`, `.md`, `.markdown`, `.csv`): line by line (`sequenceDiff`: the longest common
    subsequence after the common start and end are set aside; a middle part over 4 million line pairs counts as all
    removed and all added). A removed line next to an added one is shown as **Changed**. Rows are `Line <n>` (the
    line's number in the "after" file; in the "before" file for a removed line).
  - Word (`.docx`): the same, paragraph by paragraph, on the text `docxToText` reads (headings, lists and tables as
    text; formatting is not compared). Rows are `Paragraph <n>`.
  - Excel: every sheet in either workbook, cell by cell; values as text (dates ISO, rich text joined, hyperlinks as
    `text (url)`, errors), formulas as `<result> ⟨=formula⟩`, so a formula change shows even when the result is the same.
  - Project XML: every task UID in either plan, fields `name`, `start`, `finish`, `durationDays`, `percent`, `notes`
    (dates as YYYY-MM-DD), reported as sheet `Tasks`, cell `<uid>: <field>`.
  - At most 500 changes are returned.

## Outputs
- **File changes** dialog: subtitle `<before> → <after> · Up to 500 changes` (plus "· Text only, not formatting" for
  Word), table **Sheet / section**, **Cell / field**, **Before**, **After**; or "No cell or task changes found.". For
  text and Word: **Line** / **Paragraph**, **Change** (Added, Removed, Changed), **Before**, **After**; or "No lines
  were added, removed or changed." / "No paragraphs …".

## Acceptance criteria
- Comparing two 510-row workbooks that differ in every row returns exactly 500 changes, the first being `Data` `A2`
  `0` → `1`; values like 0.00001 are compared exactly; a file outside the notebook is refused with 400; two Project
  XML versions of the demo plan return task changes (`test/lifecycle-context.test.js` › workbook diff covers cells,
  caps results and snapshots in-place edits).
- Two in-place updates in one reply (A2 → 99, then → 100) compare as `0` → `100` against the reply's snapshot (same test).
- A snapshot folder reached through a junction outside the project folder is refused and nothing is written there
  (same test; also `test/security.test.js` › Office tools refuse to write through a link that points outside the
  project folder).
- Clicking **See changes** on `Plan (updated).xml` compares `Plan.xml` → `Plan (updated).xml` without asking.
- A workbook with no pair opens **Compare with…** (one choice); picking a `.docx` shows the "two files of the same
  kind" error.
- A Markdown file the engine rewrote compares against its start-of-turn copy, line by line; two Word documents that
  differ in one paragraph show it as **Changed** (`test/changes.test.js` › See changes compares Markdown line by line
  and Word paragraph by paragraph; See changes finds the reply's own "before" copy; `e2e/undo-file-changes.spec.js`).

## Limits
- PowerPoint and `.mpp` files have no diff; Word is compared as text only (no formatting, images or comments).
- A file the engine rewrote with its own file tools has a copy only when the chat pointed at it before the turn
  (attached, pinned or saved by an earlier reply) and it is at most 20 MB; otherwise it needs a manual **Compare
  with…** ([85](85-undo-file-changes.md)).
- The Project XML diff compares six task fields; resources, assignments and baselines are not compared.
- Long comparisons stop at 500 changes with no "more" indicator beyond the subtitle.

## Source
- `public/js/chat.js`, `public/js/chat-clicks.js`, `public/js/runs.js`, `public/js/composer.js`, `public/js/folder.js`, `public/js/main.js`, `public/js/home.js`: `assistantInner` (file cards, `data-diff-file`), `chatClicks`, `showDiff`, `chooseWorkspaceFiles`,
  `openDrawer` (**Files changed in this chat**), `bindChrome` (`data-jump-message`), `LUMEN_ONLY_TIP`.
- `lib/server/chat.js`, `lib/server/routes/files.js`, `lib/server/lifecycle.js`, `lib/server/workspace.js`: `runTurn` (`asstMsg.files`, `LUMEN_SNAPSHOT_DIR`), `/api/file-pair`, `/api/diff`, `diffFiles`,
  `/api/file-status`, `workspaceFile`.
- `tools/snapshot.js` (`beforeWrite`, called by every write tool in `tools/*.js`; `tools/excel.js` keeps
  `snapshotBeforeOverwrite` as a wrapper), `lib/server/changes.js` (`startTurn`, `finishTurn`, `loadManifest`),
  `lib/server/lifecycle.js` (`diffKind`, `sequenceDiff`). `tools/excel.js`: `open`. `tools/project.js`: `load`.
  `tools/docx.js`: `docxToText`.
- `providers/claude-cli.js`, `providers/copilot-cli.js`: tool events with `writes`.
