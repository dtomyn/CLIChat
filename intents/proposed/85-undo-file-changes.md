# 85 — Undo a reply's file changes (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing ([96](../96-chat-path-tests.md) first is
safer). Ground rules and how to verify: [README](README.md).

## Intent
As someone who lets Lumen edit my files, I want to see what a reply changed and take it back with one click, so that
allowing edits is not a leap of faith.

## Today
- In a chat set to **Create & edit files**, changes are made straight away; there is no step to accept them.
  ([06](../06-control-access-and-response-mode.md) lists this under Limits.)
- **Before a Lumen Excel tool overwrites a file**, it copies the original to
  `<project folder>/.lumen/snapshots/<reply id>/<same relative path>` (`snapshotBeforeOverwrite` in
  `tools/excel.js`, called from three places there; the folder comes from `LUMEN_SNAPSHOT_DIR`, set in `runTurn` in
  `lib/server/chat.js` only when the office tools are on and the chat can edit).
- Other Lumen tools mostly write a new file beside the original, such as "Plan (updated).xml"
  (`updatePlan` in `tools/project.js`), and take no snapshot.
- **The AI engine's own file tools** (used for text and Markdown files) take no snapshot at all.
- A reply lists the files it saved as cards (`files` on the reply). A card offers **See changes** when a pair to
  compare exists (`/api/file-pair` in `lib/server/routes/files.js`: the snapshot, or the file with and without
  "(updated)").
- **See changes** compares Excel workbooks cell by cell and Project XML on six task fields (`diffFiles` in
  `lib/server/lifecycle.js`, shown by `showDiff` in `public/js/runs.js`). Word, PowerPoint and text files have no
  comparison. ([13](../13-see-file-changes.md) lists both gaps under Limits.)
- Nothing puts a file back. A user would copy the snapshot out of the hidden `.lumen` folder by hand.

## Where
- Under a reply that changed or created files: a line "This reply changed 2 files and created 1." with **Undo these
  changes**.
- On each file card: **See changes** (more file types) and **Undo** for that one file.

## Inputs & controls
| Control | Effect |
|---|---|
| **Undo these changes** | Puts every file the reply changed back to how it was, and removes the files it created, after a confirmation that lists them. |
| **Undo** on one card | The same, for that file. |
| **Redo** (shown after an undo) | Puts the reply's version back. |
| **See changes** | Opens the before/after comparison. Now also for Word, text, Markdown and CSV files. |

## Behaviour (proposed)
- **A record of what each reply touched.** For every reply in a chat that can edit, Lumen keeps
  `.lumen/snapshots/<reply id>/manifest.json`: for each file, whether it existed before, where the "before" copy is,
  and a fingerprint (size and hash) of the file as the reply left it.
- **Taking the "before" copy:**
  1. *Lumen's own tools* (every write tool in `tools/*.js`, not only Excel) take the copy just before they write,
     and note files they create.
  2. *The engine's own file tools.* At the start of the turn Lumen copies the files this chat already points at
     (attached, pinned, and saved by earlier replies) when each is under 20 MB. When the engine then reports a file
     it saved (`file` event), Lumen matches it to a copy, or records it as created by this reply if it was not there
     at the start of the turn (checked against a list of the chat's folders' file names taken at the start).
  A file changed by the engine that is in neither group has no "before" copy; its card says "No earlier version was
  kept" and offers no Undo.
- **Undo** for a file:
  - If the file was changed: the current file is moved to `.lumen/undone/<reply id>/` and the "before" copy is put
    in its place.
  - If the file was created by the reply: it is moved to `.lumen/undone/<reply id>/`.
  - If the file has **changed since the reply** (its fingerprint no longer matches), Lumen stops for that file and
    asks: "<name> has changed since this reply. Undo anyway?" Nothing is lost either way, because the current
    version goes to `.lumen/undone/`.
  - A file that is open in Excel or Word and cannot be replaced is reported by name; the others are still undone.
- **Redo** moves the files back from `.lumen/undone/<reply id>/`. It is offered until those files are cleaned up.
- **The reply remembers:** `undone: true` on the reply shows "Changes undone" with **Redo** after a reload.
- **Undo does not touch the conversation.** The reply's text stays. A line is added to the next message Lumen sends
  to the engine in this chat: "The user undid the file changes from an earlier reply: <files>.", so the AI does not
  assume its edits are still there.
- **See changes, more types:** text, Markdown and CSV show a line-by-line comparison; Word shows paragraphs added,
  removed and changed (text only, no formatting). The comparison is computed in code. PowerPoint stays out.
- **Clean-up:** snapshots and undone files older than 30 days are removed when Lumen starts.
- Only files inside the chat's folders are ever copied, restored or removed (`workspaceFile`).

## Outputs
- `.lumen/snapshots/<reply id>/manifest.json` and copies; `.lumen/undone/<reply id>/`.
- `undone` on a reply (absent on older replies).
- Routes in `lib/server/routes/files.js`: `GET /api/changes?conversation=<id>&message=<mid>` (the manifest with a
  current status per file), `POST /api/changes/undo` and `POST /api/changes/redo`
  (`{ conversation, message, files?, force? }`).

## Acceptance criteria
- Ask Lumen (edit access) to change a cell in a workbook: the reply shows "changed 1 file"; **Undo these changes**
  restores the original bytes (same hash as before the reply), and **Redo** restores the changed version.
- Ask for a new file: Undo removes it from the folder and it is found under `.lumen/undone/<reply id>/`.
- Change the file by hand after the reply, then Undo: Lumen asks first, and on "Undo anyway" the hand-changed
  version is in `.lumen/undone/`.
- A Markdown file attached to the chat and rewritten by the engine's own file tool can be undone.
- **See changes** on a changed `.md` file shows added and removed lines; on a `.docx`, changed paragraphs.
- A reply from before this change (no manifest) shows no Undo and behaves as today.
- A path outside the chat's folders in a crafted request is refused.
- Snapshots older than 30 days are removed at start; newer ones are kept.

## Build notes
1. Move `snapshotBeforeOverwrite` from `tools/excel.js` into a new `tools/snapshot.js` that also writes the
   manifest; call it from every write path (search `writeFileSync` and `.xlsx.writeFile(` in `tools/`:
   `project.js`, `raid.js`, `docx.js`, `pptx.js` and others). New files are recorded as created.
2. In `runTurn`: take the start-of-turn copies and the file-name list when access is edit; on each `file` event,
   update the manifest; at the end of the turn, write fingerprints. Set `LUMEN_SNAPSHOT_DIR` as today.
3. New `lib/server/changes.js` for undo, redo and clean-up: pure file moves, each checked with `workspaceFile`.
4. Extend `diffFiles` with a line comparison (a small longest-common-subsequence function is enough; no new
   package) and a paragraph comparison for Word (reuse the text reading in `tools/docx.js`). Extend
   `/api/file-pair` and `showDiff` for the new types.
5. Reply line and buttons in `assistantInner` (`public/js/chat.js`); clicks in `public/js/chat-clicks.js`.
6. Tests: new `test/changes.test.js` (manifest, undo, redo, changed-since, created file, path refusal, clean-up);
   extend the diff tests; one browser test using the test engine's "Save "<file>"" reply.
7. Update [06](../06-control-access-and-response-mode.md) and [13](../13-see-file-changes.md).

## Open questions
- **Engine edits outside the files the chat points at.** Recommended for this version: say plainly that no earlier
  version was kept. Full cover needs a hook in each engine that runs before it writes; that is engine-specific and
  can follow.
- **Review before applying** (the AI proposes, the user accepts) instead of undo after? Not proposed: it needs every
  engine to hold its edits, and undo gives most of the safety for far less work.
- **Size limit for start-of-turn copies.** 20 MB a file is a starting point; very large workbooks would be skipped
  and say so.

## Touches
`tools/snapshot.js` (new), `tools/excel.js`, `tools/project.js`, `tools/raid.js`, `tools/docx.js`, `tools/pptx.js`
and other write tools, `lib/server/chat.js`, `lib/server/changes.js` (new), `lib/server/lifecycle.js` (`diffFiles`),
`lib/server/routes/files.js`, `public/js/chat.js`, `public/js/chat-clicks.js`, `public/js/runs.js` (`showDiff`),
`public/app.css`, `test/changes.test.js` (new), `intents/06`, `intents/13`.
