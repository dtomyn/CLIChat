# 97 — See how everything in the program connects (program map)

## Intent
As a delivery lead or BA, I want one map of how every requirement, design section, story, test, plan task, RAID item,
control, decision record and work item in my notebook refers to the others, with the file and the cell or heading where
each link is written, so that I can answer "if this changes or slips, what else moves?" in seconds instead of opening ten
files.

## Where
- **Program map** in the left rail (between **Notebook** and **Lifecycle runs**; route `#/map`). It maps the default
  notebook from Settings unless another folder is chosen on the page.
- Tools given by the **Program map** skill to Lumen, Project Partner, Traceability Analyst and Change Impact Analyst:
  `map_lookup`, `map_ripple`, `map_findings` (shown as "Checking the program map for FD-012", "Following what depends on
  FD-012" and "Checking the program map for gaps"), plus `map_stale` and `propose_section_update` for what may be out of
  date ([98](98-stale-document-alerts.md)).

## Inputs & controls
**On the page**
- **Which folder**: a bar under the title says "Mapping <folder name>" with a **Default notebook** or **Chosen on this
  page** tag and the full path (also the name's tooltip), and one line below it: "Each chat answers from the map of its
  own project folder, so this page and a chat can show different projects. Choosing a folder here doesn't change your
  default notebook."
- **Change folder…** opens a menu ("Map which folder?"): the **Default notebook**, **Folders of recent chats** (the 30
  newest chats, each folder once with the latest chat's title), **Other folders from Settings**, the folder chosen
  before if it is none of these, and **Choose another folder…** (the in-app folder picker, "Map this folder"). The
  folder shown is ticked. **Back to default notebook** appears while another folder is shown.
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
- **PDFs** are read with PDF.js (`pdfjs-dist`, `tools/pdf.js`), waiting a turn after each page so Lumen keeps
  answering while a long PDF is read.
  - **Headings:** a line at least 1.08 times the body text's size (the font size with the most text) is a heading, its
    level by font size, so Word's own Heading 1 to 3 (16, 13 and 12 pt over 11 pt) are all headings. A heading that
    starts with an ID defines it, as in a Word document; a heading number before the ID (`2.3 FD-003 Logout`, as Word's
    automatic numbering prints it) is passed over.
  - **Running headers and footers** are left out: page numbers ("7", "Page 7 of 12", "7 / 12") anywhere, and, in a PDF
    of two or more pages, text at the same height on at least half the pages (digits ignored, so "Draft v1.3 - Page 2 of
    9" repeats). They are neither part of a section's text nor links.
  - **Places:** each place is the heading above it with its page (`FD-012 Photo upload (page 3)`, or `page 3` above
    any heading).
  - **Fingerprints:** a section's text is fingerprinted with its lines joined by spaces, so text that only wrapped
    differently (new margins or font) is not a change.
  - **Copies:** a PDF with the same name as a Word document (`.docx`, `.docm`) in the same folder (`Design.pdf` beside
    `Design.docx` or `Design (updated).docx`) is a copy of it: it is listed as superseded by that document and its IDs
    count nowhere. A Word document over 20 MB (left out) does not hide its PDF; a text or Markdown file of the same name
    does not either. When the Word document is added or removed later, the definitions move between it and the PDF
    without being reported as changed or gone (`changes.js` `twinOf`).
  - A PDF with no text (a scanned image), one protected by a password, or a damaged one is listed under "Files that
    couldn't be read".
- A link always points from the item that refers to the one referred to: a story refers to its design section, a task
  refers to the task it follows, a risk refers to the task it names. "What depends on X" is everything that refers to
  X, directly or through others. Link kinds: traces, depends, mentions, evidences (an SCTM's evidence file) and
  supersedes (ADRs). A mention in a document with no ID heading above it is a link from the document itself.
- Every link carries its **place**: file plus a cell (`Backlog!C14`), a heading with its line number, or a PDF heading
  with its page.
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
- **The folder it maps.** The page maps the folder chosen on it, else the default notebook (the server's choice when
  Settings names none or it can't be found; the page then says "Your default notebook <path> can't be found, so the page
  shows <path>"). The choice is kept in this browser (`localStorage` key `lumen-map-folder`) and survives reloads; it
  never changes the default notebook in Settings, and choosing the default notebook (or a folder that is the default
  notebook) clears it. Everything on the page follows that folder: Check again, search, What depends on this?, the
  columns, Gaps, Possibly out of date with **Still correct** and **Mark all as checked**, **Open**, and the chats that
  **Ask about this** and **Draft an update** start, which start **in that folder** with their files attached from it, so
  the AI sees the same files.
- **A folder that can't be used** (moved, renamed, an unconnected drive or share, a whole drive, not a full path) is
  refused by the server with a plain message, never swapped for another folder. A remembered folder refused this way is
  kept (a drive or VPN may only be disconnected for now): the page shows the default notebook until Lumen is opened
  again, saying "Lumen can't find the folder <path>. It may have been moved or renamed, or be on a drive or network
  share that isn't connected. The page shows your default notebook for now and tries that folder again the next time you
  open Lumen. To stop, choose your default notebook under Change folder." Choosing the default notebook there forgets it.
- A folder chosen on the page that has since become the default notebook in Settings is shown as the **Default
  notebook** again (and the stored choice is forgotten).
- **A very large folder:** the walk looks at no more than 20,000 files (waiting a turn every 200 entries, so Lumen keeps
  answering). Past that it stops, lists "This folder holds more than 20,000 files, so Lumen stopped looking after the
  first 20,000. Map the project's own folder for a complete map." among the check's errors, and the page shows "This
  folder is very large (more than 20,000 files), so Lumen looked through only part of it. …". Files read before and not
  reached this time are kept, not counted as removed. A folder whose walk stopped is not added to the ten-minute check.
- Header with the folder, "Last checked …" and **Check again**; when the folder has more than 2,000 files, the note
  "This folder has more than 2,000 files; the map covers the first 2,000."; counts chips; search; the item card (kind, title,
  where defined with **Open**, **Cited by** and **Cites** grouped by kind, each with its place, such as "cited in file › place"); the ripple as indented layers.
- **Columns view**: one column per kind in lifecycle order (Requirement, Functional design, Technical design, Story,
  Test case, Plan task, RAID, Security control, Decision record, Work item, then any other kind). Items are small
  chips; hovering one draws its links in SVG and dims the rest. A column shows the first 400 and "+ n more (use
  search)". Documents are not shown as items.
- What is typed in the search box, and the cursor in it, stay when the page is drawn again, for example when a check of
  the files ends.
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
  `GET /api/map/columns`, all taking `workspace=`. With no `workspace=` they map the default notebook (or the server's
  choice); a folder that is named must exist and not be a whole drive (`workspaceProblem`), else the answer is 400
  `{ error, folderProblem: true }`. `GET /api/map/folders` lists what **Change folder…** offers
  (`{ notebook, folders: [{ path, from: "chat" | "other", chat? }] }`, only folders that can be found, at most 12).

## Acceptance criteria
- A story that cites `FD-012` in a Backlog sheet cell shows under `FD-012`'s **Cited by** with that cell, and
  `FD-012`'s ripple lists the story in layer 1 and what cites the story in layer 2.
- `fd-12`, `MPP 42` and `ADR 7` find `FD-12`, `TASK-42` and `ADR-007`.
- `AC-2` in a security document is a control when the SCTM lists it; `A-2` in a RAID log is a RAID action. `AES-256`
  and `SHA-256` in a security design produce nothing.
- With `X.xlsx` and `X (updated).xlsx` both present, each ID is defined once and the older file is listed as superseded;
  the same with `X (updated) (2).xlsx` also present (the newest wins).
- One unreadable file does not stop the build: the others are mapped and the unreadable one appears on the Gaps tab.
- A PDF saved from Word whose heading reads "FD-012 Photo upload" defines `FD-012` at "FD-012 Photo upload (page 1)",
  and an ID in the text under it is a link from `FD-012` with its place. Word's Heading 3 (12 pt over 11 pt) and a
  numbered heading "2.3. FD-003 Logout" define their IDs. `Design.pdf` beside `Design.docx` is superseded, so `FD-012`
  is defined once; beside `Design.txt` it is read. Adding or removing `Design.docx` later reports no definition as
  changed. A footer "Page n of m" never changes a section's fingerprint. A PDF with no text appears among the files
  that couldn't be read. Timers keep running while a 300-page PDF is read (`test/program-map.test.js`).
- A folder with more files than the walk looks at is mapped in part, says so, and keeps what was read before
  (`test/program-map.test.js`).
- A plan with task 5 depending on 6 and 6 on 5 gives a ripple that ends, with each task once.
- A second build with no file changes extracts nothing again (nothing is listed as changed), and opens no file whose
  size and time match and that was not changed just before the previous build.
- Every link in the page and in tool results has a file, and a cell or heading when the file has one.
- In a read-only chat the map tools still refresh the map and no user file changes.
- A file in a chat's other folder appears in the tools' answers, and neither its text nor its path appears in the
  notebook's `index.json`.
- The page names the folder it maps, with its full path and **Default notebook**. Choosing another folder with
  **Choose another folder…** maps it (its own IDs only) and leaves the default notebook in Settings unchanged; a reload
  still shows it; **Ask about this** there starts a chat whose project folder is that folder; **Back to default
  notebook** returns and forgets the choice. A remembered folder that no longer exists falls back to the default
  notebook with the message above and is kept until the default notebook is chosen under **Change folder…**
  (`e2e/program-map.spec.js`).
- A named folder that doesn't exist, a whole drive or a relative path is refused by every map route (400), never mapped
  instead of another; `GET /api/map/folders` lists recent chat folders and other folders once each, without the notebook
  or folders that can't be found (`test/stale-alerts.test.js`).
- An ID typed while the files are being checked is still there when the check ends (`e2e/program-map.spec.js`).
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
- The page maps **one folder** (the default notebook or the one chosen there) and not a chat's other folders; the chat
  tools also include the chat's other folders, so their answers can hold more. Both save the same notebook-only map. The other folders are read again (only changed files) for each tool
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
  every ten minutes for the notebook, folders shown on the page and recently used chat folders
  ([98](98-stale-document-alerts.md)); it polls rather than watches the folder.
- **The page's choice of folder is kept in this browser only.** Another browser, or a cleared browser, shows the default
  notebook. Folders shown on the page are kept up to date by the ten-minute check only while Lumen runs; after a
  restart, until the page shows them again.
- **Change folder…** offers the folders of the 30 newest chats only (an older chat's folder can be chosen with
  **Choose another folder…**).
- Plain text, Markdown, Word and PDF files are read as text; images, slide decks and tracked-change history are not.
- **Scanned PDFs are not read**: their pages are pictures of text, and Lumen does no text recognition. They are listed
  under "Files that couldn't be read".
- **PDF headings are found by font size.** A heading only bold or italic in the body size (Word's Heading 4 and below
  are 11 pt) is not a heading to the map: its IDs are links from the heading above it. In a very short PDF whose
  headings hold more text than its body, the heading size is taken for the body size. Text laid out in columns side by
  side may be read across the columns.
- **A newer PDF is still a copy:** `Design (updated).pdf` beside an older `Design.docx` is not read, since a PDF saved
  from Word is always newer than the document it came from.
- **PDF.js brings a drawing add-on.** `pdfjs-dist` installs `@napi-rs/canvas` (a native component, for drawing pages)
  as an optional package, and it is loaded into Lumen once a PDF is read; PDF.js also sets `DOMMatrix`, `ImageData`
  and `Path2D` for the whole server. Lumen only reads text, so an install without optional packages would do, but
  other packages (the narrator's voice) need theirs, so all are installed.
- **A long PDF takes as long as before** (about 1 s per 800 pages); Lumen keeps answering meanwhile, but the map of
  that folder is ready only when the PDF is read.
- **Reading PDFs needs Node.js 22.13 or later** (PDF.js). On an older Node every PDF is listed as unreadable ("Reading
  PDFs needs Node.js 22.13 or later") and the rest of the map is built; a PDF reader that is missing or damaged says so
  and suggests reinstalling Lumen's packages.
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
- Page: [public/js/map.js](../public/js/map.js) (`folderHTML`, `folderMenu`, `setFolder`), rail item in
  [public/index.html](../public/index.html); folder picker `pickFolder` in [public/js/folder.js](../public/js/folder.js);
  a new chat's folder in `sendMessage` ([public/js/streaming.js](../public/js/streaming.js))
- Background check of folders shown on the page: [lib/server/map-watch.js](../lib/server/map-watch.js) (`viewed`)
- Tests: [test/ids.test.js](../test/ids.test.js), [test/program-map.test.js](../test/program-map.test.js),
  [test/map-changes.test.js](../test/map-changes.test.js),
  [test/map-watch.test.js](../test/map-watch.test.js), [test/stale-alerts.test.js](../test/stale-alerts.test.js),
  [e2e/program-map.spec.js](../e2e/program-map.spec.js)
- Possibly out of date tab, badge and drafted updates: [98-stale-document-alerts.md](98-stale-document-alerts.md)
- Plan: [docs/plans/28-program-map.md](../docs/plans/28-program-map.md)
