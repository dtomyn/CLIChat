# Enhancement plans

Thirteen enhancements, grouped into seven plans. Each plan is sized for one working session: it touches a small set of files, it can be tested on its own, and it leaves the app shippable.

| # | Plan | Enhancements | Size | Depends on |
|---|---|---|---|---|
| 01 | [Reply actions and shortcuts](01-reply-actions-and-shortcuts.md) | Suggestion chips, copy a table, keyboard shortcuts | S | none |
| 02 | [Edit, resend and branch](02-edit-resend-and-branch.md) | Edit and resend your own message, branch a chat | M | none |
| 03 | [Save a reply as Word or Excel](03-save-reply-as-document.md) | Save a reply as a document | M | none |
| 04 | [Feedback, templates and usage](04-feedback-templates-usage.md) | Thumbs up/down, turn a prompt into a quick start, usage view | M | none |
| 05 | [Chat context and file changes](05-chat-context-and-file-changes.md) | Pin files to a chat, show what changed in the folder | M | none |
| 06 | [Guided delivery lifecycle](06-guided-lifecycle-pipeline.md) | Run the AIDLC stages as a pipeline with approval steps | L | 02 helps (it adds `forkConversation`) |
| 07 | [Scheduled checks](07-scheduled-checks.md) | Run quick starts on a schedule | L | 04 helps (it adds unread state) |
| 08 | [Azure DevOps wiki and work items](08-azure-devops.md) | Search, read, create and edit work items and wiki pages | L | 06 for phase 4 |

Suggested order: 01 → 02 → 03 → 04 → 05 → 06 → 07. Plans 01 to 05 don't depend on each other.

Plans 09–18 cover the AI use-case catalogue (AIThemes.pdf). Progress for all 42 use cases is tracked in [INVENTORY.md](INVENTORY.md).

Plans 19–27 extend guided lifecycle workflows ([intent 34](../../intents/34-guided-lifecycle-runs.md)) beyond decisions and conditions. Each opens with the
intent it would add, so it can become an intent file once it is built.

| # | Plan | What it adds | Size | Depends on |
|---|---|---|---|---|
| 19 | [Review loops](19-workflow-review-loops.md) | A reviewer stage sends work back to its author with findings, for a set number of rounds | M | none |
| 20 | [Computed conditions and gates](20-workflow-computed-conditions.md) | Route and block on facts counted in code (uncovered IDs, open questions); combined and *otherwise* conditions | L | none |
| 21 | [Decision reasons](21-workflow-decision-reasons.md) | `Because:` line from the agent; a person's reason when they change the decision | S | none |
| 22 | [Autopilot up to the next gate](22-workflow-autopilot.md) | Ready stages start on their own; only gate stages wait; "waiting for you" badge | M | 20 helps |
| 23 | [Run record and gate pack](23-workflow-run-record.md) | Append-only audit log for each run, version history, run record, gate pack built from a run | M | 21 helps |
| 24 | [Stage kinds](24-workflow-stage-kinds.md) | Run settings, output checks, person stages, sub-workflows | L | 22 helps |
| 25 | [More built-in workflows](25-more-built-in-workflows.md) | Change triage, release, architecture, data mapping, change-to-training | M | none |
| 26 | [Insights and re-baselining](26-workflow-insights-and-rebaseline.md) | Send-back rates and stage times across runs; v2 of a run with impact preview and carry forward | M | 23, 20 |
| 27 | [Workflows from chat](27-workflows-from-chat.md) | Lumen agent lists runs and proposes starting runs/stages through approval cards; never approves | S–M | 22 helps |

Suggested order: 21 → 19 → 20 → 23 → 22 → 25 → 27 → 24 → 26.

Plans 28–31 go beyond single tasks: they join what the tools already read into one program picture, and use it to
warn, brief and teach. Each opens with the intent it would add (intents 97–100) and a table of decisions with a
recommended answer to confirm with the owner before building. Tasks are test-first, with test names and assertions.

| # | Plan | What it adds | Size | Depends on |
|---|---|---|---|---|
| 28 | [Program map](28-program-map.md) | One index of every ID and link in the notebook (requirements, design, stories, tests, plan tasks, RAID, controls, ADRs, work items), each with its file and cell or heading; "what depends on this?"; a map page. **Built** ([intent 97](../../intents/97-program-map.md)) | L | none |
| 29 | [Stale-document alerts](29-stale-document-alerts.md) | Notices when a definition changes, lists everything that refers to it, and drafts the update behind an Approve card. **Built** ([intent 98](../../intents/98-stale-document-alerts.md)) | L | 28 |
| 30 | [Video briefings](30-video-briefings.md) | A two-minute narrated briefing from the status facts (executive or team): Windows speech, a self-running PowerPoint deck, MP4 through PowerPoint, an in-app player. **Built** ([intent 99](../../intents/99-video-briefings.md)) | L | none |
| 31 | [Onboarding tutor](31-onboarding-tutor.md) | Reading paths by role, a ten-minute version of the program, program terms, who to ask, and quizzes checked against the documents. **Built** ([intent 100](../../intents/100-onboarding-tutor.md)) | L | 28 helps; 30 for the video version |
| 32 | [Add your own skills](32-user-skills.md) | Write, upload or copy a skill (instructions, reference files, templates, scripts) kept in `data/skills/`, switch it on for agents and chats; tools limited to the ones Lumen already has, gated by file access; scripts (second release) run by Lumen's server only after approving the skill folder and each run. Release 1, Release 2 (scripts, with the [design note](32-user-skills-design-note.md)) and Release 3 (approved programs run in a Microsoft MXC sandbox where available, labelled where not) **built** ([intent 101](../../intents/101-add-your-own-skills.md)); VS Code export of your skills built; Microsoft 365 export and team library later | L | none |

Suggested order: 28 → 29, with 30 and 31 in either order alongside. 31's last task needs 30.

Plan 32 trims the agent catalogue. Lumen ships 63 built-in agents, many of them twins or near-duplicates; the plan
leaves one agent per kind of job, and a retired agent resolves to its replacement.

| # | Plan | What it adds | Size | Depends on |
|---|---|---|---|---|
| 32 | [Fewer, clearer agents](32-agent-consolidation.md) | Retired-agent aliases; tool rules moved from agents into skills; persona agents become prompts; agents on the same skills merged (40 → 27); Foundry agents stay separate, hidden until Foundry is set up | L | none |

## Ground rules for every plan

- **No new downloads.** `jszip` and `exceljs` are already in `node_modules`. If a plan seems to need a new package, stop and ask the owner first (see the owner's global CLAUDE.md).
- **No new listening ports.** Everything goes through the existing server on `127.0.0.1:4317`.
- **Keep the stack.** That means vanilla JS ES modules in [public/js/](../../public/js/), one CSS file, and a zero-framework [server.js](../../server.js) with [lib/server/](../../lib/server/). There is no build step.
- **Write for business users.** Labels, toasts and errors use plain language. Never mention CLI, session or token in the UI.
- **Data stays local.** New data goes into the JSON files under `data/` through [lib/store.js](../../lib/store.js). Older conversation files will lack the new fields, so code must tolerate them being missing.
- **Verify in the running app.** Start it with `npm start` and exercise the feature in a browser. Also run `node --check` on every changed JS file. Add or update unit tests in `test/` (run with `node --test test/*.test.js`) for pure helpers such as parsers and converters, and browser tests in `e2e/` (`npm run test:e2e`) for screens.

## Code anchors used across plans

| What | Where |
|---|---|
| Composer HTML and key handling | `composerHTML`, `bindComposer` in `public/js/composer.js` |
| Message rendering | `msgHTML`, `assistantInner` in `public/js/chat.js` |
| Message action clicks | `chatClicks` in `public/js/chat-clicks.js` (uses `data-*` attributes) |
| Streaming client | `sendMessage` in `public/js/streaming.js` |
| Global shortcuts | `bindChrome` in `public/js/main.js` → `document.addEventListener('keydown', …)` |
| Markdown renderer | `renderer.code` / `renderer.table` / `md()` in `public/js/markdown.js` |
| Chat endpoint | `handleChat` in `lib/server/routes/chat.js` (it stores `userMsg` and `asstMsg` and resumes the CLI session through `conv.sessions[providerId]`) |
| History replay when there's no session | `replayPlan`, `replayText`, `ensureSummary` in `lib/server/chat.js` |
| REST router | `api()` in `server.js` dispatches `/api/<resource>/<id>/<action>` to `lib/server/routes/*.js` |
| Storage | `lib/store.js` (`conversations`, `assistants`, `recipes`, `settings`) |
| Provider events | `providers/claude-cli.js` emits `text`, `tool`, `tool_done`, `file`, `session`, `usage {costUsd, durationMs}` and `error` |
