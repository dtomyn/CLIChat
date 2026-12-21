# 79 — Back up and restore Lumen

## Intent
As someone who has built up agents, prompts, workflows and months of chats, I want to save all of it to one file and
bring it back, so that a new laptop, a reinstall or a mistake doesn't lose it.

## Where
**Settings › Advanced › Back up and restore**, above **Reset built-in content** (**Restore defaults**).

## Inputs & controls
| Control | Effect |
|---|---|
| **Back up now** | Saves `Lumen backup YYYY-MM-DD.zip` through the browser's normal download. Toast: "Backup saved as "<name>" with your other downloads." |
| **Restore from a backup…** | Opens a file chooser for a `.zip`, checks it (nothing is written) and shows what it holds. |
| **Add to what's here** (restore dialog) | Adds the backup's items; nothing here is removed. |
| **Replace what's here** (restore dialog) | Asks once more ("Replace what's here?"), then makes Lumen match the backup. Cancel goes back to the summary. |
| **Show automatic backups** | Opens `data/backups/` in File Explorer. |
| **Restore defaults** (existing) | Now saves an automatic backup first; its dialog says "A backup is saved first. You can bring it back with Restore from a backup." |

## Behaviour (as implemented)
- **What a backup holds** (the data folder's own files, same layout): `agents/*.json`; `recipes.json`, `prompts.json`,
  `pipelines.json`, `schedules.json`; `onboarding.json` (New here? progress: Done ticks and quiz scores per folder,
  [100](100-onboarding-tutor.md)) and `onboarding-paths.json` (the reading paths); every `*.removed.json` (deleted
  built-ins, and `onboarding-paths.removed.json` for removed shipped reading paths); `conversations/*.json`;
  `trash/conversations/*.json` (deleted chats, [78](78-chat-trash.md)); `runs/*.json` and their records
  `runs/*.audit.jsonl`; `settings.json`; `builtins.json` (the built-in fingerprints of [81](81-update-built-ins.md));
  `ado-audit.jsonl` and earlier `ado-audit (from backup …).jsonl` copies; your own skills, file by file under
  `skills/my-*/` with their `.origin.json` ([101](101-add-your-own-skills.md): Replace makes them match the backup, Add
  adds the ones whose id isn't here; whether a skill may run programs is never backed up, so a restored skill must be allowed again, and a backup holding `skill-trust.json` is refused). Plus `lumen-backup.json`:
  `{ format: 1, version, createdAt, counts: { chats, deletedChats, agents, guidedTasks, prompts, workflows, runs, schedules, skills } }`.
  A file here that can't be read or isn't valid JSON (or a list item without an id) is left out and named in the
  manifest's `skipped`, so a backup never holds a file its own restore would refuse. Such files are never deleted by a
  restore (see Apply).
- **What it leaves out, and the Settings block and restore dialog say so:** the Azure DevOps access key (`secrets/`,
  protected for this Windows user on this computer; the user enters it again after a restore), changes waiting for
  approval (`ado-pending/`, `foundry-pending/`, `lumen-pending/`), project files, the Microsoft 365 connection check's
  folder (`workiq-connection/`) and the automatic backups (`backups/`). Settings hold connection details but no
  passwords. The text also says the file holds the text of the user's chats and should be kept with their other work
  files (it has no password).
- **Back up now, the check and the restore are refused while a reply is running, a schedule is starting or another
  backup or restore is under way** (409, "Wait for replies to finish, then try again."), so the file is consistent.
  A backup reads every file in one go, before anything else can run.
- **Check** (step 1, `inspect`). Nothing is written. Refused, with a plain message: a body that is not
  `application/zip` (415), more than 200 MB (413), not a zip or without `lumen-backup.json` ("This file isn't a Lumen
  backup."), `format` newer than 1 ("This backup was made by a newer version of Lumen. Update Lumen, then try again."),
  any entry whose name tries to leave the folder (`..`, a leading `/`, a drive, a backslash, control characters), any
  entry outside the known names and folders (for example `secrets/…`), a Windows device name as an id (`CON`, `PRN`,
  `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`: "a file name Windows keeps for itself"), two names that differ only in
  capital letters, any file that is not valid JSON or JSON lines or not the right shape (a list file must be a list of
  items with ids; a chat, agent or run file must hold an item whose id matches its file name; a chat needs
  `messages`, a run `stages`), more than 200,000 entries, one file that unpacks to more than 100 MB ("<name> in this
  backup is larger than 100 MB"), or files that unpack to more than 500 MB in all. Sizes are counted as the files
  unpack, never taken from the zip, so a file that understates its size is stopped at the limit. Every name check is
  in one function, `entryKind` (the capital-letters check is in `parse`). The dialog then shows when the backup was
  made and, for chats, agents, guided tasks, prompts, workflows, workflow runs and schedules, the total, how many are
  new here and how many already here (a chat in Deleted chats here counts as already here), or "Not in this backup"
  for a kind it doesn't hold at all, plus how many deleted chats it holds. The checked file is kept in memory for 10
  minutes under a one-time id (only the latest check is kept; it is let go once restored or refused).
- **Apply** (step 2). The file is checked again, then an automatic backup of what is here is saved to
  `data/backups/before-restore-<time>.zip` (the newest three are kept). If that copy can't be saved nothing is
  restored. Then, all in one step that nothing else can interrupt:
  - **Add to what's here:** an item whose id is not here is added. One whose id is here is kept, unless the backup's
    copy has a later `updatedAt`, in which case the backup's copy wins. A chat that is in Deleted chats here stays
    there. Deleted chats from the backup are added to Deleted chats when the chat is nowhere here. New here? progress
    records and reading paths are added the same way, and the toast may list them ("1 New here? progress record",
    "2 reading paths"). A run's record keeps every line here and gains the backup's lines it lacks. Settings and the deleted-built-in lists are not
    changed. A built-in agent, guided task or prompt taken from the backup takes the backup's fingerprint with it.
  - **Replace what's here:** agents, guided tasks, prompts, workflows, schedules, New here? progress, reading paths, the
    deleted-built-in lists, chats, deleted chats, runs and their records, settings and the built-in fingerprints become the backup's; items not in it
    are removed. **A kind the backup doesn't hold at all is left as it is:** a list or settings file it doesn't have,
    and the agents, chats, deleted chats or runs when it has none of them and its manifest doesn't record them (Lumen's
    own backups record every kind, empty ones as 0, so restoring one with no chats does clear the chats). So a
    hand-made backup with only `settings.json` changes only the settings. The access key, waiting changes and sign-ins
    on this computer are left alone.
  - **Files the automatic copy doesn't hold** (unreadable or invalid files, older duplicates in the trash) are never
    deleted or overwritten: when Replace would remove one, or either mode would write over one, it is moved to
    `data/backups/set-aside-<time>/` (same layout), and the toast says so ("Files Lumen couldn't read were moved
    to <folder>.").
  - Either way, restored schedules are **paused** (`enabled: false`; the scheduler re-reads them every minute, so no
    restart is needed), and items are written as they are in the backup (their `updatedAt` is kept).
  - **If the restore fails partway**, it is undone exactly: every file the automatic copy holds is written back as it
    was (schedules as they were), every other file the restore wrote is removed (so a list or settings file that
    wasn't there before is gone again), and every file it set aside goes back to its place. The message says "Lumen
    couldn't finish the restore, so it put everything back as it was." If even that fails, the message names the
    copy's file (and the set-aside folder) so the user can restore it.
  - Afterwards built-ins that a newer Lumen improved are brought up to date as at start-up (intent 81's `sync`).
  - Team library ([80](80-shared-team-library.md)): agents, guided tasks and prompts with ids starting `team-` are
    refused as damaged; a restored `settings.teamLibrary` (Replace) gets the Settings folder checks unless it is the
    folder already set, and is left out when it fails them; the team library is read again afterwards.
- **The Azure DevOps record is never overwritten:** the backup's `ado-audit.jsonl` is saved beside the current one as
  `ado-audit (from backup YYYY-MM-DD).jsonl` (the backup's date; " 2", " 3"… when a different copy has that name;
  nothing is written when the same text is already there).
- **After a restore** the page reloads and a toast (10 seconds) says what happened, for example "Added from the
  backup: 2 chats and 1 agent. 1 newer copy took the place of what was here. Restored schedules are paused. A copy of
  what was here before is saved as <path>." or "Lumen now matches the backup from 1 Dec 2026. …". Project folders in
  the backup are paths; where one does not exist on this computer, the chat already says so (`missingFolders`).
- **Restore defaults** saves `data/backups/before-reset-<time>.zip` first (newest three kept); if that fails nothing
  is reset. After the reload a toast says "Defaults restored. A backup of what was here is saved as <path>."
- The toast after a reload is kept in `sessionStorage` (`lumen-after-reload`) and shown once.

## Outputs
- A `.zip` in the user's Downloads folder.
- `data/backups/before-restore-<time>.zip` and `data/backups/before-reset-<time>.zip`, `<time>` as
  `YYYY-MM-DD-HHMMSS` (three of each kept).
- `data/ado-audit (from backup YYYY-MM-DD).jsonl` after restoring a backup that has an Azure DevOps record.
- `data/backups/set-aside-<time>/` when a restore had to move files it couldn't read out of the way.
- Routes in `lib/server/routes/backup.js` (behind `allowedRequest()` like all of `/api/`):
  - `GET /api/backup` → the zip, `Content-Disposition: attachment; filename="Lumen backup YYYY-MM-DD.zip"`.
  - `POST /api/backup/check` (the zip as the body, `Content-Type: application/zip`, up to 200 MB) →
    `{ id, format, version, createdAt, items: { <kind>: { total, new, existing, included } }, deletedChats }`.
  - `POST /api/backup/restore { id, mode: 'add' | 'replace' }` → `{ mode, added, updated, kept, records, createdAt,
    saved, setAside?, message }`; 400 for another mode or an unknown or used id ("Choose the backup file again.").
  - `POST /api/backup/folder` opens the automatic backups folder.
  - `POST /api/reset` now answers `{ ok, backup: <path> }`.

## Limits
- No scheduled automatic backups; the copies before a restore and before Restore defaults cover the risky moments.
- No password on the zip (`jszip` cannot encrypt).
- A whole backup is read into memory (up to 200 MB packed, 500 MB unpacked, 100 MB per file).
- Set-aside folders (`data/backups/set-aside-<time>/`) are not removed by Lumen; the person deletes them when done.
- Replace removes chats that are not in the backup outright (not to Deleted chats); the automatic copy is the way back.
- Add never removes anything, so a built-in the backup had deleted stays here.
- A backup whose manifest records 0 agents replaces the agents with none (built-ins return at the next start unless
  the backup's deleted list names them).

## Source
`lib/backup.js` (`entryKind`, `collect`, `build`, `parse`, `inspect`, `apply`, `autoBackup`, `describe`),
`lib/server/routes/backup.js`, `server.js` (`ROUTES`), `lib/server/routes/core.js` (`/api/reset` backs up first),
`lib/store.js` (`writeText`, `safeId`, `replace`/`setRemoved` on list collections, `settings.replace`, `conversations.ids`,
`trashedIds`, `putTrashed`, `runs.put`, `runs.remove`), `lib/scheduler.js` (`busy`), `public/js/backup.js`
(`backupFieldHTML`, `bindBackup`, `noteAfterReload`, `showReloadNote`), `public/js/settings.js`, `public/js/main.js`,
`public/app.css` (`.backup-actions`, `.backup-summary`); tests `test/backup.test.js`, `test/request-guard.test.js`,
`e2e/backup-restore.spec.js`.
