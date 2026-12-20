# 97 — See how everything in the program connects (program map)

## Intent
As a delivery lead or BA, I want one map of how every requirement, design section, story, test, plan task, RAID item,
control, decision record and work item in my notebook refers to the others, with the file and the cell or heading where
each link is written, so that I can answer "if this changes or slips, what else moves?" in seconds instead of opening ten
files.

## Where
- **Program map** in the left rail (between **Notebook** and **Lifecycle runs**; route `#/map`).
- Tools given by the **Program map** skill to Lumen, Project Partner, Traceability Analyst and Change Impact Analyst:
  `map_lookup`, `map_ripple`, `map_findings` (shown as "Checking the program map for FD-012", "Following what depends on
  FD-012" and "Checking the program map for gaps"), plus `map_stale` and `propose_section_update` for what may be out of
  date ([98](98-stale-document-alerts.md)).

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
- `map_lookup { query }`, `map_ripple { id, direction: "down" | "up", depth: 1 to 6 }` and `map_findings {}`. A depth
  below 1 is read as 1 and above 6 as 6; 6 only when no number is given.

## Behaviour (as implemented)
**One shared list of ID shapes** (`tools/ids.js`). Families: Requirement (`BR-`, `RR-`, `REQ-`), Functional design
(`FD-`), Technical design (`TD-`), Story (`US-`), Test case (`TC-`), Decision record (`ADR-`), Security control
(`AC-2(1)` style), RAID (`R-`, `I-`, `A-`, `D-`, `ACT-`, `DEC-`), Plan task (`TASK-n`; `MPP-n`, `MPP 42` and
`task #42` are read as `TASK-n`), Work item (`AB#n`, `ADO-n`; written `ADO-n`) and API operation (`API:operationId`).
Case and spacing are normalised ("fd-12" is `FD-12`, "ADR 7" is `ADR-007`). Where shapes overlap, the file decides:
control IDs are scanned only in security-type files (the file's own name contains secur, control, sctm, sdd, privacy or
threat; a folder name does not count) and in a security controls workbook; single-letter RAID IDs only in RAID workbooks
(`DEC-` and `ACT-` anywhere). So `AC-2` is a control and `A-2` a RAID action, never the other way round. Because many
other things have the control shape (`AES-256`, `SHA-256`, `Win-10`), a control found in a document's text counts only
when a security controls matrix (SCTM) or control workbook in the map lists it; otherwise it is left out (not an item,
not a gap), and what its section refers to is referred to by the document.

**Building the map** (`tools/program-map/build.js`, in code; the AI does not decide what links to what)
- Reads `.md .markdown .txt .docx .docm .pdf .xlsx .xlsm .csv .xml .yaml .yml .json` under the notebook folder, skipping dot
  folders (`.lumen`, `.git`), `node_modules`, Office lock files (`~$`), `(proposed)` copies and links leading outside
  the folder. Files over 20 MB are left out with a note.
- Each file goes to the first extractor that fits: requirements traceability matrix, MS Project plan (`.xml`), RAID
  log, security controls matrix (SCTM), test cases, Azure DevOps backlog export, change impacts, ADR (`.md` in an
  `ADRs` folder or named `ADR-…`), OpenAPI file, then generic Word/Markdown/text, PDF and generic workbook readers.
  A heading that starts with an ID, or a row whose ID column holds it, is a **definition**; every other ID written in
  the file is a **link**.
- **PDFs** are read with PDF.js (`pdfjs-dist`). A line in a larger font than the body text (the font size with the
  most text) is a heading, its level by font size; a heading that starts with an ID defines it, as in a Word document.
  Each place in a PDF is its page (`page 3`), with the heading above it. A PDF with the same name as a Word, Markdown
  or text document in the same folder (`Design.pdf` beside `Design.docx` or `Design (updated).docx`) is a copy of it:
  it is listed as superseded by that document and its IDs count nowhere. A PDF with no text (a scanned image), one
  protected by a password, or a damaged one is listed under "Files that couldn't be read".
- A link always points from the item that refers to the one referred to: a story refers to its design section, a task
  refers to the task it follows, a risk refers to the task it names. "What depends on X" is everything that refers to
  X, directly or through others. Link kinds: traces, depends, mentions, evidences (an SCTM's evidence file) and
  supersedes (ADRs). A mention in a document with no ID heading above it is a link from the document itself.
- Every link carries its **place**: file plus a cell (`Backlog!C14`), a heading with its line number, or a PDF page.
- When `X.xlsx`, `X (updated).xlsx` and `X (updated) (2).xlsx` (any of them) exist, only the most recently changed one
  is read; the others are listed as superseded and their IDs count nowhere. On a tie the later copy wins.
- Incremental: a file whose size and time are unchanged (and that was not changed in the two seconds before the
  previous check) is not opened; one whose content is unchanged keeps its earlier result. An SCTM is read again whenever
  any other file changed, because its links depend on design documents and evidence files.
- A file that cannot be read (a OneDrive placeholder still downloading, a damaged workbook) records its error; the
  rest of the map is still built, and the error is listed on the **Gaps** tab under "Files that couldn't be read".
- The result is saved to `<notebook>/.lumen/program-map/index.json`, so it travels with the folder. A missing or
  other-version file is rebuilt. The chat tools write it even when the chat is set to read-only files, because it is
  Lumen's own cache, not a document. A folder that cannot be written still answers from the fresh map.
- Only the notebook folder's own files are saved there, built the same way whether or not a chat has other folders.
  The chat tools also read the chat's other folders, in memory, for each answer (their files named in full), and never
  save them: no text, path or fingerprint from another folder is written into the notebook.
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
- Header with the folder, "Last checked …" and **Check again**; when the folder has more than 2,000 files, the note
  "This folder has more than 2,000 files; the map covers the first 2,000."; counts chips; search; the item card (kind, title,
  where defined with **Open**, **Cited by** and **Cites** grouped by kind, each with its place, such as "cited in file › place"); the ripple as indented layers.
- **Columns view**: one column per kind in lifecycle order (Requirement, Functional design, Technical design, Story,
  Test case, Plan task, RAID, Security control, Decision record, Work item, then any other kind). Items are small
  chips; hovering one draws its links in SVG and dims the rest. A column shows the first 400 and "+ n more (use
  search)". Documents are not shown as items.
- **Ask about this** starts a new chat with the Lumen agent and sends "What would be affected if FD-012 changed? Use the
  program map." with the defining file attached and the **Program map** skill turned on for that chat (so an edited Lumen
  agent without it still has the map tools), as **Draft an update** does. Files are attached from the folder the page
  shows (the server's choice when Settings names none).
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
- `AC-2` in a security document is a control when the SCTM lists it; `A-2` in a RAID log is a RAID action. `AES-256`
  and `SHA-256` in a security design produce nothing.
- With `X.xlsx` and `X (updated).xlsx` both present, each ID is defined once and the older file is listed as superseded;
  the same with `X (updated) (2).xlsx` also present (the newest wins).
- One unreadable file does not stop the build: the others are mapped and the unreadable one appears on the Gaps tab.
- A PDF saved from Word whose heading reads "FD-012 Photo upload" defines `FD-012` at "page 1", and an ID in the text
  under it is a link from `FD-012` with its page. `Design.pdf` beside `Design.md` is superseded, so `FD-012` is defined
  once. A PDF with no text appears among the files that couldn't be read (`test/program-map.test.js`).
- A plan with task 5 depending on 6 and 6 on 5 gives a ripple that ends, with each task once.
- A second build with no file changes extracts nothing again (nothing is listed as changed), and opens no file whose
  size and time match and that was not changed just before the previous build.
- Every link in the page and in tool results has a file, and a cell or heading when the file has one.
- In a read-only chat the map tools still refresh the map and no user file changes.
- A file in a chat's other folder appears in the tools' answers, and neither its text nor its path appears in the
  notebook's `index.json`.
- On the AIDLC sample, `BR-001` shows "Business Requirements!A2" in the traceability workbook and **What depends on
  this?** lists items each with "cited in <file> › <place>" (`e2e/program-map.spec.js`).

## Limits
- **`.mpp` files are not read.** Reading one needs Microsoft Project, which takes seconds per file. Export the plan to
  `.xml` (**Save As → XML**) and the `.xml` is read.
- **Word line numbers count the converted text**, not Word paragraphs (`docx.docxToText`), so "line 41" in a `.docx`
  may not match what Word counts. The heading beside it is exact.
- **At most 2,000 files are read.** The rest are left out. The check reports "Only the first 2000 of n files were read"
  among its errors (not on the Gaps tab), and the page shows a one-line note. With a chat's other folders the 2,000 are
  shared, the notebook's files first.
- The page maps the **notebook folder only**; the chat tools also include the chat's other folders, so their answers can
  hold more. Both save the same notebook-only map. The other folders are read again (only changed files) for each tool
  answer and kept in memory only while the chat's tools run.
- A security control mentioned in a document but listed in no SCTM or control workbook is not shown at all, so a real
  control that is missing from the matrix is not reported as "not defined".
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
- Plain text, Markdown, Word and PDF files are read as text; images, slide decks and tracked-change history are not.
- **Scanned PDFs are not read**: their pages are pictures of text, and Lumen does no text recognition. They are listed
  under "Files that couldn't be read".
- **PDF headings are found by font size.** A PDF whose headings are only bold, in the body size, has no headings to
  the map: its IDs are links from the document. Text laid out in columns side by side may be read across the columns.
- **Reading PDFs needs Node.js 22.13 or later** (PDF.js). On an older Node every PDF is listed as unreadable and the
  rest of the map is built.
- **Drafted updates are for Markdown and text files.** `propose_section_update` refuses a PDF, as it does a Word
  document; the AI gives the new text to paste instead.
- The columns view caps a column at 400 items (search finds the rest); the ripple caps at 500 items.

## Source
- IDs: [tools/ids.js](../tools/ids.js)
- PDF text: [tools/pdf.js](../tools/pdf.js) (test PDFs: [test/helpers/make-pdf.js](../test/helpers/make-pdf.js))
- Build, extractors, queries, saved map: [tools/program-map/build.js](../tools/program-map/build.js),
  [extractors.js](../tools/program-map/extractors.js), [query.js](../tools/program-map/query.js),
  [store.js](../tools/program-map/store.js)
- Tools: `map_lookup`, `map_ripple`, `map_findings` (and `map_stale`, `propose_section_update`, see 98) in
  [tools/office-mcp.js](../tools/office-mcp.js); labels in
  [lib/tool-labels.js](../lib/tool-labels.js); skill [skills/program-map/SKILL.md](../skills/program-map/SKILL.md)
- API: [lib/server/routes/map.js](../lib/server/routes/map.js)
- Page: [public/js/map.js](../public/js/map.js), rail item in [public/index.html](../public/index.html)
- Tests: [test/ids.test.js](../test/ids.test.js), [test/program-map.test.js](../test/program-map.test.js),
  [test/map-changes.test.js](../test/map-changes.test.js),
  [e2e/program-map.spec.js](../e2e/program-map.spec.js)
- Possibly out of date tab, badge and drafted updates: [98-stale-document-alerts.md](98-stale-document-alerts.md)
- Plan: [docs/plans/28-program-map.md](../docs/plans/28-program-map.md)
