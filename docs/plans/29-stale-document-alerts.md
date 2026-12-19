# Plan 29: Stale-document alerts

**Size:** large (two sessions)
**Files:** new `tools/program-map/changes.js`, new `lib/file-proposals.js`, new `lib/server/file-decisions.js`, new `lib/server/map-watch.js`; changes to `tools/program-map/build.js`, `tools/program-map/extractors.js`, `tools/program-map/store.js`, `tools/office-mcp.js`, `lib/tool-labels.js`, `skills/program-map/SKILL.md`, `lib/server/chat.js`, `lib/server/routes/chat.js`, `lib/server/routes/map.js`, `providers/claude-cli.js`, `providers/copilot-cli.js`, `server.js`, `public/js/map.js`, `public/js/ado-approvals.js`, `public/index.html`, `public/app.css`, `defaults/recipes.json`; new tests `test/map-changes.test.js`, `test/file-proposals.test.js`, `e2e/stale-alerts.spec.js`; new intent `intents/98-stale-document-alerts.md`
**Needs first:** [plan 28](28-program-map.md) (the index, its sites and `ripple`).

## Intent
As a BA or delivery lead, I want Lumen to tell me when a requirement, design section or control I depend on has
changed since my document was written, show me exactly what changed, and draft the update for me to approve, so that
designs, stories, tests, security statements and training stop drifting apart without anyone noticing.

## Why
Today a BRD edit is invisible downstream. The nearest pieces are each partial:
- `tools/publish.js` `check_freshness` compares a source's hash at publish time with its hash now, but only for published files.
- `lib/server/rebaseline.js` follows changed IDs into stage outputs, but only inside one lifecycle run.
- `run-record.js` flags "Changed since it was approved", but only for a run's own outputs.

The program map (plan 28) already knows every link and its site. Adding a fingerprint per definition and a record of
"this link was last checked against that version" turns it into an early-warning system.

## Decisions (recommended; confirm with the owner before building)

| # | Question | Recommendation | Why |
|---|---|---|---|
| D1 | What counts as "changed"? | The **definition fingerprint** changes. That is a hash of the definition's normalised text: the heading section body for text, or the row's cells for a workbook. Cells in columns headed like *Last updated*, *Modified*, *Updated by* or *Reviewer* are ignored. | A file-level hash would flag every story when one unrelated row changes. ID-level is what people mean. |
| D2 | How do we notice? | **Polling, not `fs.watch`.** A server timer every 10 minutes does a cheap stat walk (mtime and size), and only changed files are re-extracted. The map is also refreshed right after any reply that changed files (`asstMsg.changes`), on **Check again**, and when the map page opens. | `fs.watch` is unreliable on Windows for OneDrive folders and network shares (missed and duplicated events). Lumen already polls in `lib/scheduler.js`. |
| D3 | The first build | **No alerts on the first build.** Every link is recorded as checked against the current version. | Otherwise a new notebook opens with hundreds of false alarms. |
| D4 | Does editing the citing section clear the alert? | **No, but say so.** The alert shows "Edited since the change" and offers **Mark edited ones as checked** for all of them at once. | An unrelated edit (a typo fix) is not a review. One click keeps the noise low without guessing. |
| D5 | Who drafts the update? | A chat with the agent for the citing item's kind (table in Design). The prompt is **built in code** from the old and new source text. The draft arrives as an **Approve card** (a new local-file proposal kind). Nothing is written until Apply. | Same safety model as Azure DevOps proposals: the AI can't approve its own change. |
| D6 | Which documents can be updated through a card? | **Markdown and text sections** (whole-section replace, written as `<name> (updated).md`). For workbook rows, the existing propose tools (`write_sctm`, `propose_change_impacts`, `propose_raid_updates`) are used. For Word, the draft is shown as text to paste. | Rewriting one section of a `.docx` while keeping its formatting is a project of its own. The `(updated)` copy matches how every update tool works today. |
| D7 | Where does state live? | `<notebook>/.lumen/program-map/checks.json` (what each link was last checked against) and `changes.jsonl` (append-only record of detected definition changes, with old and new text up to 2,000 characters). | It follows the folder, like the index. Append-only means "what changed and when" survives after an alert is cleared. |

## Design

### Fingerprints (extend plan 28)
- `Site` gains `hash` (16 hex characters, sha-256 of the normalised definition text) and `body` (up to 2,000 characters), but only on definition sites. Mention sites stay as they are.
- `normalise(text)`: CRLF to LF, trim each line, collapse runs of spaces, drop empty lines. For workbook rows, join the non-ignored cells as `Header: value` lines in column order.
- `IGNORED_HEADERS = /^(last (updated|modified)|modified( by| on)?|updated( by| on)?|reviewer|reviewed( by| on)?)$/i`

### Change detection (`tools/program-map/changes.js`)
- `detectChanges(previous, next) → [{ id, file, site, oldHash, newHash, oldBody, newBody }]`. These are definitions whose hash differs between the two indexes, matched by ID and the definition's file. A definition that moved to another file counts as removed plus added, not changed. Removed definitions are reported with `newHash: null`.
- `loadChecks(root) → { "<from>→<to>": { hash, checkedAt, by, how: "baseline"|"reviewed"|"applied" } }` and `saveChecks(root, checks)`.
- `baseline(index, checks) → checks`: adds every edge not yet in `checks` with the target's current definition hash, `how: "baseline"` (D3). It never overwrites an existing entry.
- `staleLinks(index, checks) → [{ from, to, site, checkedHash, currentHash, change, editedSince }]`. These are edges where `checks[key].hash !== currentHash(to)`.
  - `change` is the latest `changes.jsonl` entry for `to`.
  - `editedSince` is true when the citing item's own definition hash changed after `change.detectedAt`.
  - Only edges of type `traces`, `mentions` and `evidences` are included. `depends` (plan order) and `supersedes` are excluded.
- `markChecked(root, keys, { by, how })` updates `checks` for the given edges to the target's current hash.
- `appendChanges(root, list)` appends to `changes.jsonl`, adding `detectedAt`.

`build()` in plan 28 calls `detectChanges` against the previous index and `appendChanges` when there are any, then
`baseline`. It returns `{ ..., definitionChanges }`.

### The watcher (`lib/server/map-watch.js`)
- `start({ store, interval = 600000, now }) → { tick(), refresh(workspace, files?), stop() }`
- It watches the saved notebook folder plus the folders of chats active in the last 7 days (`store.conversations.list()`, `workspace`). The cap is 10 folders.
- `tick()` runs `build()` per folder through one serial queue (like the scheduler's queue).
- `refresh(workspace)` is called by `runTurn` after `finishTurn` when `asstMsg.changes` lists changed or created files.
- It is started in `server.js` next to `scheduleRunner`. It is not started when `LUMEN_NO_MAP_WATCH=1` (set by the e2e scratch server, so tests stay deterministic; e2e calls `POST /api/map/build`).

### Local-file proposals (`lib/file-proposals.js`, `lib/server/file-decisions.js`)
A copy of the `lib/workflow-proposals.js` pattern:
- `PREFIX = 'lf-'`; files go in `data/file-pending/<conv>/<id>.json`; TTL 24 hours.
- Stored shape:
  ```
  { id, conversationId, createdAt, expiresAt, status: 'pending', kind: 'section',
    file: '<rel>', workspace, heading, beforeHash, before, after, reason, links: ['<from>→<to>'] }
  ```
- Exports `stage`, `load`, `save`, `list`, `removeConversation`, `describe(p)`, `outcomeNote`, `isProposalId`.
  - `describe` returns the card shape that `public/js/ado-approvals.js` already renders: `rows: [{ target: file + ' › ' + heading, field: 'Section', before: '…', after: '…' }]` and `diff` from `lifecycle.sequenceDiff` on lines, with `source: 'lumen'` so **Apply all** skips it.
- `decideFileProposal(conversationId, id, decision) → { code, body }` in `lib/server/file-decisions.js`:
  - Return 409 when the proposal is not pending, or when the section's current text hash is not `beforeHash` ("This section changed after the draft was made. Ask for a new draft.").
  - On Apply, write `<stem> (updated)<ext>` with the section replaced. Use `snapshot.beforeWrite` semantics so **See changes** and **Undo** work. Call `markChecked(root, p.links, { by: settings.userName, how: 'applied' })`, then `addNote(conv, id, outcomeNote(p))`.
  - On Reject, only record the decision.
- Wiring (as the research for this plan found it):
  - `pendingChangeSet` regex in `lib/tool-labels.js`: accept `(?:lp-|lf-)?`.
  - `proposalTool`: accept `server === 'office' && tool === 'propose_section_update'`.
  - `runTurn`'s approval filter: add `fileProposals.load`.
  - `routes/chat.js` approvals dispatch: the `lf-` prefix goes to `decideFileProposal`, and `GET …/approvals` lists them.
  - `lib/backup.js` already backs up every `data/*-pending/` folder; check that `file-pending/` is picked up (no change expected).

### New tools (office server)
| Tool | Access | Does |
|---|---|---|
| `map_stale` | read | `staleLinks()`, grouped by changed source: `[{ source: { id, file, site, oldBody, newBody, detectedAt }, citing: [{ id, kind, file, site, editedSince }] }]` |
| `propose_section_update` | write | `{ path, heading, text, reason, links? }`. Checks that the file is `.md/.markdown/.txt` inside the roots and that the heading exists exactly once (`governance.scan`). Stages a `lf-` proposal and returns `{"pending":"lf-…"}`. Refused in scheduled runs (follow how `ADO_NO_PROPOSALS` is set in `lib/skills.js`, with a new `FILE_NO_PROPOSALS`). |

Labels: "Checking what may be out of date", "Drafting an update to <file> › <heading>". Both go into the
`program-map` skill (`map_stale` in `readTools`, `propose_section_update` in `writeTools`).

### Screen: Possibly out of date (a tab on `#/map`)
- **Rail badge:** the number of stale links in the saved notebook folder, on the Program map rail item (like `runsBadge`). It is refreshed by `GET /api/map/stale/count` when the page polls, every 60 seconds, the same cadence as `pollRuns`.
- **The tab** lists one group per changed source, newest first:
  > **BR-004 changed** in *BRD - Online Permit Renewal.docx* › 3.2 Fees · noticed 18 Dec 14:05 · **See what changed**
  - **See what changed** shows a line diff of `oldBody` and `newBody`, using the existing diff renderer from **See changes**.
  - Under it, the citing items: ID, kind, title, site, and an "Edited since the change" tag when it applies. Buttons per item: **Open** · **Still correct** · **Draft an update**.
  - Group buttons: **Mark all as checked** and **Mark edited ones as checked** (D4).
- **Draft an update** creates a chat (`POST /api/conversations`) and sends the first message. Settings:
  - Workspace: the notebook folder. Access: `edit`. Attachments: the source file and the citing file.
  - Agent, by the citing item's family: FD → `functional-designer`, TD → `technical-designer`, US → `story-writer`, TC → `test-designer`, CTRL → `security-control-mapper`, CIA → `change-impact-analyst`, otherwise `lumen`.
  - Message, built in code (`staleUpdatePrompt(group, item)` in `public/js/map.js`, pure, unit-tested via a shared helper in `lib/` if preferred):
    ```
    <source id> changed in <file> › <heading/cell>.
    Before:
    > <old text>
    Now:
    > <new text>
    <item id> in <file> › <heading/cell> refers to it. Check whether it still holds.
    If it needs changing and is a Markdown section, call propose_section_update with the whole new section.
    If it is a workbook row, use the matching propose tool. If it is Word, give the new text to paste.
    If it still holds, say so in one sentence and why.
    ```
- **Still correct** calls `POST /api/map/checked { workspace, keys, how: 'reviewed' }`.

### API additions (`lib/server/routes/map.js`)
| Route | Does |
|---|---|
| `GET /api/map/stale?workspace=` | `map_stale` grouping |
| `GET /api/map/stale/count?workspace=` | `{ count }` |
| `POST /api/map/checked` | `markChecked`. Body `{ workspace, keys: string[], how: 'reviewed' }`. `by` = `settings.userName` |
| `GET /api/map/changes?workspace=&id=` | `changes.jsonl` entries (for an item's history on the node card) |

### Prompt for scheduled checks
A recipe `stale-docs` ("What's out of date?", 🧭, agent `lumen`, access `read`, no fields) whose template asks for
`map_stale` and a short summary grouped by source. It works with the existing scheduler, for example every Monday at 9:00.

## Global constraints
- No new npm packages, no new ports, vanilla JS, one CSS file.
- UI text: "out of date", "changed", "refers to", "checked". Never "stale link", "hash", "fingerprint", "edge".
- The AI never marks anything as checked. Checks are recorded only by a person's click (`reviewed`) or by Apply (`applied`).
- `checks.json` and `changes.jsonl` may be missing, empty or from an older version. Treat that as a first build (D3).

## Review focus
1. **A source file renamed or moved.** Expect its definitions to be removed and re-added, not changed, and no flood of alerts (Task 1 test `renamedFileNoAlerts`).
2. **A workbook re-saved by Excel with only the *Last updated* column changed.** Expect no change (Task 1 test `ignoredColumnsDontCount`).
3. **Apply clicked after someone else edited the same section.** Expect a 409 with the plain-language message, and nothing written (Task 3 test `refusesWhenSectionMoved`).
4. **A heading that appears twice in one Markdown file.** Expect `propose_section_update` to refuse, naming the duplicate (Task 3 test `refusesDuplicateHeading`).
5. **A notebook with no index yet when the watcher ticks.** Expect a first build that records a baseline and raises no alerts (Task 2 test `firstTickBaselines`).

---

### Task 1: Fingerprints and change detection
**Files:** modify `tools/program-map/extractors.js`, `build.js`, `store.js`; create `tools/program-map/changes.js`, `test/map-changes.test.js`
**Interfaces:**
- Consumes: plan 28 `build`, `store`, the index shape.
- Produces: `normalise(text)`, `IGNORED_HEADERS`, `detectChanges(prev, next)`, `loadChecks(root)`, `saveChecks(root, c)`, `baseline(index, checks)`, `staleLinks(index, checks)`, `markChecked(root, keys, {by, how})`, `appendChanges(root, list)`, `readChanges(root, {id?})`. `build()` returns `definitionChanges`.

- [ ] Write `test/map-changes.test.js` (temp folder; `Reqs.md` with `## BR-1 Fees` and body `Fee is $10.`, `Design.md` with `## FD-1 Pay` and body `Implements BR-1.`):
  - `firstBuildNoAlerts`: after the first build plus `baseline`, `staleLinks` is `[]`.
  - `editRaisesAlert`: change the BR-1 body to `Fee is $12.`, then rebuild. `definitionChanges` is `[{ id: 'BR-1', oldBody: 'Fee is $10.', newBody: 'Fee is $12.' }]` (subset match), and `staleLinks` has one entry `{ from: 'FD-1', to: 'BR-1', editedSince: false }`.
  - `whitespaceIgnored`: re-indenting and adding blank lines to BR-1's body raises no change.
  - `ignoredColumnsDontCount`: an RTM row whose *Last updated* cell changes raises no change, but a change to its *Description* cell does.
  - `editedSince`: after the alert, editing FD-1's body sets `editedSince: true`.
  - `markCheckedClears`: `markChecked(root, ['FD-1→BR-1'], { by: 'Dana', how: 'reviewed' })` leaves `staleLinks` empty, and `checks.json` records `by` and `how`.
  - `renamedFileNoAlerts`: renaming `Reqs.md` to `Requirements.md` with the content unchanged gives `definitionChanges` with no entry whose `oldHash` and `newHash` are both set.
  - `changesAreAppended`: two edits give two lines in `changes.jsonl`, and `readChanges(root, { id: 'BR-1' })` returns both, oldest first.
- [ ] Run `node --test test/map-changes.test.js`, see it fail, implement, see it pass. `npm test`.
- [ ] Commit: `Program map: notice when a definition changes and what refers to it`.

### Task 2: Watcher and refresh after replies
**Files:** create `lib/server/map-watch.js`; modify `server.js`, `lib/server/chat.js`, `e2e/start-server.js` (set `LUMEN_NO_MAP_WATCH=1`); extend `test/map-changes.test.js`
**Interfaces:**
- Consumes: Task 1 via `build()`.
- Produces: `mapWatch.start({ store, interval, now }) → { tick, refresh(workspace, files?), stop }`, held as `state.mapWatch`.

- [ ] Write the tests, with a fake `store` exposing `settings.get()` and `conversations.list()`:
  - `firstTickBaselines`: `tick()` on a folder with no index writes `index.json` and `checks.json`, and the stale count is 0.
  - `watchesRecentFoldersOnly`: a chat folder last used 8 days ago is not built, and one used yesterday is.
  - `refreshIsSerial`: two `refresh()` calls on the same folder at once run `build` one after the other (count concurrent calls with a stub).
- [ ] Run, fail, implement, pass.
- [ ] In `runTurn`, after `finishTurn`, call `state.mapWatch?.refresh(conv.workspace)` when `asstMsg.changes` has changed or created entries. Don't await it: the reply must not wait.
- [ ] Commit: `Program map: check notebook folders every ten minutes and after replies that change files`.

### Task 3: Local-file proposals
**Files:** create `lib/file-proposals.js`, `lib/server/file-decisions.js`, `test/file-proposals.test.js`; modify `lib/tool-labels.js`, `lib/server/chat.js` (approval filter), `lib/server/routes/chat.js`, `providers/claude-cli.js`, `providers/copilot-cli.js` (only if they hard-code the prefix), `lib/skills.js` (`FILE_NO_PROPOSALS` for scheduled runs), `tools/office-mcp.js` (`propose_section_update`)
**Interfaces:**
- Consumes: `lifecycle.sequenceDiff`, `snapshot.beforeWrite`, Task 1 `markChecked`, `notes.addNote`.
- Produces: `fileProposals.{ PREFIX, stage, load, save, list, describe, outcomeNote, isProposalId, removeConversation }`, `decideFileProposal(conversationId, id, decision) → { code, body }`, tool `propose_section_update`.

- [ ] Write `test/file-proposals.test.js` (set `LUMEN_DATA` to a temp folder before requiring the store):
  - `stagesAndDescribes`: `stage()` returns an id starting with `lf-`. `describe(p).rows[0].target` is `'Design.md › FD-1 Pay'`, and `describe(p).diff.lines` contains a `'+'` line with the new text.
  - `pendingIdRecognised`: `pendingChangeSet('{"pending": "lf-<uuid>"}')` returns the id, and `proposalTool('office', 'propose_section_update') === true`.
  - `appliesToUpdatedCopy`: Apply writes `Design (updated).md` with the new section and the other sections byte-identical, leaves `Design.md` untouched, and `checks.json` gets `how: 'applied'` for the proposal's links.
  - `refusesWhenSectionMoved`: changing the section on disk after staging makes Apply return `{ code: 409 }` with a body containing `changed after the draft`, and no file is written.
  - `refusesDuplicateHeading`: the tool on a file with two `## FD-1 Pay` headings throws a friendly error naming the heading.
  - `refusedInScheduledRuns`: with `FILE_NO_PROPOSALS=1` the tool is absent from `tools/list`.
  - `rejectWritesNothing`: Reject leaves the folder unchanged and the status is `rejected`.
- [ ] Run, fail, implement, pass. `npm test`.
- [ ] Commit: `Approve cards for drafted updates to Markdown sections`.

### Task 4: Tools, screen, recipe
**Files:** modify `tools/office-mcp.js` (`map_stale`), `lib/tool-labels.js`, `skills/program-map/SKILL.md`, `lib/server/routes/map.js`, `public/js/map.js`, `public/index.html` (rail badge), `public/app.css`, `defaults/recipes.json`; create `e2e/stale-alerts.spec.js`
**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: the API routes in Design, `staleUpdatePrompt(group, item) → string`, the recipe `stale-docs`.

- [ ] Write `e2e/stale-alerts.spec.js` (scratch server, fake engine):
  - Install the AIDLC sample, then `POST /api/map/build`.
  - Edit one requirement's text in a sample Markdown file through the file system, and build again.
  - The Program map rail badge shows a number ≥ 1.
  - The *Possibly out of date* tab shows "**<id> changed**". **See what changed** shows the old and new lines.
  - **Still correct** on one item removes it, and the badge goes down by one.
  - **Draft an update** opens a chat whose first message contains `Before:` and `Now:` and the item's ID, with the expected agent selected.
- [ ] Run, fail, implement, pass. `npm test`, `node --check` on every changed file.
- [ ] Verify in the browser with `lumen-scratch`: the whole flow, including an Approve card produced by the fake engine (if the fake engine can't call tools, stage a proposal through `fileProposals.stage` in the e2e setup and check the card renders and Apply writes the `(updated)` copy).
- [ ] Commit: `Possibly out of date: a list of what changed, what refers to it, and one click to draft the update`.

### Task 5: Intent and docs
- [ ] Write `intents/98-stale-document-alerts.md` from the built behaviour, and add it to `intents/README.md`.
- [ ] Update `intents/97-program-map.md` (the new tab and badge) and `intents/13-see-file-changes.md` (applied drafts appear in See changes).
- [ ] Mark plan 29 built in `docs/plans/README.md`.
- [ ] Commit: `Stale-document alerts: intent file`.

## Acceptance checks
- Editing a requirement's text in the BRD raises an alert on every design section, story and test that refers to it, within 10 minutes, or at once after **Check again**.
- Re-saving a workbook with no real change raises nothing.
- **Draft an update** on a Markdown design section produces an Approve card with a line diff. Apply writes `<name> (updated).md`, the alert clears, and **See changes** and **Undo** work on it.
- A scheduled "What's out of date?" check lists the changes and never stages a proposal.

## Out of scope
- Editing Word documents in place (D6).
- Alerts from Azure DevOps live changes.
- Notifying other people. Alerts are shown to whoever opens Lumen on this notebook folder; the team library does not carry them.
- Auto-clearing on edit (D4).
