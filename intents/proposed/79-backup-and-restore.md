# 79 — Back up and restore Lumen (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone who has built up agents, prompts, workflows and months of chats, I want to save all of it to one file and
bring it back, so that a new laptop, a reinstall or a mistake doesn't lose it.

## Today
- Everything Lumen keeps is in one folder (`data/`, or the folder named by `LUMEN_DATA`; see `lib/store.js`):

  | In the folder | Holds |
  |---|---|
  | `agents/<id>.json` | Agents, built in and the user's own |
  | `recipes.json`, `prompts.json`, `pipelines.json`, `schedules.json` | Guided tasks, quick prompts, workflows, schedules |
  | `*.removed.json` | Built-ins the user deleted |
  | `conversations/<id>.json` | Chats |
  | `runs/` | Workflow runs and their records |
  | `settings.json` | Name, engine, default folder, theme, connection settings (no passwords) |
  | `secrets/*.dpapi` | The Azure DevOps access key, protected by Windows for this user on this computer (`lib/secrets.js`) |
  | `ado-pending/`, `foundry-pending/`, `lumen-pending/` | Changes waiting for approval |
  | `ado-audit.jsonl` | The record of changes applied to Azure DevOps |
  | `workiq-connection/` | Working folder for the Microsoft 365 connection check |

- There is no way to save or move this from the app. A user would have to find the folder and copy it.
- **Settings › Advanced › Reset built-in content**, whose button is **Restore defaults**
  (`#sReset` in `public/js/settings.js`, `POST /api/reset` in
  `lib/server/routes/core.js`) puts built-in agents, guided tasks and prompts back and **removes the ones the user
  created** (`reset()` in `lib/store.js`). It makes no copy first.
- Files the AI created live in project folders, not in `data/`. They are outside this intent.
- `jszip` is already a dependency. `readBody` in `lib/server/http-util.js` refuses bodies over 25 MB unless a route
  passes a larger limit.

## Where
**Settings › Advanced**, a new **Back up and restore** block above **Restore defaults**.

## Inputs & controls
| Control | Effect |
|---|---|
| **Back up now** | Saves `Lumen backup YYYY-MM-DD.zip` through the browser's normal download. |
| **Restore from a backup…** | Opens a file chooser for a backup file, then shows what it holds. |
| **Add to what's here** (after choosing a file) | Adds the backup's items; nothing here is removed. |
| **Replace what's here** (after choosing a file) | Makes Lumen match the backup. Asks once more first. |
| **Restore defaults** (existing) | Now saves an automatic backup first and says where. |

## Behaviour (proposed)
- **What a backup holds:** agents, guided tasks, prompts, workflows, schedules, the lists of deleted built-ins, chats,
  workflow runs, settings, the Azure DevOps record, and deleted chats if [78](../78-chat-trash.md) is built. Plus one
  file, `lumen-backup.json`: `{ format: 1, version, createdAt, counts }`.
- **What it leaves out, and says so in the dialog:** the Azure DevOps access key (it only works for this Windows user
  on this computer, so the user enters it again after a restore), changes waiting for approval, and project files.
- **Back up now** is refused while a reply is being written or a workflow stage is running ("Wait for replies to
  finish, then try again"), so the file is consistent.
- **Restore** has two steps.
  1. *Check.* The file is read and nothing is written. Lumen refuses a file without `lumen-backup.json`, with a
     `format` newer than it understands ("This backup was made by a newer version of Lumen"), with entries outside
     the known folders or names that try to leave the folder, with anything that is not valid JSON, or larger than
     200 MB. It then shows: when the backup was made, and how many chats, agents, guided tasks, prompts, workflows,
     runs and schedules it holds, split into "new here" and "already here".
  2. *Apply.* First Lumen saves an automatic backup of the current state to `data/backups/` (the last three are
     kept). Then:
     - **Add to what's here:** an item whose id is not here is added. An item whose id is here is kept as it is,
       unless the backup's copy is newer (`updatedAt`), in which case the backup's copy wins. Settings are not
       changed. Schedules are added **paused**.
     - **Replace what's here:** agents, guided tasks, prompts, workflows, schedules, chats, runs and settings become
       the backup's. The access key and connection sign-ins on this computer are left alone. Schedules come back
       paused.
- **After a restore** the page reloads and a toast says what was added or replaced. Project folders in the backup
  are paths; where one does not exist on this computer, Lumen already says so on the chat (`missingFolders`).
- **Restore defaults** makes the same automatic backup first. Its dialog gains one line: "A backup is saved first.
  You can bring it back with Restore from a backup."
- The Azure DevOps record is never overwritten: on restore the backup's copy is saved beside the current one as
  `ado-audit (from backup YYYY-MM-DD).jsonl`.

## Outputs
- A `.zip` in the user's Downloads folder.
- `data/backups/before-restore-<time>.zip` and `data/backups/before-reset-<time>.zip` (three of each kept).
- Routes in a new `lib/server/routes/backup.js`, added to `ROUTES` in `server.js`:
  - `GET /api/backup` returns the zip with a `Content-Disposition: attachment` header.
  - `POST /api/backup/check` (the zip as the body, up to 200 MB) returns the summary and a one-time id.
  - `POST /api/backup/restore { id, mode: 'add' | 'replace' }` applies the checked file.

## Acceptance criteria
- A backup made on one data folder and restored with **Replace** into an empty one gives the same agents, guided
  tasks, prompts, workflows, schedules, chats, runs and settings (compared file by file, leaving out the excluded
  ones).
- The zip contains no file from `secrets/`, `ado-pending/`, `foundry-pending/`, `lumen-pending/` or
  `workiq-connection/`.
- **Add to what's here** with a backup holding one chat that is not here and one that is: the first is added, the
  second is unchanged, and no chat here is removed.
- A zip with an entry named `../evil.json` is refused and nothing is written.
- A zip with `format: 99` is refused with the "newer version" message.
- Restored schedules are paused.
- While a reply is running, **Back up now** and **Restore** answer with the "wait" message.
- After **Restore defaults**, `data/backups/` holds a `before-reset-…zip` that restores the agents the user had made.
- Both downloads and uploads pass `allowedRequest()`; a request from another site is refused.

## Build notes
1. New `lib/backup.js`: `build()` returns a zip buffer; `inspect(buffer)` returns the summary or throws a plain
   message; `apply(buffer, mode)`. Keep every path check in one function and unit-test it.
2. Use the store for writes where it has a function (`store.assistants.upsert`, `store.conversations.save` with
   `touch: false`), so file locking and atomic writes are the store's. **Replace** clears a list before writing it.
3. The scheduler re-reads `store.schedules.all()` on every tick (`lib/scheduler.js`), so restored schedules need no
   restart; they only need `enabled: false`.
4. `GET /api/backup` is a same-origin download, so the existing request checks pass; cover it in
   `test/request-guard.test.js`.
5. UI in `openSettings` (`public/js/settings.js`). Upload with `fetch` and the file as the body
   (`Content-Type: application/zip`); the route calls `readBody(req, 200 * 1024 * 1024)`.
6. Tests: new `test/backup.test.js` (round trip, exclusions, path refusal, add rules, format check). Add an intent
   file for this when it ships. **Restore defaults** is described in [14](../14-use-and-pin-agents.md),
   [15](../15-build-an-agent.md) and [17](../17-save-and-build-prompts.md): add the automatic backup there.

## Open questions
- **Download or save to a folder?** Recommended: the browser's download, which every user already understands and
  which needs no folder picker. The alternative writes the zip into a folder the user picks.
- **Scheduled automatic backups?** Not in this version. The automatic copies before a restore and before Restore
  defaults cover the risky moments.
- **Password on the zip?** Not proposed. `jszip` cannot encrypt; the dialog should say the file holds the text of
  the user's chats and should be stored where their other work files are.

## Touches
`lib/backup.js` (new), `lib/server/routes/backup.js` (new), `server.js` (`ROUTES`), `lib/server/routes/core.js`
(`/api/reset` makes a backup first), `public/js/settings.js`, `public/app.css`, `test/backup.test.js` (new),
`test/request-guard.test.js`, `intents/14`, `intents/15`, `intents/17`.
