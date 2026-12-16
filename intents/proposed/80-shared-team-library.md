# 80 — A shared team library (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing; [79](../79-backup-and-restore.md) helps (it
adds the checks for files Lumen did not write). Ground rules and how to verify: [README](README.md).

## Intent
As a team that has worked out good agents, guided tasks and prompts, we want to keep them in one shared folder that
everyone's Lumen reads, so that a good prompt written by one person is there for the whole team.

## Today
- Agents, guided tasks, quick prompts and workflows are private to one install (`data/` through `lib/store.js`).
- What can leave an install today: one agent exported into a project folder for VS Code
  (`POST /api/assistants/:id/export`), the engineering packs, and agents or prompts exported for Microsoft 365
  Copilot (`lib/copilot-export.js`). Nothing reads items in from outside.
- Lumen has no accounts and no server of its own beyond the local page; the ground rules forbid a new port.
- A saved item is cleaned on its way in (`cleanItem` in `lib/server/routes/library.js`).
- Network and synced folders can be slow or hang. Lumen already guards project-folder checks for this (see
  `/api/folder/check` in `lib/server/routes/files.js` and `lib/server/folders.js`).

## Where
- **Settings › Team library**: one folder path.
- A **Shared** badge on cards in **Agents**, **Tasks** and **Prompts**, and a **Shared** tab or filter on each.
- **Share with my team** in the **⋯** menu of an agent, guided task or prompt the user made.

## Inputs & controls
| Control | Effect |
|---|---|
| **Team library folder** (Browse, Clear) | The folder Lumen reads shared items from. Typically a OneDrive or SharePoint folder that syncs to this computer. |
| **Refresh** beside it | Reads the folder again now. |
| **Share with my team** on one of my items | After a confirmation that names the folder, writes that item into it. |
| **Make my own copy** on a shared item | Copies it into this install, where it can be edited. |

## Behaviour (proposed)
- **A folder is the whole mechanism.** No server, no sign-in, no port. Whoever can read the folder can use the
  library; whoever can write to it can add to it. The team manages that with the folder's own sharing.
- **Layout:** `agents/<name>.json`, `tasks/<name>.json`, `prompts/<name>.json`, one item per file, so two people
  adding items never edit the same file. Each file is the item as Lumen stores it, plus `sharedBy` (the name from
  Settings) and `sharedAt`.
- **Reading.** Lumen reads the folder in the background when it starts and every few minutes, and keeps the last good
  result in memory. The lists (`GET /api/assistants`, `/api/recipes`, `/api/prompts`) add the shared items, each
  marked `shared: true` and given an id that starts `team-` so it cannot collide with a built-in or one of the
  user's own. Start-up never waits for the folder.
- **Shared items are read-only here.** They can be used, pinned and copied. **Edit** and **Delete** are not offered;
  **Make my own copy** is.
- **Safety, because the file was written by someone else:**
  - Each file goes through the same cleaning as a saved item. A file that is not valid, is over 256 KB, or would
    make more than 300 items of its kind is skipped. Settings shows "3 files in the team library couldn't be read"
    with their names.
  - A shared agent never raises what the AI may do: a chat started with it uses the user's own default access, not
    the access written in the file. The user can still raise it for that chat, as with any chat.
  - A shared agent's skills are limited to the skills this install has.
  - Nothing in the folder is ever run as a program.
- **When the folder can't be reached** (offline, not synced yet), the last good list is used and Settings says "The
  team library can't be reached right now. Showing what was read on <date>." A chat that uses a shared agent that is
  no longer there behaves as it does today when its agent has been deleted.
- **Sharing an item** writes one file. If a file for that item is already there, Lumen says who shared it and when,
  and asks before replacing it. Removing a shared item is done in the folder itself (File Explorer).
- **Workflows are not shared in this version** (see Open questions).

## Outputs
- `settings.teamLibrary` (a folder path; absent on older installs, which means no team library).
- Files in the team folder, written only by **Share with my team**.
- Routes: `GET /api/team-library` (status: folder, counts, skipped files, when last read),
  `POST /api/team-library/refresh`, `POST /api/team-library/share { kind, id }`.

## Acceptance criteria
- With a folder holding one valid agent file, the **Agents** page shows that agent with a **Shared** badge, and a
  chat can be started with it.
- Its menu offers **Make my own copy** and does not offer **Edit** or **Delete**.
- A shared agent file with `"access": "edit"` starts a chat at the user's default access.
- A file that is not JSON is skipped, and Settings names it; the other items still load.
- With the folder path pointing somewhere that does not exist, Lumen starts normally and the lists show only local
  items.
- **Share with my team** on one of my prompts creates one file under `prompts/` that another install then lists.
- `GET /api/status` and the first paint take no longer with a team library set than without.
- A `settings.json` with no `teamLibrary` behaves as today.

## Build notes
1. New `lib/team-library.js`: `read(folder)` (async, with a time limit per read, never throws), `status()`,
   `share(kind, item)`. Reuse `cleanItem` (move it out of the route into a module both can use).
2. Start the background read from `server.js` after the server is listening; clear the timer on shutdown.
3. Merge in the `GET` branches of `lib/server/routes/library.js`. `PUT` and `DELETE` on a `team-` id answer 400 with
   "Shared items can't be changed here. Make your own copy first."
4. Wherever the server looks an agent up for a chat (`buildSystemPrompt` and `runTurn` in `lib/server/chat.js`),
   use one lookup that also knows shared agents, and apply the access rule there.
5. UI: the badge and menu changes in `public/js/agents.js`, `public/js/prompts.js`, `public/js/prompt-lab.js`; the
   Settings block in `public/js/settings.js`.
6. Tests: new `test/team-library.test.js` (valid, invalid, too large, too many, unreachable, access rule, id
   prefix), one browser test with a temporary folder. Add an intent file when it ships; update
   [14](../14-use-and-pin-agents.md).

## Open questions
- **Workflows.** Recommended: leave them out of the first version. A workflow names agents by id and is upgraded by
  `lib/pipeline-migrate.js`; sharing one needs rules for agents the reader doesn't have.
- **May anyone share, or only named people?** Lumen can't decide that; the folder's permissions do. The Settings
  text should say so.
- **Notify when the library changes?** Recommended: a quiet "2 new shared items" note on the Agents and Tasks pages,
  nothing more.

## Touches
`lib/team-library.js` (new), `lib/server/routes/library.js`, `lib/server/routes/core.js` (settings validation for
`teamLibrary`), `lib/server/chat.js`, `server.js`, `public/js/settings.js`, `public/js/agents.js`,
`public/js/prompts.js`, `public/js/prompt-lab.js`, `public/app.css`, `test/team-library.test.js` (new), a new
browser test, `intents/14`.
