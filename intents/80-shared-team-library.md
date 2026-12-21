# 80 — A shared team library

## Intent
As a team that has worked out good agents, guided tasks and prompts, we want to keep them in one shared folder that
everyone's Lumen reads, so that a good prompt written by one person is there for the whole team.

## Where
- **Settings › Team library** (below **Other folders Lumen can use**): the folder, **Browse**, **Clear**, **Refresh**,
  and what was read.
- A **Shared** badge on shared cards in **Agents** and **Guided tasks** (and on guided task cards on the home screen),
  and "Shared · Shared by <name> on <date>" on shared prompts in **Prompts** and the Prompt Lab.
- A **Shared** tab on the Agents page and on the Guided tasks page, and a **Shared with my team** section in Prompts.
- **Share with my team**: in the **⋯** menu of an agent I made, as a link in the dialog of a guided task I made, and as
  a 👥 button on a prompt I saved. Shown only when a team library is set.
- **Make my own copy**: on a shared agent's card and in its **⋯** menu, as the left button of a shared guided task's
  dialog (where **Edit** usually is), and as a copy button on a shared prompt.

## Inputs & controls
| Control | Effect |
|---|---|
| **Browse** (Team library) | Opens the folder picker; the chosen folder is saved at once (`settings.teamLibrary`) and read. |
| **Clear** | Removes the team library: shared items leave the lists at once. |
| **Refresh** | Reads the folder again now; toast "Team library read again." |
| **Share with my team** (an agent that uses skills of mine) | The confirmation also lists those skills as ticked boxes ("Share these skills of yours too"). Each ticked skill is shared first and named `team-<name>` in the agent's file; an unticked or not-shared one is left out of it. When a skill's name is already in the library, it is not shared and is left out; Lumen says who shared it and when and offers a **Replace** box (off) before sharing again. Source: `share` in lib/team-library.js, `shareWithTeam` in public/js/team-library.js. |
| **Share with my team** | A confirmation that names the folder ("Lumen saves a copy of this prompt in your team library folder, <folder>. Everyone who can open that folder will see it. To take it out later, delete its file there."), then writes one file. |
| **Replace** (when a file for the item is there already) | "Replace the shared copy?": "<name> already shared “<item>” in the team library on <date>. Replace it with yours?" **Cancel** writes nothing. |
| **Make my own copy** | Saves the shared item as one of mine (new id, no shared marks), where it can be edited; toast "Your own copy of “<name>” is saved. You can change it now." |

## Behaviour (as implemented)
- **A folder is the whole mechanism.** No server, no sign-in, no port. Whoever can read the folder can use the library;
  whoever can write to it can add to it. Settings says the folder's own sharing decides that, not Lumen.
- **Layout:** `agents/<name>.json`, `tasks/<name>.json` (guided tasks) and `prompts/<name>.json`, one item per file.
  Each file is the item as Lumen stores it plus `sharedBy` (the name in Settings, else the Windows user name) and
  `sharedAt` (ISO time). Workflows are not shared.
- **Reading** (`lib/team-library.js`, `read`). Lumen reads the folder in the background when it starts, every 5 minutes,
  when the folder is changed in Settings, after a share, and on **Refresh** (`POST /api/team-library/refresh`, one read
  at a time). The lists (`GET /api/assistants`, `/api/recipes`, `/api/prompts`) add the last good read's items after the
  user's own, each marked `shared: true` with the id `team-<file name>` (so a file can't take a built-in id or one of the
  user's). Start-up, `GET /api/status` and the lists never wait for the folder. Every look at it (finding the folder,
  listing a subfolder, reading a file) has a 5-second limit, and a whole read a 60-second limit. A look that runs out
  of time is remembered until it answers: while it is still out, no new look at that folder is started (a later read
  or share answers "can't be reached" at once), so a hanging share holds at most one of Node's background threads.
- **Shared items are read-only here.** They can be used, pinned and copied. **Edit**, **Customize**, **Delete**,
  **Duplicate**, the exports and **Repeat…** (schedules) are not offered. `PUT` and `DELETE` on a `team-` id, and saving
  any item with a `team-` id, answer 400 "Shared items can't be changed here. Make your own copy first." A shared guided
  task can't be scheduled (the schedule route finds only the user's own tasks).
- **Safety, because the files were written by someone else:**
  - Only `.json` files whose names are letters, numbers and dashes (at most 75, not a Windows device name such as
    `CON`) are read. A file is read only when it really is inside the folder: links and junctions are followed and a
    file that leads outside is skipped.
  - A file larger than 256 KB, one that is not JSON, one that is not an item of its kind (an agent needs a name, a guided
    task a name and a request, a prompt its text), and the files that would make more than 300 items of a kind are
    skipped. Other items still load.
  - Each file is cleaned down to the fields its kind uses (agent: name, emoji, colour, tagline, description, category,
    instructions, starters, skills, attach hint; guided task: name, emoji, category, description, agent, questions,
    request; prompt: title, text, topic, group, agent), then through the same `cleanItem` as a saved item
    (`lib/clean-item.js`). Anything else is dropped: **file access**, the Microsoft Foundry link, built-in marks and any
    tool or other setting. Questions keep only simple keys and known answer types. A category named like one of the
    pages' own tabs (All, Scheduled, Shared, Microsoft Foundry, My agents) is dropped.
  - A shared agent never raises what the AI may do: it has no `access`, so a chat started with it uses the user's
    default access (the user can still raise it for that chat). Shared guided tasks and prompts carry no access either.
  - A shared agent's skills are limited to the skills this install has.
  - A shared guided task or prompt made for an agent this install doesn't have uses the shared agent of that id when
    the library has one.
  - Nothing in the folder is ever run as a program.
- **Chats with a shared agent.** `runTurn` (and switching a chat's agent, `PATCH /api/conversations/:id`) look agents up
  with one function, `teamLibrary.agent`: the user's own and built-in agents first, then the shared ones. A chat whose
  shared agent is no longer there carries on with Lumen, as when its agent has been deleted.
- **Settings › Team library** shows "Shared with you: 1 agent, 2 guided tasks and 5 prompts. Read <time>.", "3 files in
  the team library couldn't be read:" with each file and why (for example "agents/broken.json isn't in the format Lumen
  saves", "is larger than 256 KB", "would make more than 300 shared agents"), or, when the folder can't be reached
  (offline, not synced yet, removed), "The team library can't be reached right now. Showing what was read on <date>."
  The last good read stays in use; a folder never read since Lumen started lists nothing.
- **Choosing the folder** (`folderProblem`): it must exist and not be a whole drive. With links and junctions
  followed, it can't be, hold or sit inside Lumen's own data or app folder, or a folder an AI chat may write to (the
  default notebook, Settings' other folders, and every chat's project folder and other folders), so a chat with edit
  access can't plant shared items. A folder saved before is kept when Settings is saved while it can't be reached.
  `null` or `''` clears it.
- **Backups** ([79](79-backup-and-restore.md)): a backup whose agents, guided tasks or prompts have ids starting `team-`
  is refused as damaged (and Lumen's own backups leave such items out). A `teamLibrary` in a restored `settings.json`
  (Replace) gets the same checks unless it is the folder already set; one that fails them is left out. The library is
  read again after every restore.
- Saving an item (`POST`/`PUT`) never keeps `sharedBy`, `sharedAt` or `shared` sent by the page.
- **Sharing** (`POST /api/team-library/share`) writes only items the user made (not built-ins, not shared items) to
  `<folder>/<agents|tasks|prompts>/<id>.json`, through a temporary file renamed into place. It refuses a kind folder
  that leads outside the library, and anything other than a plain file where the item's file would go. If a file for
  the item is there already, it answers 409 with who shared it and when, and writes nothing unless asked to replace.
  Removing a shared item is done in the folder itself (File Explorer).
- **New shared items:** the Agents and Guided tasks pages show a quiet "2 new shared agents in your team library." note
  when the library brought items this browser hadn't seen (kept in `localStorage`, `lumen-team-seen-<kind>`), until the
  page is loaded again.
- A `settings.json` without `teamLibrary` behaves as before: no shared items, no Shared tabs.

## Outputs
- `settings.teamLibrary`: a folder path (absent on older installs, `''` after Clear: no team library).
- Files in the team folder, written only by **Share with my team**.
- Routes (in `lib/server/routes/library.js`, behind `allowedRequest()` like all of `/api/`):
  - `GET /api/team-library` → `{ folder, configured, reading, reachable, checkedAt, readAt, counts: { agents, tasks,
    prompts }, skipped: [{ file, why }] }`.
  - `POST /api/team-library/refresh` → the same, after reading the folder.
  - `POST /api/team-library/share { kind: 'assistants' | 'recipes' | 'prompts', id, replace? }` → `{ ok, file }`;
    409 `{ exists: { name, sharedBy, sharedAt } }`; 400 for a built-in, a shared item, another kind or no team library;
    503 when the folder can't be reached.

## Limits
- The last good read is kept in memory only: after a restart with the folder away, the lists have no shared items
  until it can be read.
- Shared items appear in the page's lists when they are next loaded (opening Lumen, Refresh, a change in Settings, a
  share); an open page does not pick up the background read by itself.
- On the computer that shared an item, the item shows twice: the user's own and the shared copy.
- Workflows are not shared (a workflow names agents by id and is upgraded by `lib/pipeline-migrate.js`).
- Lumen can't decide who may share; the folder's permissions do. Shared items can't be removed from Lumen.
- The folder checks run when the team library is chosen (or restored). A chat folder added later inside or around the
  team library is not refused.
- A shared item's instructions are another person's text: they go to the AI as that agent's instructions, with the
  same tools and access as any chat the user starts.

## Source
`lib/team-library.js` (`read`, `cleanShared`, `refresh`, `status`, `items`, `find`, `agent`, `share`, `folderProblem`,
`start`, `stop`), `lib/clean-item.js` (`cleanItem`, moved out of the library route), `lib/backup.js` (`DEVICE`,
`isObject`, reused; `validLibraryItem` and the restore's team library check), `lib/server/routes/library.js` (`/api/team-library/*`, shared items in the lists, read-only
answers), `lib/server/routes/core.js` (`teamLibrary` in `PUT /api/settings`), `lib/server/chat.js` (`runTurn`'s agent
lookup), `lib/server/routes/chat.js` (switching to a shared agent), `server.js` (background reads started after
listening, stopped on close), `public/js/team-library.js` (`teamFieldHTML`, `bindTeamLibrary`, `sharedBadge`,
`shareWithTeam`, `makeOwnCopy`, `newSharedNote`, `reloadShared`), `public/js/settings.js`, `public/js/agents.js`,
`public/js/prompts.js`, `public/js/prompt-lab.js`, `public/js/home.js` (`recipeCard`), `public/js/composer.js` (`pickAgent`: a shared agent starts at the default access), `public/app.css`
(`.shared-tag`, `.shared-badge`, `.team-new`, `.team-status`, `.team-skipped`); tests `test/team-library.test.js`,
`test/backup.test.js` (intent 80 case), `e2e/team-library.spec.js`.
