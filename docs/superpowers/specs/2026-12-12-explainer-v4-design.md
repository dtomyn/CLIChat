# Explainer film v4: everything in v3, plus lifecycle workflows that carry the load

## Intent

The GitHub Pages tour's "Watch the film" button (and the README) send first-time visitors to the v1 explainer
("AI Agents for Everyone: Microsoft Project & Excel Without the Terminal", https://youtu.be/6uLWQEaM1PM, 4:22). It shows
Marcus and Priya only and predates most of Lumen. v3 (`film/out/lumen-explainer-v3.mp4`, 9:30, never linked from the
site) added Dana and the delivery lifecycle, but shows the lifecycle as it was before plans 19–27: stages started by
hand, one gate, one approval.

v4 replaces both as Lumen's main film. It keeps **every beat of v3** (the owner chose this over a shorter cut) and adds
the lifecycle workflow concepts from plans 19–27, taken from the "AI Delivery Workflows" film
(`film/make_workflow_tour.py`), so a visitor sees Lumen as it is today, from a first chat to an auditable delivery run.

Audience: business analysts, project managers and delivery leads arriving from the Pages site or YouTube, deciding
whether to take the tour or install Lumen.

## Goals

- One film, about 14–15 minutes, filmed entirely on today's app, so every screen matches what the tour and an install show.
- All v3 content kept: Marcus, Priya, Dana's traceability check / workflow shaping / guided run / gate approval, and the
  closing (Insights, Ask about Lumen, engines and connections, exports).
- A new chapter in Dana's story showing plans 19–27: start a run from chat (27), autopilot to the gate (22), a decision
  with its reason (21), facts counted in code (20), person stages / output checks / run settings / blocking check (24),
  a review loop (19), the run record, History, Compare and gate pack (23), a new version with carry-forward (26B),
  the six built-in workflows (25) and Workflows insights (26A).
- Every AI answer genuine (Claude Code), recorded once and replayed, as in every other film.
- The usual deliverables: mp4, srt (+ vtt), thumbnail, YouTube description with chapters, and the site/README links
  updated to the new upload.

## Non-goals

- No new app features or UI changes to make the film work. If a scene can't be filmed on today's app, change the scene.
- No Foundry / LangGraph content beyond at most one clause in the engines line (those have their own films).
- No changes to the tour's chapters or captured data.

## Anti-goals

- **No mention of plans of any kind** (owner's rule), meaning neither the plans used to make the features
  (`docs/plans/`, plan numbers such as "plans 19–27", plan titles, PRs) nor the plans used to make this video (this
  design, its build plan, the storyboard or any spec). None of them may appear in the narration, on-screen text, cards,
  captions, chapter titles, thumbnail, file names shown on screen or YouTube description. Features are named only as a user meets them in the app (autopilot, review loop,
  run record, gate pack, new version…). Plan numbers in this design doc are for the builder only.
- Visible app inconsistency (old screens next to new ones) — the reason splicing v3 was rejected.
- Narration that states something the recorded answer or the current app doesn't show (stale counts, old figures).
- Breaking anything that replays existing recordings: `scripts/build-tour.js` merges `film/recordings/howto-v2` and
  `film/recordings/workflow-tour`; v3 and workflow-tour recordings must stay untouched.
- UI vocabulary banned by CLAUDE.md in narration ("CLI", "session", "token"); "the Claude command line" stays as in v3.

## Constraints

- Same pipeline as v3: Playwright-driven real app, `Director` helpers, Kokoro voice `af_heart`, 1920×1080, replay pacing
  `LUMEN_REPLAY_CPS=1500`, `STEP_MS=650`, `COMPLETE_MS=1400`, music/whoosh/click mix, dead-air trimming.
- No new npm or Python dependencies; no new listening ports beyond the film's own throw-away server.
- Recording uses the owner's Claude plan, so only prompts not already recorded may reach the real engine.

## Approaches considered

1. **Refilm everything on today's app, reusing recorded answers (chosen).** A v4 script built from v3's, with the new
   chapter adapted from `make_workflow_tour.py`. The recorder keys answers by prompt text
   (`providers/recorder.js`, `keyOf`) and `LUMEN_RECORD_RESUME` replays any prompt already recorded, n-th occurrence
   included. Seeding the v4 recording with v3's and workflow-tour's runs means only new or changed prompts go to Claude.
   Both films address files relative to the Permit Renewal sample folder, so the hashes match when the layout matches.
   Trade-off: a short real-engine session and re-checking every v3 scene against today's UI.
2. **Splice v3's encoded video with a newly filmed chapter.** Cheapest, but the app visibly changes mid-film and the old
   "start each stage by hand" flow is followed by autopilot with no explanation. Rejected.
3. **Stitch v3 and the workflow film with a bridge.** ~16 min, two intros, duplicated setup. Rejected.

## The film

Sections and order follow v3 (see `LINES` and `run_film` in `film/make_video.py`). Changes to v3 lines are marked.

1. **Why Lumen / home tour / Marcus / Priya** — as v3. Recheck counts against the app ("nearly forty built-in agents"
   is stale: `agents/` now holds 62 files; say what the agent picker actually shows).
2. **Dana, first half (as v3):** sample install, traceability check, workflow list, shaping Requirements to stories
   (technical design beside functional design), Release 1 run, pinned sources, advisory check, approval stamp.
   *Change:* the workflow-list line (`dana5`) also says Requirements to stories is one of six built-in workflows and
   lingers on the list — this replaces the workflow film's separate "library" beat.
3. **Dana, new chapter — "A week later: change request CR-0142"** (about 4½–5 minutes; every beat below is kept
   (owner's choice), adapted from `make_workflow_tour.py` `LINES`, same story and data; trims are to pacing only):
   1. In a chat, she asks for a Change request triage run on CR-0142, on autopilot until a gate. The agent proposes it;
      nothing is created until she clicks Apply.
   2. Autopilot starts ready stages and stops at the gate; the Lifecycle item in the rail shows what's waiting.
   3. The Change Impact Analyst decides Major and says why; Lumen's counted facts (unmentioned and new requirement IDs,
      open questions, each with file and line); she approves and autopilot starts the architecture review.
   4. Her own workflow "Text reminders design" in the editor: a person stage, a stage autopilot may approve, output
      checks, a review that sends work back, a run setting, and a check that blocks approval (each shown, briskly).
   5. The run: privacy sign-off (person stage) recorded by Dana while the design runs; autopilot approves the design;
      the review says Needs changes (consent overwritten), she approves the send-back, round two is accepted.
   6. History (who did what), Compare round two with round one, Save run record, Build gate pack.
   7. REQ-033 changes; Start a new version shows which approved stages the change reaches and carries forward the
      privacy sign-off.
4. **Closing:** as v3, except the Insights line also shows the new Workflows section (stage times, send-backs, review
   rounds, decisions and overrides). The final narrated line before the end card keeps v3's `end`, preceded by the
   workflow film's "Agents propose, Lumen counts, and people decide."

### Three additions to hold the audience (owner's choice)

1. **Cold open (~20 s), before "Why Lumen".** A quick montage of the payoff, cut from frames of the same filming pass
   (no extra recording): autopilot moving the CR-0142 run through its stages, the design review sending the design
   back, and Build gate pack. One narration line over it, along the lines of "That's a change request going from an
   email to an audit-ready sign-off, without a terminal. Here's how we got there." Then v3's intro as before. The
   montage frames are the film's own later frames, so the edit step (`finish` / `--refinish`) has to be able to place
   kept frames at the start.
2. **Real-time stamps.** When a long answer finishes on screen (as a guide, any answer whose real recording took
   30 seconds or more), a small corner label shows how long it really took, e.g. "Real time: 2 min 10 s". The figure
   comes from the recording itself (the last event's `t` in that answer's recorded events), never estimated. Style it
   like the existing overlays (`film/overlay.js`), unobtrusive, on screen for a few seconds. It also fits the
   description's "recorded once and replayed" note.
3. **A call to action at the end.** The end card adds "Try it yourself in your browser, nothing to install" with the
   tour's address, https://dtomyn.github.io/CLIChat/. The YouTube description gets the same line and link near the
   top.

Considered and left out by the owner: "Watch this part" links from the tour chapter cards, and a 60–90 s trailer.

Target split (before the ~20 s cold open): v3 material ~9:30 (it will shift a little as the UI has changed), new chapter ~4:30–5:00, Insights
addition ~0:15, total about 14–15 minutes. When length and a beat conflict, the beat wins; tighten pauses, zoom holds
and wording instead.

## Decided

- Build approach 1 (owner's choice). The film keeps all of v3 and every new beat, at about 14–15 minutes (owner's choice).
- Same personas, projects and fictional data as v3 and the workflow film; CR-0142 and the text-reminders requirements
  come from the same files the tour uses (`tour/fixtures/`, `samples/workflows/change-triage/`).

## My calls (owner can override)

- Edit `film/make_video.py` in place to v4 (`NAME = "lumen-explainer-v4"`, `REC = film/recordings/v4/recording.json`),
  as v2→v3 did. The seed becomes a merge of `film/recordings/v3` and `film/recordings/workflow-tour` (runs lists
  concatenated per key, artifacts copied), built at record time. `make_workflow_tour.py` imports `make_video`, so its
  imports must keep working.
- Seed merging reuses `scripts/tour/recording.js`'s approach, including its rewrite of absolute `film\.work*\Lumen`
  paths (without it, workflow-tour answers write their files into `.work-workflow-tour`).
- I run the real-engine recording myself (`--record --resume`) after a dry pass with replay. If more than about ten
  prompts would go to Claude fresh, I stop and check with the owner first. "Which agent should I use to check our
  budget against actuals?" is re-recorded on purpose so the answer reflects today's agent list. Any fresh answer whose
  facts differ from v3's narration gets the narration rewritten to match the new answer.
- The "Text reminders design" workflow and the CR-0142 files are added only when the new chapter starts, so they don't
  appear early in v3's scenes.
- The new chapter reuses the workflow film's scene code where it can (import or copy from `make_workflow_tour.py`),
  run in the same `film/.work` data folder as the rest of v4, after the Release 1 run.
- The engines line may add "or agents hosted in Microsoft Foundry" only if Settings lists that engine without setup;
  otherwise leave v3's line.
- Outputs: `film/out/lumen-explainer-v4.{mp4,srt,vtt}`, `lumen-explainer-v4-thumbnail.jpg`, `youtube-v4.txt` in the
  same TITLE / DESCRIPTION / CHAPTERS / ABOUT / TAGS format, chapters taken from the film's section markers.
- After the owner uploads it and gives the URL: replace `https://youtu.be/6uLWQEaM1PM` in `README.md`,
  `tour/guide.js` and `tour/landing/index.html` (`site/` is built from these). The old URL stays in the dated
  Pages-tour spec and plan as history.

## Left to the builder

- Exact narration wording for new and changed lines (plain language, no banned words, numbers checked against the
  recorded replies), and zoom/hover choreography.
- How to merge the seed recordings and how much workflow-tour scene code to share vs copy.
- Fixing v3 scenes whose selectors no longer match today's UI.
- The thumbnail design (follow v3's).
