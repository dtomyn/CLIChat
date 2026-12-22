# Skills in the team library: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Team skills kept in `<library>/skills/<name>/` are used by everyone's Lumen like their own skills, from a checked local copy, and a skill of yours can be shared there.

**Architecture:** A new `lib/team-skills.js` reads `<library>/skills/*` during the team library's background read, checks each folder like an upload, and copies the settled ones into `<LUMEN_DATA>/team-skills/team-<name>/`. `lib/user-skills.js` loads those copies with `parseUser` as `source: 'team'`, and every place that today accepts only `my-` ids accepts `team-` ids where the design allows. Sharing writes a skill folder plus `.shared.json` into the library.

**Tech Stack:** Node 18+ CommonJS, `node:test`, Playwright (Edge), vanilla ES-module UI, `jszip` (already a dependency).

**Spec:** `docs/plans/32-team-skills-design.md` (read it first). Background: `docs/plans/32-user-skills.md`, `intents/80-shared-team-library.md`, `intents/101-add-your-own-skills.md`.

## Global Constraints

- No new npm dependencies; no new ports; vanilla JS UI; one CSS file (`public/app.css`).
- UI words for business users: never "CLI", "session", "token", "npm" (`test/ui-wording.test.js` enforces it).
- New stored fields tolerate older files that lack them.
- Every look at the library folder goes through `team-library.js`'s `limit()` (5 s, `LIMITS.opMs`); copying one file: 30 s.
- Team skill folder name `<name>`: `/^[a-z0-9-]{1,60}$/`; id `team-<name>`; ids of yours stay `/^my-[a-z0-9-]{1,60}$/`.
- Per skill: SKILL.md ≤ 64 KB, ≤ 200 files, ≤ 20 MB (`userSkills.LIMITS`). In all: ≤ 100 team skills, ≤ 200 MB.
- Accepted only when settled: matches its `.shared.json`, or unchanged across two reads in a row. Removed only when absent from two good reads in a row. A missing `skills/` folder = not read.
- Prompt lines: "(Skill from the team library.)" (exists) and "(Skill started from the team library and changed by the person using this computer.)".
- Team skills are refused for edit, delete, add/remove files, download zip, backup and restore.
- `user-skills.js` must not load `lib/store.js` at the top (tool servers load it).

## Review Focus

1. A library folder that keeps changing (OneDrive still syncing) never reaches a chat: the old copy stays. → Task 3 test "a folder still changing keeps the old copy".
2. Choosing another library folder, or none, removes the copies; a failed read keeps them. → Task 3 test "copies follow the library in Settings".
3. A team skill's program changed in the library needs allowing again, and "don't ask again" needs a run by hand first. → Task 2 test "a changed team skill needs allowing again; don't ask again needs a run by hand".
4. A skill folder that links outside the library, or holds a link inside, is skipped and named, and nothing of it is copied. → Task 3 test "links are skipped and named".
5. A shared agent is never linked by name to someone else's skill. → Task 5 test "an agent skill whose name is taken is dropped unless replaced".

---

### Task 1: Load team skills from the local copy

**Files:**
- Modify: `lib/user-skills.js`, `lib/skills.js`, `lib/copilot-export.js`, `lib/skill-trust.js` (line 148 only), `lib/server/chat.js` (line 236 only)
- Test: `test/team-skills.test.js` (new)

**Interfaces:**
- Produces (in `lib/user-skills.js`):
  - `TEAM_ID_RE = /^team-[a-z0-9-]{1,60}$/`, `ANY_ID_RE = /^(my|team)-[a-z0-9-]{1,60}$/`
  - `teamDir(data = dataDir()) -> string` = `<data>/team-skills`
  - `folderFor(id, data = dataDir()) -> string|null`: `my-*` → `<data>/skills/<id>`, `team-*` → `<data>/team-skills/<id>`, else null (no disk check)
  - `loadTeam(catalogue, data = dataDir()) -> Skill[]`: like `loadAll` over `teamDir`, `TEAM_ID_RE`, each with `source: 'team'`, `sharedBy`, `sharedAt` (from `.origin.json`), `extensions` set only when the id is `true` in `<teamDir>/.file-types.json`, `fileTypes` always.
  - `isFolderSkill(s) -> boolean`: `s.source === 'user' || s.source === 'team'`
  - `parseUser` also returns `from` (`.origin.json` `from`, `'builtin'` default for `copied`); `PROVENANCE` keyed so `promptPart` prints the team-copy line for `{ origin: 'copied', from: 'team' }`.
  - `skillFilePath(skill, file, data)` accepts `ANY_ID_RE`, resolving the root with `folderFor`.
- Produces (in `lib/skills.js`): `all()` = built-ins, then `loadAll`, then `loadTeam`.

- [ ] **Step 1: Write the failing tests** in `test/team-skills.test.js` (same setup as `test/user-skills.test.js`: temp `LUMEN_DATA`, `PORT=0`, require `../server`). Helper `makeTeamCopy(name, md, files, origin = { origin: 'team', sharedBy: 'Priya', sharedAt: '2026-12-03T10:00:00.000Z' })` writes `<data>/team-skills/team-<name>/`.

```js
test('team copies load after yours, marked team, with who shared them', () => {
  makeTeamCopy('status-steps', '---\ntitle: Status steps\ntools: office:read_spreadsheet, office:nope\nextensions: .xlsx\nautoExtensions: confirmed\n---\n\nEnd with PINEAPPLE.\n', { 'references/r.md': 'R' });
  const s = skills.all().find((x) => x.id === 'team-status-steps');
  assert.equal(s.source, 'team'); assert.equal(s.origin, 'team'); assert.equal(s.sharedBy, 'Priya');
  assert.deepEqual(s.tools, ['office:read_spreadsheet']); assert.deepEqual(s.dropped, ['office:nope']);
  assert.deepEqual(s.extensions, [], 'file types wait for this person to confirm, whatever SKILL.md says');
  assert.deepEqual(s.fileTypes, ['.xlsx']);
  fs.writeFileSync(path.join(userSkills.teamDir(), '.file-types.json'), JSON.stringify({ 'team-status-steps': true }));
  userSkills.clearCache();
  assert.deepEqual(skills.all().find((x) => x.id === 'team-status-steps').extensions, ['.xlsx']);
  const ids = skills.all().map((x) => x.id);
  assert.ok(ids.indexOf('team-status-steps') > ids.indexOf('excel'), 'after the built-in skills and yours');
  assert.match(userSkills.promptPart(s), /^\(Skill from the team library\.\)/);
});
test('only team-… folders with a SKILL.md load from the team copies; a my- folder there is ignored', () => { /* my-x and Team_X under team-skills are not listed */ });
test('skillFilePath reads team files and refuses paths outside them', () => {
  assert.equal(userSkills.skillFilePath('team-status-steps', 'references/r.md').rel, 'references/r.md');
  assert.throws(() => userSkills.skillFilePath('team-status-steps', '../team-other/SKILL.md'));
  assert.throws(() => userSkills.skillFilePath('other-x', 'SKILL.md'));
});
test('a copy started from the team library says so in the prompt', () => {
  /* a my- skill with .origin.json { origin: 'copied', from: 'team' } → promptPart starts "(Skill started from the team library and changed by the person using this computer.)"; from: 'builtin' or none keeps the built-in line */
});
test('VS Code export takes a team skill an agent uses with its files', () => { /* copilot-export skillFiles(s) lists its files for source 'team' as for 'user' */ });
```

- [ ] **Step 2:** Run `node --test test/team-skills.test.js`. Expected: FAIL (`teamDir is not a function` / team skill not listed).
- [ ] **Step 3:** Implement the Interfaces above. Replace the `source === 'user'` / `!== 'user'` checks at `lib/copilot-export.js:229,247`, `lib/skill-trust.js:148`, `lib/skills.js:139,177`, `lib/server/chat.js:236` with `userSkills.isFolderSkill(s)`. `folderOf` (edit/delete guard) stays `my-` only.
- [ ] **Step 4:** Run `node --test test/team-skills.test.js test/user-skills.test.js test/vscode-export-user-skills.test.js test/copilot-export.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit `Team skills: load the local copies of the team library's skills`.

### Task 2: Team skills in chats: files, templates, programs

**Files:**
- Modify: `lib/skill-trust.js` (`folderOf`), `lib/skill-scripts.js` (`run`), `lib/server/script-decisions.js:143`, `tools/lumen-mcp.js` (`mySkills`, `SCRIPT_SKILLS`), `tools/office-mcp.js` (`use_skill_template`), `lib/tool-labels.js:117-118`, `lib/server/routes/skills.js` (programs route `ID_RE` → `ANY_ID_RE`)
- Test: `test/team-skills.test.js`

**Interfaces:**
- Consumes: Task 1's `ANY_ID_RE`, `folderFor`, `isFolderSkill`, `from`.
- Produces: `trust.allow/check/copyTo` and `skillScripts.run` accept `team-` ids; the "don't ask again" rule = `origin === 'written' || (origin === 'copied' && from !== 'team') || ranByHand(...)`.

- [ ] **Step 1: Write the failing tests.**

```js
test('read_skill_file and use_skill_template work for a team skill', async () => { /* as the my- tests in user-skills.test.js, with team-status-steps; template lands in the project folder */ });
test('a changed team skill needs allowing again; don\'t ask again needs a run by hand', async () => {
  // allow team-tidy (trust.useKeyForTests), check → 'ok'; change scripts/t.js in the copy → check → 'changed'.
  // script-decisions: a team skill's proposal offers "don't ask again" only after ranByHand; a my- copy with from:'team' too;
  // a my- copy with from:'builtin' and a written skill offer it at once.
});
test('tool labels name a team skill as your team\'s', () => {
  assert.match(lumenLabel('read_skill_file', { skill: 'team-status-steps', file: 'references/r.md' }).label, /from your team's skill “status-steps”/);
});
test('list_skills in the lumen server lists team skills with no file types until confirmed', () => { /* lumen-mcp mySkills includes team-status-steps with team: true, fileTypes [] */ });
```

- [ ] **Step 2:** Run `node --test test/team-skills.test.js`. Expected: the four new tests FAIL.
- [ ] **Step 3:** `folderOf` uses `folderFor` with `ANY_ID_RE`; `run` refuses ids not matching `ANY_ID_RE`; office-mcp resolves templates with `skillFilePath(a.skill, a.template, path.dirname(SKILLS_DIR))` (data folder; unchanged call, now team-aware); lumen-mcp lists both folders and keeps `ANY_ID_RE` ids in `SCRIPT_SKILLS`; labels: `team-` → "from your team's skill “<name>”", `my-` unchanged.
- [ ] **Step 4:** Run `node --test test/team-skills.test.js test/skill-trust.test.js test/skill-scripts.test.js test/skill-script-wiring.test.js test/user-skills.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit `Team skills: files, templates and programs in chats`.

### Task 3: Read `<library>/skills/` into the local copies

**Files:**
- Create: `lib/team-skills.js`
- Modify: `lib/team-library.js` (`read`, `refresh`, `status`, folder change), `public/js/team-library.js` (`statusHTML` counts and notes)
- Test: `test/team-skills.test.js`

**Interfaces:**
- Consumes: `team-library.js` `limit`/`stuck`; `user-skills.js` `teamDir`, `LIMITS`, `DEVICE`, `filesOf` rules, `clearCache`.
- Produces (`lib/team-skills.js`):
  - `LIMITS = { skills: 100, total: 200 * MB, copyMs: 30000, budgetMs: 60000 }` (mutable for tests)
  - `async sync(root, { look }) -> { ok, count, skipped: [{ file, why }], notes: [{ name, note }] }`: never throws; `look(start)` is team-library's limited look. Missing `skills/` → `{ ok: false }` (copies untouched).
  - `clear(data = dataDir())`: removes everything in `teamDir` (copies, `.state.json`, `.file-types.json`): they belong to the old library.
  - State in `<teamDir>/.state.json`: `{ folder, seen: { <name>: { sig, reads } }, gone: { <name>: reads } }`, `sig` = sorted `rel:size:sha256` list.
- Produces (`lib/team-library.js`): `status().counts.skills`, `status().notes`; `read` calls `teamSkills.sync` before computing `known`, under its own `budgetMs`, and a skills failure never sets the read's `ok` to false.

- [ ] **Step 1: Write the failing tests** (library in a temp folder; `store.settings.set({ teamLibrary: dir })`; `await teamLibrary.refresh()` per "read").

```js
test('a shared skill with a matching .shared.json is copied at the first read', async () => { /* skills/status-steps + .shared.json (hashes) → team-status-steps listed, .origin.json sharedBy */ });
test('a folder without .shared.json, or not matching it, is copied once it is the same on two reads', async () => {
  // read 1: not listed, status().notes names it "still being copied"; read 2 unchanged: listed.
  // edit SKILL.md after sharing: read 1 keeps the old text, read 2 takes the new one; notes say "changed in the folder since it was shared".
});
test('a folder still changing keeps the old copy', async () => { /* change a file before every read: the copy's text stays the first accepted version */ });
test('a skill gone from two reads in a row is removed; a missing skills folder removes nothing', async () => { /* rename skills/ away: two reads → still listed; empty skills/: read 1 listed, read 2 gone */ });
test('links are skipped and named', async () => { /* a junction/symlink skill folder, and a link inside one: skipped with "leads outside the team library" / named; nothing of it copied */ });
test('limits: bad names, too many files, too large, over 100 skills or 200 MB are skipped and named', async () => { /* lower LIMITS for the test */ });
test('copies follow the library in Settings', async () => { /* teamLibrary → other folder: copies of the old one gone after its read; '' → gone at once; folder unreachable → kept, also after require cache reset (restart) */ });
test('a skill that runs out of time keeps its old copy and the agents still refresh', async () => { /* LIMITS.copyMs tiny with a slow fs stub on one file: that skill keeps the old copy, a new shared prompt still appears, status().reachable true */ });
test('a shared agent keeps its team skills', async () => { /* agents/a.json with skills ['team-status-steps','team-nope'] → items('assistants')[0].skills = ['team-status-steps'] */ });
```

- [ ] **Step 2:** Run `node --test test/team-skills.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement `lib/team-skills.js` and wire it. Copying: write into `<teamDir>/.incoming-<uuid>/team-<name>/`, then `rename` over the old copy (old moved to `.old-<uuid>` first, then deleted). Checks per folder are `readUpload`'s rules applied to files on disk (names, device names, dot files skipped, links refused, sizes). `settings.teamLibrary` change → `clear()` in `refresh` when the folder differs from `.state.json`'s `folder`; `''` → `clear()` at once. `statusHTML` adds skills to "Shared with you: …" and lists `notes` under the skipped list.
- [ ] **Step 4:** Run `node --test test/team-skills.test.js test/team-library.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit `Team skills: read the library's skills into checked local copies`.

### Task 4: Share a skill of yours with the team

**Files:**
- Modify: `lib/team-skills.js`, `lib/server/routes/library.js` (share with `kind: 'skills'`), `public/js/skills.js` (editor button), `public/js/team-library.js` (`shareWithTeam` accepts `'skills'`)
- Test: `test/team-skills.test.js`

**Interfaces:**
- Produces: `async shareSkill(id, { replace = false }) -> { ok, folder } | { status, error } | { status: 409, exists: { sharedBy, sharedAt } }`. Writes SKILL.md and `filesOf(folder).files` (never `.origin.json` or dot files) to `<library>/skills/<id without my->/` via `.sharing-<uuid>` then rename; `.shared.json` `{ sharedBy, sharedAt, files: { rel: sha256 } }` written last. Replace: old folder renamed to `.replaced-<uuid>`, new renamed in, old deleted.
- `POST /api/team-library/share { kind: 'skills', id, replace? }` → same answers as other kinds.

- [ ] **Step 1: Write the failing tests.**

```js
test('Share with my team writes the skill folder and .shared.json; the next read lists it for everyone', async () => { /* my-status-steps → skills/status-steps/{SKILL.md, references/r.md, .shared.json}; no .origin.json; read → team-status-steps */ });
test('sharing over a skill already there answers who and when, and replaces only when asked', async () => { /* 409 { exists: { sharedBy, sharedAt } }; replace: true → new text */ });
test('only skills of yours can be shared; a team or built-in skill is refused', async () => { /* team-x, excel → 400 */ });
```

- [ ] **Step 2:** Run; expected FAIL. **Step 3:** Implement; the editor of a `my-` skill gets **Share with my team** (only when `teamReady()`), using `shareWithTeam('skills', skill)` and its confirmation ("Lumen saves a copy of this skill in your team library folder, <folder>. Everyone who can open that folder will see it. To take it out later, delete its folder there."). **Step 4:** Run `node --test test/team-skills.test.js test/team-library.test.js`; expected pass. **Step 5:** Commit `Team skills: share a skill of yours with the team`.

### Task 5: Share an agent with the skills of yours it uses

**Files:**
- Modify: `lib/team-library.js` (`share` for assistants), `lib/server/routes/library.js`, `public/js/team-library.js` (agent confirmation)
- Test: `test/team-skills.test.js`

**Interfaces:**
- Consumes: Task 4's `shareSkill`.
- Produces: `POST /api/team-library/share { kind: 'assistants', id, replace?, skills?: [{ id, replace? }] }`. Each listed `my-` skill is shared first; the written agent's `skills` replaces each shared `my-<n>` with `team-<n>` and drops `my-` skills not shared. A skill whose name is taken and not `replace` is not shared and dropped. Answer adds `skills: [{ id, shared: bool, exists? }]`.

- [ ] **Step 1: Write the failing tests.**

```js
test('sharing an agent shares the chosen skills of yours and names them team-…', async () => { /* agent skills ['excel','my-a','my-b'], skills [{id:'my-a'}] → file has ['excel','team-a'] */ });
test('an agent skill whose name is taken is dropped unless replaced', async () => { /* skills/a by someone else; skills [{id:'my-a'}] → agent ['excel'], answer skills[0].exists; with replace → ['excel','team-a'] */ });
```

- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement; the agent's confirmation lists its skills of yours as ticked boxes ("Share these skills of yours too"); after a 409 for a skill it shows "Already in the library, shared by <who> on <date>" with a **Replace** box (off). **Step 4:** Run; pass. **Step 5:** Commit `Team skills: share an agent with its skills`.

### Task 6: See team skills, start from one, confirm file types

**Files:**
- Modify: `lib/server/routes/skills.js` (`shown`, `draft`, new `file-types` route), `lib/user-skills.js` (`draftFrom`, `create` copy sources), `public/js/skills.js`, `public/js/agents.js` (Team chip, "Shared by"), `public/app.css`
- Test: `test/team-skills.test.js`, `e2e/team-skills.spec.js` (new; uses `e2e/start-server.js`'s throw-away data)

**Interfaces:**
- `shown(s)` for `source: 'team'`: base fields plus `origin`, `body`, `tools`, `dropped`, `fileTypes`, `autoExtensions` (confirmed here), `templates`, `scripts`, `sharedBy`, `sharedAt`, `readOnly: true`, `copyable: true`.
- `GET /api/skills/team-<n>/draft` → `draftFrom(teamSkill)` with `from: 'team-<n>'`, `references`, `templates`, `scripts` named; `POST /api/skills { from: 'team-<n>' }` copies every file (references, templates, scripts) and writes `.origin.json { origin: 'copied', from: 'team' }`; a built-in `from` keeps `from: 'builtin'`.
- `POST /api/skills/team-<n>/file-types { on: boolean }` → writes `<teamDir>/.file-types.json`; 404 for other ids.
- PUT/DELETE/files/export on `team-` ids → 403 "Team skills are kept in the team library. Start from this skill to make your own version."

- [ ] **Step 1: Write the failing tests** (unit: the four route rules above with exact statuses; e2e:)

```js
test('a team skill: listed in Capabilities with Team and who shared it, opened read-only, started from, and its text reaches the engine', async ({ page }) => {
  // copy a library with skills/status-steps (+ .shared.json) into the e2e team library; Refresh in Settings.
  // Agents › Your skills: "From your team" lists Status steps; open → no Save, no Delete; Preview shows text; View on a program.
  // Start from this skill → Add a skill, name "Status steps (my copy)"; Add skill → my-status-steps-my-copy.
  // Agent with team-status-steps: row has .skill-yours "Team" and "Shared by Priya"; chat shows "(Skill from the team library.)".
});
```

- [ ] **Step 2:** Run `node --test test/team-skills.test.js` and `npx playwright test e2e/team-skills.spec.js`. Expected: FAIL. **Step 3:** Implement. The editor gets `readOnly` mode (fields disabled, no Save/Delete/Download/file add-remove; keeps View, Allow programs, the file-type tick box wired to the new route, and **Start from this skill**). **Step 4:** Run both; expected pass. **Step 5:** Commit `Team skills: see them, start from one, confirm file types`.

### Task 7: Docs, full suites

**Files:** `intents/80-shared-team-library.md`, `intents/101-add-your-own-skills.md`, `docs/plans/32-user-skills.md` (Later line → built, link to the design).

- [ ] **Step 1:** Update the intents (Where, Inputs & controls, Behaviour, Acceptance criteria with the new tests, Limits, Source) and the plan.
- [ ] **Step 2:** Run `npm test` and `npm run test:e2e`. Expected: all pass (timing flake in `test/team-library.test.js` › GET /api/status… reruns green on its own; report it if seen).
- [ ] **Step 3:** Commit `Team skills: intents and plan`.
