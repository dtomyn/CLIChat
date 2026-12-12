# Explainer film v4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Film `lumen-explainer-v4`: all of v3, plus Dana's "A week later: CR-0142" lifecycle chapter, a cold open,
real-time stamps on long answers and a "try it in your browser" end card, with its YouTube description.

**Architecture:** `film/make_video.py` becomes v4 in place. The new chapter calls the scene functions in
`film/make_workflow_tour.py` (`triage`, `editor`, `design_run`, `record_chapter`, `new_version`, `insights`) with
v4's own narration under the same keys. New editing logic (cold open, stamps, chapters, wording check) is pure Python in a
new `film/filmcut.py` with stdlib unit tests. The v4 recording is seeded from the v3 and workflow-tour recordings by
`scripts/tour/recording.js`'s `mergeRecordings` (which also remaps the absolute work-folder paths).

**Tech Stack:** Python 3 (`.venv`: playwright, kokoro-onnx, soundfile, numpy, imageio-ffmpeg), Node 18 (the Lumen server,
the recording merger), Microsoft Edge, ffmpeg from imageio-ffmpeg.

**Spec:** `docs/superpowers/specs/2026-12-12-explainer-v4-design.md`

## Global Constraints

- Keep every v3 beat and every new beat; target about 14–15 minutes plus a ~20 s cold open. When length and a beat conflict, the beat wins.
- No mention of plans of any kind (feature plans, plan numbers, PRs, this design, its plan, storyboards, specs) in narration, on-screen text, cards, captions, chapter titles, thumbnail, file names shown on screen or the YouTube description.
- Narration in plain business language; never "CLI", "session" or "token" ("the Claude command line" is allowed, as in v3).
- Every AI answer is a genuine Claude Code answer, recorded once and replayed (`LUMEN_REPLAY_CPS=1500`, `STEP_MS=650`, `COMPLETE_MS=1400`).
- Never modify `film/recordings/v3/` or `film/recordings/workflow-tour/` (the tour build replays the latter).
- No new npm or Python dependencies; no app (`lib/`, `public/`, `providers/`) changes.
- Real-time stamps only for answers that really took 30 s or more; the figure comes from the recording, never estimated.
- If more than 10 prompts would go to Claude fresh while recording, stop and ask the owner before continuing.
- `make_workflow_tour.py` must keep producing the same film (no cold open, no stamps, no chapters file) when re-run.
- End card and description CTA: "Try it yourself in your browser, nothing to install" and `https://dtomyn.github.io/CLIChat/`.

## Review Focus

- A prompt that today's app words differently than v3 did gets a fresh answer whose facts differ from v3's narration (e.g. "Thirty eight requirements"). Expected: every fresh answer is listed and its narration checked (Task 6, Step 4).
- A cold-open mark that was never logged (a scene changed or the film broke early). Expected: `finish` fails loudly, not a silent half-montage (Task 1, `test_cold_open_missing_mark_raises`).
- A stamp prefix that matches two recorded prompts (v3 has two "Refine the business requirements" prompts in different file orders). Expected: an error naming both, not the wrong duration (Task 1, `test_real_seconds_ambiguous_prefix_raises`).
- Re-running the workflow-tour film after v4's changes. Expected: unchanged behaviour (Task 3, Step 3; Task 2's opt-in globals).
- Forbidden words or plan references slipping into captions, chapter titles or the description. Expected: the wording check fails the build of those files (Task 1, `test_forbidden`; Task 7, Step 3).

---

### Task 1: Pure editing helpers in `film/filmcut.py`

**Files:**
- Create: `film/filmcut.py`
- Test: `film/test_filmcut.py`

**Interfaces:**
- Produces:
  - `key_of(prompt: str) -> str` — same as `providers/recorder.js` `keyOf`: sha1 of the prompt with `\s+` → `" "`, trimmed, first 16 hex.
  - `drop_prompt(rec: dict, prompt: str) -> dict` — returns `rec` without `rec["runs"][key_of(prompt)]`.
  - `real_seconds(rec: dict, prefix: str, nth: int = 0) -> float` — finds the one `runs` key whose stored `prompt` starts with `prefix` (whitespace-normalised both sides); returns `max(e["t"] for e in that_list[nth]["events"]) / 1000`. Raises `KeyError` if none, `ValueError` naming the matches if more than one key matches, `IndexError` if `nth` is out of range.
  - `real_label(seconds: float) -> str | None` — `None` under 30; else `"Real time: 55 s"` / `"Real time: 2 min 10 s"` (whole seconds, rounded; `"Real time: 2 min"` when seconds are 0).
  - `cold_open(frames, events, clips, voice_key, voice_seconds, lead=0.4) -> (frames, events)` — `frames` is `[(path, t)]` sorted, `events` the Director's dicts; `clips` is `[(mark_id, speed)]`. Each clip spans the events `{"kind": "mark", "id": mark_id, "edge": "start"}` to `... "edge": "end"}`. Builds a prefix at the film's start (`frames[0][1]`): each clip's frames re-timed back to back at `(t - clip_start) / speed`; prefix length `P = max(sum of clip lengths / speed, lead + voice_seconds + 0.5)` (the last prefix frame holds). Every original frame and event moves later by `P`. Adds `{"kind": "voice", "id": voice_key, "t": start + lead}` and one `{"kind": "whoosh", "soft": True}` at each clip's first prefix frame. Raises `ValueError` naming the mark if a start or end is missing.
  - `chapter_lines(events, start) -> list[str]` — from `{"kind": "chapter", "title": ...}` events, `"m:ss Title"` lines; the first is forced to `0:00`; raises `ValueError` if fewer than 3 chapters or any chapter is shorter than 10 s (YouTube's rules).
  - `forbidden(text: str) -> list[str]` — the matches of `\bCLI\b`, `\bsession\b`, `\btokens?\b`, `\bplans? \d`, `\bPR\b`, `#\d+`, `docs/`, `\bspec\b`, `storyboard`, `design doc` (case-insensitive). ("project plan" must not match.)

- [ ] **Step 1: Write the failing tests** in `film/test_filmcut.py` (stdlib `unittest`, no numpy):
  - `test_key_of_matches_recorder`: for every entry of `film/recordings/v3/recording.json` `runs` whose stored prompt is under 300 chars, `key_of(prompt) == key`; and `key_of("Write user stories for a self-service password reset") == "89dcdf8fb7148803"`.
  - `test_drop_prompt`: after dropping "Which agent should I use to check our budget against actuals?" from the v3 recording, `"2d17f4502fe21678" not in result["runs"]` and 9 keys remain; the input dict is unchanged.
  - `test_real_seconds`: on a hand-built rec `{"runs": {"k": [{"prompt": "Assess the change  request", "events": [{"t": 500}, {"t": 61000}]}]}}`, `real_seconds(rec, "Assess the change request") == 61.0`.
  - `test_real_seconds_ambiguous_prefix_raises`: on v3's recording, `real_seconds(rec, "Refine the business requirements")` raises `ValueError`.
  - `test_real_seconds_missing_raises`: unknown prefix → `KeyError`; `nth=1` on a one-answer key → `IndexError`.
  - `test_real_label`: `29.9 → None`, `30 → "Real time: 30 s"`, `130 → "Real time: 2 min 10 s"`, `120.2 → "Real time: 2 min"`.
  - `test_cold_open`: frames at t = 100…130 every 1 s, events with marks `a` start 110 / end 116 and `b` start 120 / end 122, clips `[("a", 2.0), ("b", 1.0)]`, `voice_seconds=4`: prefix length `P == max(3 + 2, 0.4 + 4 + 0.5) == 5.0`; first prefix frame is the t=110 frame at t=100; the t=120 frame appears at t=103; the original t=100 frame now sits at t=105; a voice event `cold` at 100.4; two soft whooshes at 100 and 103.
  - `test_cold_open_missing_mark_raises`: clip `("nope", 1.0)` → `ValueError` mentioning `nope`.
  - `test_chapter_lines`: chapters at start+0.2, +20, +95 → `["0:00 A", "0:20 B", "1:35 C"]`; two chapters → `ValueError`; a 5 s chapter → `ValueError`.
  - `test_forbidden`: `forbidden("Run a health check on the project plan")` is empty; `forbidden("as in plans 19 to 27")`, `forbidden("see PR #34")`, `forbidden("the Claude CLI")`, `forbidden("from the design doc")` are each non-empty.

- [ ] **Step 2: Run them and see them fail**

Run: `.venv\Scripts\python -m unittest discover -s film -p "test_*.py" -v`
Expected: errors, `ModuleNotFoundError: No module named 'filmcut'`.

- [ ] **Step 3: Implement the functions above in `film/filmcut.py`** (stdlib only: `hashlib`, `json`, `re`, `copy`).

- [ ] **Step 4: Run the tests and see them pass**

Run: `.venv\Scripts\python -m unittest discover -s film -p "test_*.py" -v`
Expected: all tests OK.

- [ ] **Step 5: Commit**

```bash
git add film/filmcut.py film/test_filmcut.py
git commit -m "Add the editing helpers for explainer v4: cold open, real-time stamps, chapters, wording check"
```

### Task 2: v4 plumbing in `film/make_video.py` (seed, opt-in editing, outputs)

**Files:**
- Modify: `film/make_video.py` (docstring, constants, `start_server`, `Director`, `finish`, `write_srt`, `main`)

**Interfaces:**
- Consumes: `filmcut.key_of`, `drop_prompt`, `real_seconds`, `real_label`, `cold_open`, `chapter_lines` (Task 1).
- Produces:
  - Constants: `NAME = "lumen-explainer-v4"`, `REC = FILM / "recordings" / "v4" / "recording.json"`, `VO = FILM / "vo" / "v4"`, `SEEDS = [FILM / "recordings" / "v3" / "recording.json", FILM / "recordings" / "workflow-tour" / "recording.json"]`, `RERECORD = ["Which agent should I use to check our budget against actuals?"]`, module globals `COLD_OPEN = None` and `STAMPS = None` (set only by `main()`, so `make_workflow_tour.py`, which imports this module and calls `finish`, keeps its behaviour).
  - `build_seed() -> dict` — runs `node -e` with `require('./scripts/tour/recording.js').mergeRecordings({ sources, targetRoot: <str(WORKSPACE)>, outFile: <str(REC)> })` (cwd `ROOT`), then rewrites `REC` with `drop_prompt` applied for each of `RERECORD`; returns the counts.
  - `Director.mark(id: str, edge: str)` → `self.log("mark", id=id, edge=edge)`; `Director.chapter(title: str)` → `self.log("chapter", title=title)`.
  - `Director.stamp(prefix: str, nth: int = 0, hold: float = 4.0)` — no-op unless `self.film` and `STAMPS` is a loaded recording; otherwise `label = real_label(real_seconds(STAMPS, prefix, nth))`; if a label, `Film.badge` with `⏱ {label}`, wait `hold`, `Film.badge(null)`.
  - `finish(cap, events, args)` additionally: after `trim_dead_air`, if `COLD_OPEN` apply `cold_open(frames, events, COLD_OPEN, "cold", <cold.wav duration>)` and add `{"kind": "chapter", "title": "A change request, start to finish", "t": start}` (the montage's 0:00 chapter); thumbnail at the `mark`/`title` event's time − start + 3.5 (falls back to 3.5); if any `chapter` events, write `OUT / f"{NAME}-chapters.txt"` from `chapter_lines`; write `OUT / f"{NAME}.vtt"` from the srt with ffmpeg (`-i x.srt x.vtt`).

- [ ] **Step 1: Make the changes listed above.** In `start_server`, record mode: when `not resume or not REC.exists()`, `shutil.rmtree(REC.parent)` then `build_seed()` (replacing the v2 `copytree`). In `main()`: `global COLD_OPEN, STAMPS`; in film mode `STAMPS = json.loads(REC.read_text("utf-8"))` and `COLD_OPEN = [("autopilot", <speed>), ("sendback", <speed>), ("gatepack", <speed>)]` (speeds tuned in Task 7). In `write_srt` add `"C R zero one four two" → "CR-0142"`, `"I Ds" → "IDs"`, `"I D" → "ID"`, `"R E Q" → "REQ"`. Update the docstring (three personas plus the CR-0142 chapter, v4 file names, `--record` seeding from v3 + workflow tour). Add `d.mark("title", "start")` when the title card shows in `run_film`.

- [ ] **Step 2: Check the seed**

Run: `.venv\Scripts\python -c "import sys; sys.path.insert(0, 'film'); import make_video as mv; print(mv.build_seed())"`
Expected: no error, and `film/recordings/v4/recording.json` has 15 `runs` keys (v3's 10 + workflow tour's 6, minus the dropped one); then
`findstr /c:".work-workflow-tour" film\recordings\v4\recording.json` finds nothing and
`findstr /c:"2d17f4502fe21678" film\recordings\v4\recording.json` finds nothing.
Delete `film/recordings/v4/` again afterwards (`--record` rebuilds it).

- [ ] **Step 3: Check the workflow film still imports and runs its voice step**

Run: `.venv\Scripts\python film/make_workflow_tour.py --voice`
Expected: the line lengths and "total narration" print, no error.

- [ ] **Step 4: Commit**

```bash
git add film/make_video.py
git commit -m "Turn the explainer script into v4: seeded recording, cold open, stamps, chapters and captions"
```

### Task 3: Share the change-request setup in `film/make_workflow_tour.py`

**Files:**
- Modify: `film/make_workflow_tour.py`

**Interfaces:**
- Produces:
  - `prepare_change_request(sample: pathlib.Path) -> pathlib.Path` — everything `install_sample` does after the `/api/demo/install` call (copy `CR_FILE`, write `REQS_FILE`, set their mtimes, `access: edit`, create `WORKFLOW` if missing, the `DRY` review gate); `install_sample()` becomes install + `prepare_change_request`.
  - Cold-open marks, harmless to this film (`finish` only uses them when `COLD_OPEN` is set): in `triage`, `d.mark("autopilot", "start")` just before the `auto1` zoom on `.run-autopilot` and `d.mark("autopilot", "end")` after the approve click's `.flow-diagram` zoom; in `design_run`, `"sendback"` around the `loop1`/`loop2` span (the reviewer's decision through the design going back); in `record_chapter`, `"gatepack"` around the gate-pack modal.
  - Stamp calls (no-ops in this film, since `STAMPS` stays `None`): `d.stamp("Assess the change request")` when the assess stage reaches review; `d.stamp("Write a short functional design", 0)` / `(…, 1)` and `d.stamp("Review the functional design", 0)` / `(…, 1)` as each round settles in `design_run`.

- [ ] **Step 1: Make the changes listed above.**

- [ ] **Step 2: Rehearse the workflow film on the scratch server.** Start (or restart, for clean data) `lumen-scratch` (preview_start, `.claude/launch.json`), then
Run: `.venv\Scripts\python film/make_workflow_tour.py --dry`
Expected: runs to the end with `errors []`.

- [ ] **Step 3: Commit**

```bash
git add film/make_workflow_tour.py
git commit -m "Share the CR-0142 setup and mark the workflow film's cold-open moments"
```

### Task 4: v4 narration

**Files:**
- Modify: `film/make_video.py` (`LINES`)

**Interfaces:**
- Produces: `LINES` keys used by Task 5: all of v3's keys, plus `cold`, `week1`, the workflow film's chapter keys `chat1 chat2 auto1 auto2 dec1 facts1 dec2 ed1 ed2 ed3 ed4 ed5 ed6 run1 run2 run3 loop1 loop2 loop3 rec1 rec2 rec3 ver1 ver2 ins1`, and `close`.

- [ ] **Step 1: Write the lines.**
  - `cold`: "That's a change request going from an email to an audit-ready sign-off, without a terminal. Here's how we got there."
  - `dana5` (changed): keep v3's sentence and add that Requirements to stories is one of six built-in workflows, each one hers to copy (this replaces the workflow film's `lib1`/`lib2`).
  - `week1`: "A week later, Client Services asks for renewal reminders by text message. Change request C R zero one four two." (spoken over a "A week later" card).
  - The workflow chapter keys: start from `make_workflow_tour.LINES`, same meaning; `chat1` drops "Dana doesn't have to leave the chat" framing only if it no longer reads naturally after v3's Dana scenes.
  - `close`: "Through all of it, a person stays at every gate. Agents propose, Lumen counts, and people decide."
  - `marcus5`: replace "nearly forty built in agents" with the count the agent picker / Agents page shows in the filmed app (count it in a `lumen-scratch` browser, not from `agents/`).
  - `close1`: add "or agents hosted in Microsoft Foundry" only if Settings shows the Foundry engine card without setup; otherwise unchanged.
  - Narration abbreviations spelled for the voice as v3 does ("A I", "V S Code", "I D").

- [ ] **Step 2: Make the voice and check the lengths**

Run: `.venv\Scripts\python film/make_video.py --voice`
Expected: every key prints a length; total narration roughly 11–12 minutes; `film/vo/v4/` holds one wav per key.

- [ ] **Step 3: Check the wording**

Run: `.venv\Scripts\python -c "import sys; sys.path.insert(0,'film'); import make_video as mv, filmcut as fc; bad={k: fc.forbidden(v) for k, v in mv.LINES.items() if fc.forbidden(v)}; print(bad or 'clean')"`
Expected: `clean`.

- [ ] **Step 4: Commit**

```bash
git add film/make_video.py
git commit -m "Write the v4 narration"
```

### Task 5: v4 scenes in `run_film`

**Files:**
- Modify: `film/make_video.py` (`run_film`, `main`)

**Interfaces:**
- Consumes: `make_workflow_tour` (imported inside `run_film` as `wt`, to avoid a circular import at load): `prepare_change_request`, `triage`, `editor`, `design_run`, `record_chapter`, `new_version`, `insights`, `stage_of`, `CR_FILE`; `Director.mark/chapter/stamp` (Task 2); `LINES` (Task 4).
- Produces: the finished choreography; chapter events whose titles become the YouTube chapters.

- [ ] **Step 1: Add the chapter events** with `d.chapter(...)` at each section start, titles (the cold open's own 0:00 chapter is added by `finish`, Task 2): "Why Lumen", "A tour of the home screen", "Marcus: pick an agent, get user stories", "Suggested next steps, reply actions and Save as Word", "Marcus: search agents and build your own", "Priya: start from a sample project", "Microsoft Project health check", "Copy a table and schedule a weekly check", "Update the plan from an Excel progress sheet", "See changes and an Excel tracker with a Gantt chart", "Dana: the delivery lifecycle sample", "Traceability check", "Shape the workflow: stages side by side", "Guided lifecycle run, gate check and approval", "A week later: change request CR-0142", "Start a run from a chat", "Autopilot, decisions and counted facts", "Dana's own workflow", "A person stage and a review loop", "The run record and gate pack", "A new version when requirements change", "Insights", "Ask about Lumen", "AI engines and connections", "Export to Microsoft 365 Copilot and VS Code", "A person at every gate". Merge any that end up under 10 s (Task 1's check will tell you).

- [ ] **Step 2: Update v3's Dana workflow-list scene** for `dana5`: after the list zoom, hover the six `.workflow-card`s as `wt.library` does (its loop of names). Fix any v3 selector that no longer matches today's UI (e.g. `.workflow-list`).

- [ ] **Step 3: Add the new chapter** right after v3's `dana10` block (before the closing): `d.third(None)`; a card (`d.card`, kicker "A week later", headline "Change request <em>CR-0142</em>", v3 card style) with `week1`; `sample = WORKSPACE / "Online Permit Renewal (AIDLC sample)"`; `wt.prepare_change_request(sample)`; `d.uncard()`; `d.third(third_html(*DANA, "Dana", "Delivery Lead"))`; then `wt.triage(d)`, `wt.editor(d)`, `rid = wt.design_run(d)`, `wt.record_chapter(d, rid)`, `wt.new_version(d, rid, sample)`. Remember the triage run's id for record mode (`next(r for r in api("GET", "/api/runs") if r["name"] == "CR-0142 text reminders")`).

- [ ] **Step 4: Closing changes.** After v3's `close0` Insights zoom, call `wt.insights(d)` (says `ins1`, zooms the Workflows section). After the exports scene, show the workflow film's "Agents propose. Lumen counts. People decide." card (copy its HTML from `make_workflow_tour.run`) with `close`. End card: keep v3's, add the workflow pills ("🛫 Autopilot to the gate", "🔁 Review loops", "🧾 Run record & gate pack") and a line `<p class="rise" style="animation-delay:1s;font-size:24px">Try it yourself in your browser, nothing to install · dtomyn.github.io/CLIChat</p>`.

- [ ] **Step 5: Real-time stamps in v3's scenes**, right after each reply finishes on screen: `d.stamp("Write user stories for a self-service password reset")`, `d.stamp("Run a health check on the project plan")`, `d.stamp("Update the project plan")`, `d.stamp("Run a traceability check on")`, the Release 1 refine stage with a prefix long enough to match one key (include the first quoted file name as filmed), and the advisory check likewise (`"Check traceability between \"Knowledge\\\\…"`). Answers under 30 s show nothing by design.

- [ ] **Step 6: Record mode tail** in `main()`: after `run_film`, if recording, wait (`d.wait_for`, 1500 s) for the triage run's `arch` stage to reach `review` or `rework`, as `make_workflow_tour.main` does, so its answer is saved.

- [ ] **Step 7: Syntax check and commit**

Run: `.venv\Scripts\python -m py_compile film/make_video.py film/make_workflow_tour.py film/filmcut.py`
Expected: no output.

```bash
git add film/make_video.py
git commit -m "Film v4's scenes: the CR-0142 chapter, stamps, chapters and the new closing"
```

### Task 6: Record against the real engine

**Files:**
- Creates (by running): `film/recordings/v4/recording.json`, `film/recordings/v4/artifacts/*`
- Modify (only if answers changed): `film/make_video.py` (`LINES`)

- [ ] **Step 1: Start the recording in the background**

Run (background): `.venv\Scripts\python film/make_video.py --record > film\.work-v4-record.log 2>&1`

- [ ] **Step 2: Watch the fresh-answer count.** Each fresh answer logs a line starting `[record] run`. If an 11th appears, stop the process and ask the owner, listing the prompts so far (the lines after `[record] run` give the key; look the prompt up in the recording). A choreography failure (selector, timing) is fixed in the script and continued with `--record --resume`.

- [ ] **Step 3: Confirm it finished**

Expected in the log: `errors []` and `recorded runs N completes M`.

- [ ] **Step 4: Check every fresh answer against the narration.** List the keys in `film/recordings/v4/recording.json` that are not in the merged seed (i.e. not in v3 or workflow-tour, plus the re-recorded "Which agent" answer). For each, read its text events and compare with the narration line that describes it (e.g. `marcus4`, `priya6`, `priya9`, `dana4`, `dana8`, `dec1`, `loop1`). Rewrite any line whose facts no longer match, then `--voice` again.

- [ ] **Step 5: Commit**

```bash
git add film/recordings/v4 film/make_video.py
git commit -m "Record v4's answers (v3 and workflow-film answers reused where the request is unchanged)"
```

### Task 7: Film, check and publish files

**Files:**
- Creates: `film/out/lumen-explainer-v4.{mp4,srt,vtt}`, `film/out/lumen-explainer-v4-thumbnail.jpg`, `film/out/lumen-explainer-v4-chapters.txt`, `film/out/youtube-v4.txt`

- [ ] **Step 1: Contact sheet first**

Run: `.venv\Scripts\python film/make_video.py --stills --keep-frames`
Expected: `film/out/contact-sheet.jpg`; look at it: cold open frames first, no error screens, cards readable. Tune `COLD_OPEN` speeds so the montage is about 20 s, then `--refinish --stills`.

- [ ] **Step 2: The film**

Run: `.venv\Scripts\python film/make_video.py --refinish` (or a full film run if scenes changed)
Expected: `wrote …lumen-explainer-v4.mp4`; duration about 14:20–15:30 (`ffprobe` via imageio-ffmpeg, or the printed seconds); look at the thumbnail (title card, not the montage), and spot-check the cold open, two stamps and the end card's CTA in the video.

- [ ] **Step 3: Write `film/out/youtube-v4.txt`** in v3's format (TITLE / DESCRIPTION / CHAPTERS / ABOUT THIS VIDEO / TAGS):
  - TITLE: "AI Agents for Everyone: Project, Excel, Word and Delivery Workflows with a Person at Every Gate | Lumen Demo" (or close).
  - DESCRIPTION: first line "Try it yourself in your browser, nothing to install: https://dtomyn.github.io/CLIChat/"; then v3's three persona sections, Dana's extended with the CR-0142 bullets (from `youtube-workflow-tour.txt`, reworded where needed).
  - CHAPTERS: the contents of `lumen-explainer-v4-chapters.txt`.
  - ABOUT: v3's paragraph, plus "Long answers show how long they really took."
  - Then run `.venv\Scripts\python -c "import sys; sys.path.insert(0,'film'); import filmcut as fc, pathlib; t=''.join(pathlib.Path('film/out/'+n).read_text(encoding='utf-8') for n in ['youtube-v4.txt','lumen-explainer-v4.srt']); print(fc.forbidden(t) or 'clean')"`
  Expected: `clean`.

- [ ] **Step 4: Commit** (mp4 files are not committed, as for earlier films)

```bash
git add film/out/youtube-v4.txt film/out/lumen-explainer-v4.srt film/out/lumen-explainer-v4.vtt film/out/lumen-explainer-v4-thumbnail.jpg film/out/lumen-explainer-v4-chapters.txt
git commit -m "Add explainer v4's captions, chapters, thumbnail and YouTube description"
```

### Task 8: Point the site and README at the new film (after the owner uploads it)

**Files:**
- Modify: `README.md`, `tour/guide.js`, `tour/landing/index.html`

- [ ] **Step 1: Ask the owner for the YouTube address** once they've uploaded `lumen-explainer-v4.mp4` with the description, captions and thumbnail.

- [ ] **Step 2: Replace `https://youtu.be/6uLWQEaM1PM`** with it in the three files (leave the dated Pages-tour spec and plan as they are).

- [ ] **Step 3: Check**

Run: `git grep -n "6uLWQEaM1PM" -- README.md tour`
Expected: no matches. Then `node --test test/*.test.js` still passes.

- [ ] **Step 4: Commit**

```bash
git add README.md tour/guide.js tour/landing/index.html
git commit -m "Point the tour and README at explainer v4"
```
