# Plan 31: Onboarding tutor

**Size:** large (two to three sessions)
**Files:** new `tools/people.js`, new `tools/terms.js`, new `tools/onboarding.js`, new `defaults/onboarding-paths.json`, new `agents/program-guide.json`, new `skills/onboarding/SKILL.md`, new `lib/server/routes/onboarding.js`, new `public/js/onboarding-path.js`; changes to `tools/backlog.js`, `tools/office-mcp.js`, `lib/tool-labels.js`, `lib/store.js`, `server.js`, `public/js/router.js`, `public/js/home.js`, `public/js/main.js`, `public/app.css`; optional `tools/briefing/script.js` (Task 7); new tests `test/people.test.js`, `test/terms.test.js`, `test/onboarding.test.js`, `e2e/onboarding.spec.js`; new intent `intents/100-onboarding-tutor.md`
**Needs first:** nothing for Tasks 1–6. [Plan 28](28-program-map.md) makes "who to ask about FD-012" work by ID (Task 3 uses it when present). [Plan 30](30-video-briefings.md) is needed for Task 7 (the video version).

## Intent
As someone joining a program, I want Lumen to give me a reading path for my role through the program's own documents,
a ten-minute version of the program, the program's terms and acronyms, short quizzes to check I've understood, and
who to ask about what, so that I am useful in days instead of weeks and stop interrupting people with questions the
documents already answer.

## Why
Everything a newcomer needs is already in the notebook folder: the PID, BRDs, Ways of Working, the Solution
Blueprint, ADRs, the plan, the RAID log and the capacity sheet. The `program-knowledge` skill can answer questions
from them, but only when the newcomer knows what to ask.

Nothing today:
- puts the documents in a sensible order for a role;
- builds a program glossary (`tools/glossary.js` only checks English–French terminology);
- says who owns what. Owners are scattered across RAID owners, plan resources, capacity roles, document "Owner:" header lines, approval stamps and the publishing log, and no code joins them;
- checks understanding.

## Decisions (recommended; confirm with the owner before building)

| # | Question | Recommendation | Why |
|---|---|---|---|
| D1 | Where does personal progress live? | `data/onboarding.json` (a store collection): per person and notebook folder. The **pack, glossary and quizzes** are saved in the notebook (`Onboarding/`), so the next joiner reuses them. | Progress is personal and stays on the person's machine. The content is shared program material. |
| D2 | People data | **Names and roles only, taken from the program's own files, each with where it was found.** Email addresses and phone numbers are stripped, never stored or shown. "Who to ask" never contacts anyone. | The files already name these people for this purpose. Copying contact details would make a directory nobody asked for. |
| D3 | Quiz correctness | **Code checks every question.** The AI drafts questions, each with a supporting quote. `save_quiz` keeps a question only when the quote is found in the source (`raid.locateQuote`) and the correct choice's key words appear in it. Fewer than 3 kept means no quiz is saved. | A wrong "correct answer" teaches the wrong thing, and newcomers can't tell. |
| D4 | Role paths | Seeded from `defaults/onboarding-paths.json` into a store collection (`collection('onboarding-paths')`), like recipes. Seven roles: Business analyst, Delivery lead / PM, Developer, Tester, Change and training, Security, Executive sponsor. Editing paths in the UI is out of scope. | Same seeding pattern as prompts and recipes. Built-in updates arrive through `lib/builtin-updates.js`. |
| D5 | Which document is "the" BRD? | Use a **Knowledge Inventory** workbook if the folder has one: a sheet with a document or file column and a status column, preferring Approved or Current rows (the `program-knowledge` skill already tells the AI to read one first). Otherwise match file names per step (`find.patterns`), with the `Knowledge/` folder first and newest first. | Same precedence the skill already uses. Never pick a `(proposed)` copy. |
| D6 | The ten-minute version | A **computed skeleton with labelled narrative**, the same pattern as the status pack. Dates, decisions, risks, people and terms are filled by code. The AI writes only the "In short" paragraph per section, passed as `narrative`, each labelled *Summary written by Lumen*. | Facts are computed in code. |

## Design

### People (`tools/people.js`)
- `readPeople(root, files) → Promise<{ people: [Person], warnings }>` where
  `Person = { name, roles: string[], areas: [{ topic, how, site }] }` and `Site = { file, at?, heading?, line? }`.
- Sources, each recorded as `how`:

  | `how` | Source | Reuses |
  |---|---|---|
  | `owner-line` | `Owner:`, `Author:` or `Approver:` in the first 15 lines of a `.md/.docx` (`/\b(Owner\|Author\|Approver)\s*:\s*([^·\|\n]+)/i`) | `governance.readText` |
  | `approved` | `> Approved by NAME on DATE` stamps | `publish.approvalOf` |
  | `published` | the *Approver* column of `Published/publishing-log.xlsx` | `publish.readLog` |
  | `raid-owner` | RAID item owner; topic = item title | `status.readRaid` |
  | `plan-resource` | task resources; topic = the task's level-1 or level-2 summary name | `project.readPlan` |
  | `capacity` | person and role | `capacity.readCapacity` |
  | `control` | the SCTM *responsible* value; topic = control ID and title | `controls.readSctm` |
  | `backlog` | *Assigned To*; topic = parent feature or epic title (add `assigned` to `backlog.readBacklog` rows) | `backlog.readBacklog` |
- **Role values** in owner lines ("Delivery Lead (fictional)") are kept as roles, not names. A value is a role when it matches the role list from `capacity`, `change.readRoles`, or `/\b(lead\|manager\|owner\|architect\|analyst\|sponsor\|officer\|team)\b/i` with no person-name shape (two or more capitalised words with no role word).
- `normaliseName(raw) → string|null`: strips emails (`/\S+@\S+/`), phone numbers (`/\+?\d[\d\s().-]{6,}\d/`), brackets, and `(fictional)`. Turns `Smith, Dana` into `Dana Smith`. Returns null for empty results.
- `mergePeople(list)`: merges by normalised name, case-insensitive. Initials (`D. Smith`) are **not** merged with full names: they stay separate and the UI shows both.
- `whoToAsk(people, query, { map? }) → [{ name, roles, score, why: [{ topic, how, site }] }]` (top 5).
  - Scoring: the number of query words (stop words removed, stems by a trailing-`s`/`ing`/`ed` strip) found in `topic` or `roles`, with ×2 for `owner-line` and `approved`.
  - When `query` contains an ID and plan 28's index exists, also add the owners of items that define or cite that ID (RAID owner, task resources, control responsible), with `how: 'map'`.

### Program terms (`tools/terms.js`)
- `readTerms(root, files) → Promise<{ terms: [Term], conflicts: [Term] }>` where
  `Term = { term, expansion?, definition?, fr?: string[], sources: Site[] }`.
- Patterns:
  1. `Full Name (ABC)`: accepted when ABC's letters are the initials of a run of words just before the bracket, ignoring *of / and / the / for / de / et*.
  2. `ABC (Full Name)`: the same check, reversed.
  3. Tables whose header row has `/^(term|acronym|abbreviation)$/i` and `/^(definition|meaning|description|expansion)$/i` (Markdown pipe tables via `governance.scan().tables`, and workbook sheets).
  4. Lines under a heading matching `/glossary|definitions|acronyms|terms/i` shaped `**Term** – definition` or `Term: definition`.
  5. French equivalents from any English–French glossary workbook (`glossary.readGlossary`) are attached to a term with the same English text.
- A term with two different expansions goes into `conflicts`, with both sources (case and punctuation differences don't count).
- `lookupTerm(terms, q)` matches the term exactly (case-insensitive), then by prefix, then by words in the expansion.

### Paths (`defaults/onboarding-paths.json`, `tools/onboarding.js`)
```
{ "id": "ba", "name": "Business analyst", "emoji": "🧩", "builtin": true,
  "steps": [ { "id": "pid", "title": "Why the program exists and what is in scope", "why": "…", "minutes": 20,
               "find": { "kind": "pid", "patterns": ["\\bPID\\b", "project initiation", "charter"] } },
             { "id": "brd", … "kind": "brd", "patterns": ["\\bBRD\\b", "business requirements"] },
             { "id": "wow", … "kind": "wow", "patterns": ["ways of working"] },
             { "id": "rtm", … "kind": "rtm", "patterns": ["traceab", "\\bRTM\\b", "\\bTRM\\b"] },
             { "id": "fdd", … }, { "id": "raid", … }, { "id": "decisions", "find": { "kind": "adr-folder", "patterns": ["ADRs?$"] } } ] }
```
- Per-role step lists:
  - **Delivery lead:** pid, plan, raid, wow, capacity, decisions, status.
  - **Developer:** blueprint, tdd, api-standards, adr, data-model, wow, dev-pack note.
  - **Tester:** brd, rtm, test cases, defects, wow, release checklist.
  - **Change and training:** pid, cia, roles, training, glossary.
  - **Security:** blueprint, sctm, control catalogue, evidence, tdd-security.
  - **Executive sponsor:** pid, latest status report, raid, decisions.
- `resolvePath(root, path, { inventory? }) → { steps: [{ ...step, file?: '<rel>', status: 'found'|'missing', alternatives: string[] }] }`, following D5.
- `readInventory(root) → [{ document, file?, status, owner?, version?, at }]|null`: the first workbook whose name matches `/knowledge inventory|source register/i`. Headers are found like `release.readSheet`.

### The ten-minute version (`tools/onboarding.js`)
- `buildPack(root, { role, plan?, raid?, narrative = {} }) → Pack`:
  ```
  Pack = { schemaVersion: 1, role, project, builtAt,
    sections: [ { id, title, facts: [{ text, site }], summary?: { text, label: 'Summary written by Lumen' } } ],
    path: resolvePath(...).steps, missing: string[] }
  ```
  Sections, in order:
  - `purpose`: PID headings 1–2 levels deep as facts.
  - `dates`: the next 6 milestones and the go-live, from `project.readPlan`; milestone tasks, forecast finish.
  - `how-we-work`: Ways of Working headings, and the Definition of Ready and Done sections if found.
  - `architecture`: Blueprint headings.
  - `decisions`: Accepted ADRs (`governance.readAdrs`, newest 5) and the last 5 RAID decisions.
  - `risks`: the top 5 open risks by score, with owner.
  - `people`: the top 8 people by area count, with roles.
  - `terms`: the 25 terms cited most often.
  - `path`: the reading path.

  A section with no source is kept with the fact "Not found in this notebook" and listed in `missing`.
- `renderPackMarkdown(pack) → string`. The Word file is made with `md-export.js` `toDocx` (the program template, if the notebook has `Templates/Onboarding Template.dotx`).

### Quizzes (`tools/onboarding.js`)
- `checkQuiz(sourceFile, questions) → Promise<{ kept: [Question], dropped: [{ n, reason }] }>` with
  `Question = { q, choices: string[4], answer: 0–3, quote, site? }`.
  - The source is split into segments by `governance.scan` lines; `raid.locateQuote` finds each quote, and the site gets the heading and line.
  - Reasons for dropping: `QUOTE_NOT_FOUND`; `ANSWER_NOT_SUPPORTED` (none of the correct choice's words of 4 or more letters, after stop words, appear in the quote); `BAD_SHAPE` (not 4 distinct choices, or the answer out of range); `DUPLICATE` (the same question text twice).
- `saveQuiz(root, sourceFile, kept) → { saved: 'Onboarding/Quizzes/<source stem>.json' }`, refused when `kept.length < 3`.

### Tools (office server)
| Tool | Access | Input | Returns |
|---|---|---|---|
| `who_to_ask` | read | `{ query }` | `whoToAsk` top 5, each `why` with its site |
| `program_terms` | read | `{ query? }` | `lookupTerm` matches, or the first 100 terms plus `conflicts` |
| `onboarding_path` | read | `{ role }` | `resolvePath` for the role |
| `build_onboarding_pack` | write | `{ role, plan?, raid?, narrative? }` | `{ saved: <md>, docx, json: 'Onboarding/<Role> - pack.json', missing }` |
| `save_quiz` | write | `{ path, questions }` | `{ saved?, kept, dropped }` |

Labels: "Finding who knows about <query>", "Looking up <query> in the program's terms", "Building a reading path for
<role>", "Writing the ten-minute version for <role>", "Checking and saving a quiz on <file>".

**Skill** `onboarding` (`readTools: list_office_files, read_document, read_spreadsheet, who_to_ask, program_terms, onboarding_path`; `writeTools: build_onboarding_pack, save_quiz`). Its body says:
- answer "who" questions only from `who_to_ask`, citing where each name was found;
- write quiz questions from the document's own sentences, each with an exact quote;
- never invent owners or definitions.

**Agent** `program-guide.json` ("Program guide", 🧭, category Everyday, access `edit`, skills `["program-knowledge", "onboarding"]`, plus `program-map` when it exists). Starters: "I'm new as a tester. Where do I start?", "What does HIP mean here?", "Who should I ask about the fee rules?"

### Screen: New here? (`#/onboarding`)
- **Home** gets a card *New to this program? Start here* when the notebook has a `Knowledge/` folder or an inventory. It is dismissable (`settings.onboardingCardHidden`).
- **Header:** a role picker (the seven roles). The choice is saved in the progress record.
- **Tab Path:** the steps in order, each with title, why, minutes, and the file found (or "Not in this notebook yet" with the patterns tried, in plain words). Buttons:
  - **Open**.
  - **Ask about this**: a new chat with the Program guide and the file attached.
  - **Done** (a checkbox).
  - **Quiz me**: shown when a quiz exists for the file. It is taken inline: one question at a time, the score at the end, and on a wrong answer the cited sentence with **Open at this place**.
  - **Make a quiz**: when no quiz exists. It starts a chat asking the guide to write 5 questions with quotes and call `save_quiz`.

  A step whose file changed since it was marked done shows "Updated since you read it" (the fingerprint stored at Done vs now, `snapshot.fingerprint`). A progress bar shows the minutes done out of the total.
- **Tab Ten-minute version:** shows the latest `Onboarding/<Role> - pack.json` rendered as sections with sites, or **Make it** (a chat with the guide that calls `build_onboarding_pack`).
- **Tab Terms:** a search box over `program_terms`, conflicts shown with both sources.
- **Tab Who to ask:** a search box over `who_to_ask`, each result with the reasons and their sites, and the line "Names come from the program's own files. Lumen doesn't contact anyone."

### API (`lib/server/routes/onboarding.js`, add `'onboarding'` to `ROUTES`)
| Route | Does |
|---|---|
| `GET /api/onboarding?workspace=` | The person's progress record for this folder (created on first call), plus `paths` (id, name, emoji) |
| `GET /api/onboarding/path?workspace=&role=` | `resolvePath`, merged with progress (done and `updatedSinceDone` per step) |
| `PATCH /api/onboarding` | Body `{ workspace, role?, step?: { id, done } }`. Stores `doneAt` and `hashAtDone` |
| `GET /api/onboarding/terms?workspace=&q=` | `lookupTerm` |
| `GET /api/onboarding/people?workspace=&q=` | `whoToAsk` |
| `GET /api/onboarding/quiz?workspace=&file=` | The saved quiz **without** `answer` fields |
| `POST /api/onboarding/quiz/answer` | Body `{ workspace, file, n, choice }`. Returns `{ correct, quote, site }` and stores the score on completion |

Progress record (`data/onboarding.json`, `store.onboarding = collection('onboarding')`):
`{ id, workspace, person: settings.userName, role, steps: { <stepId>: { doneAt, file, hashAtDone } }, quizzes: { <file>: { score, total, takenAt } } }`.
Older installs have no `onboarding.json`, and the collection starts empty.

## Global constraints
- No new npm packages, no new ports, vanilla JS, one CSS file.
- Plain language: "reading path", "ten-minute version", "terms", "who to ask", "quiz". Never "index", "token", "session", "CLI".
- No email addresses or phone numbers are stored, returned by a tool, or shown (D2).
- Every fact in the pack, every person and every term carries its site.
- Quiz answers are never sent to the browser before the person answers (`GET …/quiz` strips `answer`).

## Review focus
1. **The same person written three ways** (`Dana Smith`, `Smith, Dana`, `D. Smith`). Expect the first two merged and the initials shown separately (Task 1 test `nameVariants`).
2. **An owner line with an email and phone** (`Owner: Dana Smith <dana@contoso.com>, 613-555-0100`). Expect `Dana Smith` only (Task 1 test `noContactDetails`).
3. **An acronym with two expansions in different documents** (`HIP` = Health Integration Platform vs Hybrid Integration Pattern). Expect both shown as a conflict with sources, not one silently picked (Task 2 test `conflictingExpansions`).
4. **A quiz question whose quote is paraphrased, not copied.** Expect it dropped with `QUOTE_NOT_FOUND`, and the reply saying how many were kept (Task 4 test `paraphraseDropped`).
5. **A role path in a notebook with no PID or Blueprint.** Expect those steps shown as "Not in this notebook yet", the pack listing them in `missing`, and nothing hidden (Task 3 test `missingDocsListed`).

---

### Task 1: People
**Files:** create `tools/people.js`, `test/people.test.js`; modify `tools/backlog.js` (`assigned` on rows)
**Interfaces:**
- Consumes: `governance.readText`, `publish.approvalOf`, `publish.readLog`, `status.readRaid`, `project.readPlan`, `capacity.readCapacity`, `controls.readSctm`, `backlog.readBacklog`, `change.readRoles`.
- Produces: `readPeople(root, files) → { people, warnings }`, `normaliseName(raw)`, `mergePeople(list)`, `whoToAsk(people, query, { map? })`.

- [ ] Write `test/people.test.js`:
  - `nameVariants`: `mergePeople` on `Dana Smith`, `Smith, Dana` and `D. Smith` gives 2 people, one with 2 sources.
  - `noContactDetails`: `normaliseName('Dana Smith <dana@contoso.com>, 613-555-0100') === 'Dana Smith'`.
  - `roleNotName`: an owner line `Owner: Delivery Lead (fictional)` gives a role, not a person named "Delivery Lead".
  - `fromTheDemo`: `readPeople` on a temp copy of `demo/` finds at least one `raid-owner` and one `plan-resource`, and every area has a `site.file`.
  - `whoToAskScores`: with two people, one owning RAID item "Data migration rehearsal" and one a plan resource on "Training", `whoToAsk(people, 'migration')[0]` is the first, with `why[0].how === 'raid-owner'`.
  - `noEmailAnywhere`: `JSON.stringify(await readPeople(...))` on a fixture containing emails doesn't match `/@/`.
- [ ] Run `node --test test/people.test.js`, see it fail, implement, see it pass. `npm test` (backlog tests stay green).
- [ ] Commit: `Onboarding: who owns what, from the program's own files`.

### Task 2: Program terms
**Files:** create `tools/terms.js`, `test/terms.test.js`
**Interfaces:**
- Consumes: `governance.readText`, `governance.scan`, `excel.open`, `glossary.readGlossary`.
- Produces: `readTerms(root, files) → { terms, conflicts }`, `lookupTerm(terms, q)`.

- [ ] Write `test/terms.test.js`:
  - `fullNameThenAcronym`: `the Online Permit Renewal (OPR) service` gives `{ term: 'OPR', expansion: 'Online Permit Renewal' }` with a site line.
  - `acronymThenFullName`: `HIP (Hybrid Integration Pattern)` is found.
  - `rejectsNonInitials`: `the new portal (OPR)` gives no expansion.
  - `glossaryTable`: a Markdown table `| Term | Definition |` under `## Glossary` gives definitions.
  - `conflictingExpansions`: two files defining `HIP` differently give one entry in `conflicts` with 2 sources.
  - `frenchAttached`: with `samples/change/EN-FR Glossary.xlsx` in the files, a term present there gains `fr`.
  - `fromTheSample`: `readTerms` on `samples/aidlc` gives at least 5 terms.
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Onboarding: the program's terms and acronyms, with where each is defined`.

### Task 3: Paths and the ten-minute version
**Files:** create `tools/onboarding.js`, `defaults/onboarding-paths.json`, `test/onboarding.test.js`; modify `lib/store.js` (`'onboarding-paths'` and `onboarding` collections)
**Interfaces:**
- Consumes: Tasks 1–2; `project.readPlan`, `governance.readAdrs`, `status.readRaid`, `md-export.toDocx`.
- Produces: `readInventory(root)`, `resolvePath(root, path, { inventory })`, `buildPack(root, opts) → Pack`, `renderPackMarkdown(pack)`.

- [ ] Write the tests in `test/onboarding.test.js` (set `LUMEN_DATA` to a temp folder before loading the store):
  - `paths are valid`: every path in `defaults/onboarding-paths.json` has a unique `id`, ≥ 4 steps, `minutes > 0`, and compilable `patterns`. No step text contains `CLI`, `session` or `token`.
  - `resolves the BA path on the sample`: on `samples/aidlc`, the `pid` and `brd` steps are `found`, and their files are under `Knowledge/`.
  - `neverPicksProposed`: with `BRD (proposed).docx` beside `BRD.docx`, the step picks `BRD.docx`.
  - `inventoryWins`: a `Knowledge Inventory.xlsx` marking `BRD v1.2.docx` Approved and `BRD v1.3 draft.docx` Draft gives the v1.2 file.
  - `missingDocsListed`: an empty folder gives every step `missing`, and `buildPack(...).missing` lists the purpose and architecture sections.
  - `packFactsHaveSites`: `buildPack` on the CRM demo with the BA role: every fact in `dates`, `risks` and `decisions` has `site.file`. The `dates` facts include at least one milestone date from the plan.
  - `narrativeLabelled`: `narrative: { purpose: 'In short…' }` gives `sections[0].summary.label === 'Summary written by Lumen'`.
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Onboarding: reading paths for seven roles and a ten-minute version of the program`.

### Task 4: Quizzes
**Files:** extend `tools/onboarding.js` and `test/onboarding.test.js`
**Interfaces:**
- Consumes: `raid.locateQuote`, `governance.readText`, `governance.scan`.
- Produces: `checkQuiz(sourceFile, questions) → { kept, dropped }`, `saveQuiz(root, sourceFile, kept) → { saved }`.

- [ ] Write the tests, on a Markdown fixture containing the sentence `Renewal fees are waived for applicants over 65.`:
  - `keepsSupported`: a question with that exact quote and the correct choice `Applicants over 65` is kept, with a site line.
  - `paraphraseDropped`: the quote `People older than 65 don't pay` is dropped with `QUOTE_NOT_FOUND`.
  - `answerNotSupported`: the exact quote but the correct choice `Students` is dropped with `ANSWER_NOT_SUPPORTED`.
  - `badShape`: 3 choices, or `answer: 4`, gives `BAD_SHAPE`.
  - `needsThree`: with 2 kept, `saveQuiz` throws a friendly error, and no file is written.
  - `savesUnderOnboarding`: with 3 kept, the file is written to `Onboarding/Quizzes/<stem>.json`.
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Onboarding: quizzes whose answers are checked against the document`.

### Task 5: Tools, skill and agent
**Files:** modify `tools/office-mcp.js`, `lib/tool-labels.js`; create `skills/onboarding/SKILL.md`, `agents/program-guide.json`; extend `test/onboarding.test.js`
**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: tools `who_to_ask`, `program_terms`, `onboarding_path`, `build_onboarding_pack`, `save_quiz`.

- [ ] Write the tests:
  - `tools over stdio`: spawn `office-mcp.js` on a temp copy of `samples/aidlc`. `tools/list` includes the five tools. `program_terms {}` returns `terms`, and `build_onboarding_pack { role: 'ba' }` returns `saved` under `Onboarding/`.
  - `read-only refuses writes`: with `OFFICE_MCP_READONLY=1`, `save_quiz` fails with the friendly read-only error.
  - `skill lists real tools`: every tool in `skills/onboarding/SKILL.md` is registered, and the agent's skills exist.
  - `labels`: `officeLabel('who_to_ask', { query: 'fees' }).label === 'Finding who knows about fees'`.
- [ ] Run, fail, implement, pass. `npm test`.
- [ ] Commit: `Onboarding: the Program guide agent and its tools`.

### Task 6: Screen and API
**Files:** create `lib/server/routes/onboarding.js`, `public/js/onboarding-path.js`, `e2e/onboarding.spec.js`; modify `server.js` (`ROUTES`), `public/js/router.js` (`onboarding` → `renderOnboardingPage`), `public/js/home.js` (the card), `public/js/main.js` (`refreshView` list), `public/app.css`
**Interfaces:**
- Consumes: Tasks 1–4, `store.onboarding`.
- Produces: the routes in Design and `renderOnboardingPage()`. (The file name `onboarding-path.js` avoids clashing with the existing first-run `public/js/onboarding.js`.)

- [ ] Write `e2e/onboarding.spec.js` (scratch server, AIDLC sample installed):
  - Home shows *New to this program? Start here*, and clicking it opens `#/onboarding`.
  - Choosing *Business analyst* lists the steps, and the PID step shows a file name.
  - Ticking **Done** survives a reload.
  - Seed a quiz file in setup. **Quiz me** shows question 1. The response of `GET /api/onboarding/quiz` contains no `"answer"`. A wrong choice shows the cited sentence.
  - The *Terms* tab finds a term from the sample. The *Who to ask* tab shows the line about names coming from the program's files.
  - Change a done step's file on disk, then reload: "Updated since you read it" shows.
- [ ] Run, fail, implement, pass. `npm test`. `node --check` on every changed file.
- [ ] Verify in the browser with `lumen-scratch`: walk the whole path as a tester, including **Make a quiz** with the fake engine (if it can't call tools, check the chat opens with the right agent, attachment and message).
- [ ] Commit: `Onboarding: a New here? page with reading path, quizzes, terms and who to ask`.

### Task 7 (needs plan 30): The ten-minute version as a video
**Files:** modify `tools/briefing/script.js`, `tools/office-mcp.js` (`build_video_briefing` accepts `kind: 'onboarding', pack`); extend `test/briefing-script.test.js`
**Interfaces:**
- Consumes: plan 30 `Briefing`, `checkSpoken`, the templates; Task 3 `Pack`.
- Produces: `buildOnboardingBriefing(pack, { language }) → Briefing`.

- [ ] Write the test `onboarding briefing`: from `buildPack` on the CRM demo, the slides are `title, purpose, dates, how-we-work, decisions, people, path, close`, each `checkSpoken(say, facts).ok`. Total spoken words are ≤ 600 (this kind targets 4 minutes, not 2).
- [ ] Run, fail, implement, pass.
- [ ] Add **Make a video** to the *Ten-minute version* tab (calls the tool through a chat, like **Make it**).
- [ ] Commit: `Onboarding: the ten-minute version as a narrated video`.

### Task 8: Intent and docs
- [ ] Write `intents/100-onboarding-tutor.md` from the built behaviour, and add it to `intents/README.md`. Update `intents/32-program-knowledge.md` (the Program guide uses the same sources).
- [ ] Mark plan 31 built in `docs/plans/README.md`.
- [ ] Commit: `Onboarding tutor: intent file`.

## Acceptance checks
- On the AIDLC sample, a new tester picks their role and gets an ordered path of real files from the notebook, with minutes and reasons.
- "Who should I ask about the fee rules?" in a chat with the Program guide names people found in the files, each with where they were found, and never an email address.
- "What does HIP mean here?" answers from `program_terms` with the defining document and line, and shows both meanings if the documents disagree.
- A saved quiz never contains a question whose answer is not backed by an exact sentence in the document.
- The ten-minute version lists sections the notebook can't fill instead of inventing them.

## Out of scope
- Editing role paths in the UI (D4).
- Messaging or scheduling time with the people named in *Who to ask*.
- Tracking a whole team's onboarding (progress is personal; D1).
- Microsoft 365 people lookup (Work IQ could add that later, behind its own opt-in).
