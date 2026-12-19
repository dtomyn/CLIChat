# 97 — See how everything in the program connects (program map)

## Intent
As a delivery lead or BA, I want one map of how every requirement, design section, story, test, plan task, RAID item,
control, decision record and work item in my notebook refers to the others, with the file and the cell or heading where
each link is written, so that I can answer "if this changes or slips, what else moves?" in seconds instead of opening ten
files.

## Where
- **Program map** in the left rail (between **Notebook** and **Lifecycle runs**; route `#/map`).
- Three read tools, given by the **Program map** skill to Lumen, Project Partner, Traceability Analyst and Change Impact
  Analyst: `map_lookup`, `map_ripple`, `map_findings`. The chat shows them as "Checking the program map for FD-012",
  "Following what depends on FD-012" and "Checking the program map for gaps".

## Inputs & controls
**On the page**
- **Check again**: reads the folder again. Opening the page does the same, and only files that changed are read.
- **Count chips** (Requirements, Design, Stories, Tests, Plan tasks, RAID, Controls, Decisions, Work items, and a chip
  for any other kind found): click one to show only that kind in the columns; click it again to clear. A kind with none
  found is disabled.
- **Search box** with **Find** (or Enter): an ID (any case, "fd-12", "MPP 42", "ADR 7") or words from a title.
- On an item's card: **Open** (opens a file that defines it), **What depends on this?**, **Ask about this**, and a
  button on every item named in the card to look that one up.
- **Map**, **Possibly out of date** and **Gaps** tabs. Hovering an item in the columns draws its links. **Possibly out
  of date** lists what refers to a requirement, design section or control that changed since it was last checked; see
  [98](98-stale-document-alerts.md). The **Program map** rail item shows a number badge for it.

**In chat**
- `map_lookup { query }`, `map_ripple { id, direction: "down" | "up", depth: 1 to 6 }` and `map_findings {}`.

## Behaviour (as implemented)
**One shared list of ID shapes** (`tools/ids.js`). Families: Requirement (`BR-`, `RR-`, `REQ-`), Functional design
(`FD-`), Technical design (`TD-`), Story (`US-`), Test case (`TC-`), Decision record (`ADR-`), Security control
(`AC-2(1)` style), RAID (`R-`, `I-`, `A-`, `D-`, `ACT-`, `DEC-`), Plan task (`TASK-n`; `MPP-n`, `MPP 42` and
`task #42` are read as `TASK-n`), Work item (`AB#n`, `ADO-n`; written `ADO-n`) and API operation (`API:operationId`).
Case and spacing are normalised ("fd-12" is `FD-12`, "ADR 7" is `ADR-007`). Where shapes overlap, the file decides:
control IDs are scanned only in security-type files (name contains secur, control, sctm, sdd, privacy or threat) and in
a security controls workbook; single-letter RAID IDs only in RAID workbooks (`DEC-` and `ACT-` anywhere). So `AC-2` is
a control and `A-2` a RAID action, never the other way round.

**Building the map** (`tools/program-map/build.js`, in code; the AI does not decide what links to what)
- Reads `.md .markdown .txt .docx .docm .xlsx .xlsm .csv .xml .yaml .yml .json` under the notebook folder, skipping dot
  folders (`.lumen`, `.git`), `node_modules`, Office lock files (`~$`), `(proposed)` copies and links leading outside
  the folder. Files over 20 MB are left out with a note.
- Each file goes to the first extractor that fits: requirements traceability matrix, MS Project plan (`.xml`), RAID
  log, security controls matrix (SCTM), test cases, Azure DevOps backlog export, change impacts, ADR (`.md` in an
  `ADRs` folder or named `ADR-…`), OpenAPI file, then generic Word/Markdown/text and generic workbook readers. A
  heading that starts with an ID, or a row whose ID column holds it, is a **definition**; every other ID written in the
  file is a **link**.
- A link always points from the item that refers to the one referred to: a story refers to its design section, a task
  refers to the task it follows, a risk refers to the task it names. "What depends on X" is everything that refers to
  X, directly or through others. Link kinds: traces, depends, mentions, evidences (an SCTM's evidence file) and
  supersedes (ADRs). A mention in a document with no ID heading above it is a link from the document itself.
- Every link carries its **place**: file plus a cell (`Backlog!C14`) or a heading with its line number.
- When both `X.xlsx` and `X (updated).xlsx` exist, only the more recently changed one is read; the other is listed as
  superseded and its IDs count nowhere. On a tie the `(updated)` copy wins.
- Incremental: a file whose content is unchanged keeps its earlier result. An SCTM is read again whenever any other
  file changed, because its links depend on design documents and evidence files.
- A file that cannot be read (a OneDrive placeholder still downloading, a damaged workbook) records its error; the
  rest of the map is still built, and the error is listed on the **Gaps** tab under "Files that couldn't be read".
- The result is saved to `<notebook>/.lumen/program-map/index.json`, so it travels with the folder. A missing or
  other-version file is rebuilt. The chat tools write it even when the chat is set to read-only files, because it is
  Lumen's own cache, not a document. A folder that cannot be written still answers from the fresh map.
- One build per folder runs at a time; a second request waits for it.

**Answers**
- **Look up** finds an item by exact ID, otherwise by title words (up to 20 matches), and returns where it is defined,
  what refers to it and what it refers to, each with its place.
- **What depends on this** (`down`) or **what it depends on** (`up`) follows links in layers up to 6 deep (default 6),
  each item once at its shallowest layer, stopping at 500 items ("cut short"). A cycle in the plan finishes and lists
  each task once.
- **Gaps**: IDs mentioned but not defined anywhere (work items are skipped, they live in Azure DevOps); IDs defined in
  more than one place; requirements, functional and technical design items that nothing refers to. A definition
  restated in a traceability matrix or SCTM does not count as a duplicate. `map_findings` returns the full counts and
  the first 50 of each list.

**Page**
- Header with the folder, "Last checked …" and **Check again**; counts chips; search; the item card (kind, title,
  where defined with **Open**, **Cited by** and **Cites** grouped by kind, each with its place, such as "cited in file › place"); the ripple as indented layers.
- **Columns view**: one column per kind in lifecycle order (Requirement, Functional design, Technical design, Story,
  Test case, Plan task, RAID, Security control, Decision record, Work item, then any other kind). Items are small
  chips; hovering one draws its links in SVG and dims the rest. A column shows the first 400 and "+ n more (use
  search)". Documents are not shown as items.
- **Ask about this** starts a new chat with the Lumen agent, the message "What would be affected if FD-012 changed? Use
  the program map." and the defining file attached.
- Page text avoids the words graph, node, edge, index, session and token.

## Outputs
- The page and tool answers above; nothing in the notebook is changed.
- `.lumen/program-map/index.json` in the notebook folder.
- API (same-origin, on 127.0.0.1): `GET /api/map`, `POST /api/map/build`, `GET /api/map/node?id=`,
  `GET /api/map/ripple?id=&dir=&depth=`, `GET /api/map/findings` (also lists unreadable files) and
  `GET /api/map/columns`, all taking `workspace=`.

## Acceptance criteria
- A story that cites `FD-012` in a Backlog sheet cell shows under `FD-012`'s **Cited by** with that cell, and
  `FD-012`'s ripple lists the story in layer 1 and what cites the story in layer 2.
- `fd-12`, `MPP 42` and `ADR 7` find `FD-12`, `TASK-42` and `ADR-007`.
- `AC-2` in a security document is a control; `A-2` in a RAID log is a RAID action.
- With `X.xlsx` and `X (updated).xlsx` both present, each ID is defined once and the older file is listed as superseded.
- One unreadable file does not stop the build: the others are mapped and the unreadable one appears on the Gaps tab.
- A plan with task 5 depending on 6 and 6 on 5 gives a ripple that ends, with each task once.
- A second build with no file changes reads no file again.
- Every link in the page and in tool results has a file, and a cell or heading when the file has one.
- In a read-only chat the map tools still refresh the map and no user file changes.
- On the AIDLC sample, `BR-001` shows "Business Requirements!A2" in the traceability workbook and **What depends on
  this?** lists items each with "cited in <file> › <place>" (`e2e/program-map.spec.js`).

## Limits
- **`.mpp` files are not read.** Reading one needs Microsoft Project, which takes seconds per file. Export the plan to
  `.xml` (**Save As → XML**) and the `.xml` is read.
- **Word line numbers count the converted text**, not Word paragraphs (`docx.docxToText`), so "line 41" in a `.docx`
  may not match what Word counts. The heading beside it is exact.
- **At most 2,000 files are read.** The rest are left out. The check reports "Only the first 2000 of n files were read" among its errors (not on the Gaps tab).
- The page maps the **notebook folder only**; the chat tools also include the chat's other folders, so the two can differ
  when a chat has extra folders. Both write the same saved map, which each refreshes from its own folders.
- The sample AIDLC pack numbers requirements `BR-001`; the map keeps `BR-001` and `BR-1` as different IDs.
- Traceability-matrix and SCTM rows restate definitions made elsewhere, so they do not count as duplicates (and a
  requirement defined only there is defined once).
- IDs must match the listed shapes. A custom scheme (`PRJ-12`) is not seen.
- Links are only what the files write. A dependency nobody wrote down is not shown; the AI is told not to invent one.
- Work items (`ADO-n`) are never reported as "not defined": they live in Azure DevOps, and the map has only what a
  backlog export or a citation says about them.
- The map is built when the page opens, on **Check again**, before each tool answer, after a reply that changed files and
  every ten minutes for the notebook and recently used chat folders ([98](98-stale-document-alerts.md)); it polls rather
  than watches the folder.
- Plain text, Markdown and Word files are read as text; images, PDFs, slide decks and tracked-change history are not.
- The columns view caps a column at 400 items (search finds the rest); the ripple caps at 500 items.

## Source
- IDs: [tools/ids.js](../tools/ids.js)
- Build, extractors, queries, saved map: [tools/program-map/build.js](../tools/program-map/build.js),
  [extractors.js](../tools/program-map/extractors.js), [query.js](../tools/program-map/query.js),
  [store.js](../tools/program-map/store.js)
- Tools: `map_lookup`, `map_ripple`, `map_findings` in [tools/office-mcp.js](../tools/office-mcp.js); labels in
  [lib/tool-labels.js](../lib/tool-labels.js); skill [skills/program-map/SKILL.md](../skills/program-map/SKILL.md)
- API: [lib/server/routes/map.js](../lib/server/routes/map.js)
- Page: [public/js/map.js](../public/js/map.js), rail item in [public/index.html](../public/index.html)
- Tests: [test/ids.test.js](../test/ids.test.js), [test/program-map.test.js](../test/program-map.test.js),
  [e2e/program-map.spec.js](../e2e/program-map.spec.js)
- Possibly out of date tab, badge and drafted updates: [98-stale-document-alerts.md](98-stale-document-alerts.md)
- Plan: [docs/plans/28-program-map.md](../docs/plans/28-program-map.md)
