# Lumen interactive tour on GitHub Pages: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static GitHub Pages site where evaluators click through the real Lumen screens in nine guided chapters, with server responses captured from a throw-away Lumen and replayed in the browser.

**Architecture:** A Node build script (`scripts/build-tour.js`) starts a throw-away Lumen in replay mode, walks each chapter's step definitions with Playwright, and saves every `/api/` response tagged with the step it happened at. The site is the app's own `public/` files plus a tour layer (`tour/`) that wraps `window.fetch`, answers `/api/` requests from the captures (falling back to "not in this demo" notes), and draws the guide bubble. A GitHub Actions workflow on `windows-latest` builds, walks and deploys.

**Tech Stack:** Node 18+ (CommonJS for scripts), browser ES modules (no bundler), `@playwright/test` with MS Edge (already a dev dependency), `node:test`, GitHub Actions (`actions/upload-pages-artifact`, `actions/deploy-pages`).

**Spec:** [docs/superpowers/specs/2026-12-12-github-pages-tour-design.md](../specs/2026-12-12-github-pages-tour-design.md)

## Global Constraints

- No new npm dependencies (owner rule). Static server, NDJSON and JSON handling are plain Node / browser code.
- Lumen itself must not change behaviour. Allowed app-side changes: none in `public/`, `lib/`, `server.js`, `providers/`. The tour adapts to the app, never the reverse.
- Vanilla JS, no framework, no bundler. Browser code lives in `tour/` as ES modules; `tour/package.json` is `{"type":"module"}` so `node --test` can import them.
- Plain-language UI text for business users; never "CLI", "session" or "token" in anything the evaluator reads.
- Site is served under `https://dtomyn.github.io/CLIChat/`: every path in built HTML is relative.
- Capture runs on Windows only (recorded prompts contain `\\` paths and replay matches prompts exactly via `keyOf` in `providers/recorder.js`). `scripts/build-tour.js` exits with a clear message on other platforms.
- Replay pacing during capture: `LUMEN_REPLAY_CPS=1500`, `LUMEN_REPLAY_STEP_MS=650`, `LUMEN_REPLAY_COMPLETE_MS=1400` (same as the films).
- Sanitized identity shown everywhere in captures: user name **Alex**, OS user **alex**, notebook root `C:\Users\Alex\OneDrive\Lumen`.
- A missing recording ("No recording for this request" from `providers/recorder.js`) fails the build, naming chapter, step and the first 160 characters of the prompt.
- Note copy (exact):
  - `NOT_IN_DEMO`: "Not available in this demo. Install Lumen to try it."
  - `SUGGESTED_ONLY`: "The demo only answers the suggested questions."
  - `SUGGESTED_VALUES`: "The demo only answers the suggested values."
  - `ON_YOUR_COMPUTER`: "In Lumen this opens on your computer. In the demo, the file downloads instead." (used only when a download exists; otherwise `NOT_IN_DEMO`)
  - Buttons: "Back to the tour", "Use the suggested question", "Use the suggested values".
  - Insights bubble must include: "The 👍/👎 ratings here are sample feedback."
- Chapter starting state: `settings.onboarded = true` except chapter 1; engine `copilot-cli` (as in the how-to film); theme light; access `edit` for chapters 4 and 8, `read` otherwise.

## Review Focus

1. **Personal data in captures**: the build machine's OS user name (`/api/status` → `user`) and real temp paths in any response must never reach `site/`. Test in Task 3 (sanitizer) and an end-of-build scan in Task 5.
2. **Out-of-order or repeated actions**: an evaluator clicks Send twice, or performs step 5's action while on step 2. Expected: a note, never a reply from a different step. Tests in Task 1.
3. **Reload or browser Back mid-chapter**: expected: the chapter restarts cleanly at step 1 with fresh capture cursors, never a blank screen. Test in Task 8.
4. **Roaming into every rail page and Settings** in every chapter: expected: the screen renders (captured or note), no uncaught page errors. Test in Task 8.
5. **`localStorage` unavailable or a narrow window**: expected: the tour still runs (progress just isn't kept), and under 900 px the "best on a computer" notice shows with the film link. Tests in Tasks 6 and 7.

---

## File structure

```
tour/                          browser side (copied into site/)
  package.json                 {"type":"module"} (Node test imports only)
  lib/replayer.js              capture lookup: request → answer (pure)
  lib/pace.js                  NDJSON event pacing (pure) + ReadableStream wrapper
  lib/chapters.js              chapter definition validator (pure, shared with Node)
  lib/progress.js              localStorage progress, tolerant of failure
  shim.js                      wraps window.fetch before the app boots
  guide.js                     bubble, tour bar, notes, step engine
  tour.css                     guide styles (uses app.css variables)
  chapters/01-find-your-way.json … 09-insights-and-scheduling.json
  chapters/index.json          ordered list: id, file, title, blurb, minutes
  fixtures/Requirements - Text message reminders.md   (moved from film/make_workflow_tour.py REQS)
  landing/index.html, landing.css, landing.js
scripts/
  build-tour.js                capture + site assembly (CLI entry)
  tour/sanitize.js             deep path/user replacement, index.html rewrite
  tour/recording.js            merge film recordings, remap file paths
  tour/serve.js                tiny static server for preview and the walk test
  tour/walker.js               perform a step in Playwright (shared by build and walk test)
test/
  tour-replayer.test.js  tour-pace.test.js  tour-chapters.test.js  tour-sanitize.test.js  tour-recording.test.js
e2e/tour.spec.js               walk every chapter against built site/
playwright.tour.config.js      static-server config for e2e/tour.spec.js
.github/workflows/pages.yml
intents/74-interactive-tour.md
```

`site/` is build output: add `/site/` to `.gitignore`. Add `testIgnore: '**/tour.spec.js'` to `playwright.config.js`.

---

### Task 1: Capture replayer

**Files:**
- Create: `tour/package.json`, `tour/lib/replayer.js`
- Test: `test/tour-replayer.test.js`

**Interfaces:**
- Produces (capture file format, used by Tasks 5, 6):
  ```js
  // site/data/chapter-NN.json
  { chapter: 3,
    captures: [{ step: 0, method: 'GET', path: '/api/status', query: '', body: null,
                 status: 200, type: 'json' | 'ndjson', response: any /* ndjson: array of event objects */ }],
    files: { '<sanitized absolute path>': 'files/03/<name>' } }
  ```
  `step` = 0 for requests during app boot; `i` for requests made while performing step `i` and waiting for its `until`, and for roam visits made right after step `i` completed.
- Produces: `export function requestKey(method, path, query, body): string` (query params sorted; body stable-stringified with sorted keys; `null`/empty → `''`; non-JSON body → `'<binary>'`).
- Produces: `export const NOTES = { NOT_IN_DEMO, SUGGESTED_ONLY, SUGGESTED_VALUES, ON_YOUR_COMPUTER }` (exact copy from Global Constraints).
- Produces: `export function createReplayer(data): { answer(req: {method, url, body}, progress: number): Answer, reset(): void }`
  `Answer = {kind:'json', status, body} | {kind:'ndjson', status, events} | {kind:'note', note: keyof NOTES, status: 409, body: {error: string, tourNote: string}}`

Matching rules (the algorithm the tests pin):
1. Candidates = captures with the same `requestKey` and `step <= progress`.
2. If any: take the group with the highest `step`; answer them in captured order on successive calls, staying on the last. The cursor resets when that highest step changes or on `reset()`.
3. No exact candidate, `GET`: use rule 2 over captures with same `method + path` (any query/body); none → note `NOT_IN_DEMO`.
4. No exact candidate, `POST /api/chat` → note `SUGGESTED_ONLY`; `POST`/`PUT` to `/api/recipes/*` or `/api/schedules*` or `/api/assistants*` whose path matched a capture at the current step but body didn't → `SUGGESTED_VALUES`; anything else → `NOT_IN_DEMO`.

- [ ] **Step 1: Write failing tests** in `test/tour-replayer.test.js` (`const { createReplayer, requestKey, NOTES } = await import('../tour/lib/replayer.js')` inside each test):
  - `requestKey ignores query order and body key order`: `requestKey('GET','/api/x','b=2&a=1',null) === requestKey('GET','/api/x','a=1&b=2',null)`; same for bodies `{a:1,b:2}` vs `{b:2,a:1}`.
  - `latest step wins`: captures GET `/api/conversations` at step 0 (body `[]`) and step 2 (body `[{id:'c1'}]`); `answer({method:'GET',url:'/api/conversations'}, 3).body` deep-equals `[{id:'c1'}]`; at progress 1 it is `[]`.
  - `polls replay in order then stick`: three captures of GET `/api/runs/r1` at step 2 with `status: 'running'`, `'running'`, `'review'`; four calls at progress 2 return running, running, review, review.
  - `future action is a note`: POST `/api/chat` captured at step 4; `answer(..., 2)` → `{kind:'note', note:'SUGGESTED_ONLY', status:409}` and `body.error === NOTES.SUGGESTED_ONLY`.
  - `other chat text is a note`: POST `/api/chat` with a different `message` → `SUGGESTED_ONLY`.
  - `changed form values`: PUT `/api/schedules/s1` captured at step 3 with `{every:'week'}`; same path with `{every:'day'}` at progress 3 → `SUGGESTED_VALUES`.
  - `uncaptured GET`: GET `/api/folder/browse` with nothing captured → `NOT_IN_DEMO`.
  - `reset restarts cursors`: after the polls test, `reset()` then first call returns `running` again.
- [ ] **Step 2: Run** `node --test test/tour-replayer.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `tour/package.json` and `tour/lib/replayer.js` per the interfaces and rules above. Parse `url` with `new URL(url, 'http://x')`; accept string or already-parsed object `body`.
- [ ] **Step 4: Run** `node --test test/tour-replayer.test.js`. Expected: all PASS.
- [ ] **Step 5: Commit** `git add tour/package.json tour/lib/replayer.js test/tour-replayer.test.js && git commit -m "Add the tour's capture replayer"`

### Task 2: Reply pacing

**Files:**
- Create: `tour/lib/pace.js`
- Test: `test/tour-pace.test.js`

**Interfaces:**
- Produces: `export function paceSchedule(events, { startMs = 600, textMs = 33, toolMs = 650 } = {}): Array<{ delayMs: number, event: object }>`: the first event (`type: 'conversation'`) has delay 0; the first `text` or `tool` event waits `startMs`; each later `text` event waits `textMs`; the event after a `tool` waits `toolMs`; other types wait 0.
- Produces: `export function paceStream(events, opts): ReadableStream<Uint8Array>`: emits `JSON.stringify(event) + '\n'` per schedule entry; supports `cancel()`.

- [ ] **Step 1: Write failing tests**:
  - `schedule delays`: events `[conversation, text, text, tool, text, done]` → delays `[0, 600, 33, 33, 650, 0]`.
  - `stream yields NDJSON lines in order`: read `paceStream(events, {startMs:0,textMs:0,toolMs:0})` fully; split on `\n`; parsed objects deep-equal `events`.
- [ ] **Step 2: Run** `node --test test/tour-pace.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `tour/lib/pace.js` (uses global `ReadableStream`/`TextEncoder`, present in Node 18 and browsers).
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add reply pacing for the tour" -- tour/lib/pace.js test/tour-pace.test.js` (after `git add`).

### Task 3: Build helpers: sanitize, page rewrite, recording merge

**Files:**
- Create: `scripts/tour/sanitize.js`, `scripts/tour/recording.js`
- Test: `test/tour-sanitize.test.js`, `test/tour-recording.test.js`

**Interfaces:**
- Produces: `sanitize(value, { root: string, osUser: string }): value`: deep copy; in every string replace `root` (case-insensitive, both `\` and `/` separators) with `C:\Users\Alex\OneDrive\Lumen`, and whole-word `osUser` with `alex`; objects with key `user` at top level of a `/api/status` response become `'alex'`.
- Produces: `findLeaks(siteDir: string, needles: string[]): string[]`: list of `file: needle` for any needle found (case-insensitive) in any file under `siteDir`.
- Produces: `rewriteAppHtml(html: string): string`: turns `href="/…"`/`src="/…"` into relative (`app.css`, `vendor/…`, `js/main.js`, `favicon.svg`), and inserts `<link rel="stylesheet" href="../tour/tour.css">` before `</head>` and `<script type="module" src="../tour/shim.js"></script>` immediately **before** the `/js/main.js` script tag (module scripts run in document order).
- Produces: `mergeRecordings({ sources: string[], targetRoot: string, outFile: string }): { runs: number, completes: number }`: reads each `recording.json`, concatenates `runs`/`completes` per key, rewrites every key of `rec.files` whose path matches `/^.*\\film\\\.work[^\\]*\\Lumen/i` to start with `targetRoot`, copies each source's `artifacts/` into `dirname(outFile)/artifacts`, writes `outFile`.

- [ ] **Step 1: Write failing tests**:
  - `sanitize replaces root in both separator styles`: input `{a:'C:\\Temp\\lumen-tour\\Lumen\\x.xml', b:'c:/temp/lumen-tour/Lumen/y'}` with root `C:\Temp\lumen-tour\Lumen` → `C:\Users\Alex\OneDrive\Lumen\x.xml` and `C:\Users\Alex\OneDrive\Lumen\y` (normalised to `\`).
  - `sanitize replaces the OS user`: `{user:'dtomy', s:'C:\\Users\\dtomy\\x'}` with osUser `dtomy` → `{user:'alex', s:'C:\\Users\\alex\\x'}`.
  - `findLeaks reports needles`: temp dir with `a.json` containing `runneradmin` → `['a.json: runneradmin']`; with needle absent → `[]`.
  - `rewriteAppHtml`: output contains `href="app.css"`, `src="vendor/marked.js"`, no `="/`, and `tour/shim.js` appears before `js/main.js`.
  - `mergeRecordings remaps file paths`: fixture recording with `files: {'C:\\DevSource\\CLIChat\\film\\.work\\Lumen\\P\\t.xlsx': 'k-t.xlsx'}` merged with `targetRoot 'D:\\tmp\\Lumen'` → key `D:\\tmp\\Lumen\\P\\t.xlsx`; the artifact file is copied.
  - `mergeRecordings keeps both answers for a repeated key` (workflow-tour has `bc457caf272fcd7d` twice): run arrays concatenated, length 2.
- [ ] **Step 2: Run** `node --test test/tour-sanitize.test.js test/tour-recording.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules (CommonJS).
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add tour build helpers"` with the four files.

### Task 4: Chapter definitions

**Files:**
- Create: `tour/lib/chapters.js`, `tour/chapters/index.json`, `tour/chapters/01-…json` to `09-…json`, `tour/fixtures/Requirements - Text message reminders.md`
- Test: `test/tour-chapters.test.js`

**Interfaces:**
- Produces (chapter JSON shape, consumed by Tasks 5, 6, 8):
  ```json
  { "id": "03-plan-questions", "title": "Ask about a project plan", "blurb": "…", "minutes": 4,
    "setup": { "demo": "crm" | "aidlc", "onboarded": true, "access": "read", "ado": false,
               "copy": [{ "from": "samples/workflows/change-triage/Change request CR-0142.md", "ageSeconds": 60 }],
               "history": false },
    "start": "#/" ,
    "roam": ["#/assistants", "#/prompts", "#/recipes", "#/insights", "#settings", "#notebook"],
    "steps": [{ "target": "#newChatBtn", "text": "…what to click…", "why": "…why it matters to you…",
                "action": { "click": "#newChatBtn" } | { "fill": "#input", "value": "…" } | { "press": "Enter" } | { "select": "#x", "value": "…" } | { "upload": … } | null,
                "until": { "visible": ".msg.assistant .file-card" } | { "replyDone": true } | { "hidden": ".modal" },
                "suggested": "…optional prompt text offered by the SUGGESTED_ONLY note…" }] }
  ```
  `action: null` = an explanation step completed by **Next** in the bubble (no request). `"#settings"` and `"#notebook"` in `roam` are pseudo-routes the walker opens by clicking `#settingsBtn` / `#filesNavBtn`.
- Produces: `export function validateChapter(ch): string[]` (error messages; empty when valid): every step has `target`, `text`, `why`; `action` is one of the listed shapes or null; `until` is one of the listed shapes when `action` is non-null; `setup.demo` is `crm` or `aidlc`; `fill` steps on forms have `suggested` values.

Chapter content (selectors and exact prompts come from the film scripts named; copy the film's click sequence exactly, because replay only answers the identical question):

| File | Setup | Steps follow | Prompts (must match recordings) |
|---|---|---|---|
| 01-find-your-way | crm, onboarded **false** | `make_howto.py` "1. Get set up" (welcome: name **Alex**, engine, folder) and "2. Find your way around" (rail: Chat, Agents, Tasks, Notebook) | none |
| 02-chat-and-stream | crm | `make_howto.py` user-stories section (pick the agent the film picks, send) | `Write user stories for a self-service password reset` |
| 03-plan-questions | crm | `make_howto.py` section that attaches `Contoso CRM Migration.xml` and asks | `Which tasks are running late, and who owns them? Keep it short.` with the attachment |
| 04-update-and-tracker | crm, access edit | `make_howto.py` update-plan + tracker sections; end on the Excel tracker file card and "See changes" comparison | recorded `e38d0af80c7c31fa` then `Now turn the project plan into an Excel tracker with a Gantt chart.` |
| 05-guided-tasks | crm | Prompts (Prompt Lab) explanation step; Tasks → "Project health check" (`plan-health-check`); plan = `Contoso CRM Migration.xml`, focus blank | recorded `54b3831d58111760` |
| 06-agents | crm | Agents page; open one agent; Customize (show capabilities, change nothing saved except a pre-filled description); ⋯ → Export to Microsoft 365 Copilot | none |
| 07-azure-devops | aidlc, `ado: true` | `make_howto.py` ADO section (connection set up in `setup`, not shown); ask the sprint question, then the add-story request; **Apply** | `How is the current sprint going?`, recorded `6f7da49c809511a7` |
| 08-lifecycle-run | aidlc, access edit, copy CR file (age 60 s) + fixture requirements (age 120 s) | `make_workflow_tour.py` `triage()`; ends after approving the assess gate when Architecture review shows running/review | `Start a run of "Change request triage" named "CR-0142 text reminders" on "Change request CR-0142.md", and let it run automatically until a gate.` |
| 09-insights-and-scheduling | crm, `history: true` | Insights page (bubble includes the sample-feedback sentence); Tasks → a guided task → **Repeat…** weekly on Monday | none |

- [ ] **Step 1: Write failing tests** in `test/tour-chapters.test.js`:
  - `every chapter in index.json validates`: for each file in `tour/chapters/index.json`, `validateChapter(json)` deep-equals `[]`.
  - `nine chapters in order`: `index.json` ids equal the nine file ids above, in order.
  - `validator rejects a step without why`: returns a non-empty array mentioning `why`.
  - `no forbidden words`: no `text`/`why`/`title`/`blurb` in any chapter matches `/\b(CLI|session|token)s?\b/i`.
  - `insights step says ratings are sample feedback`: chapter 09 contains a step whose `why` or `text` includes `The 👍/👎 ratings here are sample feedback.`
- [ ] **Step 2: Run** `node --test test/tour-chapters.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `tour/lib/chapters.js`, write `index.json` and the nine chapter files. Move the `REQS` text from `film/make_workflow_tour.py` into `tour/fixtures/Requirements - Text message reminders.md` byte-for-byte and change the film script to read that file (no behaviour change).
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add the tour's nine chapters"` with the new files and `film/make_workflow_tour.py`.

### Task 5: Capture and site build

**Files:**
- Create: `scripts/build-tour.js`, `scripts/tour/walker.js`, `scripts/tour/serve.js`
- Modify: `package.json` (scripts `"tour:build": "node scripts/build-tour.js"`, `"tour:serve": "node scripts/tour/serve.js"`), `.gitignore` (`/site/`), `.claude/launch.json` (add `lumen-tour`: `node scripts/tour/serve.js`, port 4392)

**Interfaces:**
- Consumes: `mergeRecordings`, `sanitize`, `findLeaks`, `rewriteAppHtml` (Task 3); chapter JSON + `validateChapter` (Task 4); capture format (Task 1).
- Produces: `walker.js` → `async function performStep(page, step): Promise<void>` (does `action`, then waits for `until`; `replyDone` = no `.msg.streaming` element and the stop button hidden, timeout 120 s) and `async function openRoute(page, route)` (handles `#settings`, `#notebook` pseudo-routes; closes modal/drawer afterwards).
- Produces: `serve.js` → `node scripts/tour/serve.js [--port 4392] [--dir site]`: static files with correct MIME for `.html .js .css .json .svg .xlsx .xml .md .docx .zip`; `127.0.0.1` only.
- Produces: `node scripts/build-tour.js [--chapter 03]` → writes `site/`:
  ```
  site/index.html, landing.css, landing.js            (from tour/landing/)
  site/app/index.html (rewritten), app.css, favicon.svg, js/**, vendor/{marked,purify,hljs}.js
  site/tour/**                                          (tour/ minus package.json and fixtures)
  site/data/chapter-NN.json                             (captures)
  site/files/NN/<name>                                  (downloadable files)
  ```
  Vendor files: copy from the same `node_modules` paths `server.js` serves at `/vendor/*`.

Capture procedure per chapter (the decisions; implementation is the builder's):
1. Windows check; merge `film/recordings/howto-v2` and `film/recordings/workflow-tour` into `%TEMP%/lumen-tour/recording.json` with `targetRoot = %TEMP%/lumen-tour/Lumen`.
2. Fresh `%TEMP%/lumen-tour/data` and `.../Lumen`; spawn `node server.js` with `PORT=4393`, `LUMEN_DATA`, `LUMEN_REPLAY`, the three pacing variables, `ADO_MOCK=film/ado-demo.js`; wait for `GET /api/status`.
3. Apply `setup` through the API exactly as the films do: `PUT /api/settings` (workspace `.../Lumen`, userName `Alex` unless onboarded false, engine, access, theme light, model default), `POST /api/demo/install {pack}`, copy files with mtimes `now - ageSeconds`, ADO connection via the same requests `make_howto.py` makes against `ADO_MOCK` (a made-up test PAT for the stand-in, stored by the app). `history: true`: replay the `POST /api/chat` request bodies captured earlier in the same build for chapters 02, 03 and 05 (with `conversationId: null`, so each makes a new chat; so chapter 09 is always built after them), wait for each `done`, then `PATCH /api/conversations/:id/messages/:mid` with `{feedback:{rating:'up'}}`, `{rating:'up'}`, and `{rating:'down', reason:'Too long'}` (check the down-reason field name in `public/js/chat-actions.js` `rateReply`).
4. Open Edge via Playwright at `http://127.0.0.1:4393/` + `start`; install `page.route('**/api/**')` that calls `route.fetch()`, records `{step, method, path, query, body, status, type, response}` (type `ndjson` when the content type is `application/x-ndjson` or the path is `/api/chat`; split lines and parse), then `route.fulfill({ response, body })`.
5. Walk `steps` with `performStep`, setting the current step tag before each action; after each step visit every `roam` route with `openRoute` (tagged with that step) and return to where the step left off (re-navigate to the hash the step ended on).
6. Fail when the server prints `[replay] no recording` or any NDJSON `error` event arrives: message `Chapter <id>, step <n>: no recorded answer for "<first 160 chars>". Re-record it with LUMEN_RECORD (see film/make_howto.py).` and exit code 1.
7. Copy every file in `rec.files`/file cards the chapter produced, plus demo files referenced by `data-open-file` in captured responses, into `site/files/NN/`; build `files` map with sanitized paths.
8. `sanitize` every capture with `root = %TEMP%/lumen-tour/Lumen`, `osUser = os.userInfo().username`; write `site/data/chapter-NN.json`; stop the server.
9. After all chapters: `findLeaks('site', [os.userInfo().username, os.tmpdir()])`; any hit → exit 1 listing them.

- [ ] **Step 1: Implement** `serve.js`, `walker.js`, `build-tour.js`, the package scripts, `.gitignore` and launch entry.
- [ ] **Step 2: Run** `node scripts/build-tour.js --chapter 01`. Expected: exit 0; `site/data/chapter-01.json` exists with captures at step 0 including `GET /api/status` whose `response.user === 'alex'`.
- [ ] **Step 3: Run** `node scripts/build-tour.js`. Expected: exit 0 and nine `site/data/chapter-NN.json`; `site/files/04/` contains `Contoso CRM Migration - Tracker.xlsx`.
- [ ] **Step 4: Prove the failure path**: temporarily edit chapter 02's prompt by one word, run `node scripts/build-tour.js --chapter 02`. Expected: exit 1 with the "Chapter 02-chat-and-stream, step …: no recorded answer" message. Revert.
- [ ] **Step 5: Run** `node --test test/*.test.js`. Expected: all PASS (nothing existing broken).
- [ ] **Step 6: Commit** `git commit -m "Build the tour site from captured Lumen responses"` with the files above.

### Task 6: Browser tour layer

**Files:**
- Create: `tour/shim.js`, `tour/guide.js`, `tour/tour.css`, `tour/lib/progress.js`
- Test: `test/tour-progress.test.js`; behaviour covered end-to-end in Task 8.

**Interfaces:**
- Consumes: `createReplayer`, `NOTES` (Task 1), `paceStream` (Task 2), chapter JSON (Task 4), `site/data/chapter-NN.json` (Task 5).
- Produces: `progress.js` → `export function loadProgress(storage = globalThis.localStorage): Set<string>`, `export function markDone(id, storage)`, `export function resetProgress(storage)`; key `lumen-tour-progress`; every call wrapped so a throwing or missing `storage` returns an empty set / no-op.
- Produces: `shim.js` (module, runs before `js/main.js`): reads `?chapter=NN` (missing/invalid → redirect to `../index.html`); keeps the original `fetch`; wraps `window.fetch` so URLs whose pathname contains `/api/` await the chapter data (loaded with the original fetch from `../data/chapter-NN.json`) and are answered by `replayer.answer(req, guide.progress())`:
  - `json` → `new Response(JSON.stringify(body), {status, headers: {'Content-Type':'application/json'}})`
  - `ndjson` → `new Response(paceStream(events), {status, headers: {'Content-Type':'application/x-ndjson'}})`; while one chat reply is streaming, a second `POST /api/chat` gets note `SUGGESTED_ONLY` without consuming a capture.
  - `note` → JSON response with status 409 and `guide.showNote(note, step)`.
  - `POST /api/folder/open` with `body.path` in `data.files` → trigger a download of `../files/...` and return `{ok:true}` plus note `ON_YOUR_COMPUTER` (once per chapter); otherwise note `NOT_IN_DEMO`.
  - `POST /api/upload` → note `NOT_IN_DEMO`.
  - Other URLs pass to the original fetch.
  Exposes `window.lumenTour = { progress, chapter }` for tests.
- Produces: `guide.js` → `export function startGuide(chapter, { onNote }): { progress(): number, showNote(note, step), next(), back(), skip(), exit() }`:
  - Tour bar fixed at top: "Lumen tour · N of 9: <title>", "Step i/n", **Exit** (→ `../index.html`).
  - Bubble anchored to `step.target` (repositions on resize/scroll and when the target appears; waits up to 10 s, then shows the bubble centred with the text).
  - Step completes when `until` becomes true (MutationObserver + polling every 250 ms); `action: null` steps show **Next**.
  - **Back** moves the bubble to the previous step only (no data rewind). **Skip** performs the step with the same logic as `walker.js` (`fill`, `click`, `press`, `select`) in the page.
  - Before a `fill` step's target is shown, the field is pre-filled with `value` (pre-filled forms; spec).
  - Notes: small card near the bubble with the copy, **Back to the tour** (re-anchors the bubble; navigates to the hash the current step expects), and for `SUGGESTED_ONLY`/`SUGGESTED_VALUES` a button that fills the suggested text/values.
  - Last step done → `markDone(chapter.id)` and an end card: "Chapter complete", **Next chapter**, **All chapters**.
  - Under 900 px viewport width: tour bar shows "The tour works best on a computer" with a link to the film.
  - On load, `replayer.reset()` and progress = 1 (a reload or Back restarts the chapter).

- [ ] **Step 1: Write failing tests** in `test/tour-progress.test.js`: `markDone` then `loadProgress` contains the id (fake storage object); `loadProgress` with a storage whose `getItem` throws returns an empty set; `markDone` with `undefined` storage does not throw.
- [ ] **Step 2: Run** `node --test test/tour-progress.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `progress.js`; run the test. Expected: PASS.
- [ ] **Step 4: Implement** `shim.js`, `guide.js`, `tour.css` (reuse `app.css` custom properties for colour/radius; bubble z-index above `.modal-root`).
- [ ] **Step 5: Verify in the browser**: `npm run tour:build -- --chapter 02`, start `lumen-tour` with preview_start, open `/app/?chapter=02`. Expected: the bubble points at the first target; doing the steps streams the recorded user stories; typing a different question shows `SUGGESTED_ONLY` with "Use the suggested question"; no console errors (read_console_messages). Screenshot as proof.
- [ ] **Step 6: Commit** `git commit -m "Add the tour guide and the in-browser stand-in for the server"`.

### Task 7: Landing page

**Files:**
- Create: `tour/landing/index.html`, `tour/landing/landing.css`, `tour/landing/landing.js`

**Interfaces:**
- Consumes: `tour/chapters/index.json`, `loadProgress`/`resetProgress` (Task 6).
- Produces: `site/index.html`, `landing.css`, `landing.js` (copied by `build-tour.js`, Task 5; chapter list read from `tour/chapters/index.json` at run time).

Content: heading "Try Lumen in your browser", two-sentence pitch (from README's opening: works on your own computer, bridge to Microsoft 365 Copilot), nine chapter cards (number, title, blurb, "about N min", ✓ when done) linking to `app/?chapter=NN`, "Watch the film" (https://youtu.be/6uLWQEaM1PM), "Install Lumen" (https://github.com/dtomyn/CLIChat#start-it), **Reset progress**. Under 900 px: a notice "The tour works best on a computer. Watch the film instead?" above the cards (cards stay). Uses `../app/app.css` variables via its own CSS, light theme.

- [ ] **Step 1: Implement** the three files.
- [ ] **Step 2: Verify**: rebuild, open `/` in the `lumen-tour` preview; nine cards; finishing chapter 02 shows ✓ on its card; Reset clears it; `resize_window` mobile shows the notice. Screenshot.
- [ ] **Step 3: Commit** `git commit -m "Add the tour landing page"`.

### Task 8: Tour walk test

**Files:**
- Create: `e2e/tour.spec.js`, `playwright.tour.config.js`
- Modify: `playwright.config.js` (`testIgnore: '**/tour.spec.js'`), `package.json` (`"test:tour": "playwright test -c playwright.tour.config.js"`)

**Interfaces:**
- Consumes: built `site/`, `serve.js` (Task 5) as `webServer` on port 4392, chapter JSON, `window.lumenTour`.

Tests (one `test.describe` per chapter, generated from `index.json`):
- `walks <id> by following the guide`: open `app/?chapter=NN`; for each step: wait for the bubble, assert it is anchored to an element matching `step.target`, perform the step **by clicking/typing only on what the bubble points at** (reuse `performStep` from `scripts/tour/walker.js`), assert `window.lumenTour.progress()` advanced; at the end assert the end card and, for chapter 04, that clicking the tracker file card triggers a download named `Contoso CRM Migration - Tracker.xlsx`.
- `no stray requests or errors`: collect `pageerror` and console errors during the walk → empty; the shim records any `/api/` request answered with `NOT_IN_DEMO` while following the guide → empty.
- `roams without breaking` (Review Focus 4): from step 1 of each chapter, open each rail item and Settings; assert no `pageerror` and the bubble's **Back to the tour** returns to step 1's target.
- `reload restarts` (Review Focus 3): do two steps of chapter 03, reload; assert progress is 1 and the first bubble is visible.
- `early action is a note` (Review Focus 2): in chapter 03 at step 1, fill `#input` with the step's prompt and press Enter; assert the `SUGGESTED_ONLY` or `NOT_IN_DEMO` note shows and no assistant message appears.
- `double send is a note` (Review Focus 2): in chapter 02 at the send step, press Enter, then immediately call `fetch('/api/chat', …)` with the same body from the page; assert the second answer is status 409 with `tourNote: 'SUGGESTED_ONLY'` and exactly one assistant message is rendered.
- `works without storage` (Review Focus 5): `addInitScript` that makes `localStorage.getItem/setItem` throw; chapter 01 walk completes.
- `landing`: nine cards; at 375×812 the "works best on a computer" notice is visible.

- [ ] **Step 1: Write** the spec and config.
- [ ] **Step 2: Run** `npm run test:tour`. Expected: all PASS (fix the tour layer, not the test, if a step fails).
- [ ] **Step 3: Run** `npm run test:e2e`. Expected: existing suite still passes and does not pick up `tour.spec.js`.
- [ ] **Step 4: Commit** `git commit -m "Walk every tour chapter in a browser test"`.

### Task 9: Publish, docs and intent

**Files:**
- Create: `.github/workflows/pages.yml`, `intents/74-interactive-tour.md`
- Modify: `README.md` (a "Try it in your browser" line under the YouTube link), `intents/README.md` (index row)

`pages.yml`:
- `on: push: branches [main]`, `pull_request`, `workflow_dispatch`. `permissions: contents: read, pages: write, id-token: write`. `concurrency: { group: pages, cancel-in-progress: false }`.
- Job `build` on `windows-latest`: checkout, `actions/setup-node` (Node 20, npm cache), `npm ci`, `npm run tour:build`, `npm run test:tour`, then (push/dispatch only) `actions/upload-pages-artifact` with `path: site`.
- Job `deploy` (needs build, only `github.event_name != 'pull_request'`): `environment: github-pages`, `actions/deploy-pages`.
- On failure nothing deploys, so the previous site stays live (spec).

`intents/74-interactive-tour.md`: follow the shape in `intents/README.md` (Intent, Where, Inputs & controls, Behaviour, Outputs, Acceptance criteria, Limits, Source), describing the tour as implemented.

- [ ] **Step 1: Write** the workflow, intent, README and index changes.
- [ ] **Step 2: Verify** the workflow parses: `gh workflow view pages.yml` after pushing the branch, or check YAML with `node -e "require('fs').readFileSync('.github/workflows/pages.yml','utf8')"` plus a visual review against the bullets above. Push and open a PR only with the owner's go-ahead; the PR run must show `build` green and `deploy` skipped.
- [ ] **Step 3: Owner step (not automated):** Settings → Pages → Source: **GitHub Actions**.
- [ ] **Step 4: Commit** `git commit -m "Publish the tour to GitHub Pages"`.
