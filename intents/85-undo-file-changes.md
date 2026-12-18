# 85 — Undo a reply's file changes

## Intent
As someone who lets Lumen edit my files, I want to see what a reply changed and take it back with one click, so that
allowing edits is not a leap of faith.

## Where
- Under a finished reply that changed or created files, in a chat set to **Create & edit files**
  ([06](06-control-access-and-response-mode.md)): the line "This reply changed 2 files and created 1." with **Undo these
  changes**; after an undo, "Changes undone." with **Redo**.
- On each of the reply's file cards: **See changes / Compare with…** (now also for Word, text, Markdown and CSV,
  [13](13-see-file-changes.md)) and **Undo** (or **Redo**) for that one file; or the note "No earlier version was kept".
- The dialogs **Undo the changes to <file>?** / **Undo this reply's changes?** and "<file> has changed since this
  reply. Undo anyway?".

## Inputs & controls
| Control | Effect |
|---|---|
| **Undo these changes** | Asks first, listing the files to put back and the files to remove; then puts every file the reply changed back to how it was and moves the files it created out of the folder. |
| **Undo** on a card | The same, for that file. |
| **Redo** (after an undo, on the line or the card) | Puts the reply's versions back. |
| **Undo anyway** / **Redo anyway** | Goes ahead with files changed since the reply (or since the undo); the version there now is kept. **Skip this file** / **Skip these files** does the others only; **Cancel** when there are no others. |
| **See changes** | The before/after comparison ([13](13-see-file-changes.md)), against the reply's own "before" copy. |

## Behaviour (as implemented)
- **A record of what each reply touched.** For every reply in a chat that can edit, Lumen keeps
  `<project folder>/.lumen/snapshots/<reply id>/.manifest.lumen.json`: for each file, its full path, whether it existed
  before the reply, where its "before" copy is, and the file as the reply left it (`after`: size and SHA-256). It is
  written when the reply ends (`finishTurn`), also for a stopped or failed reply. A reply that changed nothing has no
  record, and the copies taken for it are removed. The reply gets `changes: { changed, created, noCopy }` (full paths),
  sent with the `done` event and saved with the chat.
- **Taking the "before" copy**, into `<folder>/.lumen/snapshots/<reply id>/<same relative path>`, where `<folder>` is
  the chat folder that holds the file:
  1. *Lumen's own tools*: every write path in `tools/*.js` calls `snapshot.beforeWrite(file)` just before it writes
     (`tools/snapshot.js`; Excel's `snapshotBeforeOverwrite` now calls it). The first write of a file in a reply copies
     it once, or notes it as created when it wasn't there, in the snapshot folder's log `.written.lumen.jsonl`. Later
     writes of the same file in that reply change nothing in the record. Lumen's own `.lumen` files are never recorded.
  2. *The engine's own file tools*: at the start of the turn (`startTurn`, before the engine runs) Lumen copies the
     files the chat already points at, in this order: attached, pinned, then the files saved by the most recent replies
     (the latest 200 named), each a file in the chat's folders of at most 20 MB. The copies together stop at 100 MB or
     2 seconds (`options.copyBytes`, `options.copyMs`); a copy still running then is not waited for and is removed when
     it ends. Files left over have no earlier version. Lumen also lists the names of the files in the chat's folders
     (hidden folders and `node_modules` are not looked into; at most 50,000 names). The engine waits at most a second
     for that list (`options.headStartMs`); a longer list goes on beside it. When the reply ends, Lumen waits for the
     list until 10 seconds after the turn started (`options.listMs`), even if a folder never answers; after that the
     list counts as incomplete. A file the engine makes while the list is being made, or with an incomplete list,
     counts as having no earlier version (never the other way round). When the reply ends, each file it reported (a `file` event, or an engine
     file tool marked `writes`) is matched to its copy, or recorded as created when it wasn't in the list.
  A file the reply reported that is in neither group is recorded as changed with no "before" copy, unless it was not
  written since the turn started, with two seconds' leeway (then the reply only named it, and it is left out). A file
  whose content is the same as its copy is left out too. Files are compared by size and SHA-256; files over 50 MB by
  size and last-changed time, so they are never read in full.
  A new file is always written, even when its note can't be kept (Lumen then decides from the list of names); an
  existing file is not replaced by a Lumen tool when its copy can't be kept (the tool reports the error).
- **Undo** for a file (`POST /api/changes/undo`):
  - Changed: the current file is moved to `<folder>/.lumen/undone/<reply id>/<same relative path>` and the "before" copy
    is copied into its place (the copy stays, for **See changes** and a later undo).
  - Created: the file is moved to `.lumen/undone/<reply id>/`.
  - If a file **has changed since the reply** (its size and hash no longer match `after`), nothing is done and the
    answer lists it (`conflicts`); the page asks "<name> has changed since this reply. Undo anyway?" (or "N files
    have …" with the list). **Undo anyway** sends `force: true`; the hand-changed version then goes to
    `.lumen/undone/`, so nothing is lost. A file that can't be read just now is not taken as changed.
  - A file that can't be moved (open in Excel or Word) is reported by name ("Couldn't undo "<name>" (it is open in
    another program, or Lumen may not change it)."); the others are still undone. When an undo was left half done the
    file is moved back.
  - A file left in `.lumen/undone/` by an earlier undo is renamed `<name>.<time>.old`, never replaced.
- **Redo** (`POST /api/changes/redo`) moves the reply's versions back from `.lumen/undone/<reply id>/`. A file changed
  since the undo is asked about the same way ("… changed since the undo. Redo anyway?"); with **Redo anyway** the
  version there now is kept under `.lumen/undone/<reply id>-replaced-<time>/`. A file whose copies were cleaned up is
  reported by name ("the version from the reply was cleaned up").
- **After the clean-up.** Before it asks anything, the page checks what can still be done (`GET /api/changes`). When
  the copies are gone it says "Lumen no longer has the earlier versions from this reply (it keeps them for 30 days), so
  this can't be undone or redone." (or, for Redo, that the versions were cleaned up) instead of offering a dialog.
- **One at a time.** Undo and Redo in one chat run one after the other (`serial`), so two clicks or two tabs never
  interleave their file moves; each reads the reply again when its turn comes.
- **The reply remembers.** `undoneFiles` (full paths) on the reply, and `undone: true` when every file that can be
  undone is, and every file of the record could be looked at (none left out because its folder can't be reached now); after a reload the line reads "Changes undone." with **Redo**. Some files undone: "This reply changed 2
  files. 1 file is undone." with both buttons.
- **Undo does not touch the conversation.** The reply's text stays. A note for the AI is kept on the chat (`adoNotes`,
  id `files-<reply id>`) and added to the next message Lumen sends in this chat: "The user undid the file changes from
  an earlier reply: "notes.md". Those files are back to how they were before that reply (files it created were
  removed)." After a Redo of everything: "The user put back the file changes from an earlier reply: …". The note is
  used up by the next turn that goes through. Undo and Redo save the chat without moving it in the list.
- **Not while a reply runs.** Undo and Redo are refused while any reply is running in the chat ("Wait for the current
  reply to finish first.", 409), and the buttons are not shown on a reply still being written (`partial`) or streaming.
- **Branch** copies a reply without its `changes`, `undone` and `undoneFiles`: Undo stays with the original reply.
- **See changes** finds the reply's "before" copy from its record (`/api/file-pair?…&conversation=<id>`), also in
  another of the chat's folders; an "(updated)" copy the reply created is compared with its original. Text, Markdown
  and CSV compare line by line, Word paragraph by paragraph ([13](13-see-file-changes.md)).
- **Clean-up**: when Lumen starts, in every folder a saved chat or a chat in Deleted chats uses (each looked at first,
  so a share that doesn't answer is skipped), snapshot and undone folders older than 30 days are removed (`cleanUpAll`). A snapshot's age is
  its record's date, else the folder's date. Links and junctions are never followed.
- **Only the chat's folders.** Every file in a record must be inside one of the chat's folders, as written and on disk
  (links and junctions resolved), and outside `.lumen`; its "before" copy must be a file in that folder's snapshot
  folder for this reply. An entry that fails is left out, or kept without a copy; it is never followed. A request can
  only narrow the record down: a file it names that isn't in the record is refused ("… isn't a file this reply changed
  in this chat's folders.", 400). Folders are made one step at a time and checked on disk (`snapshot.safeDir`).

## Outputs
- `.lumen/snapshots/<reply id>/.manifest.lumen.json`, `.written.lumen.jsonl` and the copies; `.lumen/undone/<reply id>/`.
- `changes`, `undoneFiles` and `undone` on a reply (absent on older replies, which show no Undo and behave as before).
- `GET /api/changes?conversation=<id>&message=<reply id>`: `{ files: [{ path, name, kind: changed|created|no-copy,
  undone, changedSince, canUndo, canRedo }], undone }`, or `{ files: [], none: true }` for a reply with no record.
- `POST /api/changes/undo` and `POST /api/changes/redo` with `{ conversation, message, files?, force? }`:
  `{ done, failed: [{ path, name, reason }], conflicts: [{ path, name }], undone, undoneFiles }`.

## Acceptance criteria
- A Markdown file attached to the chat and rewritten by the engine's own file tool is recorded as changed; Undo puts
  back the same bytes, keeps the reply's version under `.lumen/undone/<reply id>/`, marks the reply undone and leaves
  the note; Redo puts the reply's version back and the next turn tells the AI (`test/changes.test.js`).
- A workbook changed by a Lumen tool is undone to the same hash; a file a tool created without a file card is recorded
  and removed (same file).
- Start-of-turn copies stop at their budget, the rest have no earlier version; a folder that never answers leaves the
  list incomplete without holding up the turn; two Undos at once undo once; Redo anyway keeps the hand-made version
  under `-replaced-`; a reply is fully undone only when every file of its record was looked at; the clean-up covers
  chats in the trash; a new file is written even when its note can't be kept (same file).
- A new file: Undo removes it from the folder and it is under `.lumen/undone/<reply id>/`; Redo brings it back.
- A file changed by hand after the reply: Undo answers with a conflict and touches nothing; with `force` the
  hand-changed version is in `.lumen/undone/`.
- A file the engine changed that the chat didn't point at has no Undo; a file the reply only named is not a change; a
  reply that changed nothing, or one from before this change, has no record (404 on Undo); a read-only chat keeps no
  copies.
- A path outside the chat's folders in a request is refused (400); a record edited to point outside is never followed.
- Undo is refused while a reply runs (409). On Windows, a file held open is reported by name and the others are undone.
- Snapshots and undone files older than 30 days are removed; newer ones, and anything behind a link, are kept.
- In the browser: a file changed by a later reply shows "This reply changed 1 file.", **See changes** shows the line,
  Undo restores it and stays undone after a reload, Redo puts it back; Undo on a created file's card removes it; a file
  changed by hand asks "… Undo anyway?" (`e2e/undo-file-changes.spec.js`, using the Test engine's
  `Write "<text>" to "<file>"`).

## Limits
- A file the engine's own tools changed that the chat did not point at before the turn (not attached, pinned or saved
  by an earlier reply), or one over 20 MB, has no earlier version: its card says "No earlier version was kept" and
  offers no Undo. Covering those would need a hook in each engine before it writes.
- Undo is after the fact; there is no review step before an edit is applied.
- A file the engine deleted is not recorded. Folders a reply created are left in place (empty) after an undo.
- Undo across a moved or renamed project folder fails (the record holds full paths).
- Old copies are cleared only when Lumen starts, not while it runs.
- A reply cut off because Lumen closed or stopped before the reply was saved gets no record, so it has no Undo.
- In a long chat, only the files of the most recent replies get a start-of-turn copy (100 MB / 2 seconds in all); an
  older file the engine changes then has no earlier version.
- A large file (over 50 MB) changed and changed back to the same content within the same second may not be told apart.

## Source
- `tools/snapshot.js` (`beforeWrite`, `fingerprint`, `readLog`, `safeDir`); `snapshot.beforeWrite` calls in
  `tools/excel.js` (`snapshotBeforeOverwrite`), `tools/change.js`, `tools/controls.js`, `tools/data.js`,
  `tools/governance.js`, `tools/openapi.js`, `tools/project.js`, `tools/publish.js`, `tools/raid.js`,
  `tools/release.js`, `tools/status.js`, `tools/tests.js`, `tools/ado/backlog.js`.
- `lib/server/changes.js` (`startTurn`, `finishTurn`, `loadManifest`, `status`, `undo`, `redo`, `record`, `cleanUp`,
  `cleanUpAll`, `serial`, `options`); `lib/server/chat.js` (`takeTurn`: start-of-turn copies, `asstMsg.changes`, the `done` event);
  `lib/server/routes/files.js` (`/api/changes`, `/api/changes/undo`, `/api/changes/redo`, `/api/file-pair`);
  `lib/server/routes/chat.js` (fork); `lib/server/lifecycle.js` (`diffFiles`, `diffKind`, `sequenceDiff`); `server.js`
  (clean-up at start).
- `public/js/file-changes.js` (`changesLineHTML`, `fileUndoHTML`, `undoChanges`, `redoChanges`), `public/js/chat.js`
  (`assistantInner`), `public/js/chat-clicks.js`, `public/js/streaming.js` (`done`), `public/js/runs.js` (`showDiff`),
  `public/app.css`.
- `test/changes.test.js`, `test/file-tools.test.js`, `e2e/undo-file-changes.spec.js`, `e2e/start-server.js`
  (`Write "<text>" to "<file>"`).
