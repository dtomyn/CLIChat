# Other folders: deferred review items — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the eight items the final review of "other folders" deferred (PR dtomyn/CLIChat#44, section "Deferred items").

**Architecture:** Small, independent fixes on top of the other-folders feature.
- Tools get one shared citation helper (`citePath` in `tools/confine.js`), and the evidence and config checks learn every chat folder (`roots`).
- The server becomes the only source of a chat's folder state: a computed `missingFolders` on chat responses, and `/api/file-status` working out the folders from the chat.
- The UI only reads that state: pill count, tooltip, file-card wording, and accessible Remove buttons.

**Tech Stack:** Node 18+ CommonJS (server, `tools/*.js`), vanilla ES-module UI (`public/js`), `node:test`, Playwright with MS Edge.

**Spec:**
- `docs/superpowers/specs/2026-12-13-extra-folders-design.md` (the feature);
- the "Deferred items" of PR #44;
- the calls this plan makes where those are silent, listed under **Decisions**.

## The eight items

| # | Deferred item (PR #44) | Task |
|---|---|---|
| 1 | Some tools cite a second input relative to the main input's folder; evidence named by path is looked up only in the SCTM's folder | 1 |
| 2 | Text still says "project folder" where it may not be true (file cards, name-lookup messages, `list_office_files` description, Settings refusal) | 2 |
| 3 | `+N` counts folders that can't be found; the tooltip doesn't mark them | 3 |
| 4 | `/api/file-status` takes the folder list from the app instead of working it out from the chat | 3 |
| 5 | Remove buttons don't name their folder for screen readers; focus is lost after a remove | 4 |
| 6 | `workspace.js` exports `rootOf`, used only by tests | 6 |
| 7 | `providers/README.md`, `lib/server/README.md`, `CLAUDE.md` don't mention other folders | 6 |
| 8 | `isDriveRoot` doesn't recognise `\\?\UNC\server\share` | 5 |

## Decisions

1. **One citation rule for every tool:** `citePath(root, file)`.
   - A file inside `root` is named relative to it, with forward slashes.
   - A file elsewhere is named in full, with forward slashes.
   - With no `root`, only the file's base name is given.
   - It replaces the local `rel` helpers in `data.js`, `controls.js`, `drift.js`, `openapi.js` and `governance.js`, and `relOf` in `tests.js` (which keeps its own rule: the full path when there is no root).
2. **Environment detection** in `compare_configs` reads the path relative to the chat folder that holds the file. It never reads the full path, so a parent folder named `dev` can't make a file DEV.
3. **Evidence named by a path** in an evidence index or SCTM is looked for:
   - relative to the evidence folder, then relative to each chat folder;
   - and accepted only when it is inside one of the chat folders.
4. **Wording:**
   - When a chat has other folders, tool messages say "the chat's folders"; with only the project folder, the text is unchanged.
   - Settings refuses the default notebook with "That's already your default notebook.".
   - A file card for a file in another folder says "Saved to <folder name> · Click to open".
5. **`missingFolders`:**
   - Computed by the server on `GET` and `PATCH /api/conversations/:id`, and never stored.
   - It lists the folders from the chat's own list and the every-chat list that can't be found now.
   - The pill counts only folders that can be found; its tooltip lists every folder and marks missing ones with ` (can't be found)`.
6. **`/api/file-status` takes `conversationId`:**
   - The server works out that chat's folders with `chatFolders`.
   - Without `conversationId` (a draft on the home screen), or with an unknown id, it uses `workspace` plus the every-chat folders.
   - A `folders` field in the request is ignored.
7. **Remove buttons and focus:**
   - Each Remove button is named `Remove <folder name>`.
   - After a remove, focus goes to the Remove button now in the same row, else the one before it, else the list's **Add a folder** button.
8. **Long paths:** `isDriveRoot` also recognises the `\\?\UNC\server\share` spelling of a share, with or without a trailing separator, and the same with forward slashes.
9. **Branch and commits:**
   - Work on branch `fix/extra-folders-deferred`, cut from `review/best-practices`.
   - One commit per task; nothing is pushed.
   - The owner opens the pull request (base `review/best-practices` while #44 is open, else `main`).

## Global Constraints

- No new npm dependencies, no new listening ports, no new API routes. Vanilla JS UI, one CSS file (`public/app.css`).
- UI text is plain language and never says "CLI", "session" or "token".
- New stored fields must tolerate older JSON. `missingFolders` is computed only and must never be written to a conversation file.
- Exact texts:
  - `Can't find "<p>" in the chat's folders.`
  - `"<p>" isn't there, and <N> files in the chat's folders have that name: …`
  - `That's already your default notebook.`
  - `Saved to <folder name> · Click to open`
  - `Saved to your project folder · Click to open`
  - tooltip suffix ` (can't be found)`
  - button name `Remove <folder name>`
- Tests never touch real `data/`: unit tests set `LUMEN_DATA` to a temp folder (`lib/store.js` enforces it). Browser tests use the throw-away server on port 4391. Stop any preview server on 4391 before `npx playwright test`.
- Windows working copy uses CRLF: edits keep each file's line endings.
- When a behaviour changes, update the matching `intents/*.md` in the same task (named per task below).

## Review Focus

1. **A file card for a file in an every-chat folder** (from Settings, not the chat's own list) names that folder. Test: Task 2, `savedTo` with `shared`.
2. **A drive that comes back:**
   - What: a chat opened while its other folder is missing shows no `+1`; once the folder is back, reopening the chat counts it again.
   - Test: Task 3, browser test steps around `GONE`.
3. **A draft's pinned file in an every-chat folder** on the home screen is reported as existing. Test: Task 3, the `draft` request.
4. **Removing the last folder** leaves focus on **Add a folder**, not on the page. Test: Task 4.
5. **A config file in another folder under a parent named like an environment** (`…\dev\Team configs\app.json`) is not read as DEV. Test: Task 1.

---

### Task 1: Citations and evidence across folders

**Files:**
- Modify: `tools/confine.js`, `tools/data.js`, `tools/controls.js`, `tools/drift.js`, `tools/openapi.js`, `tools/tests.js`, `tools/governance.js`, `tools/office-mcp.js`
- Modify: `intents/48-security-controls-and-evidence.md`, `intents/59-environment-drift-and-pipelines.md`
- Test: `test/extra-folders-tools.test.js`

**Interfaces:**
- Produces `citePath(root: string | null, file: string): string`, exported from `tools/confine.js` (Decision 1).
- `drift.compareConfigs(files, { …, root, roots?: string[] })`: environment detection uses the path relative to the first of `roots || [root]` that holds the file, falling back to the base name.
- `controls.indexEvidence(folder, rows, { …, root, roots?: string[] })` and `controls.analyzeControls(files, { root, roots?, asOf, staleDays })`. `roots` defaults to `[root]`.
- `office-mcp.js` passes `roots: ROOTS` to `compare_configs` and to the controls tool.

- [ ] **Step 1: Write the failing tests** (append to `test/extra-folders-tools.test.js`; add `const { citePath } = require('../tools/confine');`, `const controls = require('../tools/controls');`, `const drift = require('../tools/drift');` and `const fwd = (p) => p.split(path.sep).join('/');` near the top)

```js
test('citePath names a file relative to its folder, and one elsewhere in full', () => {
  assert.equal(citePath(P, path.join(P, 'Plans', 'a.md')), 'Plans/a.md');
  assert.equal(citePath(P, path.join(T, 'b.md')), fwd(path.join(T, 'b.md')));
  assert.equal(citePath(P, path.join(`${P}x`, 'c.md')), fwd(path.join(`${P}x`, 'c.md'))); // a sibling whose name starts the same
  assert.equal(citePath(null, path.join(T, 'b.md')), 'b.md');
});

test('comparing configs across folders cites the other folder\'s file in full and never reads a parent folder as its environment', () => {
  const D = path.join(temp, 'dev', 'Team configs');
  fs.mkdirSync(path.join(P, 'UAT'), { recursive: true });
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(P, 'UAT', 'app.json'), '{"Url":"https://uat"}');
  fs.writeFileSync(path.join(D, 'app.json'), '{"Url":"https://other"}');
  const r = drift.compareConfigs([path.join(P, 'UAT', 'app.json'), path.join(D, 'app.json')], { root: P, roots: [P, D] });
  assert.ok(!r.environments.some((e) => e.name === 'DEV'), JSON.stringify(r.environments));
  assert.deepEqual(r.environments.flatMap((e) => e.files).sort(), ['UAT/app.json', fwd(path.join(D, 'app.json'))].sort());
});

test('evidence an index names by a path in another chat folder is found; one outside every folder is not', async () => {
  const evidence = path.join(T, 'Evidence');
  fs.mkdirSync(path.join(P, 'Proof'), { recursive: true });
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(P, 'Proof', 'AC-2 access review.txt'), 'reviewed');
  fs.writeFileSync(path.join(O, 'AC-3 secret.txt'), 'x');
  await excel.write(path.join(evidence, 'Evidence index.xlsx'), [{ name: 'Index', columns: ['File', 'Controls', 'Date'], rows: [
    ['Proof/AC-2 access review.txt', 'AC-2', '2026-12-01'],
    [path.join(O, 'AC-3 secret.txt'), 'AC-3', '2026-12-01'],
  ] }]);
  const r = await controls.indexEvidence(evidence, [], { known: ['AC-2', 'AC-3'], root: T, roots: [T, P], asOf: '2026-12-13' });
  assert.ok(!r.missing.some((m) => m.control === 'AC-2'), JSON.stringify(r.missing));
  assert.ok(r.missing.some((m) => m.control === 'AC-3'), JSON.stringify(r.missing));
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern="citePath|comparing configs across folders|evidence an index names" test/extra-folders-tools.test.js`
Expected: 3 failures:
- `citePath is not a function`;
- the config test sees `DEV` (or a `../dev/…` citation);
- AC-2 is listed in `missing`.

- [ ] **Step 3: Implement**
  - `citePath` in `tools/confine.js`: the rule `governance.js`'s `rel` already follows (the `..` / `..<sep>` / absolute test).
  - Replace each local `rel` with `const rel = citePath;`, and make `tests.js`'s `relOf` `(f) => (root ? citePath(root, f) : f)`.
  - `drift.compareConfigs`: compute the environment guess from the path relative to the holding root (Decision 2), and keep citations through `rel(opts.root, …)`.
  - `controls.indexEvidence`'s `locate`: try `[folder, ...roots]` as bases, and accept a hit only when it is inside some root.
  - `analyzeControls` passes `roots` through.
  - `office-mcp.js` passes `roots: ROOTS` to both tools.

- [ ] **Step 4: Run them to see them pass, plus the existing tool tests**

Run: `node --test test/extra-folders-tools.test.js test/governance.test.js test/drift.test.js test/controls.test.js test/data.test.js test/openapi.test.js test/tests.test.js`
Expected: all pass (the refactor keeps every existing citation inside the project folder unchanged).

- [ ] **Step 5: Intents.** Add one line each under Behaviour:
  - Intent 48: evidence named by a path is looked for in every chat folder.
  - Intent 59: files from another folder are cited in full, and their environment is read from inside that folder.

- [ ] **Step 6: Commit**: `git add -A && git commit -m "Tools cite files from other folders in full and look for evidence in every chat folder"` (with the Co-Authored-By trailer).

### Task 2: Plain wording for other folders

**Files:**
- Modify: `tools/office-mcp.js`, `lib/server/workspace.js`, `lib/server/routes/core.js`, `public/js/state.js`, `public/js/chat.js`
- Modify: `intents/02-choose-notebook-folder.md`, `intents/13-see-file-changes.md`
- Test: `test/extra-folders-tools.test.js`, `test/extra-folders.test.js`

**Interfaces:**
- `cleanFolders(list, { previous, workspace, forSettings?: boolean })` and `folderProblem(p, workspace, forSettings?: boolean)`. With `forSettings`, the project-folder refusal reads `That's already your default notebook.`.
- `savedTo(file: string, conv?): string`, exported from `public/js/state.js`. It returns `'your project folder'` when `folderOf(file, conv)` is the project folder, else that folder's base name.

- [ ] **Step 1: Write the failing tests**

In `test/extra-folders-tools.test.js`:
```js
test('a name that can\'t be found, or that several files share, is reported across the chat\'s folders', async () => {
  await assert.rejects(async () => tool('read_document').run({ path: 'nowhere.md' }), /Can't find "nowhere\.md" in the chat's folders\./);
  fs.writeFileSync(path.join(P, 'dup.md'), 'p');
  fs.writeFileSync(path.join(T, 'dup.md'), 't');
  await assert.rejects(async () => tool('read_document').run({ path: 'gone/dup.md' }), /2 files in the chat's folders have that name/);
});

test('list_office_files tells the AI it covers the chat\'s other folders', () => {
  assert.match(tool('list_office_files').description, /other folders/);
});
```
In `test/extra-folders.test.js`, add a shared loader and replace the inline import in "the app's own list of a chat's folders tolerates junk in stored lists" with it:
```js
const loadState = () => import(`data:text/javascript;base64,${Buffer.from(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'state.js'), 'utf8')).toString('base64')}`);

test('Settings refuses the default notebook as an every-chat folder, in its own words', async () => {
  const r = await request('/api/settings', 'PUT', { extraFolders: [project] });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, "That's already your default notebook.");
  assert.equal(cleanFolders([project], { workspace: project }).error, "That's already this chat's project folder.");
});

test('a file card names the folder a file was saved to', async () => {
  const { S, savedTo } = await loadState();
  S.settings = { workspace: project, extraFolders: [shared] };
  const conv = { workspace: project, extraFolders: [team] };
  assert.equal(savedTo(path.join(project, 'a.md'), conv), 'your project folder');
  assert.equal(savedTo(path.join(team, 'budget.md'), conv), 'team');
  assert.equal(savedTo(path.join(shared, 'x.md'), conv), 'shared'); // an every-chat folder (Review Focus 1)
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern="reported across the chat's folders|list_office_files tells|refuses the default notebook|file card names" test/extra-folders-tools.test.js test/extra-folders.test.js`
Expected: 4 failures (the old wording, `savedTo is not a function`).

- [ ] **Step 3: Implement**
  - `office-mcp.js`: one `const IN_FOLDERS = ROOTS.length > 1 ? "the chat's folders" : 'the project folder';` used by both name-lookup messages. The `list_office_files` description says "in the project folder and the chat's other folders".
  - `workspace.js`: `forSettings` as in Interfaces. `routes/core.js` passes `forSettings: true`.
  - `state.js`: export `savedTo`.
  - `chat.js`: the file card's `<small>` becomes ``Saved to ${esc(savedTo(f, c))} · Click to open`` (import `savedTo`).

- [ ] **Step 4: Run them to see them pass**: same command as Step 2. Expected: pass. Then run `node --test test/extra-folders.test.js test/extra-folders-tools.test.js test/file-tools.test.js`, expecting all to pass.

- [ ] **Step 5: Intents**
  - 02: the Settings refusal text.
  - 13: the file card line, which now names the folder.

- [ ] **Step 6: Commit**: `"Say which folder a file is in, and refuse the default notebook in Settings' own words"`.

### Task 3: Folder state comes from the server (pill and file check)

**Files:**
- Modify: `lib/server/workspace.js`, `lib/server/routes/chat.js`, `lib/server/routes/files.js`
- Modify: `public/js/state.js`, `public/js/chat.js`, `public/js/composer.js`, `public/js/folder.js`
- Modify: `intents/02-choose-notebook-folder.md`, `intents/09-pin-files-to-chat.md`, `intents/61-local-and-private.md`
- Test: `test/extra-folders.test.js`, `e2e/extra-folders.spec.js`

**Interfaces:**
- `missingFolders(conv, settings): string[]`, exported from `lib/server/workspace.js`. It returns the absolute, non-drive text entries of `conv.extraFolders` and then `settings.extraFolders` that aren't existing folders, each once, in that order.
- `GET` and `PATCH /api/conversations/:id` respond with `{ ...conversation, missingFolders }`. The stored file never gets the field.
- `POST /api/file-status` body: `{ conversationId?, workspace?, paths }` (Decision 6).
- `pillFolders(conv): { more: number, title: string }`, exported from `public/js/state.js`. `more` counts the other folders that aren't in `conv.missingFolders`. `title` is `chatFolders(conv)` joined with `\n`, missing ones suffixed ` (can't be found)`.

- [ ] **Step 1: Write the failing tests**

In `test/extra-folders.test.js` (import `missingFolders`), add:
```js
test('missingFolders lists the stored other folders that can\'t be found now', () => {
  assert.deepEqual(missingFolders({ workspace: project, extraFolders: [team, missing, 'relative', 42] }, { extraFolders: [missing, shared] }), [missing]);
});

test('a chat is sent with its other folders that can\'t be found now, and never stores that list', async () => {
  const gone = path.join(temp, 'gone soon');
  fs.mkdirSync(gone);
  const c = newConversation();
  const saved = await patchChat(c.id, { extraFolders: [team, gone] });
  assert.deepEqual(saved.data.missingFolders, []);
  fs.rmSync(gone, { recursive: true });
  const r = await request(`/api/conversations/${c.id}`);
  assert.deepEqual(r.data.missingFolders, [gone]);
  assert.equal('missingFolders' in store.conversations.get(c.id), false);
});

test('the folder pill counts only folders that can be found and marks the rest in its tooltip', async () => {
  const { S, pillFolders } = await loadState();
  S.settings = { workspace: project, extraFolders: [] };
  const conv = { workspace: project, extraFolders: [team, missing], missingFolders: [missing] };
  assert.deepEqual(pillFolders(conv), { more: 1, title: [project, team, `${missing} (can't be found)`].join('\n') });
});
```
Then replace the test "checking files can cover the chat's other folders" with:
```js
test('checking files covers the chat\'s folders as the server knows them, never a list the request names', async () => {
  const c = newConversation();
  await patchChat(c.id, { extraFolders: [team] });
  const budget = path.join(team, 'budget.md'), secret = path.join(outside, 'secret.md');
  const chat = await request('/api/file-status', 'POST', { conversationId: c.id, paths: ['a.md', budget, secret] });
  assert.deepEqual(chat.data.exists, [true, true, false]);
  assert.equal(typeof chat.data.mtime[1], 'number');
  const named = await request('/api/file-status', 'POST', { workspace: project, folders: [team, outside], paths: [budget, secret] });
  assert.deepEqual(named.data.exists, [false, false]);
  await request('/api/settings', 'PUT', { extraFolders: [team] });
  try {
    const draft = await request('/api/file-status', 'POST', { workspace: project, paths: [budget] }); // Review Focus 3
    assert.deepEqual(draft.data.exists, [true]);
  } finally { await request('/api/settings', 'PUT', { extraFolders: [] }); }
});
```
In `e2e/extra-folders.spec.js`, test "a folder that can't be found is shown as such and can still be removed": right after `await page.reload();`, insert:
```js
  const pill = page.locator('#folderPill');
  await expect(pill).not.toContainText('+');
  await expect(pill).toHaveAttribute('title', /can't be found/);
  fs.mkdirSync(GONE, { recursive: true }); // the drive is back (Review Focus 2)
  await page.reload();
  await expect(pill).toContainText('+1');
  fs.rmSync(GONE, { recursive: true, force: true });
  await page.reload();
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern="missingFolders|can't be found now|folder pill counts|checking files covers" test/extra-folders.test.js`
Expected: 4 failures. Then run `npx playwright test e2e/extra-folders.spec.js -g "can't be found" --reporter=line`, expecting 1 failure (the pill shows `+1`).

- [ ] **Step 3: Implement**
  - `missingFolders` in `workspace.js`.
  - In `routes/chat.js`, the conversation `GET` and `PATCH` send `{ ...c, missingFolders: missingFolders(c, store.settings.get()) }`.
  - `routes/files.js` file-status per Decision 6, using `chatFolders`.
  - In `state.js`, add `pillFolders`; `chat.js` builds the pill label and `title` from it.
  - `composer.js` (pinned strip) and `folder.js` (drawer) send `conversationId` (and `workspace`) instead of `folders`.
  - `folder.js`'s `save` also copies `missingFolders` from the PATCH answer, and so does `changeFolder`.

- [ ] **Step 4: Run them to see them pass**: the commands from Step 2, then `node --test test/extra-folders.test.js test/lifecycle-context.test.js`. Expected: all pass.

- [ ] **Step 5: Intents**
  - 02: the pill counts only folders that can be found, and the tooltip marks the rest.
  - 09: file-status uses the chat's folders.
  - 61: the server works out every folder list, including for the file check.

- [ ] **Step 6: Commit**: `"Folder state comes from the server: the pill skips folders that can't be found, and the file check uses the chat's own folders"`.

### Task 4: Accessible Remove buttons

**Files:**
- Modify: `public/js/folder.js`, `public/js/settings.js`, `intents/02-choose-notebook-folder.md`
- Test: `e2e/extra-folders.spec.js`

**Interfaces:**
- `otherFoldersList(container, conv, { addButton?: () => HTMLElement })`. The window passes its **Add a folder** button; Settings passes `#sOtherAdd`.

- [ ] **Step 1: Write the failing test** (append to `e2e/extra-folders.spec.js`)

```js
test('Remove buttons name their folder, and focus stays in the list after a remove', async ({ page }) => {
  const second = path.join(ROOT, 'second');
  fs.mkdirSync(second, { recursive: true });
  await newChat(page);
  await openOtherFolders(page);
  await pick(page, TEAM);
  await expect(page.locator('.of-row', { hasText: 'team' })).toBeVisible();
  await pick(page, second);
  await expect(page.locator('.of-row', { hasText: 'second' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove team' }).click();
  await expect(page.getByRole('button', { name: 'Remove second' })).toBeFocused();
  await page.getByRole('button', { name: 'Remove second' }).click();
  await expect(page.getByRole('button', { name: 'Add a folder' })).toBeFocused(); // Review Focus 4
});
```

- [ ] **Step 2: Run it to see it fail**: `npx playwright test e2e/extra-folders.spec.js -g "Remove buttons name" --reporter=line`. Expected: no button named "Remove team".

- [ ] **Step 3: Implement**
  - Remove buttons get `aria-label="Remove <base name>"`.
  - The click handler remembers the row index and focuses per Decision 7 after `draw()`.

- [ ] **Step 4: Run it to see it pass**: run `npx playwright test e2e/extra-folders.spec.js --reporter=line`. Expected: all pass.

- [ ] **Step 5: Intent 02**: one line saying Remove buttons name their folder and focus stays in the list.

- [ ] **Step 6: Commit**: `"Name each Remove button after its folder and keep focus in the list after a remove"`.

### Task 5: Whole shares written as long paths

**Files:**
- Modify: `lib/server/workspace.js`, `intents/02-choose-notebook-folder.md`
- Test: `test/extra-folders.test.js`

**Interfaces:** `isDriveRoot(p)` (unchanged signature, Decision 8).

- [ ] **Step 1: Write the failing test**

```js
test('isDriveRoot also recognises the long-path spelling of a share', () => {
  for (const p of ['\\\\?\\UNC\\srv\\share', '\\\\?\\UNC\\srv\\share\\', '//?/UNC/srv/share', '\\\\?\\C:\\', '\\\\.\\C:\\']) assert.equal(isDriveRoot(p), true, p);
  for (const p of ['\\\\?\\UNC\\srv\\share\\Team', '\\\\?\\C:\\Team']) assert.equal(isDriveRoot(p), false, p);
});
```

- [ ] **Step 2: Run it to see it fail**: `node --test --test-name-pattern="long-path spelling" test/extra-folders.test.js`. Expected: fails on `\\?\UNC\srv\share` (today `false`).

- [ ] **Step 3: Implement**: before the existing checks, turn `\\?\UNC\` / `//?/UNC/` into `\\` (and drop a bare `\\?\` / `\\.\` before a drive letter). The existing share and drive rules then apply.

- [ ] **Step 4: Run it to see it pass**: run `node --test test/extra-folders.test.js`. Expected: all pass.

- [ ] **Step 5: Intent 02**: in the list of refused whole drives, add `\\?\UNC\server\share`.

- [ ] **Step 6: Commit**: `"Refuse whole shares written as long paths"`.

### Task 6: Remove the unused helper; developer docs

**Files:**
- Modify: `lib/server/workspace.js`, `test/extra-folders.test.js` (delete the `rootOf` test and its import)
- Modify: `providers/README.md`, `lib/server/README.md`, `CLAUDE.md`

- [ ] **Step 1: Remove `rootOf`.** Delete the function and its export from `workspace.js`, and delete the test "rootOf picks the first folder that holds the file".
  Run: `grep -rn "rootOf" lib public test --include=*.js`
  Expected: matches only in `tools/office-mcp.js`'s own `rootOf` (a different function), none in `lib/` or `test/extra-folders.test.js`.

- [ ] **Step 2: Docs**
  - `providers/README.md`: the `run({...})` signature gains `folders`, with one line saying what it is: "the chat's other folders (absolute paths, `[]` in Just chat): give the engine the same access to them as to `cwd`".
  - `lib/server/README.md`: the `workspace.js` row gains `cleanFolders`, `chatFolders`, `missingFolders`, `folderFile`, `isDriveRoot`, `samePath`.
  - `CLAUDE.md`: "Confined to `OFFICE_MCP_ROOT`" becomes "Confined to `OFFICE_MCP_ROOT` and the chat's other folders (`OFFICE_MCP_FOLDERS`, a JSON list)".

- [ ] **Step 3: Run**: `node --test test/extra-folders.test.js`. Expected: all pass.

- [ ] **Step 4: Commit**: `"Drop the unused rootOf and document other folders for developers"`.

### Task 7: Whole-branch check

- [ ] **Step 1:** `npm test`. Expected: 0 failures.
- [ ] **Step 2:** Stop any preview server on port 4391, then `npm run test:e2e`. Expected: exit 0.
- [ ] **Step 3: Browser check** with the `lumen-scratch` preview:
  - a chat with one found and one missing other folder shows `+1`, and the tooltip marks the missing one;
  - **Other folders…** Remove buttons work from the keyboard (Tab, Enter) and keep focus in the list;
  - no console errors.
- [ ] **Step 4:** `grep -n "project folder" tools/office-mcp.js`. Expected: every remaining match is either the single-folder wording or about output that does go to the project folder.
