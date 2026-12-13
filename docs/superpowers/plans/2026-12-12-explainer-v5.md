# Explainer film v5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Film `lumen-explainer-v5`, an 8 to 10 minute explainer organised one chapter per capability (agents, building
an agent, samples, skills and access, prompts, lifecycles, connectors, exports, insights), where AI answers are shown
briefly and never read out.

**Architecture:** A new `film/make_explainer.py` reuses v4's pipeline the way `film/make_workflow_tour.py` does: it
imports `make_video as mv`, rebinds `mv`'s module globals (`LINES`, `NAME`, `VO`, `WORK`, `REC`, `SEEDS`, `RERECORD`,
`COLD_OPEN`, `COLD_TITLE`, `STAMPS`) **inside `main()` only**, and calls `mv.Director`, `mv.Capture`, `mv.make_voice`,
`mv.build_seed` and `mv.finish`. Scenes are its own functions, adapted from `make_video.run_film`, `make_howto.run_howto`
and `make_workflow_tour` (whose helpers `run_id`, `stage_of`, `settled`, `tag`, `zoom_left`, `expand`, `close_modal`,
`prepare_change_request` and `CHAT` it imports). Answers replay from `film/recordings/v5`, seeded from v4 then how-to v2.

**Tech Stack:** Python 3 (`.venv`: playwright, kokoro-onnx, soundfile, numpy, imageio-ffmpeg), Node 18 (Lumen server,
`scripts/tour/recording.js` merger), Microsoft Edge, ffmpeg from imageio-ffmpeg, stdlib `unittest`.

**Spec:** `docs/superpowers/specs/2026-12-12-explainer-v5-design.md`

## Global Constraints

- Length 8 to 10 minutes, one chapter per capability; when length and a beat conflict, cut pauses and zoom holds first, then shorten the beat; the chapter stays.
- Narration never reads out results: no figures, findings, statuses or counts from inside an AI answer. Name the kind of output only. Counts of the app's own things (agents, skills, workflows, samples) are allowed when checked against the app.
- An answer stays on screen about 3 to 5 seconds once it finishes; no scrolling through it, no zoom into its content.
- No personas and no persona cards. The on-screen user name is **Alex** everywhere; the narration speaks to "you" and never introduces Alex.
- No mention of plans of any kind (`docs/plans/`, plan numbers, PRs, this plan, the design, specs) in narration, on-screen text, cards, captions, chapter titles, thumbnail, file names shown on screen or the YouTube description.
- Never "CLI", "session" or "token" in narration; "the Claude command line" is allowed.
- Every AI answer is a genuine Claude Code answer, recorded once and replayed (`LUMEN_REPLAY_CPS=1500`, `STEP_MS=650`, `COMPLETE_MS=1400`).
- Never modify `film/recordings/v4/`, `howto-v2/`, `workflow-tour/` or any other existing recording. `make_video.py` (v4) and `make_workflow_tour.py` must produce the same films as before.
- If more than about 10 prompts would go to Claude fresh (chat-title calls not counted), stop and ask the owner before recording.
- No new npm or Python dependencies; no app changes (`lib/`, `public/`, `providers/`, `tools/`); no new ports beyond the film's own server (`mv.PORT`).
- Azure DevOps runs only against `film/ado-demo.js` via `ADO_MOCK`.
- End card and description CTA: "Try it yourself in your browser, nothing to install" and `https://dtomyn.github.io/CLIChat/`.

## Review Focus

- A prompt recorded in both v4 and how-to v2 replays how-to's older answer (older agent names and counts). Expected: v4's answer, because v4 is the first seed and replay takes the first occurrence (Task 2, `test_seeds_put_v4_first`).
- A narration line that quotes a result ("Amber", "slipped ten working days", "a major change"). Expected: the test suite fails on it (Task 2, `test_lines_never_read_out_results`).
- Importing or running v5 changes v4's or the workflow film's behaviour through `mv`'s globals. Expected: importing `make_explainer` leaves every `mv` global as v4 set it (Task 2, `test_import_leaves_v4_alone`).
- A scene types a prompt that isn't in the seed, so the film silently waits or the recording pass sends far more to Claude than expected. Expected: `--check` lists every miss before any real-engine run (Task 2's `--check`, run in Task 5).
- A chapter title with a banned word, or a chapter under YouTube's 10 s minimum. Expected: the title list is tested (Task 2, `test_chapter_titles_wording`) and `mv.finish` already fails short chapters before encoding (Task 6).

---

### Task 1: Let `make_video.finish` take the cold open's chapter title

**Files:**
- Modify: `film/make_video.py` (module globals near `COLD_OPEN`; `finish`)
- Modify: `.gitignore`
- Test: `film/test_explainer.py` (create)

**Interfaces:**
- Produces: `mv.COLD_TITLE: str`, default `"A change request, start to finish"`; `finish` uses it for the cold open's chapter instead of the literal.

- [ ] **Step 1: Write the failing test** in `film/test_explainer.py` (stdlib `unittest`, `sys.path.insert(0, <film dir>)` as in `test_filmcut.py`):

```python
class V4DefaultsTests(unittest.TestCase):
    def test_cold_title_default_is_v4s(self):
        import make_video as mv
        self.assertEqual(mv.COLD_TITLE, "A change request, start to finish")
```

- [ ] **Step 2: Run it and see it fail**

Run: `.venv\Scripts\python -m unittest discover -s film -p "test_*.py" -v`
Expected: FAIL, `module 'make_video' has no attribute 'COLD_TITLE'`.

- [ ] **Step 3: Add `COLD_TITLE = "A change request, start to finish"`** beside `COLD_OPEN` in `film/make_video.py`, and in `finish` replace the literal chapter title with `COLD_TITLE`. Add `film/.work-explainer/` to `.gitignore` next to `film/.work-workflow-tour/`.

- [ ] **Step 4: Run the tests and see them pass** (same command; all of `test_filmcut.py` still passes).

- [ ] **Step 5: Commit**

```bash
git add film/make_video.py film/test_explainer.py .gitignore
git commit -m "Let the film edit take the cold open's chapter title"
```

### Task 2: `film/make_explainer.py` plumbing, narration and wording tests

**Files:**
- Create: `film/make_explainer.py`
- Test: `film/test_explainer.py`

**Interfaces:**
- Consumes: `mv.COLD_TITLE` (Task 1); `wt.CHAT`, `wt.prepare_change_request(sample: Path) -> Path` and the helpers listed under Architecture.
- Produces (module level, no side effects on import):
  - `NAME = "lumen-explainer-v5"`, `REC = FILM / "recordings" / "v5" / "recording.json"`, `WORK = FILM / ".work-explainer"`, `VO = FILM / "vo" / "v5"`
  - `SEEDS = [FILM/"recordings"/"v4"/"recording.json", FILM/"recordings"/"howto-v2"/"recording.json"]` (this order), `RERECORD = []`
  - `ADO_MOCK = FILM / "ado-demo.js"`, `USER = "Alex"`
  - `CHAPTERS: dict[str, str]`, scene key → YouTube chapter title, in film order:
    `why` "Why Lumen", `home` "Around the home screen", `agents` "Agents", `build` "Build your own agent", `samples` "Bundled samples", `skills` "Skills and access", `prompts` "Prompts and guided tasks", `lifecycle` "Lifecycles and workflows", `connectors` "Connectors and engines", `export` "Export and take it further", `insights` "Insights and Ask about Lumen", `close` "A person at every gate"
  - `COLD_TITLE = "Lumen at a glance"`
  - `LINES: dict[str, str]`, including `"cold"` (the cold open's line) and `"end"`.
  - `start_server(mode: str, resume: bool = False, log: Path | None = None) -> subprocess.Popen`: as `mv.start_server` (same data reset, port check, seeding with `mv.build_seed()` when recording without `--resume` or when `REC` is missing, replay env), plus `ADO_MOCK` in the env, server stdout/stderr to `log` when given, and settings `{"onboarded": True, "userName": USER, "workspace": str(mv.WORKSPACE), "access": "read", "model": "default", "theme": "light", "providerId": "claude-cli"}`. `mv.WORKSPACE` stays `film/.work/Lumen`, the folder the seed recordings were remapped to.
  - `main()`: flags `--record`, `--resume`, `--voice`, `--stills`, `--keep-frames`, `--refinish`, `--headed`, `--check`.
    `--check` builds the seed into `REC` if `REC` doesn't exist (`mv.build_seed()` after rebinding), starts the server in replay mode with `log=WORK / "server.log"`, runs `run_film` with `Director(film=False)` and no capture, then prints every log line containing `[replay] no recording` and the count, and exits non-zero if the count is above 0. First thing, it rebinds `mv.LINES, mv.NAME, mv.VO, mv.WORK, mv.REC, mv.SEEDS, mv.RERECORD, mv.COLD_TITLE` to this module's values (and `mv.STAMPS`, `mv.COLD_OPEN` for a film run, as `mv.main` does). Otherwise it mirrors `mv.main` and `wt.main`; in record mode, after the film, it waits for the CR-0142 run's `arch` stage to reach review as `wt.main` does.
  - `run_film(d: mv.Director) -> str`: films every scene in `CHAPTERS` order, returns the CR-0142 triage run id. (Body in Tasks 3 and 4.)

- [ ] **Step 1: Write the failing tests** in `film/test_explainer.py`:

```python
RESULT_PHRASES = [r"\bamber\b", r"\btrending\b", r"\bslipp", r"working days", r"\bpercent\b", r"\bcritical path\b",
                  r"over ?allocated", r"\bbottleneck\b", r"\btwenty four\b", r"\bforty (two|seven)\b", r"\bfifty three\b",
                  r"\bmajor\b", r"\bneeds changes\b", r"\bopts? out\b", r"\bconsent\b", r"\bwithdrawn\b", r"photo rule",
                  r"\bsms\b", r"\bs m s\b", r"\bred status\b", r"\d"]

class ExplainerTests(unittest.TestCase):
    def test_import_leaves_v4_alone(self):
        import make_video as mv
        before = {k: getattr(mv, k) for k in ("LINES", "NAME", "VO", "WORK", "REC", "SEEDS", "RERECORD", "COLD_TITLE", "COLD_OPEN", "STAMPS")}
        import make_explainer  # noqa: F401
        for k, v in before.items():
            self.assertIs(getattr(mv, k), v, k)
        self.assertEqual(mv.NAME, "lumen-explainer-v4")

    def test_seeds_put_v4_first(self):
        import make_explainer as ex
        self.assertEqual([p.parent.name for p in ex.SEEDS], ["v4", "howto-v2"])

    def test_lines_wording(self):
        import filmcut, make_explainer as ex
        for k, t in ex.LINES.items():
            self.assertEqual(filmcut.forbidden(t), [], k)

    def test_lines_never_read_out_results(self):
        import make_explainer as ex
        for k, t in ex.LINES.items():
            for p in RESULT_PHRASES:
                self.assertIsNone(re.search(p, t, re.I), f"{k}: {p}")

    def test_chapter_titles_wording(self):
        import filmcut, make_explainer as ex
        for t in [*ex.CHAPTERS.values(), ex.COLD_TITLE]:
            self.assertEqual(filmcut.forbidden(t), [], t)

    def test_every_line_is_said_and_every_said_line_exists(self):
        import make_explainer as ex
        src = (HERE / "make_explainer.py").read_text(encoding="utf-8")
        said = set(re.findall(r'\.say\("(\w+)"\)', src))
        self.assertEqual(said | {"cold"}, set(ex.LINES))  # "cold" is placed by mv.finish, not said
```

- [ ] **Step 2: Run them and see them fail** (`make_explainer` doesn't exist).

Run: `.venv\Scripts\python -m unittest discover -s film -p "test_*.py" -v`

- [ ] **Step 3: Create `film/make_explainer.py`** with the module docstring (flags, as in `make_video.py`'s), the constants, `start_server`, `main`, and `LINES` for every scene (Tasks 3 and 4 say them). Write each line to the spec's chapter table and the Global Constraints; reuse v4's `intro1`, `intro2` and `close` wording where it fits, and say counts as words ("sixty two") after checking them in the app (`agents/` holds 62 files; the Samples page shows the packs in `SAMPLE_PACKS` in `public/js/home.js`; the Lifecycle page shows six built-in workflows). `run_film` may start as the chapter calls with `pass` bodies so the module imports.

- [ ] **Step 4: Run the tests and see them pass.** Then `.venv\Scripts\python film/make_explainer.py --voice` and check the total narration is about 6 to 7½ minutes (actions and holds bring the film to 8 to 10).

- [ ] **Step 5: Commit**

```bash
git add film/make_explainer.py film/test_explainer.py
git commit -m "Add the v5 explainer script: plumbing, narration and wording tests"
```

### Task 3: Scenes, cold open to Prompts (chapters 0–7)

**Files:**
- Modify: `film/make_explainer.py` (`run_film` and one function per chapter)

**Interfaces:**
- Consumes: Task 2's module; `mv.Director` methods (`say`, `chapter`, `click`, `hover`, `zoom`, `unzoom`, `reveal`, `type`, `key`, `card`, `uncard`, `third`, `mark`, `stamp`, `wait_reply`, `replies`, `exists`, `wait_voice`).
- Produces: cold-open marks `picker` (ch. 3), `skills` (ch. 4/6), `workflow` (ch. 8), `approval` (ch. 9), `export` (ch. 10), each logged with `d.mark(id, "start")` and `d.mark(id, "end")` around a 3–8 s visual moment; `main()` sets `cold = [(id, speed), …]` for about 15 s in all.

Each chapter opens with `d.chapter(CHAPTERS[key])` and a short title card (`d.card(..., persist=True)` while any off-camera API set-up runs, then `d.uncard()`), styled like `make_howto.step` without the step number or "How to". Use these recorded prompts and nothing else (they are in the v4 or how-to v2 recordings, so they replay):

| Ch. | Scene, adapted from | Prompt that replays | `d.stamp` prefix |
|-----|---------------------|---------------------|------------------|
| 1 why | v4 title card (`run_film` start), mark `title` for the thumbnail | — | — |
| 2 home | v4 overview (greeting, `#assistantPill`, quick prompts, rail) | — | — |
| 3 agents | Agents page with skill chips and search (`#agentSearch`); new chat, pick Requirements Coach, starter `[data-qp="starter:requirements-coach:0"]`; reply on screen 3–5 s; hover suggested next step and reply actions, click 👍 (Insights needs it); pin an agent to the sidebar from its card menu | Write user stories for a self-service password reset | `Write user stories for a self-service password reset` |
| 4 build | v4 Create agent (`#magicInput`, `#magicBtn`, `#previewPane`, `#fSkills`), save | Helps me write clear UAT test scripts for our CRM rollout | — |
| 5 samples | Samples page `.card-grid`: hover each pack; `[data-install-demo="crm"]`; zoom `.demo-banner`; files drawer briefly | — | — |
| 6 skills | Agent editor Capabilities (open an agent's edit, zoom `#fSkills`, cancel); new chat, type the how-to's prompt and reference the plan with `/Contoso` + Enter (as `make_howto.py` step 5); expand `.steps` so the Project tool shows; access pill menu (`#accessPill`) open on its three choices; `plan-update-progress` from `.demo-actions` with status date `2026-10-30` (as v4), then the file card and **See changes** modal (`[data-diff-file]`) for 2–3 s, no zoom into the table | Which tasks are running late, and who owns them? Keep it short. (+ `/Contoso` file); the guided task's "Update the project plan" prompt | `Update the project plan` |
| 7 prompts | Prompts page (`.nav-item[data-nav="prompts"]`): tabs, hover `[data-qp-new]`; Guided tasks (`data-nav="recipes"`): a few category tabs, open `plan-health-check`, zoom on its questions and file picker, **Repeat** → weekly, Mondays → Save schedule → `Scheduled` tab (as v4's schedule scene). Don't run the task. | — | — |

- [ ] **Step 1: Write chapters 0–7** as functions called from `run_film` in `CHAPTERS` order, using the table above and the Director methods. Narration describes the capability; any reply is held 3 to 5 s with no scroll and no zoom into its body.

- [ ] **Step 2: Rehearse in replay without capture:** `.venv\Scripts\python film/make_explainer.py --check --headed` (chapters 8–12 are still `pass` bodies). Expected: chapters 0–7 run to the end with no `[replay] no recording` lines and no Playwright timeout.

- [ ] **Step 3: Run the tests** (`test_every_line_is_said_and_every_said_line_exists` now covers these keys) and see them pass.

- [ ] **Step 4: Commit**

```bash
git add film/make_explainer.py
git commit -m "Film v5 chapters: why, home, agents, build, samples, skills, prompts"
```

### Task 4: Scenes, Lifecycle to Close (chapters 8–12)

**Files:**
- Modify: `film/make_explainer.py`

**Interfaces:**
- Consumes: as Task 3, plus `wt.CHAT`, `wt.prepare_change_request`, `wt.run_id`, `wt.stage_of`, `wt.settled`, `wt.tag`, `wt.zoom_left`, `wt.expand`, `wt.close_modal`, `mv.RERENDER_RUN`.
- Produces: `run_film` returns the triage run id; marks `workflow`, `approval`, `export`.

| Ch. | Scene, adapted from | Prompt that replays | `d.stamp` prefix |
|-----|---------------------|---------------------|------------------|
| 8 lifecycle | Samples → `[data-install-demo="aidlc"]`, then `wt.prepare_change_request(mv.WORKSPACE / "Online Permit Renewal (AIDLC sample)")` behind a persisted card. Lifecycle page: hover the six workflow cards and a Copy button (as v4's `dana5`). Editor on "Text reminders design" (a compact `wt.editor`: diagram, a person stage's kind, the approval tick, output checks, the review's send-back loop; about 25 s; Cancel). New chat, type `wt.CHAT`, approval card, Apply, Open the run, autopilot badge and diagram (as `wt.triage` up to the decision); when `assess` settles, show the decision panel and the counted facts for 2–3 s each, approve, show the "Approved by" stamp and autopilot starting the next stage. History tab (`[data-run-tab="history"]`) briefly. | `wt.CHAT` and the run's recorded stages | `Assess the change request` |
| 9 connectors | `make_howto.py` step 10 condensed: `#settingsBtn` → `#sAdo`, org `https://dev.azure.com/contoso`, the how-to's stand-in PAT, project `Permit Renewal`, team `Permit Renewal Team`, wiki, Save; new chat with `backlog-helper`, starter `How is the current sprint…` (3–5 s); access to "Create & edit files"; type the how-to's story request; approval card, Apply, result. Back in Settings: hover `#sWorkiq` (Microsoft 365 and SharePoint) and `#providerCards` (engines; name Foundry agents only if the card is there without set-up). | the how-to's sprint starter; "Add a story under feature #210 so citizens can download a PDF receipt after paying. Tag it FD-012, 2 story points, Sprint 5, with Given/When/Then acceptance criteria." | — |
| 10 export | Reopen chapter 3's chat from the sidebar, `[data-save-as]` → Word document, file card. Agents page: `[data-assistant-menu="requirements-coach"]` → Export to Microsoft 365 Copilot (modal), `traceability-analyst` → Use in VS Code (modal), hover `[data-export-engineering]`. Prompts page: hover `[data-export-quick]`. Lifecycle run: `[data-run-record]` and `[data-run-gate-pack]` modals, 2 s each. | — | — |
| 11 insights | Insights (`#insightsBody`); show the Workflows section only if `#insightsBody .section-label:has-text("Workflows")` exists. New chat with the Lumen agent, ask, reply 3–5 s. | Which agent should I use to check our budget against actuals? | — |
| 12 close | v4's "Agents propose, Lumen counts, people decide" card, then the end card with pills for the capabilities (agents, build your own, skills, samples, prompts and schedules, lifecycles and autopilot, Azure DevOps · SharePoint · Microsoft 365, Claude · Copilot, exports to Word, VS Code and Microsoft 365 Copilot) and the CTA line with `dtomyn.github.io/CLIChat`. | — | — |

- [ ] **Step 1: Write chapters 8–12** from the table, then log a warning if `d.chapters_at` is not empty at the end (as v4).

- [ ] **Step 2: Rehearse the whole film** with `--check --headed`. Expected: runs to the end card with no Playwright timeout.

- [ ] **Step 3: Run the tests and see them pass.**

- [ ] **Step 4: Commit**

```bash
git add film/make_explainer.py
git commit -m "Film v5 chapters: lifecycle, connectors, export, insights, close"
```

### Task 5: Record only what's missing

**Files:**
- Create: `film/recordings/v5/recording.json` (+ `artifacts/`), by the recorder

- [ ] **Step 1: Run the check:** `.venv\Scripts\python film/make_explainer.py --check`
Expected: a count of misses. With every scene on the prompts in Tasks 3 and 4, expect 0. Any miss is a prompt whose text or attached files differ from the recording: change the scene to match the recorded request, or, if a new prompt is truly needed, keep it.

- [ ] **Step 2: If misses remain and they number more than 10, stop and ask the owner.** Otherwise record them: `.venv\Scripts\python film/make_explainer.py --record --resume`. Expected: it finishes and prints the recorded run counts; `--check` then reports 0.

- [ ] **Step 3: Read every fresh answer** (new keys in `film/recordings/v5/recording.json` that are not in the seeds) and make sure no narration line describes what it says.

- [ ] **Step 4: Commit** the recording (it is not ignored).

```bash
git add film/recordings/v5
git commit -m "Record v5: seeded from v4 and how-to v2"
```

### Task 6: Film, check, and write the outputs

**Files:**
- Create (by the script): `film/out/lumen-explainer-v5.{mp4,srt,vtt}`, `lumen-explainer-v5-chapters.txt`, `lumen-explainer-v5-thumbnail.jpg`
- Create: `film/out/youtube-v5.txt`
- Modify: `README.md` ("The explainer video" section)

- [ ] **Step 1: Contact sheet:** `.venv\Scripts\python film/make_explainer.py --stills`. Check `film/out/contact-sheet.jpg`: Alex in the greeting and approval stamp, no persona cards, no frame zoomed into an answer's figures.

- [ ] **Step 2: Film:** `.venv\Scripts\python film/make_explainer.py --keep-frames`. Expected: no forbidden-wording or short-chapter error from `mv.finish`; then check the length with `ffmpeg -i film/out/lumen-explainer-v5.mp4` (ffmpeg from `imageio_ffmpeg.get_ffmpeg_exe()`): Duration between 00:08:00 and 00:10:00. If it's over, shorten holds and zooms and rerun; tune the cold open with `--refinish`.

- [ ] **Step 3: Watch the mp4 end to end** and the captions: each answer on screen about 3 to 5 s; narration never states a result; the end card's CTA is readable.

- [ ] **Step 4: Write `film/out/youtube-v5.txt`** in `youtube-v4.txt`'s format (TITLE ≤ 100 characters, DESCRIPTION ≤ 5000 characters with the CTA line and link near the top, CHAPTERS from `lumen-explainer-v5-chapters.txt`, ABOUT saying answers were recorded once with Claude Code and replayed, Azure DevOps is a demo stand-in, data is fictional, voice is Kokoro; TAGS). Check both limits with `len()` and run `filmcut.forbidden` over the whole file: expect `[]`.

- [ ] **Step 5: README:** rewrite "The explainer video" so it describes v5 (chapters as capabilities, `make_explainer.py`, its flags including `--check`, its outputs, seeding from v4 and how-to v2), and keep one sentence on v4 as the longer, story-led film made by `make_video.py`. Links still point at v4.

- [ ] **Step 6: Commit** (mp4 and wav are ignored).

```bash
git add film/out/lumen-explainer-v5.srt film/out/lumen-explainer-v5.vtt film/out/lumen-explainer-v5-chapters.txt film/out/lumen-explainer-v5-thumbnail.jpg film/out/youtube-v5.txt README.md
git commit -m "Film explainer v5 and write its captions, chapters, thumbnail and description"
```

### Task 7: Point the site and README at v5 (only after the owner uploads it and gives the URL)

**Files:**
- Modify: `README.md`, `tour/guide.js`, `tour/landing/index.html`

- [ ] **Step 1:** Replace v4's YouTube URL with v5's in those three files (`grep -n "youtu" README.md tour/guide.js tour/landing/index.html` to find them). Leave dated specs and plans as history.
- [ ] **Step 2:** `npm run test:tour` if the tour's link test covers it; otherwise open `tour/landing/index.html` and check the "Watch the film" link.
- [ ] **Step 3: Commit** `Point the README and the tour's film links at explainer v5`.
