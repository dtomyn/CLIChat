# Lumen interactive tour on GitHub Pages: design

Date: 2026-12-12 · Status: draft for approval

## Intent and why

Business users who are **evaluating** Lumen (BAs, PMs, delivery leads) should be able to understand its main features
hands-on, in a browser, without installing Node, Lumen or an AI CLI. Today the only install-free way to see Lumen is the
YouTube films. The tour is a hands-on alternative: a guide bubble says "click **Agents**", the evaluator clicks the real
Lumen screen, and something happens. By the end they understand what the main features do and why they would want them.

## Goals

- Real Lumen screens (the app's own `public/` page and scripts), not look-alikes or screenshots.
- Nine chapters (below), each about 3–5 minutes, openable on its own in any order.
- AI replies are **real recorded answers** played back at a readable pace; files the AI "creates" can be downloaded.
- Evaluators may roam freely; nothing they click leads to a broken screen.
- The tour never drifts from the app: it is rebuilt from the app on every push to `main` and published automatically,
  and an automated walk of every chapter blocks publishing when a UI change breaks a step.

## Non-goals

- Answering questions the evaluator types themselves (no AI runs on Pages).
- Teaching every feature (`intents/` has ~60; the tour covers the nine chapters).
- Phones and tablets: desktop only.
- Any change to how Lumen itself behaves for installed users.

## Anti-goals (failure even if it technically works)

- A screen in the tour that shows something the real app would not (hand-written data that has drifted).
- A dead end: a blank screen, spinner that never ends, or console error the evaluator can see the effect of.
- Anything on the Pages site that could reach a real Azure DevOps org, a real engine, or the evaluator's files.
- UI wording that breaks the project convention: plain language, never "CLI", "session" or "token".

## The evaluator's experience

### Landing page (`index.html` of the site)

A short pitch for Lumen; the nine chapters as cards (title, one line, ~minutes, ✓ when finished); a link to the
YouTube film (https://youtu.be/6uLWQEaM1PM); an "Install Lumen" link to the repo README; a **Reset progress** button.
Progress is kept in the browser's `localStorage`. On a narrow screen (< 900 px wide) the page says the tour is best on a
computer and offers the film instead (the chapter cards stay reachable).

### Inside a chapter

```
┌───────────────────────────────────────────────────────────┐
│ Lumen tour · 3 of 9: Ask about a project plan  [Step 2/5] │  ← thin tour bar (chapter, step, Exit to chapters)
├──────────┬────────────────────────────────────────────────┤
│ sidebar  │          (the real Lumen screen)               │
│          │   ╭─────────────────────────────────╮          │
│          │   │ Attach the plan: click + then   │          │
│          │   │ "Reference a file" ▸            │──▶ [+]   │
│          │   │            Back · Skip · Exit   │          │
│          │   ╰─────────────────────────────────╯          │
└──────────┴────────────────────────────────────────────────┘
```

- A guide bubble points at the next control with one or two lines: what to click and **why it matters to you**.
  The step advances when the evaluator performs the action (click, or the reply finishing), not on "Next".
  **Back**, **Skip** (performs the step for them) and **Exit** are always available.
- Each chapter starts from a fresh, known state (its own captured starting point), whatever happened before.
- Replies stream in from captured real answers at the pace the film uses; tool steps show their friendly labels.
- **Free roaming:** the evaluator can click anything. Screens that were captured just work. Anything that would change
  data and is not the current step, and any screen that was not captured, shows a gentle note:
  "Not available in this demo. Install Lumen to try it." with **Back to the tour**. A question they type themselves gets
  "The demo only answers the suggested questions" with the suggested prompt one click away.
- The data is fictional: the Contoso CRM Migration demo (`demo/`) for chapters 1–6 and 9, and the Online Permit
  Renewal sample (`samples/`) for chapters 7–8, because their real recorded answers are on that project *(my call)*.
  Chapter 8 reuses the film's setup from `film/make_workflow_tour.py` (including its requirements file, which is
  input the evaluator reads, not output) and covers only the built-in "Change request triage" run *(my call)*.
- **Forms** (chapter 5's guided task, chapter 6's agent customization, chapter 9's schedule) open pre-filled with the
  tour's values. Fields stay editable; submitting changed values shows "The demo only answers the suggested values"
  with **Use the suggested values** *(my call)*. Nothing ever shows a captured result for inputs it was not made from.
- **Back** only moves the guide bubble back; the screen keeps its current state. Roaming mid-chapter shows the app as
  it is at the current step (see the capture model below) *(my call)*.

### Chapters

✅ = an existing recording under `film/recordings/` already holds the real answer.

| # | Chapter | What they do | AI answer |
|---|---------|--------------|-----------|
| 1 | Find your way around | Home, agents, prompts, the notebook folder | none needed |
| 2 | Chat and watch the answer stream | "Write user stories for a self-service password reset" | ✅ howto-v2 |
| 3 | Ask about a project plan | Attach the Contoso plan, "Which tasks are running late, and who owns them?" | ✅ howto-v2 |
| 4 | Update the plan and build an Excel tracker | Apply progress, see what changed, build the tracker with a variance Gantt; download the files | ✅ howto-v2 (+ artifacts) |
| 5 | Guided tasks and the Prompt Lab | Look at the Prompt Lab, then open the "Project health check" guided task, pick the plan, leave the focus blank, get the health check | ✅ howto-v2 |
| 6 | Agents | Pick an agent, customize it, export it to Microsoft 365 Copilot | none needed (export captured) |
| 7 | Azure DevOps with approval | AI proposes a new story under the Permit Renewal feature #210; nothing changes until **Apply** | ✅ howto-v2 (against `ADO_MOCK` from `film/ado-demo.js`) |
| 8 | Guided lifecycle runs | Change request CR-0142 moves through "Change request triage" stages with approval gates | ✅ workflow-tour |
| 9 | Insights and scheduling | See which prompts work; set a task to repeat every Monday | none needed (history built during capture, below) |

**Chapter 9's Insights history (decided by the owner):** during capture, the script builds real usage before
chapter 9's starting state is saved: it runs the recorded prompts from the other chapters through the real app (so
chats, prompt runs and reply times are genuine app output) and gives a handful of 👍/👎 with short reasons. The
guide bubble on Insights says plainly that the ratings are sample feedback.

No new recordings are needed: howto-v2 already holds the "Project health check" guided task's answer (with the focus
left blank), so the health check moved from chapter 3 to chapter 5 *(my call, found while planning)*.

## Constraints

- **No new npm dependencies** (project rule). Playwright is already a dev dependency; everything else is plain Node.
- No new listening ports in the app; the capture uses the existing throw-away server (`e2e/start-server.js` pattern).
- Vanilla JS, no bundler, no framework, for the tour script too.
- GitHub Pages serves static files under `https://dtomyn.github.io/CLIChat/`. The app loads `/app.css`, `/js/main.js`,
  `/vendor/*` and calls ~40 `/api/...` routes by root path, so paths must be rewritten for the sub-path at build time.
- Recorded prompts contain Windows paths (`Lifecycle\\Release 1\\...`) and replay matches prompts exactly
  (`keyOf` in `providers/recorder.js`), so the capture runs on **Windows** (locally, or a `windows-latest` runner).
- The repo is public and Pages is not yet enabled; enabling it (Settings → Pages → Source: GitHub Actions) is a one-time
  owner step.
- `.github/rulesets` exist on the repo; the publish workflow must not need to push to `main`.
- `intents/` convention: add an intent file for the tour (it is a user-facing capability).

## Approaches considered

- **A. Hand-written stand-in server in the browser.** A tour script answers every `/api/` request from JavaScript.
  Full control, but every screen's data is hand-written and drifts from the real server.
- **B. Capture and replay.** A build script runs the throw-away Lumen with the demo installed and recorded answers
  replaying, walks each chapter with Playwright, and saves every server response; the Pages tour replays them.
  Faithful, but roaming off the path finds nothing.
- **C. B with a thin stand-in behind it. Chosen.** Captured responses cover the chapters plus the pages evaluators are
  likely to roam to (Agents, Prompts, Tasks, Insights, Settings, the notebook folder). A small stand-in handles the rest:
  data-changing requests off the current step get the "not in this demo" note, typed questions get the suggested-prompt
  note, and uncaptured reads get an empty-but-valid answer plus the note. Chosen because rebuilding re-captures from the
  current app (no drift) and roaming still never dead-ends.

## How it is built (decided)

### Pieces

1. **Capture script** (`scripts/build-tour.js`, Node, uses Playwright):
   - Starts a throw-away Lumen like `e2e/start-server.js` (temp `LUMEN_DATA`, demo installed via the demo install
     route, `LUMEN_REPLAY` pointing at a merged tour recording, `ADO_MOCK` for chapter 7).
   - For each chapter: resets to a fresh data folder, walks the chapter's steps in a real browser (using the same step
     definitions the tour uses), and records every `/api/` request and response: method, path + query, request body,
     status, headers that matter, and body, **tagged with the step it happened at**. Streamed chat replies (NDJSON)
     are saved line by line with their timing so the browser can replay them at the same pace.
   - After each step it also visits the roam pages and captures their reads, so a read is answered with the latest
     capture at or before the evaluator's current step (*my call*; this is what lets roaming show the current state).
   - **A missing recording fails the build.** If replay reports "No recording for this request" (the app's wording
     changed since recording), the capture stops with a message naming the chapter, step and prompt, so the owner
     knows what to re-record. *(Owner decision.)*
   - Recordings name files by absolute paths under the film's work folders; the capture rewrites or maps them to its
     own temp workspace so it runs on any checkout path, including a CI runner's (*left to the builder*).
   - Copies files the AI created (recording `artifacts/`) and the demo files the evaluator can open into the site.
   - Copies `public/` and the `/vendor/*` libraries into the output, rewriting root paths for the Pages sub-path, and
     injects the tour script before `main.js`.
   - Output: `site/` (git-ignored): landing page, the app shell per chapter (or one shell + `?chapter=n`), captured data
     as static JSON per chapter, downloadable files.
2. **Tour script** (`tour/` folder, plain ES modules, served only on Pages):
   - Wraps `window.fetch` before the app starts. Matches each `/api/` request against the current chapter's captures
     (method + path + a normalised body; generated ids are mapped from capture to replay), and returns a `Response`
     (streamed for chat). Falls back to the stand-in rules above.
   - The guide: chapter step definitions (target element, text, what completes the step), the bubble, the tour bar,
     Back / Skip / Exit, the roam notes, progress in `localStorage`.
   - File downloads and "open file" actions point at the copied files.
3. **Step definitions** (one file per chapter, data not code where possible): shared by the capture script (to drive
   Playwright) and the tour script (to guide the evaluator), so the two cannot disagree.
4. **Landing page** (`tour/index.html` + the app's `app.css` look and feel).
5. **Publish workflow** (`.github/workflows/pages.yml`): on push to `main` (and manual run) on `windows-latest`:
   `npm ci`, run the capture, run the tour walk test against the built `site/`, upload with
   `actions/upload-pages-artifact`, deploy with `actions/deploy-pages`. **If the capture or the walk fails, nothing
   is deployed and the previous tour stays live** *(owner decision)*. The same build and walk (without deploying) run
   on pull requests, so a change that breaks a chapter shows up before merge. Making that check required is left to
   the owner's rulesets.
6. **Tour walk test** (`e2e/tour.spec.js`): serves `site/` from a static file server on a temp port inside the test,
   walks every chapter by following the guide (clicking only what the bubble points at), checks each step completes,
   the expected text and files appear, and there are no console errors or unanswered `/api/` requests. Also roams a few
   off-path clicks and checks the note appears.
7. **README link** to the tour, and an intent file `intents/74-interactive-tour.md`.

## Left to the builder

- Exact step wording, chapter step counts and which existing recorded prompts each chapter uses (within the table).
- How captured ids are mapped, and how request bodies are normalised for matching.
- Whether the site uses one app shell with a chapter parameter or one shell per chapter.
- File layout inside `site/` and `tour/`, and the static server used by the walk test (plain Node `http`, no new dependency).
- Pacing values for streamed replies (start from the film's `LUMEN_REPLAY_CPS=1500`, `STEP_MS=650`).
- Whether capture also runs locally via an `npm run tour:build` script (recommended, for previewing).
