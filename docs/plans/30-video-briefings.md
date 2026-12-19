# Plan 30: Video briefings

**Size:** large (two sessions)
**Files:** new `tools/briefing/` (`script.js`, `say.js`, `voice.js`, `wav.js`, `captions.js`, `deck.js`, `video.js`), new `lib/server/routes/briefings.js`, new `public/js/briefing.js`; changes to `tools/pptx.js`, `tools/office-mcp.js`, `lib/tool-labels.js`, `skills/ms-project/SKILL.md`, `server.js`, `public/js/router.js`, `public/js/chat.js` (file card button), `public/app.css`, `defaults/recipes.json`; new tests `test/briefing-script.test.js`, `test/briefing-deck.test.js`, `test/briefing-voice.test.js`, `e2e/briefing.spec.js`; new intent `intents/99-video-briefings.md`
**Needs first:** nothing. The *onboarding* briefing kind is added by [plan 31](31-onboarding-tutor.md).

## Intent
As a delivery lead, I want a two-minute narrated briefing made from this week's real status (one version for
executives, one for the team) that people can watch in Teams or PowerPoint without opening a spreadsheet, so that
status reaches people who don't read reports, and every number they hear is one the plan and RAID log actually say.

## Why
`build_status_report` already produces a computed, cited status model (`tools/status.js` `buildModel`): RAG with
reasons, milestones with variance, changes since last week, top risks, decisions. People still don't read the
Markdown or the HTML dashboard. A short narrated video is the format executives actually watch.

The `film/` pipeline proves Lumen can make good narrated videos, but it is a developer toolchain: Python, Kokoro,
Playwright (a dev dependency) and ffmpeg. None of it can ship to a business user's laptop without new downloads.
This plan makes briefings from what every Windows laptop with Office already has:
- **Windows speech** (`System.Speech`, the same fallback `film/filmkit.js` uses with `FILM_VOICE=windows`), for the voice.
- **Lumen's own PowerPoint writer** (`tools/pptx.js`), for a deck with the narration embedded and automatic timings.
- **PowerPoint itself, through COM** (the way `tools/project.js` already drives Microsoft Project), for the MP4.

## Decisions (recommended; confirm with the owner before building)

| # | Question | Recommendation | Why |
|---|---|---|---|
| D1 | Voice engine | **Windows speech (`System.Speech.Synthesis`)** through `powershell.exe` with `windowsPowerShellEnv()`. The voice is chosen from the installed voices, default "Microsoft Mark", then the first `en-*` voice. | Nothing to install. Kokoro sounds better but needs Python and model files: offer it later, only if the owner approves. |
| D2 | Video encoder | **PowerPoint's own `Presentation.CreateVideo`**, through COM, when PowerPoint is installed (`reg query HKCR\PowerPoint.Application`, like `hasMsProject`). Without PowerPoint, the narrated deck is the deliverable. It plays as a self-running slide show. | No ffmpeg download, no Playwright at runtime. Office is the norm for this audience. |
| D3 | Who writes the words? | **Code writes every factual line** from the status model using templates. The AI may supply an optional `narrative` per slide for tone. Code rejects any AI line that contains a number, date, percentage or ID not present in that slide's facts, and falls back to the template line (D3 check is `checkSpoken`). | Facts are computed in code. A spoken number can't be footnoted, so it must be right. |
| D4 | Length | A target of 120 seconds: at most 7 slides, 55 spoken words per slide, 330 words in total. Lists are cut to the top 3 (risks) or top 5 (milestones, changes), and the cut is said aloud ("and 4 more in the report"). | Two minutes at about 150 words a minute. |
| D5 | Long-running encode | The MP4 is made by the **server**, not by a tool call. It is a background job started from the file card, with a progress state. | `CreateVideo` takes minutes. A tool call would time out in the AI engine, and the person may want the deck only. |
| D6 | Spoken vs written text | Every line has `say` (spoken) and `text` (on screen and in captions). A pronunciation list in Settings maps written to spoken forms (`RAID → raid`, `UAT → U A T`, `Q3 → Q 3`), with built-in defaults. | The film pipeline learned this: acronyms read badly. The same idea as `LINES = {key: [spoken, caption]}` in the Node films. |

## Design

### The briefing script (`tools/briefing/script.js`)
```
Briefing = { schemaVersion: 1, kind: 'status'|'decisions', audience: 'executive'|'team', language: 'en'|'fr',
  project, statusDate, generatedAt, voice, sources: m.provenance.sources,
  slides: [ { id, title, layout: 'title'|'bullets'|'milestones'|'rag',
              bullets: [ { text, source?: { type, ref } } ],
              say: string, sayFrom: 'template'|'narrative', facts: string[], seconds?: number, audio?: 'audio/01.wav' } ],
  dropped: [ { slide, reason } ], rejected: [ { slide, unknown: string[] } ] }
```
- `buildStatusBriefing(m, { audience, narrative = {}, say = DEFAULT_SAY }) → Briefing`. `m` is `status.buildModel`'s result.
  - **Executive slides:** `title` (project, status date, overall rating) · `rag` (rating and up to 3 `rag.reasons`) · `milestones` (next 5 not complete: name, forecast, variance in working days) · `changes` (up to 5 `changesSinceLast.items`) · `risks` (top 3 open risks and issues by score, with owner) · `decisions` (up to 3 `ai.decisionsNeeded`, otherwise open RAID decisions) · `close` ("Full report: <file name>").
  - **Team slides:** `title` · `late` (late and behind tasks with resources, top 5) · `actions` (overdue RAID items with owner and due date, top 5) · `next` (milestones in the next 14 days) · `changes` · `close`.
  - Slides with nothing to say are dropped and recorded in `dropped` (for example "No open decisions").
- `buildDecisionBriefing({ raid, adrs, since }) → Briefing`: RAID decisions dated on or after `since`, plus ADRs from `governance.readAdrs` with status Accepted and a date on or after `since`. Slides: `title`, up to 3 slides of up to 3 decisions each (what was decided, and when, by the RAID owner when given), `close`.
- `facts` for each slide is every number, date, percentage and ID that appears in that slide's bullets (strings as formatted).
- `checkSpoken(say, facts) → { ok, unknown: string[] }`. It extracts number-like tokens (`/\d[\d,.:%/-]*/g`) and ID tokens (`ids.idsIn` from plan 28 if present, otherwise `/\b[A-Z]{1,6}-\d+\b/`) and fails on any not in `facts` after normalising (`1,200` = `1200`, `14 Dec` = `Dec 14`, using the same date formatter for both).
- `templates[language][slideId](slide) → string`: English and French template sentences. The French templates carry the label *Ébauche générée automatiquement* in `close`.

### Saying it (`tools/briefing/say.js`)
- `DEFAULT_SAY = { RAID: 'raid', UAT: 'U A T', SIT: 'S I T', PRD: 'production', RAG: 'R A G', ADR: 'A D R', ADO: 'Azure DevOps', Q1: 'Q 1', Q2: 'Q 2', Q3: 'Q 3', Q4: 'Q 4' }`, merged with `settings.briefing.say`.
- `spoken(text, map) → string`: whole-word, case-sensitive replacement. IDs are read letter by letter, then the number (`BR-12` → `B R 12`). Dates as `14 December`.

### Voice (`tools/briefing/voice.js`, `wav.js`)
- `listVoices() → Promise<[{ name, culture, gender }]>`, via `System.Speech.Synthesis.SpeechSynthesizer.GetInstalledVoices()`.
- `synthesise(jobs: [{ text, out }], { voice, rate = 0, fallback = 'silence' }) → Promise<{ files: [{ out, seconds }], warning?: string }>`. With `fallback: 'silence'`, when speech can't run or the voice is missing, it writes 6-second silent WAVs (`wav.silence`) and sets `warning` to the friendly message below. With `fallback: 'throw'`, it throws.
  - Runs **one** `powershell.exe -NoProfile -NonInteractive` process for all jobs, with `env: windowsPowerShellEnv()` and `windowsHide: true`.
  - The jobs JSON goes on **stdin** (no quoting of user text on the command line).
  - The script sets output to `SpeechAudioFormatInfo(48000, 16, Mono)` WAV per job.
  - Time limit: 120 seconds.
  - A friendly error when `System.Speech` is unavailable: "Windows speech isn't available on this computer, so the briefing was saved as a deck without narration."
- `wav.duration(buffer) → seconds`: reads the RIFF header's `byteRate` (offset 28) and the `data` chunk size. It walks the chunks rather than assuming offset 40.

### Narrated deck (`tools/briefing/deck.js`, extends `tools/pptx.js`)
- `toNarratedPptx(briefing, { audioDir, template?, title }) → Promise<Buffer>`. It reuses `toPptx`'s package building (`basePackage`, `slideXml`, theme and template handling), and for each slide with `audio`:
  - adds `ppt/media/mediaN.wav` and the content type `audio/wav` (`<Default Extension="wav" ContentType="audio/wav"/>`);
  - adds two slide relationships to the media: `http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio` and `http://schemas.microsoft.com/office/2007/relationships/media`, plus an image relationship for the speaker icon (a 1×1 transparent PNG, embedded once);
  - adds a `p:pic` with `p:nvPr/a:audioFile r:link` and the `p14:media r:embed` extension, positioned off-slide so the icon doesn't show;
  - adds `p:timing` that starts the audio automatically with the slide (a `p:par` with `presetClass="mediacall"`, `p:cmd type="call" cmd="playFrom(0.0)"`, and a `p:audio` node with `p:cMediaNode` targeting the pic);
  - sets `<p:transition advTm="…">` = `(seconds + 0.8) × 1000`, rounded;
  - writes speaker notes containing `say`.
- Copy the exact XML from a narrated deck saved by PowerPoint itself (make one by hand, unzip it, and keep it as a fixture `test/fixtures/narrated-reference.pptx` for comparison). Don't hand-invent the timing tree.

### Captions (`tools/briefing/captions.js`)
- `toVtt(briefing) → string` and `toSrt(briefing) → string`. One cue per sentence of `text` (not `say`). The slide's duration is shared across its sentences in proportion to word count, and cues run back to back across slides including the 0.8 second gaps.

### Video (`tools/briefing/video.js`)
- `hasPowerPoint() → boolean`: `reg query HKCR\PowerPoint.Application`.
- `videoScript(pptx, mp4, { height = 1080, fps = 30, quality = 85 }) → string`: a PowerShell script that:
  - opens with `$app.Presentations.Open(<psq path>, $true, $false, $false)` (read-only, no window);
  - calls `$p.CreateVideo(<psq mp4>, $true, 5, $height, $fps, $quality)`;
  - polls `$p.CreateVideoStatus` every 2 seconds (`1` = in progress, `3` = done, `4` = failed) and writes the status to stdout as JSON lines;
  - closes the presentation and quits the app only if the script started it (check `$app.Presentations.Count` before opening).
  - Reuse `project.js`'s `psq` quoting (export it).
- `makeVideo(pptx, { onProgress }) → Promise<{ mp4 }>`. It spawns PowerShell **asynchronously** (not `execFileSync`: the server must not block) with `windowsPowerShellEnv()` and a 20-minute limit, then parses the status lines.

### Tool (office server)
`build_video_briefing` (write):
- Inputs: `{ plan, raid?, backlog?, kind?: 'status'|'decisions', audience?: 'executive'|'team', since?, voice?, language?: 'en'|'fr', narrative?: { <slideId>: string } }`.
- Steps:
  1. `status.buildModel` (or the decision readers).
  2. `build*Briefing`.
  3. `checkSpoken` on each narrative line.
  4. `synthesise`.
  5. Write `Briefings/<statusDate> - <Audience>/` with `briefing.json`, `audio/NN.wav`, `<Project> - <Audience> briefing.pptx` (`snapshot.beforeWrite` first), `.vtt` and `.srt`.
- Returns `{ saved: <pptx>, folder, seconds, slides, narrativeRejected: [{ slide, unknown }], dropped, video: hasPowerPoint() ? 'available' : 'needs PowerPoint' }`.
- Label: "Making a video briefing for <project>". Add it to the `ms-project` skill's `writeTools` (the status tools live there).

### API (`lib/server/routes/briefings.js`, add `'briefings'` to `ROUTES`)
| Route | Does |
|---|---|
| `GET /api/briefings?workspace=&file=<briefing.json>` | The briefing, validated (`schemaVersion`) and confined with `workspaceFile` |
| `GET /api/briefings/audio?workspace=&file=<…/NN.wav>` | Streams the WAV (`audio/wav`), only from a `Briefings/**/audio/` path inside the workspace |
| `POST /api/briefings/video` | Body `{ workspace, file: <pptx> }`. Starts `makeVideo` if PowerPoint is present; one job per file. Returns `{ state: 'running' }` |
| `GET /api/briefings/video?workspace=&file=` | `{ state: 'none'\|'running'\|'done'\|'failed', percent?, mp4?, error? }` (jobs held in memory; a finished MP4 on disk counts as `done`) |

### Screens
- **Player** (`#/briefing?file=…`): the slides drawn as HTML in a 16:9 frame, using the deck's colours. It plays each slide's audio in turn, shows the current caption line below, and has Play/Pause, Previous/Next slide and arrow keys. A **Sources** drawer lists `sources` and each bullet's `source.ref`. This is the instant preview: nothing to encode.
- **File card** for a briefing `.pptx` (detected by a sibling `briefing.json`): **Play here** (opens the player) and **Make a video (MP4)**, or "Needs PowerPoint for a video" disabled with a tooltip. While the MP4 is being made, a progress bar polls `GET /api/briefings/video` every 3 seconds; when done, it becomes a file card for the MP4.
- **Recipe** `video-briefing` ("Video briefing", 🎬, agent `project-partner`, access `edit`). Fields: `plan` (file, `.mpp,.xml`), `raid` (optional), `backlog` (optional), `audience` (select: For executives / For the team). The template asks the agent to call `get_status_facts`, write at most one sentence of tone per slide **without numbers** in `narrative`, then call `build_video_briefing`, and report any rejected lines.

## Global constraints
- No new npm packages. Playwright stays a dev dependency. No ffmpeg, Python or Kokoro at runtime.
- No new ports. `powershell.exe` is always started with `env: windowsPowerShellEnv()` (`test/windows-powershell.test.js` checks every launch).
- Every spoken number, date and ID comes from the status model (D3). A rejected narrative line is reported, never spoken.
- UI text: "briefing", "video", "narration", "slides". Never "TTS", "COM", "render", "token".
- `settings.briefing` may be missing (older installs); default `{ voice: null, say: {} }`.

## Review focus
1. **No speech voices installed, or speech blocked by policy.** Expect a deck without narration, timings of 6 seconds per slide, and the friendly message (Task 3 test `noSpeechFallsBack`).
2. **PowerPoint already open with the person's own decks when the MP4 is made.** Expect their PowerPoint to stay open and their decks untouched (Task 5 test `doesNotQuitOpenPowerPoint`, on the generated script).
3. **A project or risk title with quotes, an apostrophe or a dollar sign** (`Owner's "go/no-go" $5k`). Expect it spoken and shown correctly, with no PowerShell breakage (Task 3 test `textWithQuotesSurvives`).
4. **A status model with no milestones, risks or decisions** (an early-stage plan). Expect those slides dropped, at least the title, rag and close slides kept, and `dropped` listing why (Task 1 test `emptySectionsDropped`).
5. **An AI narrative that sneaks in a figure** ("about 12 days late" when the model says 9). Expect the line rejected and the template used (Task 1 test `rejectsUnknownNumber`).

---

### Task 1: Script from the status model
**Files:** create `tools/briefing/script.js`, `tools/briefing/say.js`, `test/briefing-script.test.js`
**Interfaces:**
- Consumes: `status.buildModel` output shape; `governance.readAdrs`; `status.readRaid`.
- Produces: `buildStatusBriefing(m, opts) → Briefing`, `buildDecisionBriefing(opts) → Briefing`, `checkSpoken(say, facts) → { ok, unknown }`, `templates`, `DEFAULT_SAY`, `spoken(text, map)`.

- [ ] Write `test/briefing-script.test.js`, using `status.buildModel` on the CRM demo (`demo/Contoso CRM Migration.xml` with `demo/CRM Migration - RAID Log.xlsx`):
  - `executive has the expected slides in order`: `slides.map(s => s.id)` starts with `['title','rag']` and ends with `'close'`, with at most 7 slides.
  - `every spoken number is a fact`: for every slide, `checkSpoken(slide.say, slide.facts).ok === true`.
  - `within two minutes of words`: the total spoken words are ≤ 330, and every slide is ≤ 55.
  - `rejectsUnknownNumber`: `narrative: { rag: 'We are about 12 days late.' }` on a model whose slip is not 12 gives `sayFrom: 'template'` on the rag slide, and `briefing.rejected` equals `[{ slide: 'rag', unknown: ['12'] }]`. The tool passes this list on as `narrativeRejected`.
  - `acceptsToneWithoutNumbers`: `narrative: { rag: 'Delivery is holding, with one concern.' }` gives `sayFrom: 'narrative'`.
  - `emptySectionsDropped`: a model with `risks: [], issues: [], milestones: [], decisions: []` and no `ai.decisionsNeeded` keeps `title`, `rag` and `close`, and `dropped` names `risks`, `milestones` and `decisions`.
  - `spokenAcronyms`: `spoken('RAID shows UAT slip on BR-12', DEFAULT_SAY) === 'raid shows U A T slip on B R 12'`.
  - `decision briefing`: with `samples/aidlc/Architecture/ADRs`, `since: '2000-01-01'` gives at least one decision slide whose bullets cite an ADR file.
- [ ] Run `node --test test/briefing-script.test.js`, see it fail, implement, see it pass.
- [ ] Commit: `Video briefings: a briefing script built from the status facts`.

### Task 2: WAV and captions
**Files:** create `tools/briefing/wav.js`, `tools/briefing/captions.js`; extend `test/briefing-script.test.js`
**Interfaces:**
- Produces: `wav.duration(buffer) → number`, `wav.silence(seconds, { rate = 48000 }) → Buffer` (used by tests and by the no-speech fallback), `toVtt(briefing)`, `toSrt(briefing)`.

- [ ] Write the tests:
  - `durationOfSilence`: `duration(silence(2.5))` is within 0.001 of 2.5.
  - `durationSkipsExtraChunks`: a WAV with a `LIST` chunk before `data` still gives the right duration.
  - `vttCuesRunBackToBack`: two slides of 4 s and 6 s, with two sentences on the second, give 3 cues. The second slide's cues start at `00:00:04.800`, and the last cue ends at `00:00:10.800`. The text is taken from `text`, not `say`.
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Video briefings: audio lengths and captions`.

### Task 3: Windows speech
**Files:** create `tools/briefing/voice.js`, `test/briefing-voice.test.js`
**Interfaces:**
- Consumes: `windowsPowerShellEnv`, Task 2 `wav.duration`.
- Produces: `listVoices()`, `synthesise(jobs, { voice, rate, fallback }) → { files, warning? }`, `speechScript() → string` (exported for tests).

- [ ] Write `test/briefing-voice.test.js`:
  - `launch uses the Windows PowerShell env`: confirm `test/windows-powershell.test.js` picks the new launch up. Add `tools/briefing/voice.js` to its list if it keeps one.
  - `textWithQuotesSurvives`: `speechScript()` contains no job text (text travels on stdin only), and synthesising `Owner's "go/no-go" $5k` produces a WAV over 0.5 s. Skipped when `process.platform !== 'win32'`.
  - `noSpeechFallsBack`: with `voice: 'No Such Voice'`, `synthesise` returns `files` whose `seconds` are all 6, and `warning` contains `Windows speech isn't available` or names the missing voice.
  - `listVoices returns at least one voice` (Windows only).
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Video briefings: narration with Windows speech`.

### Task 4: Narrated deck and the tool
**Files:** create `tools/briefing/deck.js`, `test/briefing-deck.test.js`, `test/fixtures/narrated-reference.pptx` (saved by hand from PowerPoint: two slides, recorded narration, *Use timings*); modify `tools/pptx.js` (export what `deck.js` needs), `tools/office-mcp.js`, `lib/tool-labels.js`, `skills/ms-project/SKILL.md`, `defaults/recipes.json`
**Interfaces:**
- Consumes: Tasks 1–3; `pptx.basePackage`, `slideXml`.
- Produces: `toNarratedPptx(briefing, opts) → Buffer`; tool `build_video_briefing`; recipe `video-briefing`.

- [ ] Write `test/briefing-deck.test.js` (a briefing with 2 slides and silent WAVs of 3 s and 5 s):
  - `embeds audio`: the zip has `ppt/media/media1.wav` and `media2.wav`, and `[Content_Types].xml` has a `wav` default.
  - `relationships`: `ppt/slides/_rels/slide1.xml.rels` has both audio relationship types pointing to `../media/media1.wav`.
  - `auto-advance`: `slide1.xml` contains `advTm="3800"` and `slide2.xml` contains `advTm="5800"`.
  - `plays on entry`: each slide's `p:timing` contains `p:audio` and `cmd="playFrom(0.0)"`. Compare the timing-tree element names with the reference fixture's slide 1.
  - `notes hold the narration`: `ppt/notesSlides/notesSlide1.xml` contains slide 1's `say`.
  - `tool over stdio`: spawn `office-mcp.js` on a temp copy of `demo/`, call `build_video_briefing { plan, raid, audience: 'executive' }`. The result has `saved` ending `briefing.pptx`, `briefing.json` exists beside it, and `audio/` holds one WAV per slide. (On non-Windows, run with silence.)
- [ ] Run, fail, implement, pass. `npm test`.
- [ ] By hand: open the generated deck in PowerPoint and start the slide show. Each slide speaks and advances on its own, and no speaker icon is visible.
- [ ] Commit: `Video briefings: a narrated, self-running PowerPoint deck`.

### Task 5: MP4 through PowerPoint
**Files:** create `tools/briefing/video.js`; modify `tools/project.js` (export `psq`); extend `test/briefing-voice.test.js`
**Interfaces:**
- Produces: `hasPowerPoint()`, `videoScript(pptx, mp4, opts) → string`, `makeVideo(pptx, { onProgress }) → Promise<{ mp4 }>`, `parseStatusLine(line) → { state, percent? }|null`.

- [ ] Write the tests:
  - `script quotes paths`: `videoScript("C:\\Team's\\a.pptx", 'C:\\out.mp4')` contains `'C:\Team''s\a.pptx'` and `CreateVideo(`.
  - `doesNotQuitOpenPowerPoint`: the script only calls `$app.Quit()` inside a branch guarded by the presentation count captured before `Open` being `0`. Check the text for that guard.
  - `parses status`: `parseStatusLine('{"status":1,"percent":40}')` returns `{ state: 'running', percent: 40 }`, `3` returns `done`, `4` returns `failed`, and garbage returns `null`.
  - `makes a video` (skipped unless `hasPowerPoint()` and `LUMEN_TEST_POWERPOINT=1`): the deck from Task 4 gives an MP4 over 100 KB.
- [ ] Run, fail, implement, pass.
- [ ] Commit: `Video briefings: make an MP4 with PowerPoint when it is installed`.

### Task 6: Player, file card and API
**Files:** create `lib/server/routes/briefings.js`, `public/js/briefing.js`, `e2e/briefing.spec.js`; modify `server.js` (`ROUTES`), `public/js/router.js` (`briefing` → `renderBriefing`), `public/js/chat.js` (file card buttons), `public/app.css`
**Interfaces:**
- Consumes: Tasks 4–5.
- Produces: the routes in Design and `renderBriefing(params)`.

- [ ] Write `e2e/briefing.spec.js`. In setup, copy the CRM demo into the scratch notebook and generate a briefing through the tool module directly, with silent audio:
  - The file card for the `.pptx` shows **Play here**.
  - The player shows slide 1's title. **Next** shows slide 2. The caption line shows slide 2's first sentence.
  - The **Sources** drawer lists the plan file name.
  - `GET /api/briefings/audio` with `file=../../secret.wav` returns 403 or 404, never 200.
  - With PowerPoint absent (force with a test-only env `LUMEN_NO_POWERPOINT=1`), **Make a video** is disabled and says it needs PowerPoint.
- [ ] Run, fail, implement, pass. `npm test`. `node --check` on every changed file.
- [ ] Verify in the browser with `lumen-scratch`: play a whole briefing with real narration, if speech is available on the machine.
- [ ] Commit: `Video briefings: play a briefing in Lumen and make the MP4 from its card`.

### Task 7: Intent and docs
- [ ] Write `intents/99-video-briefings.md` from the built behaviour, and add it to `intents/README.md`. Limits must state: Windows speech only, the MP4 needs PowerPoint, French needs a French voice installed, and onboarding briefings come with plan 31.
- [ ] Update `intents/27-weekly-executive-status.md` (mention the briefing as a follow-on), and mark plan 30 built in `docs/plans/README.md`.
- [ ] Commit: `Video briefings: intent file`.

## Acceptance checks
- From the CRM demo, the **Video briefing** recipe for executives produces a deck that plays as a self-running, narrated slide show of about 2 minutes, and every number it says appears in the status report.
- With PowerPoint installed, **Make a video (MP4)** produces an MP4 with sound that plays in Windows Media Player and uploads to Teams.
- With no speech voice, the person still gets a timed deck and a plain message saying why there is no narration.
- An AI narrative line with a made-up number is never spoken, and the reply says which line was replaced.

## Out of scope
- Filming Lumen's own screens (that stays the `film/` developer pipeline).
- Kokoro or other neural voices (needs the owner's approval for new downloads; D1).
- Charts drawn as images on slides (the first version uses text, tables and the RAG colour block).
- Posting to Teams or SharePoint (a person uploads the file).
- Onboarding briefings ([plan 31](31-onboarding-tutor.md) adds `kind: 'onboarding'`).
