# 06 — Choose what Lumen may do and the response mode

## Intent
As a user, I want to decide in plain words whether the AI may only chat, read my files, or also create and edit
them, and how hard it should think, so that I stay in control of my documents and get fast or careful answers as
needed.

## Where
- Message box: the access pill (💬 **Chat only** / 👀 **Can read files** / ✍️ **Can edit files**) opening
  **What can Lumen do?**, and the gauge pill opening **Response mode**.
- **Settings › Default file access**.
- An agent's own default access (Agents › Customize, [15](15-build-an-agent.md)).

## Inputs & controls
| Control | Effect |
|---|---|
| 💬 **Just chat** | "Answers questions and can search the web. Won't look at your files." (without the web sentence when the web is off, [87](87-no-web-switch.md)) |
| 👀 **Read my files** | "Can open and read documents in your project folder and any other folders you add." |
| ✍️ **Create & edit files** | "Can write new documents and update files in your project folder and any other folders you add." |
| **Response mode** (Claude) | **Auto** (`default`), **Quick response** (Haiku), **Balanced** (Sonnet), **Think deeper** (Opus). |
| **Response mode** (GitHub Copilot) | **Default** (the plan's choice), **Auto** (Copilot picks per request). |
| **Settings › Default file access** | The access new chats start with. |

## Behaviour (as implemented)
- **Which access a chat gets**: in a chat, the chat's saved `access`; on the home screen, the access picked in the
  pill, else the selected agent's `access`, else the default setting (`read` out of the box). Picking an agent on the
  home screen takes over its access. Changing the pill in a chat saves it on the chat (`PATCH`) and toasts e.g.
  **Create & edit files — Lumen can now save files**.
- **Server rules** (`cleanAccess`): only `chat`, `read` and `edit` are accepted anywhere (settings, chats, agents,
  prompts); anything else falls back. The engines' `full` level (shell commands) is not reachable from the UI or API.
- **Files raise "Just chat" to read**: when a turn has attachments or pinned files, a `chat` chat runs that turn as
  `read`.
- **Claude** (`ACCESS_TOOLS`): `chat` = `WebSearch`, `WebFetch`; `read` adds `Read`, `Glob`, `Grep`; `edit` adds
  `Write`, `Edit`, `NotebookEdit`, `TodoWrite` and `--permission-mode acceptEdits`. The list is passed as `--tools`,
  so nothing else (no `Bash`) exists for the engine. `--allowedTools` (`buildArgs` / `allowRules`) never names a file
  tool bare (that would allow every path on the computer): `read` allows `Read(//<chat folder>/**)` and
  `Read(//<Lumen's skills folder>/**)` (Read rules also cover Glob and Grep), `edit` adds `Edit(//<chat folder>/**)`
  (covering Write and NotebookEdit). Paths use Claude Code's rule form (`C:\Users\sam` → `//c/Users/sam`); any
  character other than letters, digits and `/ . _ ~ -` becomes `?`, so spaces, commas and brackets in folder names
  can't split or end a rule. A file tool outside those folders isn't allowed, which in `-p` mode means it is refused.
- **Other folders** ([02](02-choose-notebook-folder.md)) get the same rules as the project folder: Claude gets
  `--add-dir <folder>` for each plus `Read(//<folder>/**)` (and `Edit(//<folder>/**)` in **Create & edit files**);
  Copilot gets `--add-dir <folder>` for each; Lumen's document tools accept files in them (`OFFICE_MCP_FOLDERS`) and
  stay read-only in **Read my files**. The AI is told the folders by full path and that new files go in the project
  folder unless the user names another. **Just chat** gets none of this: no folder reaches the engine.
- **GitHub Copilot** (`ACCESS_FLAGS`): `chat` = `--available-tools=web_fetch` and denies `shell` and `write`; `read`
  allows tools but denies `shell` and `write`; `edit` denies `shell`. With the web off, the web tools are left out of
  both engines' tool lists (Copilot also denies every address) ([87](87-no-web-switch.md)).
- **Lumen's document tools** follow the same level (`skills.toolConfig`): none in `chat`; read tools only in `read`
  (the Office server runs with `OFFICE_MCP_READONLY=1`); write tools only in `edit`. Every skill's write tool and
  every Azure DevOps proposal needs **Create & edit files**. The AI is told the level (`promptFor`): in `chat` to ask
  the user to switch to **Read my files**, in `read` to explain that changes need **Create & edit files**.
- **Snapshots and Undo**: in `edit`, every Lumen write tool copies a file it is about to replace under
  `.lumen/snapshots/<reply id>/`, and at the start of each turn Lumen copies the files the chat points at (attached,
  pinned, saved by earlier replies). The reply records what it changed and created, so **See changes** can compare it
  and **Undo these changes** can put it back ([13](13-see-file-changes.md), [85](85-undo-file-changes.md)).
- **Response mode** is one global setting (`settings.model`), not per chat. The pill shows only when the engine has
  more than one mode. The server passes only a mode the current engine lists (otherwise `default`); Claude `default`
  and Copilot `default` add no `--model` flag. Switching engine in Settings resets the mode to `default`.
- Prompts carry their own access ([16](16-run-a-prompt.md)); scheduled prompts never get more than their prompt's
  level and need explicit permission to save files ([18](18-schedule-prompts.md)).

## Outputs
- The chat's `access` (in `data/conversations/<id>.json`), `settings.access`, `settings.model`.
- The pill label in the message box; the mode label in each Claude reply's footer.

## Acceptance criteria
- A `chat` chat with a pinned or attached file runs that turn as `read` (`test/lifecycle-context.test.js` › pinned
  context persists, activates skills and ignores removed and outside files).
- Read-only chats get read tools only and no proposals (`test/ado-integration.test.js` › tool server: read-only chats
  get read tools only; scheduled runs get no proposals, › discard writes nothing; a changed connection blocks apply;
  read-only chats get no proposals).
- Each skill's writing tools need edit access (e.g. `test/huddle-raid.test.js` › RAID tools are exposed; proposing
  needs edit access; `test/tests.test.js` › quality tools are exposed; writing needs edit access;
  `test/data.test.js` › data tools are exposed; write tools need edit access).
- Scheduled runs never elevate access (`test/schedules-api.test.js` › schedule API enforces permissions and runs paused
  checks without elevating access).
- `PATCH /api/conversations/:id` or `PUT /api/settings` with `access: 'full'` stores a permitted level instead.
- Claude's file tools are allowed only inside the chat's folder (and the skills folder for reading), never bare, also
  for folder names with spaces, commas, brackets and non-English letters (`test/claude-args.test.js`;
  `test/provider-process.test.js` › Claude: file tools are allowed only inside the chat's folder on the real command
  line).
- Other folders get the project folder's rules for the access level and none in **Just chat**
  (`test/claude-args.test.js` › other folders become working folders…; `test/provider-process.test.js` › Claude and
  Copilot: other folders are passed as working folders, except in "Just chat"; `test/extra-folders-tools.test.js` › a
  read-only chat cannot change files in other folders either).

## Limits
- Web search and web fetch are on in every level, including **Just chat**, unless the web is turned off for Lumen or a chat ([87](87-no-web-switch.md)).
- The response mode is shared by all chats; Copilot's modes are only Default and Auto.
- Edits are accepted automatically in **Create & edit files** (`acceptEdits`); there is no per-file confirmation. They
  can be taken back afterwards with **Undo these changes** under the reply ([85](85-undo-file-changes.md)), except a
  file the engine's own tools changed that the chat did not point at before the turn (no earlier version is kept).

## Source
`public/js/state.js`, `public/js/composer.js`, `public/js/settings.js` (`ACCESS`, `composerHTML`, `bindComposer` access and mode menus, `openSettings`); `lib/server/workspace.js`, `lib/server/chat.js`, `lib/server/routes/core.js`, `lib/server/routes/chat.js`
(`ACCESS_LEVELS`, `cleanAccess`, `runTurn`, `PUT /api/settings`, `PATCH /api/conversations/:id`), `lib/clean-item.js` (`cleanItem`);
`providers/claude-cli.js` (`ACCESS_TOOLS`, `buildArgs`, `allowRules`, `rulePath`, `models`); `providers/copilot-cli.js` (`ACCESS_FLAGS`, `models`);
`lib/skills.js` (`toolConfig`, `promptFor`); `lib/scheduler.js`.
