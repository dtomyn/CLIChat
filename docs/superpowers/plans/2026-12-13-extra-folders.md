# Other folders Lumen can use — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chat can use extra folders (its own, and every-chat ones from Settings) besides its project folder, with the chat's access level, in both engines, Lumen's Office tools, attachments, pins, file cards and file pickers.

**Architecture:** Two stored lists (`conversation.extraFolders`, `settings.extraFolders`) are cleaned by the server. For each turn the server computes the chat's folder list (`chatFolders`): the project folder first. It checks files against that list (`folderFile`), passes the extra folders to the engine (`--add-dir` plus Claude's scoped rules) and to the `office` tool server (`OFFICE_MCP_FOLDERS`). The browser lists files per folder and, for a file route, passes the chat folder that holds the file as `workspace`.

**Tech Stack:** Node 18+ CommonJS, `node:test`, Playwright (Edge), vanilla ES-module UI.

**Spec:** [docs/superpowers/specs/2026-12-13-extra-folders-design.md](../specs/2026-12-13-extra-folders-design.md)

## Global Constraints

- No new npm dependencies; no new listening ports; vanilla JS UI, one CSS file (`public/app.css`).
- UI text is plain language for business users: never "CLI", "session" or "token".
- Stored fields tolerate older JSON without them: a missing `extraFolders` means `[]`.
- At most 20 extra folders per list; a whole drive (`C:\`, `/`, `\\server\share`) is refused.
- Exact messages: "Choose a folder, not a whole drive." · "That folder doesn't exist." · "That's already this chat's project folder." · "Lumen can use at most 20 other folders."
- Toasts: "Lumen can now use <name> in this chat" / "Lumen can now use <name> in every chat".
- Tests that load the server or store set `LUMEN_DATA` to a temporary folder first (lib/store.js refuses otherwise).
- Nothing is committed: the owner commits. Where a task ends, run its tests instead.
- Update the matching `intents/*.md` when behaviour changes (02, 06, 08, 09, 13, 61).

## Review Focus

- An extra folder whose drive is disconnected: the turn still runs without it, the list shows it as "can't be found", and Remove still works (Task 1, Task 3, Task 6).
- The same folder written differently (`D:\Team\` and `d:\team`) is stored once on Windows (Task 1).
- A link or junction inside an extra folder pointing outside every folder is refused by the file check and the Office tools (Task 1, Task 5).
- Moving a chat's project folder to one of its extra folders removes it from the extra list instead of listing it twice (Task 2).
- A folder name with spaces or non-ASCII letters (`D:\Équipe Projets`) reaches Claude as a working folder and a rule that matches it (Task 4; real-engine probe in Task 7).

---

### Task 1: Folder rules (lib/server/workspace.js)

**Files:**
- Modify: `lib/server/workspace.js`
- Test: `test/extra-folders.test.js` (new)

**Interfaces:**
- Produces:
  - `isDriveRoot(p: string) -> boolean`: true for `C:\`, `C:`, `/`, `\\server\share` and `\\server\share\`.
  - `samePath(a: string, b: string) -> boolean`: `path.resolve` both, compare case-insensitively on win32, without trailing separators.
  - `folderProblem(p: unknown, workspace: string) -> string`: `''` when usable, else one of the exact messages (not a string, not absolute or not a folder → "That folder doesn't exist."; drive root → "Choose a folder, not a whole drive."; same as workspace → "That's already this chat's project folder.").
  - `cleanFolders(list: unknown, { previous = [], workspace }) -> { folders: string[], error: string }`: non-array → `{ folders: [], error: '' }`; each entry already in `previous` (by `samePath`) is kept even if it is missing now; a new entry with a `folderProblem` returns `{ folders: [], error: <that message> }`; duplicates (by `samePath`) and the workspace dropped; more than 20 → error "Lumen can use at most 20 other folders.". Stored paths are `path.resolve`d.
  - `chatFolders(conv: {workspace, extraFolders?}, settings: {extraFolders?}) -> string[]`: `[conv.workspace, ...conv.extraFolders, ...settings.extraFolders]`, deduped by `samePath`, keeping only folders that exist now (the project folder is always first, even if missing: the caller already reports a missing project folder).
  - `folderFile(file: unknown, folders: string[]) -> string | null`: relative paths resolve against `folders[0]`; returns the absolute path when `workspaceFile(abs, folder)` holds for some folder, else `null`.
  - `rootOf(file: string, folders: string[]) -> string | null`: the first folder (in list order) containing `file` as written.

- [ ] **Step 1: Write the failing tests** in `test/extra-folders.test.js` (temp folders made with `fs.mkdtempSync`; `LUMEN_DATA` set to a temp folder before any require):
  - `isDriveRoot recognises whole drives and shares`: `true` for `'C:\\'`, `'C:'`, `'/'`, `'\\\\srv\\share'`, `'\\\\srv\\share\\'`; `false` for `'C:\\Team'`, `'\\\\srv\\share\\Team'`.
  - `cleanFolders keeps one copy of the same folder written differently` (win32 only: `skip` elsewhere): `['D:\\X\\', 'd:\\x']` with both existing (use the temp folder and its upper-case form) → one entry.
  - `cleanFolders refuses a whole drive, a missing folder and the project folder, with the exact messages`.
  - `cleanFolders keeps a stored folder that can't be found, so other changes still save`: previous `[missing]`, list `[missing, existing]` → both kept, no error.
  - `cleanFolders refuses more than 20`.
  - `chatFolders puts the project folder first and skips folders that can't be found`.
  - `folderFile accepts files in any of the chat's folders and refuses the rest`: relative `a.md` → in project folder; absolute file in extra folder → accepted; file outside every folder → `null`; file reached through a junction (`fs.symlinkSync(target, link, 'junction')`) in the extra folder pointing outside → `null`.
  - `rootOf picks the first folder that holds the file`.
- [ ] **Step 2: Run** `node --test test/extra-folders.test.js`. Expected: FAIL (functions not exported).
- [ ] **Step 3: Implement** the six functions in `lib/server/workspace.js` and export them. `folderFile` reuses `workspaceFile` per folder; `isDriveRoot` uses `path.parse(path.resolve(p)).root === path.resolve(p)` plus a `^\\\\[^\\]+\\[^\\]+\\?$` test for shares.
- [ ] **Step 4: Run** `node --test test/extra-folders.test.js`. Expected: PASS.

### Task 2: Saving the lists (routes)

**Files:**
- Modify: `lib/server/routes/chat.js` (conversation `PATCH`), `lib/server/routes/core.js` (settings `PUT`)
- Test: `test/extra-folders.test.js`

**Interfaces:**
- Consumes: `cleanFolders`, `samePath` (Task 1).
- Produces: `GET /api/folder/files?workspace=<f>&strict=1` answers 404 `{ error: "That folder can't be found." }` when `<f>` is not a folder (instead of falling back to the default notebook). `PATCH /api/conversations/:id` accepts `extraFolders: string[]`; `PUT /api/settings` accepts `extraFolders: string[]`. Both answer 400 `{ error }` with `cleanFolders`' error. A `PATCH` that changes `workspace` drops that folder from the chat's `extraFolders`. Changing `extraFolders` does not clear `conv.sessions`.

- [ ] **Step 1: Write the failing tests** (start the server as `test/chat-runtime.test.js` does, `PORT=0`):
  - `a chat's other folders are saved, cleaned and returned`: `PATCH { extraFolders: [extra, extra + path.sep] }` → 200, `extraFolders` has one entry.
  - `a whole drive is refused with a plain message`: `PATCH { extraFolders: [path.parse(temp).root] }` → 400, error "Choose a folder, not a whole drive.".
  - `moving a chat's project folder to one of its other folders removes it from the list`.
  - `every-chat folders are saved in Settings`: `PUT /api/settings { extraFolders: [extra] }` → `GET /api/status` → `settings.extraFolders` equals `[extra]`.
  - `listing a folder that can't be found says so instead of listing another folder`: `GET /api/folder/files?workspace=<missing>&strict=1` → 404 with "That folder can't be found."; without `strict` the old fallback is unchanged.
  - `changing a chat's other folders keeps the engine's memory of the chat`: set `conv.sessions = { fake: 's1' }` via the store, `PATCH extraFolders` → `sessions` unchanged.
- [ ] **Step 2: Run** `node --test test/extra-folders.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**: in the conversation `PATCH`, before the field copy, when `'extraFolders' in p` call `cleanFolders(p.extraFolders, { previous: c.extraFolders || [], workspace: p.workspace || c.workspace })` and send 400 on error; when `workspace` changes, filter `c.extraFolders` with `!samePath(f, p.workspace)`; add `'extraFolders'` to the copied keys. In settings `PUT`, the same with `previous: cur.extraFolders || []`, `workspace: patch.workspace || cur.workspace`. In `lib/server/routes/files.js` (`rid === 'files'`), with `strict` present and `!isDir(workspace)`, answer 404.
- [ ] **Step 4: Run** `node --test test/extra-folders.test.js test/request-guard.test.js`. Expected: PASS.

### Task 3: A chat turn uses all its folders (lib/server/chat.js, lib/skills.js)

**Files:**
- Modify: `lib/server/chat.js`, `lib/skills.js`
- Test: `test/chat-runtime.test.js`

**Interfaces:**
- Consumes: `chatFolders`, `folderFile` (Task 1).
- Produces: the provider's `run(opts)` gets `opts.folders: string[]` (the extra folders only, existing ones, in order). `skills.toolConfig(skills, access, cwd, ctx)` reads `ctx.folders: string[]` and sets `servers.office.env.OFFICE_MCP_FOLDERS = ctx.folders.join(path.delimiter)` (empty string when none).

- [ ] **Step 1: Write the failing tests** in `test/chat-runtime.test.js` (extra folder `path.join(temp, 'team')` with `budget.xlsx` in it):
  - `a chat's other folders reach the engine, and missing ones are skipped`: chat with `extraFolders: [team, missing]` stored on the conversation and `settings.extraFolders: [shared]` → `calls.at(-1).folders` deep-equals `[team, shared]`.
  - `files in the chat's other folders can be attached and pinned; files elsewhere cannot`: attachments `[path.join(team, 'budget.xlsx'), outsideFile]` → the stored user message's attachments contain only the first.
  - `the instructions name the other folders and where new files go`: `calls.at(-1).systemPrompt` contains `team` and `"New files go in the project folder"`.
  - `a file the reply names in another of the chat's folders becomes a file card`: script emits `{ type: 'file', file: path.join(team, 'budget.xlsx') }` → stored message `files` includes it; a path outside every folder is still dropped.
  - `the Office tools get the other folders`: unit-test `toolConfig([officeSkill], 'edit', ws, { folders: [team] }).servers.office.env.OFFICE_MCP_FOLDERS === team`.
- [ ] **Step 2: Run** `node --test test/chat-runtime.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** in `runTurn`: `const folders = chatFolders(conv, settings)`; replace the `workspaceFile(p, conv.workspace)` filters for attachments and pins with `folderFile(p, folders)` (map to its result); `rel(p)` keeps paths in the project folder relative and gives others in full; `inFolder` accepts a file in any of `folders`; pass `folders: folders.slice(1)` to `provider.run` and `skillCtx.folders`; add one system-prompt line when there are extra folders: `You may also use these folders: "<a>", "<b>". New files go in the project folder unless the user names one of these folders.` (keep "Refer to the working directory as \"your project folder\"").
- [ ] **Step 4: Run** `node --test test/chat-runtime.test.js`. Expected: PASS.

### Task 4: Engines get the folders (providers)

**Files:**
- Modify: `providers/claude-cli.js`, `providers/copilot-cli.js`
- Test: `test/claude-args.test.js`, `test/provider-process.test.js`

**Interfaces:**
- Consumes: `opts.folders` (Task 3).
- Produces: `buildArgs({ ..., folders = [] })` and `allowRules(access, cwd, skillsDir, platform, folders = [])` in claude-cli; `folderArgs(folders: string[]) -> string[]` exported from copilot-cli (`['--add-dir', f, ...]`).

- [ ] **Step 1: Write the failing tests**:
  - `test/claude-args.test.js` › `other folders become working folders with the same file rules as the project folder`: `buildArgs({ access: 'edit', cwd: 'C:\\P', folders: ['D:\\Team'], platform: 'win32' })` includes `'--add-dir', 'D:\\Team'` and the `--allowedTools` value includes `Read(//d/Team/**)` and `Edit(//d/Team/**)`; with `access: 'read'` it has the `Read` rule and no `Edit(//d/Team/**)`; with `access: 'chat'` no `--add-dir` at all.
  - `test/claude-args.test.js` › `a folder with spaces and accents keeps a rule that matches it`: `folders: ['D:\\Équipe Projets']` → rule `Read(//d/Équipe?Projets/**)`.
  - `test/provider-process.test.js` › `Copilot: other folders are passed as working folders`: `folderArgs(['D:\\A', 'E:\\B'])` deep-equals `['--add-dir', 'D:\\A', '--add-dir', 'E:\\B']`, and a `run` with `folders` on the stand-in engine (`LUMEN_TEST_ENGINE=echo`) completes without error. Not for `access: 'chat'` (Copilot's chat mode reads no files): `folderArgs` is only added when `access !== 'chat'`.
- [ ] **Step 2: Run** `node --test test/claude-args.test.js test/provider-process.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement**: claude `allowRules` adds a `Read` rule for each folder when `Read` is allowed and an `Edit` rule for each when `Edit` is allowed; `buildArgs` pushes `--add-dir <f>` for each folder when `access !== 'chat'` (after the other options, each as its own pair). Copilot `run` destructures `folders = []` and appends `folderArgs(folders)` after the access flags when `access !== 'chat'`.
- [ ] **Step 4: Run** `node --test test/claude-args.test.js test/provider-process.test.js`. Expected: PASS.

### Task 5: Office tools work in every folder (tools/office-mcp.js, tools/excel.js)

**Files:**
- Modify: `tools/office-mcp.js`, `tools/excel.js`, `tools/governance.js` (`rel`), `tools/status.js` (previous-version source path)
- Test: `test/extra-folders-tools.test.js` (new; sets `OFFICE_MCP_ROOT` and `OFFICE_MCP_FOLDERS` before requiring `tools/office-mcp`)

**Interfaces:**
- Consumes: `OFFICE_MCP_FOLDERS` env (Task 3), `confine.outsideRoot`.
- Produces (inside office-mcp.js): `ROOTS = [ROOT, ...OFFICE_MCP_FOLDERS split on path.delimiter]`; `outsideAll(full) -> boolean`; `rootOf(full) -> string` (first root containing it, else `ROOT`); `shown(full) -> string` (relative to `ROOT` when inside it, else the full path). In excel.js: `snapshotBeforeOverwrite(target)` picks the root containing `target` from `OFFICE_MCP_ROOT` + `OFFICE_MCP_FOLDERS` and writes to `LUMEN_SNAPSHOT_DIR` for the project folder, else `<root>/.lumen/snapshots/<basename(LUMEN_SNAPSHOT_DIR)>/<relative path>`.

- [ ] **Step 1: Write the failing tests** (project folder `P`, extra folder `T` with `plan.xlsx`, outside folder `O`):
  - `a tool reads a file in another of the chat's folders by its full path`: `read_spreadsheet { path: <T>/plan.xlsx }` succeeds.
  - `a file name alone is found in any of the chat's folders`: `read_spreadsheet { path: 'plan.xlsx' }` succeeds when the only `plan.xlsx` is in `T`.
  - `files outside every folder are refused, also through a junction in another folder`: path in `O` and a junction `T/out → O` both throw with "outside the folders this chat can use".
  - `list_files covers every folder, other folders' files with full paths`.
  - `an update in another folder keeps its "See changes" copy in that folder`: with `LUMEN_SNAPSHOT_DIR=<P>/.lumen/snapshots/m1`, `update_spreadsheet` on `<T>/plan.xlsx` → `<T>/.lumen/snapshots/m1/plan.xlsx` exists; nothing under `<P>/.lumen/snapshots/m1`.
  - `a read-only chat cannot change files in other folders either`: with `OFFICE_MCP_READONLY=1` a write tool on `<T>/plan.xlsx` is refused (spawn `tools/office-mcp.js` with that env, or check the existing read-only guard the same way `test/file-tools.test.js` does).
  - `a report built from a plan in another folder cites it by full path and saves beside it`: `status`/`release`/`governance` tools given a file in `T` get `root = T` (assert the `saved` value starts with `T`), and `saved` values outside `P` are full paths.
- [ ] **Step 2: Run** `node --test test/extra-folders-tools.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**: `resolveIn` resolves relative paths against `ROOT`, accepts absolute ones unless `outsideAll`, and walks every root for the name-only lookup (unique match across roots); `outputIn(p, base)` uses `outsideAll` and refuses any root itself; `list_files` walks each root; every `root: ROOT` and `project.*(…, ROOT)` argument becomes `rootOf(<main input file>)`; every `saved: path.relative(ROOT, x)` becomes `saved: shown(x)`; error text "is outside the folders this chat can use". In governance `rel(root, f)` returns the full path (forward slashes) when `f` is outside `root`; status's previous-version source does the same.
- [ ] **Step 4: Run** `node --test test/extra-folders-tools.test.js test/file-tools.test.js test/lifecycle-context.test.js`. Expected: PASS.

### Task 6: What people see (UI)

**Files:**
- Modify: `public/js/folder.js`, `public/js/settings.js`, `public/js/composer.js`, `public/js/chat-clicks.js`, `public/js/main.js`, `public/js/state.js`, `public/app.css`
- Test: `e2e/extra-folders.spec.js` (new)

**Interfaces:**
- Consumes: the `PATCH`/`PUT` fields (Task 2).
- Produces (state.js): `chatFolders(conv?) -> string[]` (client copy: project folder, chat's, every-chat; deduped case-insensitively) and `folderOf(file, conv?) -> string` (the first of those folders whose path, lower-cased, is a prefix of `file` followed by a separator; else the project folder). folder.js: `otherFoldersWindow()`.

- [ ] **Step 1: Write the failing browser test** `e2e/extra-folders.spec.js` (scratch server; make `team` beside the throw-away project folder with `budget.md` in it):
  - `a folder added to a chat shows on the folder pill and its files can be picked`: open a chat, folder pill › **Other folders…** › **Add a folder** › type the `team` path in the picker's path box, Enter › **Use this folder too** → toast "Lumen can now use team in this chat"; pill text ends with `+1`; type `/bud` in the message box → `budget.md` is offered with the group heading `team`.
  - `removing it takes it off the pill`: **Other folders…** › **Remove** → pill has no `+1`.
  - `a whole drive is refused`: add `C:\` (or `/`) → toast "Choose a folder, not a whole drive.".
  - `a folder that can't be found is shown as such and can still be removed`: store a missing folder through the API, open **Other folders…** → its row says "can't be found"; **Remove** works.
  - `Settings lists every-chat folders`: Settings › **Other folders Lumen can use** › Add `team` → a new chat's **Other folders…** shows it marked "every chat".
- [ ] **Step 2: Run** `npx playwright test e2e/extra-folders.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement**: folder menu item **Other folders…** (icon `folder`) after **Change folder…**, opening `otherFoldersWindow()` (a `modal` listing folders with Remove; a folder whose `/api/folder/browse?path=<f>` request fails is shown as "can't be found"); **Add a folder** calls `pickFolder(start, { title: 'Choose another folder', action: 'Use this folder too' })` then PATCH (in a chat) or PUT settings (home screen). Pill shows `+N` and a `title` listing the folders. Settings adds the same list under the default notebook. File pickers (`chooseWorkspaceFiles`, `notebookFiles`) fetch `/api/folder/files?workspace=<f>&all=1&strict=1` per folder (skipping folders that answer 404) of `chatFolders(conv)`, mark each file with its folder, show a group heading per extra folder, and attach the absolute `path` for extra-folder files. The Notebook drawer adds a group per extra folder after "Recently changed". File-route calls (`/api/folder/open`, `/api/file-pair`, `/api/diff`, `/api/file-status`) pass `workspace: folderOf(file, conv)`.
- [ ] **Step 4: Run** `npx playwright test e2e/extra-folders.spec.js`. Expected: PASS.

### Task 7: Docs, full checks and the real engine

**Files:**
- Modify: `intents/02-choose-notebook-folder.md`, `intents/06-control-access-and-response-mode.md`, `intents/08-attach-and-reference-files.md`, `intents/09-pin-files-to-chat.md`, `intents/13-see-file-changes.md`, `intents/61-local-and-private.md`, `README.md` (one line where folders are described)

- [ ] **Step 1: Update the intents** with the behaviour as implemented (Where, controls, rules, messages, Source).
- [ ] **Step 2: Run** `npm test`. Expected: 0 failures.
- [ ] **Step 3: Run** `npm run test:e2e`. Expected: exit 0; all previously passing tests still pass.
- [ ] **Step 4: Probe the real Claude engine** (model haiku, temp folders, the built `buildArgs`): read a file in an extra folder named with a space and an accent → succeeds; edit a file there in edit mode → file changes; the same edit in read mode → refused; read a file outside every folder → refused.
- [ ] **Step 5: Check in the browser** with the `lumen-scratch` preview: add, see `+1`, pick a file from the extra folder, remove; console free of errors.
