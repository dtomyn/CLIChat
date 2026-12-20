# 26 — Read, create and update Excel workbooks

## Intent
As a project manager, analyst or anyone with spreadsheets, I want Lumen to read my workbooks with real cell
references, build new formatted ones and change cells without breaking formatting or formulas, so that I can trust the
numbers it quotes and the files it hands back.

## Where
- Skill **Excel workbooks** 📗 (`excel`), on agents **Lumen**, **Project Partner**, **Schedule Analyst**, **Budget
  Controller**, **Architecture Advisor** and most delivery agents. Attaching or pinning a `.xlsx`, `.xlsm` or `.csv`
  turns it on for the chat (see [08](08-attach-and-reference-files.md), [09](09-pin-files-to-chat.md)).
- Quick prompts **What's in my spreadsheets?** and **Outliers and why** (group *Data*, agent **Lumen**).
- Tools `list_office_files`, `read_spreadsheet` ("Reading <file> › <sheet>"), `create_spreadsheet` ("Creating
  <file>"), `update_spreadsheet` ("Updating <file>").

## Inputs & controls
| Tool | Arguments |
|---|---|
| `read_spreadsheet` | `path`, optional `sheet`, `maxRows` (default 300 per sheet). |
| `create_spreadsheet` | `path`, `sheets[]`: `name`, `columns` (text or `{header, format, width}`), `rows`, optional `totals` per column (`sum`, `average`, `count`, null). |
| `update_spreadsheet` | `path`, `updates[]` (`sheet`, `cell` e.g. "D7", `value`), `appendRows[]` (`sheet`, `rows`), optional `saveAs`. |

## Behaviour (as implemented)
- Workbooks are handled with `exceljs`; Excel is not required. `.xls` is refused ("save it as .xlsx first"); other
  extensions are refused as not a spreadsheet. `veryHidden` sheets are skipped.
- **Reading** prints each sheet as rows with real row numbers and column letters; formulas appear as
  `value ⟨=formula⟩` (shared formulas translated to the cell). Long sheets end with "… N more rows".
  - A merged range shows its value once, in its first cell; the other cells read `(merged with C2)`, so a merged
    amount is not added up several times.
  - Dates read `YYYY-MM-DD`, with `HH:MM` when the cell has a time of day; a time-only cell reads `HH:MM`.
  - CSV dates (`YYYY-MM-DD`, `YYYY-MM-DDTHH:mm:ss`, `MM-DD-YYYY`) are read as UTC calendar dates, like `.xlsx`
    dates, so they keep their day in every time zone; numbers, `true`/`false` and error codes read as before. A
    CSV's sheet is still called `sheet1`. Saving a CSV again writes dates in UTC (`2026-11-15T00:00:00Z`).
  - Cell text is always plain text, including rich text, hyperlinks whose text is rich text, and formula results.
- **Creating**: bold white header on purple, frozen header row, auto-filter, column widths fitted (10–60 chars).
  Values starting with `=` become formulas, except in `text` columns, where they stay text; formats `currency`, `currency2`, `percent`, `percent1`, `number`,
  `decimal`, `date` (`YYYY-MM-DD` strings become dates), `text`. A totals row uses `SUM/AVERAGE/COUNT(...)` formulas
  with "Total" in the first column. Sheet names are cut to 31 characters. An existing file at the path is replaced.
  `create_spreadsheet` saves `.xlsx` or `.csv` only (an `.xlsm` would have no macros, and other names would not open).
  Data that comes from elsewhere (Azure DevOps titles, the publishing log) is written with `formulas: false`: a
  leading `=`, `+`, `-` or `@` is kept as text and never runs as a formula.
- **Updating** keeps the workbook's formatting and formulas, changes only the given cells (`YYYY-MM-DD` values become
  dates), appends rows, and returns every change as `Sheet!Cell: before → after`. It saves over the file unless
  `saveAs` is given (resolved next to the file, confined to the project folder).
- **Macro-enabled workbooks** (`.xlsm`) are never saved by `update_spreadsheet`: saving would drop the macros. Updating one, in place or with
  an `.xlsm` `saveAs`, is refused and the file is unchanged; the message says to save a copy with a `saveAs` ending
  in `.xlsx`.
- Before a reply first replaces an existing file (an in-place update, a `saveAs` onto an existing file, a
  `create_spreadsheet` over an existing path, or a tracker written over an older one), the original is copied once to
  `.lumen/snapshots/<message id>/…`, so the file card can compare before and after ([13](13-see-file-changes.md)).
- After saving `.xlsx`/`.xlsm`, Lumen asks Excel (COM, if installed) to recalculate and save; otherwise the workbook is
  flagged to recalculate when opened.
- Paths are resolved inside the project folder; a missing name is matched by file name anywhere in the folder (up to 3
  levels, hidden folders skipped), but only when exactly one file has that name: with several, the tool lists them
  and asks for the path. The search never follows a link or junction that leads out of the folder. Reads and writes
  outside the folder, including through links, are refused.
- `create_spreadsheet` and `update_spreadsheet` are write tools: offered only in **Create & edit files**; in read-only
  chats the server refuses them.
- The skill tells the agent to quote figures with their cell ("Budget Summary!G3 shows –$35,500"), prefer formulas over
  hard-coded totals, keep the user's structure, list every changed cell, use `saveAs` when the original may be wanted,
  and give the saved file name.

## Outputs
Answers that cite cells; new or updated workbooks as file cards in the reply; for updates, a list of changed cells.

## Acceptance criteria
- Reading a workbook shows real cell addresses and formulas in `⟨=…⟩`.
- A created workbook has a frozen, filtered, styled header and formula totals when `totals` is given.
- An in-place update keeps formatting and formulas and snapshots the original first:
  `test/lifecycle-context.test.js` › workbook diff covers cells, caps results and snapshots in-place edits.
- `test/file-tools.test.js` › read_spreadsheet shows merged cells once and keeps the time of day; › cellText is always
  a string, for rich text, hyperlinks (also with rich text), formulas and errors; › a leading "=" is a formula by
  default, but text in text columns and in data that is not ours; › CSV dates are read as UTC calendar dates, like
  .xlsx dates, and keep their day when the CSV is saved again; › replacing a file in an editing chat keeps the
  original once under the reply snapshot; › create_spreadsheet and update_project_plan refuse names that would lose
  data; › a macro-enabled workbook is never saved in place (its macros would be lost).
- `test/security.test.js` › The forgiving file-name lookup never finds files through a link out of the folder, and
  refuses ambiguous names.
- In **Read my files**, create/update calls are refused with the "Create & edit files" message.

## Limits
- Charts, pivot tables and macros are not created; `.xlsm` macros are not run, and `create_spreadsheet` and
  `update_spreadsheet` never save an `.xlsm`.
- Recalculation through Excel only happens on Windows with Excel installed.

## Source
`tools/excel.js` (`open`, `csvValue`, `read`, `dateText`, `cellText`, `plainText`, `write`, `update`,
`snapshotBeforeOverwrite`, `styleSheet`, `coerce`, `FORMATS`, `recalc`, `save`), `tools/office-mcp.js` (`list_office_files`,
`read_spreadsheet`, `create_spreadsheet`, `update_spreadsheet`, `resolveIn`, `outputIn`, `walk`, `write`),
`tools/confine.js` (`outsideRoot`, `realOf`), `skills/excel/SKILL.md`, `lib/skills.js` (`resolve`, `toolConfig`), `lib/server/chat.js`
(`LUMEN_SNAPSHOT_DIR`), `agents/<id>.json` (agents **Lumen**, **Budget Controller**),
`defaults/prompts.json` (`qp-whats-in-my-spreadsheets`, `qp-outliers`).
