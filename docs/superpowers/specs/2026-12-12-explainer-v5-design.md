# Explainer film v5: what Lumen can do, not what one scenario produced

## Intent

The v4 explainer (`film/make_video.py`, `film/out/lumen-explainer-v4.mp4`, about 15 minutes) is built around three
stories. Marcus, Priya and Dana take up about 13 minutes, Dana's lifecycle and change request CR-0142 alone about 9,
and the narration mostly reads out results ("Amber, trending red", "go-live slipped ten working days", "twenty four
requirements"). The general capabilities get about 90 seconds at the end, one line each.

The owner wants the main explainer to be about **Lumen's general capabilities**: it has agents, you can create agents,
agents use skills, it has connectors, it runs lifecycles and workflows, it ships bundled sample scenarios to help people
start, and it exports to other tools. Far less time on the actual output of any one scenario.

Audience: business analysts, project managers and delivery leads arriving from the GitHub Pages tour or YouTube, deciding
whether Lumen is worth trying. They want the breadth of what it does before the depth of any one deliverable. The how-to
v2 film (`film/make_howto.py`, 14 minutes) stays the place for step-by-step detail; v5 shows what each capability does for
you in one short scene.

## Goals

- One film of **8 to 10 minutes** (owner's choice), filmed on today's app, organised as one chapter per capability.
- Every capability in the owner's list has its own chapter: agents, building an agent, skills, connectors, lifecycles and
  workflows, bundled samples, exports. Prompts, Insights, Ask about Lumen and engines appear too, more briefly.
- Every AI answer on screen is genuine (recorded once from Claude Code and replayed), as in every other film.
- The usual deliverables: mp4, srt and vtt captions, chapters, thumbnail, and a YouTube description in the same format as
  `film/out/youtube-v4.txt`.

## Non-goals

- No new app features or UI changes to make the film work. If a scene can't be filmed on today's app, change the scene.
- Not a how-to: no step-by-step walkthroughs, no settings explained field by field.
- No changes to v4 or to the films that reuse its code. `film/make_video.py` stays as it is, so v4 can still be refilmed
  and `film/make_workflow_tour.py` (which imports it) keeps working.
- No Foundry or LangGraph deep dive (they have their own films); at most a clause in the engines line.

## Anti-goals (a failure even if it renders)

- **Narration that reads out results.** No figures, findings, statuses or counts from inside an AI answer ("Amber",
  "ten working days", "twenty four requirements", "two stories would build the wrong thing"). The narration names the
  *kind* of thing produced ("user stories with acceptance criteria", "a health check of the plan", "a design with every
  required heading") and moves on. Counts of the app's own things (agents, skills, workflows, samples, prompts) are fine
  when checked against the app at filming time.
- **A scenario taking over.** No story arc runs longer than its chapter. No recurring personas carrying the film.
- **Lingering on output.** An answer stays on screen for about 3 to 5 seconds once it finishes streaming (enough to see it
  is real and well formed), no scrolling through it, no zooming into its content.
- **Any mention of plans** of any kind (owner's rule carried over from v4): neither `docs/plans/`, plan numbers, PRs, nor
  this design, its build plan or any spec, in narration, on-screen text, captions, chapter titles, thumbnail, file names
  shown on screen or the YouTube description.
- UI vocabulary banned by CLAUDE.md in narration ("CLI", "session", "token"); "the Claude command line" stays as in v4.
- Old and new screens side by side (the reason re-editing existing footage was rejected).

## Constraints

- Same pipeline as v4: Playwright-driven real app in Microsoft Edge, the `Director` helpers and `film/filmkit.js` /
  `film/overlay.js`, Kokoro voice `af_heart`, 1920×1080 at 30 fps, replay pacing (`LUMEN_REPLAY_CPS`, `STEP_MS`,
  `COMPLETE_MS` as in v4), music, whoosh and click mix, dead-air trimming, `--record`, `--resume`, `--keep-frames`,
  `--refinish`.
- No new npm or Python dependencies; no new listening ports beyond the film's own throw-away server.
- Recording uses the owner's Claude plan. Only prompts not already recorded may reach the real engine. If more than about
  ten prompts would go to Claude fresh, stop and check with the owner first.
- Azure DevOps scenes run against the offline stand-in `film/ado-demo.js` (`ADO_MOCK`), as in the how-to film, so Apply
  never reaches a real organisation.
- Existing recordings (`film/recordings/v4`, `howto-v2`, `workflow-tour`, …) must stay untouched; `scripts/build-tour.js`
  replays some of them.

## Approaches considered

1. **A new script for v5, borrowing scenes from the existing films (chosen by the owner).** A new
   `film/make_explainer.py`, using the same pipeline, with each chapter a short capability scene adapted from scenes in
   `make_video.py`, `make_howto.py` and `make_workflow_tour.py`. The recording is seeded from the v4 and how-to v2
   recordings so most prompts replay without reaching Claude. Trade-off: one more film script to maintain.
2. **Rewrite `make_video.py` in place as v5**, as v2→v3→v4 did. Almost every line changes anyway, it breaks
   `make_workflow_tour.py`'s imports, and v4 could no longer be refilmed. Rejected.
3. **Re-edit existing footage** (v4 kept frames plus how-to v2) with new narration. The footage shows scenario results by
   design, how-to v2 shows GitHub Copilot selected and the old count of 39 agents, and skills, access levels and the
   Samples page overview exist as scenes nowhere. Old and new screens would sit side by side. Rejected.

## The film

Chapter order and rough timing (target total about 9 to 9½ minutes). Each line is what the viewer sees and the point the
narration makes; exact wording is left to the builder within the anti-goals.

| # | Chapter | ~Time | What it shows |
|---|---------|-------|---------------|
| 0 | Cold open | 0:15 | A fast montage of capabilities from the film's own later frames: the agent picker, skill chips, a workflow diagram redrawing, an Azure DevOps approval card, the export dialog. One line, along the lines of "Agents, skills, connectors and guided workflows, in a chat window on your own computer." |
| 1 | Why Lumen | 0:30 | v4's intro: powerful tools, but not everyone wants a terminal. Meet Lumen. |
| 2 | Around the home screen | 0:35 | Greeting, the agent picker in the message box, quick prompts, the rail (Chat, Agents, Prompts, Tasks, Notebook, Lifecycle, Insights, Samples), the same layout as Microsoft 365 Copilot. |
| 3 | Agents | 0:55 | The Agents page: the built-in agents with their skill chips, searching by what they do. Pick one, ask one recorded question; the answer streams and is on screen for a few seconds, then the reply actions (retry, branch, rate, export) and a suggested next step. Pin an agent to the sidebar. |
| 4 | Build your own agent | 0:50 | Create agent from one sentence: Lumen drafts the name, icon, instructions, example requests and switches on the skills it needs. It is saved as one small file, easy to pass to a colleague. |
| 5 | Bundled samples | 0:45 | The Samples page: the five packs (PM demo, AIDLC, data, security, change), each with its agent and starter prompts. One click installs the PM demo as the project folder; the "You're in the …" banner offers its prompts, and the next chapters use its files. |
| 6 | Skills and access | 0:55 | What a skill is (a set of tools an agent can use: Excel, Microsoft Project, Word, traceability, Azure DevOps…), shown as the Capabilities toggles in the agent editor. Attach a workbook or plan and the matching skill switches on. The access pill: chat only, can read files, can edit files. Edits keep the original and **See changes** shows what moved (the button and the panel, not the figures). |
| 7 | Prompts and guided tasks | 0:50 | The Prompts page (ready-made prompts you can change, like the Prompt Lab in Microsoft 365 Copilot), Guided tasks (answer a few questions, pick files, the right agent produces a deliverable), saving your own prompt, and setting a prompt to repeat (it waits under Tasks). |
| 8 | Lifecycles and workflows | 1:35 | One click installs the AIDLC sample from Samples. The Lifecycle page and its six built-in workflows, each yours to copy. The editor: stages side by side, approval gates, a person stage, a review that can send work back, output checks. Start a run (from a chat, where the agent proposes and nothing is created until Apply), autopilot moves through ready stages and stops at a gate, the approval stamp, the run record and History. Results named by kind only. |
| 9 | Connectors and engines | 0:50 | Settings: connect Azure DevOps (agents read work items; a proposed change shows as a card and nothing is written until you click Apply), Microsoft 365 and SharePoint search. Engines: Claude Code, GitHub Copilot one setting away, Foundry agents in a clause if Settings lists them. |
| 10 | Export and take it further | 0:45 | A reply saved as Word, PowerPoint or Markdown; an agent exported to Microsoft 365 Copilot or used in VS Code; Engineering packs; a run's record and gate pack. |
| 11 | Insights, Ask about Lumen, local and private | 0:35 | Thumbs up and down land in Insights (agents, prompts, workflows). Ask Lumen about itself. Everything stays on this computer. |
| 12 | Close | 0:20 | "Agents propose, Lumen counts, and people decide." End card with "Try it yourself in your browser, nothing to install" and the tour address, https://dtomyn.github.io/CLIChat/. |

When length and a beat conflict, cut pauses and zoom holds first, then shorten the beat; the chapter stays.

Bundled samples comes before Skills (a builder's change after approval) so the Skills, Prompts and Lifecycle chapters
use a sample's files that were installed on camera, rather than files set up off screen.

## Decided

- Build approach 1 (owner's choice), 8 to 10 minutes (owner's choice).
- The film is about capabilities, with outputs shown briefly and never read out (owner's direction).
- The lifecycle chapter reuses v4's recorded CR-0142 change request triage run, started from a chat (owner's choice). The
  change request's name may show in the typed prompt and file names, but the narration describes the capability (start
  from a chat, Apply, autopilot to a gate, approval stamp, run record), not CR-0142's findings.
- The on-screen user name is **Alex** throughout (owner's choice): the greeting, approval stamps, the run record's "who
  did it" and Azure DevOps Apply. The narration doesn't introduce Alex as a character.

## My calls (owner can override)

- **No personas.** The narration speaks to the viewer ("you") and the sample packs provide the backdrop. Marcus, Priya
  and Dana belonged to v4's story structure; keeping them would pull the film back toward scenarios.
- **Cold open kept**, as a capabilities montage rather than v4's CR-0142 payoff.
- **Script:** a new `film/make_explainer.py` with `NAME = "lumen-explainer-v5"` and
  `REC = film/recordings/v5/recording.json`. It may import shared helpers from `make_video.py` (Director, audio,
  captions, finish) rather than copy them, as `make_workflow_tour.py` already does; scene code is adapted or copied, and
  `make_video.py` is not edited except, at most, to move a helper so both can import it without changing v4's behaviour.
- **Recording seed:** a merge of `film/recordings/v4` and `film/recordings/howto-v2` (runs concatenated per key,
  artifacts copied), using the same merge and path-rewrite approach as v4's `build_seed`. Prefer prompts that already
  exist in those recordings; a new prompt is only written where no recorded one fits the scene.
- **Which recording wins:** replay keys are the message plus attached file paths (not the user's name or the agent's
  instructions), so dropping personas costs no recordings. Where v4 and how-to v2 both hold a prompt, v4's answer is used
  (how-to v2 was recorded against an older app and may show outdated agent names or counts).
- **Fresh-prompt budget:** "about ten" counts prompts a viewer sees answered (chat messages, the agent draft, run
  stages). The small chat-title calls that come with each new chat are not counted.
- **Commits:** the v5 recording and the non-mp4 outputs are committed, as `.gitignore` already allows for earlier films.
- **Engine shown:** Claude Code selected, as in v4.
- **Real-time stamps** from v4 kept for any answer whose real recording took 30 seconds or more; they fit the "recorded
  once and replayed" note.
- **Outputs:** `film/out/lumen-explainer-v5.{mp4,srt,vtt}`, `lumen-explainer-v5-chapters.txt`,
  `lumen-explainer-v5-thumbnail.jpg`, `youtube-v5.txt` (TITLE ≤ 100 characters, DESCRIPTION ≤ 5000 characters,
  CHAPTERS, ABOUT, TAGS), chapters from the film's section markers.
- **README:** the "The explainer video" section describes v5 and how to film it; v4 gets one line as the longer,
  story-led film. After the owner uploads v5 and gives the URL, the v4 link in `README.md`, `tour/guide.js` and
  `tour/landing/index.html` is replaced (`site/` is built from these). Until then, links stay on v4.

## Left to the builder

- Exact narration wording (plain language, no banned words, every app count checked against the app at filming time).
- Which recorded prompt each scene uses, and zoom, hover and cursor choreography.
- How much scene code to import versus copy, and fixing borrowed scenes whose selectors no longer match today's UI.
- The thumbnail design (follow v4's).
