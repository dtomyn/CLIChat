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
- **Share with my team** also appears in the skill editor of a skill I made (Agents › Your skills), and **From your team**
  lists the shared skills there ([101](101-add-your-own-skills.md)). Shared skills are marked **Team** in the agent
  builder's Capabilities list.
- **Make my own copy**: on a shared agent's card and in its **⋯** menu, as the left button of a shared guided task's
  dialog (where **Edit** usually is), and as a copy button on a shared prompt.

## Inputs & controls
| Control | Effect |
|---|---|
| **Browse** (Team library) | Opens the folder picker; the chosen folder is saved at once (`settings.teamLibrary`) and read. |
| **Clear** | Removes the team library: shared items leave the lists at once. |
| **Refresh** | Reads the folder again now; toast "Team library read again." |
| **Share with my team** (an agent that uses skills of mine) | The confirmation also lists those skills as ticked boxes ("Share these skills of yours too"). Each ticked skill is shared first and named `team-<name>` in the agent's file; an unticked or not-shared one is left out of it. When the library already holds exactly that skill's files (most often my own earlier share), it counts as shared and nothing is written. When a skill's name is already in the library with other files, it is not shared and is left out; Lumen says who shared it and when ("An earlier version you shared is in the library" when it was me), that a skill left out won't be used by the shared agent, and offers a **Replace** box (ticked when it was my own earlier share, off otherwise) before sharing again. Source: `share` in lib/team-library.js, `shareWithTeam` in public/js/team-library.js. |
| **Share with my team** (a skill of mine) | The same confirmation, naming the folder, then writes the skill's folder `skills/<name>/` (`<name>` is its id without `my-`). If that folder is there already with exactly these files, nothing is written and the toast says it is already in the library as it is here; with other files: "<who> shared it on <date>" and **Replace**; nothing is written unless chosen. A skill with links, a file name Lumen can't share, or over the upload limits is refused and says why. Source: `shareSkill` in lib/team-skills.js. |
| **Share with my team** | A confirmation that names the folder ("Lumen saves a copy of this prompt in your team library folder, <folder>. Everyone who can open that folder will see it. To take it out later, delete its file there."), then writes one file. |
| **Replace** (when a file for the item is there already) | "Replace the shared copy?": "<name> already shared “<item>” in the team library on <date>. Replace it with yours?" **Cancel** writes nothing. |
| **Make my own copy** | Saves the shared item as one of mine (new id, no shared marks), where it can be edited; toast "Your own copy of “<name>” is saved. You can change it now." |

## Behaviour (as implemented)
- **A folder is the whole mechanism.** No server, no sign-in, no port. Whoever can read the folder can use the library;
  whoever can write to it can add to it. Settings says the folder's own sharing decides that, not Lumen.
- **Layout:** `agents/<name>.json`, `tasks/<name>.json` (guided tasks) and `prompts/<name>.json`, one item per file.
  Each file is the item as Lumen stores it plus `sharedBy` (the name in Settings, else the Windows user name) and
  `sharedAt` (ISO time). Workflows are not shared. **Skills** are folders: `skills/<name>/SKILL.md` with optional
  `references/`, `templates/` and `scripts/`, and `.shared.json` (`{ sharedBy, sharedAt, files: { <file>: <sha256> } }`,
  written last by **Share with my team**; optional for a folder put there by hand). `<name>` is 1 to 60 lower-case
  letters, digits or dashes; the skill's id is `team-<name>`.
- **Reading** (`lib/team-library.js`, `read`). Lumen reads the folder in the background when it starts, every 5 minutes,
  when the folder is changed in Settings, after a share, and on **Refresh** (`POST /api/team-library/refresh`, one read
  at a time). The lists (`GET /api/assistants`, `/api/recipes`, `/api/prompts`) add the last good read's items after the
  user's own, each marked `shared: true` with the id `team-<file name>` (so a file can't take a built-in id or one of the
  user's). Start-up, `GET /api/status` and the lists never wait for the folder. Every look at it (finding the folder,
  listing a subfolder, reading a file) has a 5-second limit, and a whole read a 60-second limit. A look that runs out
  of time is remembered until it answers: while it is still out, no new look at that folder is started (a later read
  or share answers "can't be reached" at once), so a hanging share holds at most one of Node's background threads.
- **Team skills** (`lib/team-skills.js`, called from `read` before the agents, so a shared agent's `team-` skills are
  known). Chats never use the library's folder: each skill is checked like an upload (SKILL.md at most 64 KB, at most
  200 files and 20 MB, no links or junctions, nothing leading outside the library, no Windows device names, at most 100
  skills and 200 MB in all; names, links and over-limit folders are skipped and listed in Settings with the reason) and
  copied into `<data>/team-skills/team-<name>/` with `.origin.json` (`{ origin: 'team', sharedBy, sharedAt }`), which is
  what everything else loads (`loadTeam`).
  - **Settled folders only.** A folder is copied when it matches its `.shared.json` (every listed file present with its
    hash, nothing else but dot files), or when it was exactly the same (file list, sizes, SHA-256) on two reads in a
    row and has stayed so for at least 2 minutes since it was first seen that way (reads after a share, a Settings
    change or **Refresh** can be seconds apart; a `.state.json` from before this rule counts the folder as first seen
    at the next read; a copy already taken stays). Until then the earlier copy, if any, stays in use and Settings says
    "<name> is still being copied into the folder". A folder that doesn't match its `.shared.json` but then holds still is taken as it is and Settings notes
    "<name> was changed in the folder since it was shared." A copy is built beside the old one and swapped in; one that
    can't be finished leaves the old one.
  - **Removed after two reads.** A skill is removed from this computer only when two good reads in a row don't find it
    (or find it failing the checks or limits). A missing `skills/` folder counts as not read and removes nothing; an
    empty one counts as no skills, under the same two-reads rule. A timeout, a folder still being copied, or one that
    can't be opened keeps its copy. What the reads saw is kept in `<data>/team-skills/.state.json`, so it survives a
    restart.
  - **Time.** Each skill folder is looked at under its own time limit (5 seconds a look, 30 for copying one file, and
    60 seconds for all the skills in a read). While one skill's look is hung, the other skills in that read are skipped
    ("<name> took too long to read from the team library. Lumen tries again at the next read.") and keep their copies;
    the agents, tasks and prompts are still read. A large library fills in over a few reads.
  - **The copies belong to the library in Settings.** Choosing another folder, or none, removes them (and the file-type
    ticks); a read that fails keeps them, also after a restart. A copy that finishes after another folder was chosen is
    removed.
  - **File types.** A team skill's file types join chats only when this person confirmed exactly that list
    (`<data>/team-skills/.file-types.json`, see [101](101-add-your-own-skills.md)); a type the team adds later needs
    confirming again, and the tick is dropped when the skill leaves the library and when the library changes.
  - **Read-only, never backed up.** Team skills can't be edited, deleted, given or lose files, downloaded as a zip or
    backed up (a backup holds only skills of yours). Their programs are allowed
    on each computer on its own, by the fingerprint of the local copy: a program changed in the library needs allowing
    again.
- **Sharing a skill** (`POST /api/team-library/share` with `kind: 'skills'`) writes the skill's files (never
  `.origin.json` or other dot files) and then `.shared.json` into `.sharing-<id>/` under `skills/`, and renames it into
  place, so a read never sees half of it. With **Replace** the old folder is renamed aside, the new one renamed in and
  the old one removed; if the new one can't be put in, the old one is put back (or the answer says where it is). It
  refuses a `skills/` folder or target that leads outside the library, and a target that isn't a folder. When the
  folder already holds exactly these files (compared file by file, not only by its `.shared.json`), nothing is written
  and the answer is `{ ok, unchanged: true }`; otherwise, without **Replace**, the answer is 409 with
  `exists: { name, sharedBy, sharedAt, mine }` (`mine`: shared under this person's name). After a share the library is
  read again before the answer (within that read's own time limits), so the page lists the team copy at once.
- **Sharing an agent that uses skills of yours.** The request also names which of those skills to share
  (`skills: [<my- id>…]`). The agent's own file is checked first (an agent already there and not replaced shares none of
  its skills); then each chosen skill is shared and the agent's file names it `team-<name>`. A skill the library
  already holds with exactly the same files counts as shared (so sharing an edited agent again keeps its skills). A
  skill whose name is already in the library with other files is not shared unless **Replace** is chosen for it
  (`{ id, replace }` in the request; the page ticks it when `exists.mine`), and is otherwise dropped from the shared
  agent: an agent is never linked by name to someone else's skill. The library is read once after the agent. A
  skill not chosen, or not shared, is dropped from the shared agent too. The answer lists each skill as shared, taken
  (with who and when) or failed, and the confirmation names the skills shared and left out.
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
  - A shared agent's skills are limited to the skills this install has, and never include a `my-` id (that would be
    the reader's own private skill of that name, not the sharer's).
  - A shared guided task or prompt made for an agent this install doesn't have uses the shared agent of that id when
    the library has one.
  - Nothing in the folder is ever run as a program.
- **Chats with a shared agent.** `runTurn` (and switching a chat's agent, `PATCH /api/conversations/:id`) look agents up
  with one function, `teamLibrary.agent`: the user's own and built-in agents first, then the shared ones. A chat whose
  shared agent is no longer there carries on with Lumen, as when its agent has been deleted.
- **Settings › Team library** shows "Shared with you: 1 agent, 2 guided tasks, 5 prompts and 3 skills. Read <time>.", the
  notes about skills ("is still being copied", "was changed in the folder", "took too long"), "3 files in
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
  - `POST /api/team-library/share { kind: 'assistants' | 'recipes' | 'prompts' | 'skills', id, replace?, skills? }` →
    `{ ok, file }` (for an agent also `skills: [{ id, shared, ... }]`); 409 `{ exists: { name, sharedBy, sharedAt } }`;
    400 for a built-in, a shared item, another kind or no team library; 503 when the folder can't be reached.
  - `GET /api/team-library` also has `counts.skills` and `notes: [{ name, note }]`.
- Copies of team skills in `<data>/team-skills/` (`team-<name>/`, `.state.json`, `.file-types.json`).

## Limits
- Team skills differ: their copies are on disk, so after a restart with the folder away chats still use the last good
  copies.
- The last good read of agents, tasks and prompts is kept in memory only: after a restart with the folder away, the lists have no shared items
  until it can be read.
- Shared items appear in the page's lists when they are next loaded (opening Lumen, Refresh, a change in Settings, a
  share); an open page does not pick up the background read by itself.
- On the computer that shared an item, the item shows twice: the user's own and the shared copy.
- A skill's `.shared.json` and the two-reads rule guard against a half-synced folder; they can't tell a finished folder
  from one a person stopped editing halfway, which is then used once it holds still.
- Workflows are not shared (a workflow names agents by id and is upgraded by `lib/pipeline-migrate.js`).
- Lumen can't decide who may share; the folder's permissions do. Shared items can't be removed from Lumen.
- The folder checks run when the team library is chosen (or restored). A chat folder added later inside or around the
  team library is not refused.
- A shared item's instructions are another person's text: they go to the AI as that agent's instructions, with the
  same tools and access as any chat the user starts.

## Source
`lib/team-library.js` (`read`, `cleanShared`, `refresh`, `status`, `items`, `find`, `agent`, `share`, `folderProblem`,
`start`, `stop`; `read` runs the skills' part with its own looks, `share` shares an agent's chosen skills), `lib/team-skills.js`
(`sync`, `shareSkill`, `clear`, `count`, `stateFolder`), `lib/user-skills.js` (`loadTeam`, `teamFileTypes`,
`setTeamFileTypes`, `forgetTeamFileTypes`), `lib/skills.js` (team skills in `all()`), `lib/server/routes/skills.js` (team
skills read-only), `lib/skill-trust.js`, `lib/skill-scripts.js`, `lib/server/script-decisions.js`, `lib/copilot-export.js`
and `tools/lumen-mcp.js`, `tools/office-mcp.js` (`team-` ids accepted), `lib/tool-labels.js`, `lib/clean-item.js` (`cleanItem`, moved out of the library route), `lib/backup.js` (`DEVICE`,
`isObject`, reused; `validLibraryItem` and the restore's team library check), `lib/server/routes/library.js` (`/api/team-library/*`, shared items in the lists, read-only
answers), `lib/server/routes/core.js` (`teamLibrary` in `PUT /api/settings`), `lib/server/chat.js` (`runTurn`'s agent
lookup), `lib/server/routes/chat.js` (switching to a shared agent), `server.js` (background reads started after
listening, stopped on close), `public/js/team-library.js` (`teamFieldHTML`, `bindTeamLibrary`, `sharedBadge`,
`shareWithTeam` (also for skills and an agent's skills), `makeOwnCopy`, `newSharedNote`, `reloadShared`), `public/js/skills.js` (From your team, the read-only
editor, Start from this skill, Share with my team), `public/js/settings.js`, `public/js/agents.js`,
`public/js/prompts.js`, `public/js/prompt-lab.js`, `public/js/home.js` (`recipeCard`), `public/js/composer.js` (`pickAgent`: a shared agent starts at the default access), `public/app.css`
(`.shared-tag`, `.shared-badge`, `.team-new`, `.team-status`, `.team-skipped`); tests `test/team-library.test.js`,
`test/backup.test.js` (intent 80 case), `e2e/team-library.spec.js`; team skills: `test/team-skills-sync.test.js` (copying, settled
folders, two-reads removal, limits, links, time limits, copies following Settings, sharing and Replace, a shared agent's skills),
`test/team-skills.test.js` (loading, prompts, programs allowed again, sharing an agent with skills, read-only routes, file-type
ticks), `e2e/team-skills.spec.js`.
