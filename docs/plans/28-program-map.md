# Plan 28: Program map

**Size:** large (two to three sessions; each task leaves the app shippable)
**Files:** new `tools/ids.js`, new `tools/program-map/` (`extractors.js`, `build.js`, `query.js`, `store.js`), new `skills/program-map/SKILL.md`, new `lib/server/routes/map.js`, new `public/js/map.js`; changes to `tools/traceability.js`, `tools/tests.js`, `tools/office-mcp.js`, `lib/tool-labels.js`, `server.js`, `public/index.html`, `public/js/router.js`, `public/js/main.js`, `public/app.css`, `agents/lumen.json`, `agents/project-partner.json`, `agents/traceability-analyst.json`, `agents/change-impact-analyst.json`; new tests `test/ids.test.js`, `test/program-map.test.js`, `e2e/program-map.spec.js`; new intent `intents/97-program-map.md`
**Needs first:** nothing. [Plan 29](29-stale-document-alerts.md) and [plan 31](31-onboarding-tutor.md) build on it.

## Intent
As a delivery lead or BA, I want one map of how every requirement, design section, story, test, plan task, RAID item,
control, decision and work item in my notebook connects, with the file and cell or heading where each link is
written, so that I can answer "if this changes or slips, what else moves?" in seconds instead of opening ten files.

## Why
Each tool already understands its own IDs: `analyze_traceability` reads BR/FD/TD/US/TC in the RTM, `readRaid` reads
RAID items and their related task, `readSctm` reads controls and their design references, `readAdrs` reads ADRs,
`readBacklog` reads Azure DevOps items and their `MPP-` plan links, and `readPlan` reads tasks and predecessors. But
each reader stops at its own file. Nothing joins them, so a question that crosses files ("which controls and training
items depend on FD-012?") is answered by the AI reading everything again, without a complete or checkable answer.

`lib/server/rebaseline.js` (`diffIds`, `impactOf`) already follows IDs from changed sources into downstream outputs,
but only inside one lifecycle run. The program map does this for the whole notebook folder, all the time, and computes
it in code. The AI only explains the result.

## Decisions (recommended; confirm with the owner before building)

| # | Question | Recommendation | Why |
|---|---|---|---|
| D1 | Where does the index live? | `<notebook>/.lumen/program-map/index.json`, next to `plan-history/` and `snapshots/`. | It belongs to the folder, not to the install: it follows the folder to another machine and to the team library. `walk()` in `office-mcp.js` already skips dot folders, so it never shows up as a file. |
| D2 | Who builds it? | **Code, not the AI.** The server builds it on request and on page open. The `map_*` tools refresh changed files before answering. | Facts are computed in code. The AI must not decide what links to what. |
| D3 | May a read-only chat refresh the index? | **Yes.** Writes under `.lumen/program-map/` are allowed with `OFFICE_MCP_READONLY=1`. | It is Lumen's own cache, never a user document. Refusing would make the map go stale for every read-only chat. |
| D4 | One link direction | An **edge always points from the citing item to the cited item**: `US-031 → FD-012` (the story cites the design), `TASK-42 → TASK-17` (task 42 depends on task 17), `R-007 → TASK-42` (the risk names the task). | One rule makes "downstream" well defined: the downstream of X is everything that cites X, directly or through others. |
| D5 | Plan task IDs | The canonical ID is `TASK-<id>` (the plan's task ID). `MPP-<n>` (backlog tags) and `task #<n>` (status citations) are read as references to `TASK-<n>`. | The backlog already uses `MPP-` (`backlog.js` `linker`) and citations already use `task #N` (`status.js`, `scenario.js`). |
| D6 | Original vs `(updated)` copies | When `X.xlsx` and `X (updated).xlsx` both exist, index only the most recently modified one and list the other as `superseded`. `(proposed)` copies are never indexed. | Otherwise every ID in an updated workbook would be defined twice. The rule matches `raid.latestRaid` and `project.historyKey`. |
| D7 | Which files? | `.md .markdown .txt .docx .docm .pdf .xlsx .xlsm .csv .xml .yaml .yml .json` under the notebook folder and the chat's other folders. Limits: 2,000 files, 20 MB each. `.mpp` is skipped unless an `.xml` export sits beside it. | `.mpp` needs Microsoft Project through COM, which takes seconds per file. Too slow for a background index. |
| D8 | A visual graph library? | **No.** A layered column view in plain SVG (requirements → design → stories → tests; plan; RAID; controls; decisions). | No new packages. A force-directed graph of 2,000 nodes is unreadable for business users anyway. |

## Design

### IDs (`tools/ids.js`)
One shared table replaces the regexes scattered across the modules. Each family has `{ family, kind, re, canon(match) → id, external? }`:

| Family | Kind label (UI) | Recognised | Canonical |
|---|---|---|---|
| `BR` `RR` `REQ` | Requirement | `\b(BR\|RR\|REQ)-\d+(?:\.\d+)*\b` | as written, upper case |
| `FD` | Functional design | `\bFD-\d+(?:\.\d+)*\b` | as written |
| `TD` | Technical design | `\bTD-\d+(?:\.\d+)*\b` | as written |
| `US` | Story | `\bUS-\d+\b` | as written |
| `TC` | Test case | `\bTC-\d+\b` | as written |
| `ADR` | Decision record | `governance.js` `ADR_RE` | `ADR-###` via `adrId` |
| `CTRL` | Security control | `controls.js` `ID_IN_TEXT` | `normId` (`AC-2(1)`) |
| `RAID` | Risk / issue / action / decision | `\b(R\|I\|ACT\|DEC\|D\|A)-\d+\b` | as written |
| `TASK` | Plan task | `\bTASK-\d+\b`, `\bMPP[-_ ]?\d+\b`, `\btask #\d+\b` | `TASK-<n>` |
| `ADO` | Work item | `\bAB#\d+\b`; bare numbers only in a backlog ID column | `ADO-<n>` (`external: true`) |
| `API` | API operation | an `operationId` in an OpenAPI file | `API:<operationId>` |

`CTRL` and `RAID` overlap in the abstract: `D-1` could be a RAID decision, and `AC-2` must not become RAID. Resolve
this with **context**. The generic text scan recognises `CTRL` only in documents that `controls.js` would read, and
`RAID` single letters only inside a RAID workbook's ID column or with a `DEC-`/`ACT-` prefix. `idsIn(text, {families})`
takes the families allowed for the file.

### The index (`index.json`)
```
{ version: 1, root, builtAt,
  files: { "<rel>": { hash, size, mtimeMs, extractor, nodes, edges, superseded?: "<rel of newer>", error? } },
  nodes: { "<id>": { id, family, kind, title, defs: [Site], external? } },
  edges: [ { from, to, type: "traces"|"depends"|"mentions"|"evidences"|"supersedes"|"owns", how: "column"|"text"|"field", site: Site } ] }
Site = { file: "<rel>", at?: "Sheet!B12", heading?: "3.2 Photo upload", line?: 41, text: "<≤200 chars of context>" }
```
- `file` is `confine.citePath(root, full)`.
- Each document also gets a node `DOC:<rel>` (kind *Document*). An ID that is mentioned in a document but defined in no row or heading becomes an edge from the enclosing **heading's** definition if the heading starts with an ID, otherwise from `DOC:<rel>`.
- **A definition** is a heading that starts with an ID (`### FD-012 Photo upload`), a table row or sheet row whose ID column holds it, or a structured record (an ADR file, a plan task, a control).

### Extractors (`tools/program-map/extractors.js`)
Each extractor is `{ name, match(rel, ext, sniff) → boolean, extract(full, ctx) → Promise<{ nodes: Node[], edges: Edge[] }> }`.
They are tried in order, and the first match wins:

| Extractor | Matches | Reuses | Produces |
|---|---|---|---|
| `trm` | workbook whose sheets/columns match `traceability.LAYERS` | new `traceability.readTrm(file)` | layer nodes, `traces` edges from trace columns |
| `plan` | `.xml` MS Project export | `project.readPlan` | `TASK-` nodes, `depends` edges from predecessors |
| `raid` | workbook with RAID headers (`status.readRaid` finds ≥1 item) | `status.readRaid` | RAID nodes, `mentions` edge to `TASK-<relatedTask>`. The `at` uses the ID column, not column A (fix `source.ref` there) |
| `sctm` | workbook `readSctm` accepts | `controls.readSctm`, `controls.citation` | `CTRL` nodes, `traces` edges to the cited heading's ID or `DOC:`, `evidences` edges from evidence files |
| `tests` | workbook `tests.readTestCases` accepts | `readTestCases` (add `at`, see Task 2) | `TC-` nodes, `traces` edges from `tracesTo` |
| `backlog` | workbook `backlog.readBacklog` accepts | `readBacklog` | `ADO-` nodes, `traces` from tags, `depends` to `TASK-` via `mapping` |
| `cia` | workbook `change.readImpacts` accepts | `readImpacts` | impact nodes (ID as written, family `CIA`), `mentions` from text cells |
| `adr` | `.md` under a folder named `ADRs` or with an `ADR-` file name | `governance.parseAdr` | `ADR` nodes, `supersedes` edges, `mentions` from `refs` |
| `openapi` | `.yaml/.yml/.json` with `openapi:` | `openapi.validateOpenApi` + `parseSpecText().lines` | `API:` nodes with line, `traces` from `x-traces-to` |
| `text` | any `.md .txt .docx .docm` | `governance.readText`, `governance.scan` | heading definitions, `mentions` edges with heading and line |
| `sheet` | any other workbook/CSV | `excel.open`, `cellText` | definitions from a column headed `/^(id\|ref\|#\|key)$/i`, `mentions` for every other ID token, with `Sheet!Cell` |

### Queries (`tools/program-map/query.js`)
- `lookup(index, q)` finds `{ node, citedBy: Edge[], cites: Edge[] }` by exact ID (case-insensitive, canonicalised through `ids.canon`), otherwise by title words (up to 20 matches).
- `ripple(index, id, { direction: "down"|"up", maxDepth = 6, types? })` returns `{ start, layers: [{ depth, items: [{ id, kind, title, via: Edge }] }], truncated }`. A breadth-first search over reversed edges (down) or forward edges (up). Each node appears once, at its shallowest depth. Stop at 500 nodes (`truncated: true`).
- `findings(index)` returns:
  - `{ dangling: [{ id, sites }] }`: cited, never defined. `external` families are skipped.
  - `duplicates: [{ id, defs }]`: defined in more than one non-superseded file.
  - `uncited: [{ id, kind, def }]`: requirement, FD and TD definitions that nothing cites.
- `summary(index)` returns `{ builtAt, files, nodes, edges, byKind: { kind: n }, findings: { dangling, duplicates, uncited } }` (counts only).

### Building (`tools/program-map/build.js`, `store.js`)
- `store.load(root) → index|null` and `store.save(root, index)` read and write `.lumen/program-map/index.json`. They use `snapshot.safeDir` for the folder and temp-file plus rename for the write (copy `writeText`'s retry loop from `lib/store.js`, because `tools/` must not require the server store).
- `build(root, { folders = [], previous = store.load(root), limit = { files: 2000, bytes: 20 * 2**20 } }) → Promise<{ index, changed: string[], removed: string[], errors: [{ file, message }] }>`
  - Walk the folders, skipping dot folders and `(proposed)` files, and apply D6.
  - `snapshot.fingerprint` each file. When the hash equals `previous.files[rel].hash`, reuse that file's nodes and edges.
  - Run one extractor per changed file. An extractor error records `files[rel].error` and does not stop the build.
- Nodes are merged by ID: `defs` are concatenated, and the title comes from the first def in a non-superseded file.

### Tools (office server, all read)
| Tool | Input | Returns |
|---|---|---|
| `map_lookup` | `{ query }` | `lookup()`, each edge with its site |
| `map_ripple` | `{ id, direction?: "down"\|"up", depth?: 1–6 }` | `ripple()` |
| `map_findings` | `{}` | `findings()` (first 50 of each list, plus counts) |

Each tool calls `build()` first (incremental, usually under a second). Labels: "Checking the program map for FD-012",
"Following what depends on FD-012", "Checking the program map for gaps". The new skill `program-map`
(`readTools: list_office_files, map_lookup, map_ripple, map_findings`) is added to the Lumen, Project Partner,
Traceability Analyst and Change Impact Analyst agents. The skill body tells the AI to answer every ripple question
from `map_ripple`, list each item with its file and cell or heading, and never add links the tool did not return.

### Screen: Program map (`#/map`)
- **Rail item** *Program map* (icon `branch`) between Notebook and Lifecycle.
- **Header:** the notebook folder name, "Last checked 2 min ago", and a **Check again** button.
- **Counts by kind** as chips (Requirements 48 · Design 61 · Stories 120 · Tests 210 · Plan tasks 340 · RAID 57 · Controls 20 · Decisions 9). Clicking a chip filters the columns.
- **Search box:** an ID or words. The result is a **node card**: kind, title, where it is defined (file plus cell or heading, with an **Open** button that uses the existing file-open action), **Cited by** grouped by kind, and **Cites**.
- **What depends on this?** on the node card shows the ripple as indented layers. Each line shows the ID, title, kind, and the site that links it ("cited in Stories.xlsx › Backlog!C14").
- **Columns view:** one column per kind family in lifecycle order (Requirement → Functional design → Technical design → Story → Test case | Plan task | RAID | Control | Decision | Work item). Nodes are small chips. Hovering a chip draws its links in SVG and dims the rest. Over 400 chips in a column, show the first 400 and "+ n more (use search)".
- **Gaps tab:** `findings()` as three lists in plain words: "Mentioned but not defined anywhere", "Defined in more than one place", "Nothing refers to these yet".
- **Ask about this:** opens a new chat with the Lumen agent and a prefilled message ("What would be affected if FD-012 changed? Use the program map."), with the defining file attached.

### API (`lib/server/routes/map.js`, add `'map'` to `ROUTES` in `server.js`)
| Route | Does |
|---|---|
| `GET /api/map?workspace=` | `summary()`. Builds if there is no index. |
| `POST /api/map/build?workspace=` | Incremental `build()`. Returns `summary()` plus `{ changed, removed, errors }`. |
| `GET /api/map/node?workspace=&id=` | `lookup()` |
| `GET /api/map/ripple?workspace=&id=&dir=down&depth=6` | `ripple()` |
| `GET /api/map/findings?workspace=` | `findings()` |
| `GET /api/map/columns?workspace=` | `{ columns: [{ kind, nodes: [{ id, title }] }], edges: [[fromIdx, toIdx]] }`, compact for the SVG |

The workspace comes from `resolveWorkspace(url.searchParams.get('workspace'))`, like `routes/files.js`. Only one build
runs per workspace at a time: a second request waits for the first build's promise.

## Global constraints
- No new npm packages. No new listening ports. Vanilla JS, one CSS file (`public/app.css`).
- UI text is plain language: "program map", "refers to", "depends on". Never "graph", "node", "edge", "index", "CLI", "session", "token".
- Every link shown carries its site. A link without a site is a bug.
- Older notebooks have no `.lumen/program-map/`. Every read tolerates a missing or `version`-mismatched index by rebuilding.

## Review focus
1. **The same ID in an original and its `(updated)` copy.** Expect one definition and the other file listed as superseded (Task 3 test `supersededCopy`).
2. **A notebook folder on OneDrive with files still downloading** (placeholder files that fail to read). Expect `files[rel].error`, the rest of the map built, and the error listed on the Gaps tab (Task 3 test `unreadableFile`).
3. **Lower-case or spaced IDs** (`fd-12`, `MPP 42`, `ADR 7`). Expect them canonicalised (`FD-12`, `TASK-42`, `ADR-007`) (Task 1 test `canonicalises`).
4. **`AC-2` in a security document vs `A-2` in a RAID log.** Expect a control and a RAID action respectively, and neither in the wrong family (Task 1 test `familyByContext`).
5. **A dependency cycle in the plan** (task 5 → 6 → 5). Expect the ripple to finish, each task listed once (Task 4 test `rippleCycle`).

---

### Task 1: Shared IDs
**Files:** create `tools/ids.js`, `test/ids.test.js`
**Interfaces:**
- Produces: `FAMILIES` (array as in the table), `idsIn(text, { families?: string[] }) → [{ id, family, index, raw }]`, `canon(raw, family?) → string|null`, `familyOf(id) → string|null`.

- [ ] Write `test/ids.test.js`:
  ```js
  test('canonicalises', () => {
    assert.equal(canon('fd-12'), 'FD-12'); assert.equal(canon('MPP 42'), 'TASK-42');
    assert.equal(canon('task #42'), 'TASK-42'); assert.equal(canon('ADR 7'), 'ADR-007'); assert.equal(canon('AB#1234'), 'ADO-1234');
  });
  test('familyByContext', () => {
    assert.deepEqual(idsIn('See AC-2(1) and A-2', { families: ['CTRL'] }).map(x => x.id), ['AC-2(1)']);
    assert.deepEqual(idsIn('See AC-2 and A-2', { families: ['RAID'] }).map(x => x.id), ['A-2']);
  });
  test('finds every family in text', () => {
    const ids = idsIn('BR-1.2 → FD-012, US-31, TC-007, ADR-3, DEC-4, MPP-9').map(x => x.id);
    assert.deepEqual(ids, ['BR-1.2', 'FD-012', 'US-31', 'TC-007', 'ADR-003', 'DEC-4', 'TASK-9']);
  });
  ```
- [ ] Run `node --test test/ids.test.js` and see it fail (module missing).
- [ ] Implement `tools/ids.js`. Reuse `governance` `adrId` and `controls.normId` by requiring them, so the rules stay in one place.
- [ ] Run the test and see it pass. `node --check tools/ids.js`.
- [ ] Commit: `Program map: one shared table of ID families`.

### Task 2: Readers that return citations
**Files:** modify `tools/traceability.js`, `tools/tests.js`, `tools/status.js`; tests in `test/program-map.test.js` (new) and the existing `test/tests.test.js`
**Interfaces:**
- Produces:
  - `traceability.readTrm(file) → Promise<{ nodes: [{ id, layer, title, status, at }], links: [{ from, to, at }] }>`. `analyze` is refactored to use it, with its output unchanged.
  - `tests.readTestCases(file)` rows gain `at: 'Sheet!<idcol><row>'`.
  - `status.readRaid` items' `source.ref` cites the ID column.

- [ ] Write the tests:
  - `readTrm returns nodes and links with cells`, on `samples/aidlc/Requirements Traceability (sample).xlsx`. Assert at least one node per layer present in the sample, every node `at` matches `/^[^!]+![A-Z]+\d+$/`, and every link's `from` and `to` are node IDs.
  - `readTestCases rows cite their cell`, on `samples/aidlc/Quality/Test cases - Photo upload (SIT).xlsx`: every row has `at`.
  - `readRaid cites the ID column`, with an in-memory workbook whose ID column is C: `items[0].source.ref === 'RAID!C2'`.
- [ ] Run and see them fail.
- [ ] Make the changes. Run `npm test` (all existing traceability, status and test-design tests must stay green).
- [ ] Commit: `Readers return the cell for every row they read`.

### Task 3: Extractors, build and store
**Files:** create `tools/program-map/extractors.js`, `build.js`, `store.js`; extend `test/program-map.test.js`
**Interfaces:**
- Consumes: Task 1 `idsIn`, `canon`; Task 2 readers.
- Produces: `EXTRACTORS` (ordered array), `build(root, opts) → Promise<{ index, changed, removed, errors }>`, `store.load(root) → index|null`, `store.save(root, index)`, `store.indexPath(root)`.

- [ ] Write the tests. The fixture is a temp folder copying `samples/aidlc` plus small files written by the test:
  - `builds from the aidlc sample`: `byKind` has Requirement, Functional design, Technical design and Decision record entries > 0, and `index.files` has no entry under `.lumen`.
  - `text definitions and mentions`: a file `Design.md` with `## FD-900 Upload` and the body `Implements BR-900.` gives node `FD-900` with `defs[0].heading === 'FD-900 Upload'`, and edge `{ from: 'FD-900', to: 'BR-900', how: 'text' }` with `site.line === 2`.
  - `supersededCopy`: `RTM.xlsx` and a newer `RTM (updated).xlsx` define `BR-1`. Expect `nodes['BR-1'].defs.length === 1` and `files['RTM.xlsx'].superseded === 'RTM (updated).xlsx'`.
  - `proposedNeverIndexed`: `RAID (proposed).xlsx` is absent from `index.files`.
  - `unreadableFile`: a `.docx` containing the bytes `not a zip` gives `files[rel].error`, and the other files are still indexed.
  - `incremental`: a second `build` with `previous` and one touched file returns `changed` with only that file, and the node count is unchanged.
  - `index survives a reload`: `store.save` then `store.load` round-trips the index, deep-equal.
- [ ] Run and see them fail.
- [ ] Implement as in Design. Use `governance.scan(text).lines[].heading` for the enclosing heading of a mention.
- [ ] Run `node --test test/program-map.test.js` and see it pass.
- [ ] Commit: `Program map: build an index of IDs and links for a notebook folder`.

### Task 4: Queries
**Files:** create `tools/program-map/query.js`; extend `test/program-map.test.js`
**Interfaces:**
- Produces: `lookup(index, q)`, `ripple(index, id, opts)`, `findings(index)`, `summary(index)`, with the shapes in Design.

- [ ] Write the tests on a hand-built index object (no files):
  - `lookup by id is case-insensitive`: `lookup(ix, 'fd-12').node.id === 'FD-12'`.
  - `ripple down follows citers`: edges US-1→FD-12, TC-1→US-1, TC-2→US-1. Then `ripple(ix,'FD-12').layers` equals `[{depth:1, items:[US-1]}, {depth:2, items:[TC-1, TC-2]}]` (IDs only).
  - `ripple up follows citations`: `ripple(ix,'TC-1',{direction:'up'})` reaches `FD-12` at depth 2.
  - `rippleCycle`: TASK-5→TASK-6 and TASK-6→TASK-5 finish, with each task listed once.
  - `ripple stops at 500`: 600 citers of one ID gives `truncated: true` and 500 items.
  - `findings`: a cited-only `BR-77` is in `dangling`, an `ADO-5` cited-only is not (external), a `BR-1` defined in two files is in `duplicates`, and an uncited `FD-3` is in `uncited`.
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Program map: look up, follow what depends on an item, list gaps`.

### Task 5: Tools and skill
**Files:** modify `tools/office-mcp.js`, `lib/tool-labels.js`, the four agent files; create `skills/program-map/SKILL.md`; extend `test/program-map.test.js`
**Interfaces:**
- Consumes: Task 3 `build`, `store`; Task 4 queries.
- Produces: tools `map_lookup`, `map_ripple`, `map_findings` (inputs as in Design).

- [ ] Write the test `tools answer over stdio`. Follow `test/controls.test.js`: spawn `tools/office-mcp.js` with `OFFICE_MCP_ROOT` set to the temp sample copy and `OFFICE_MCP_READONLY=1`. Call `tools/list`: the three tools are present. Call `map_ripple {id:'BR-1'}` (an ID in the sample RTM): the result has `layers`. After the call, `.lumen/program-map/index.json` exists (D3).
- [ ] Add a check to the existing skill test, if there is one (otherwise in this file): every `readTools` entry of `skills/program-map/SKILL.md` is a registered tool, and `officeLabel('map_ripple', {id:'FD-12'}).label === 'Following what depends on FD-12'`.
- [ ] Run, fail, implement, pass. `npm test`.
- [ ] Commit: `Program map: tools so agents can answer "what depends on this?"`.

### Task 6: Screen and API
**Files:** create `lib/server/routes/map.js`, `public/js/map.js`, `e2e/program-map.spec.js`; modify `server.js` (`ROUTES`), `public/index.html` (rail item), `public/js/router.js` (`map` → `renderMapPage`), `public/js/main.js` (`refreshView` list), `public/app.css`
**Interfaces:**
- Consumes: Tasks 3–4.
- Produces: the routes in Design, and `renderMapPage()` exported from `public/js/map.js` (page pattern from `insights.js` `renderInsightsPage`).

- [ ] Write `e2e/program-map.spec.js` on the scratch server with the AIDLC sample installed:
  - Open `#/map`: the count chips show Requirements and Decisions with numbers > 0.
  - Search `BR-1`: the node card shows "Defined in" with a file name and a cell, and **What depends on this?** lists at least one item with a site.
  - The Gaps tab renders three headings.
  - The page text contains none of `node`, `edge`, `graph`, `index`, `session`, `token`, `CLI` (case-insensitive, whole word).
- [ ] Run `npx playwright test e2e/program-map.spec.js` and see it fail.
- [ ] Implement the route file (one in-flight build per workspace, as in Design) and the page.
- [ ] Run the spec and see it pass. `npm test`. `node --check` every changed file.
- [ ] Verify in the browser with the `lumen-scratch` configuration: open the map, hover a chip in the columns view, and confirm links draw and the rest dims.
- [ ] Commit: `Program map: a page to search, follow links and see gaps`.

### Task 7: Intent and inventory
**Files:** create `intents/97-program-map.md` (shape: Intent, Where, Inputs & controls, Behaviour (as implemented), Outputs, Acceptance criteria, Limits, Source); add it to `intents/README.md`; mark plan 28 built in `docs/plans/README.md`
- [ ] Write the intent from what was built (not from this plan). Limits must list: `.mpp` without an `.xml` export, Word line numbers counting converted text rather than Word paragraphs (`docx.docxToText`), and the 2,000-file limit.
- [ ] Commit: `Program map: intent file`.

## Acceptance checks
- On the AIDLC sample, "What would change if BR-1 changed?" in a chat with the Lumen agent calls `map_ripple` and lists the design sections, stories and tests from its result, each with its file and cell or heading.
- On the CRM demo, "If task 42 slips, what else moves?" lists the successor tasks, the backlog items linked by `MPP-42`, and the RAID items naming the task.
- Rebuilding after editing one file re-reads only that file.
- Nothing under `.lumen/` appears in the Notebook drawer or in `list_office_files`.

## Out of scope
- Editing links on the map (the map reads files, it never writes them).
- Azure DevOps live data. Only an exported backlog workbook is read; live items stay with the `ado` tools.
- Glossary terms, people and free-text topics as map items ([plan 31](31-onboarding-tutor.md) builds the people and glossary indexes on its own).
- Change alerts ([plan 29](29-stale-document-alerts.md)).
