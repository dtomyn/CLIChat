# 99 — Send a two-minute video briefing made from this week's status

## Intent
As a delivery lead, I want a two-minute narrated briefing made from this week's real status (one version for executives,
one for the team) that people can watch in Teams or PowerPoint without opening a spreadsheet, so that status reaches
people who don't read reports, and every number they hear is one the plan and RAID log actually say.

## Where
- Prompt **Video briefing** 🎬 (category *Project plans*, agent **Project Partner**, access `edit`), the follow-on to
  **Weekly executive status** ([27](27-weekly-executive-status.md)).
- Tool `build_video_briefing`, given by the **MS Project** skill and shown in chat as "Making a video briefing for <plan>".
  The **Program onboarding** skill gives it too, for the ten-minute version ("Making a video of the ten-minute version
  for <role>"), started by **Make a video** on the *Ten-minute version* tab of **New here?** ([100](100-onboarding-tutor.md)).
- The **file card** of the briefing deck (a `.pptx` with a `briefing.json` beside it) gets **Play here** and
  **Make a video (MP4)**.
- The player page (route `#/briefing?workspace=…&file=…/briefing.json`), opened from **Play here**.
- **Settings > 🎬 Video briefings** (a section that opens like **Advanced**): the voice, **Get the Lumen narrator**, and
  the pronunciation list.

## Inputs & controls
**Prompt fields**
| Control | Effect |
|---|---|
| **Project plan** (`.mpp,.xml`) | Required. |
| **RAID log** (`.xlsx,.xlsm,.csv`, optional) | Risks, issues, decisions and overdue actions. |
| **Azure DevOps backlog export (optional)** | Passed to the status facts ([31](31-progress-from-backlog.md)). |
| **Who is it for?** | **For executives** (default) or **For the team**. |

**Tool** `build_video_briefing { plan, raid?, backlog?, kind?: "status" | "decisions" | "onboarding", audience?: "executive" | "team", since?, adrs?, pack?, role?, voice?, language?: "en" | "fr", narrative?: { <slide id>: "one sentence" }, statusDate? }`.
`plan` is required except for `kind: "onboarding"`, which takes `pack` (the saved `Onboarding/<Role> - pack.json`,
confined to the chat's folders) or `role` (that role's saved pack). It never builds the ten-minute version itself: with no
saved one the tool says to make it first.
The prompt asks the agent to call `get_status_facts` first, write at most one sentence of tone per slide **without
numbers, dates or IDs**, then call the tool.

**Player**: **Play** and **Pause**, **Previous** and **Next** slide, the arrow keys and Space, and **Sources**.

**Settings > Video briefings**
| Control | Effect |
|---|---|
| **Voice** | **Automatic** (the default) or one of the voices installed in Windows, shown with its language. A saved voice that is no longer installed stays chosen, as "<name> (not found on this computer)". With no voices at all the help says briefings are saved without narration. |
| **How words are said** | Rows of *Written* → *Said as*, with **Add a word** and **Remove** on each row. The help names the words Lumen already knows (RAID, UAT, …), which a row with the same written word changes. |
| **Save** | Saves both with the other settings. A row with a written word and nothing to say (or the reverse, or a word listed twice) stops the save with a plain message and puts the cursor in that row; fully empty rows are ignored. |

**File card**: **Play here**; **Make a video (MP4)**, or a disabled "Needs PowerPoint for a video" when PowerPoint is
not installed. While the video is made the card shows a progress bar.

## Behaviour (as implemented)
**Who writes the words.** Code writes every factual line from the status model (`tools/status.js`) with templates, in
English or French. The agent's `narrative` is optional tone. Each slide's *facts* are the numbers, dates, percentages
and IDs written in its on-screen bullets (AI-written bullets, such as the agent's decisions needed, never count).
`checkSpoken` finds every number, date and ID in a narrative line and rejects the line when any is not one of the
slide's facts ("1,200" is "1200"; "14 Dec" is "Dec 14" is "14 December"; "R-02" is "R 2"). Number words count as their
number, in English and French ("twelve", "twenty-five", "two hundred", "a dozen", "twice"; "douze", "quatre-vingt-dix",
"cent", "mille", "douzaine"; "half" and "moitié" are 50%), so "about twelve days late" is checked like "about 12 days
late". "One", "un" and "une" on their own are not numbers ("one concern"), and "the ten-minute version" is a document's
name. A month named on its own ("Slipping into January", "en janvier") or a quarter ("Q4", "the third quarter",
"troisième trimestre") passes only when a date on the slide falls in it; a quarter is never matched to a plain number
such as the "4" of "And 4 more". Email addresses (plain or spelled out, "dana [at] contoso [dot] com") are taken out of
every narrative line, for every kind, before it is checked. A rejected line is never spoken or shown: the template line
is used and the line comes back in `narrativeRejected` with the figures that were not facts, for the agent to report. A
line that would not fit the length limit is rejected the same way, with a reason. An accepted line is spoken and
captioned like the rest; it is marked as AI-written in the speaker notes ("Tone line written by AI: …") and listed in
`briefing.json` under `aiToneLines` (`[{ slide, text }]`), and its slide has `tone` (`{ text, say }`).

**The slides** (at most 7; empty ones are left out and listed in `dropped` with the reason, for example "No open
decisions."; the title and close slides are always kept, and the overall status slide for executives).
- *Executives*: title (project, status date, overall rating) · overall status (the rating and up to 3 reasons) ·
  milestones (next 5 not complete: forecast and working days late or early) · what changed (up to 5 changes since the
  last saved plan) · top risks and issues (3, by score, with owner) · decisions (up to 3 of the decisions needed, else
  the open RAID decisions) · close.
- *Team*: title · late and behind (top 5 tasks with resources) · overdue RAID items (top 5, owner and due date) ·
  milestones coming up (forecast from the status date to 14 days after it; one whose forecast is already past is left
  out) · what changed · close.
- *The close slide* of a status briefing names the status report ("Full report: Status reports/<status date>/<Project>
  - Status report.md") and says "The full report has every figure and its source." only when **Weekly executive
  status** has saved that report for the same status date. Otherwise it shows "Full figures: the report from the Weekly
  executive status prompt" and says the full figures are in that prompt's report.
- *Decisions* (`kind: "decisions"`): the title slide, up to 3 slides of up to 3 decisions each, and the close slide.
  Decisions are decided RAID decisions and Accepted ADRs from the `adrs` folder, dated on or after `since`, newest first.
- *Onboarding* (`kind: "onboarding"`, plan 31): title (project, role, the date it was made) · why the program exists
  (the PID's headings) · key dates (milestones and forecast finish) · how we work · decisions already made · who's who
  (one line a person: the name and the first thing the files have them owning, never contact details) · the reading
  path (the steps found are read out; missing ones are marked on screen) · close ("Full version: <pack .md>"). Every
  bullet is a fact of the saved pack with its file and cell, task or line. A section the pack couldn't fill is left out
  and listed in `dropped` with the reason. A section's "In short" summary (*Summary written by Lumen*) is spoken before
  the template line only when `checkSpoken` passes on it, else it is in `rejected`. Limits: 8 slides, 90 spoken words a
  slide, 600 in all, about four minutes. A saved pack is stripped of contact details again when it is read.
- Lists are cut from the end, and the cut is said aloud ("And 4 more in the report"). Limits: 55 spoken words a slide,
  330 in all, about two minutes.
- French uses French templates and month names; the close slide says *Ébauche générée automatiquement*. The RAG reasons
  that Lumen writes are said in French; any other reason is kept as written.

**How it is said.** Each line has the written text (on screen and in captions) and the spoken text. The spoken text
reads dates in full ("14 December"), IDs letter by letter ("BR-12" is "B R 12"), and applies a pronunciation list:
RAID, UAT ("U A T"), SIT, PRD ("production"), RAG, ADR, ADO ("Azure DevOps") and Q1 to Q4. The person's own list from
**Settings > Video briefings** (`settings.briefing.say`, `{ written: spoken }`) is added to it, and changes a built-in
word written the same way; a missing `settings.briefing` (older settings) is `{ voice: null, say: {} }`, shown as
**Automatic** with no words. The server saves `briefing` cleaned: `voice` a string or null (empty is null, Automatic),
each written and spoken word on one line (up to 60 and 120 characters), entries with no written word dropped, at most
200 words; anything else is refused with a plain message and nothing is saved.

**The Lumen narrator.** The voice of the Lumen overview films (Kokoro 82M, voice `af_heart`, speed 1, American English,
as `film/make_video.py` uses it), run inside Lumen by `kokoro-js`. Its voice file comes with Lumen; the model (about
326 MB) is not: **Settings > Video briefings** offers "Want briefings in the same voice as the Lumen videos? Get the
Lumen narrator once (a 310 MB download). After that it works without the internet." with **🎙️ Get the Lumen narrator**.
The download comes from a pinned revision of `onnx-community/Kokoro-82M-v1.0-ONNX` on Hugging Face into
`<data>/voices/kokoro-82m/`, goes to a `.download` folder first, and takes its place only when every file has the
expected size and SHA-256. A file that receives nothing for 60 seconds is stopped. When Node's download can't get a
file (no direct connection, a proxy, a stall), on Windows that file is tried once more with Windows' own downloader
through the system proxy and the person's sign-in (the address and file go to it as data); what it brings is checked
the same way. While it runs Settings shows "Downloading the Lumen narrator… N%. You can close Settings; it
carries on.", and a failure shows "Lumen couldn't download the narrator voice. Check the internet connection and try
again." with **Try again**. Once it is here Settings says "🎙️ The Lumen narrator is ready: the same voice as the Lumen
videos.", lists **Lumen narrator · the voice of the Lumen videos** as a voice, and nothing is fetched again: the model
is only ever loaded from that folder. A saved `Lumen narrator` that is not downloaded shows as "Lumen narrator (not
downloaded yet)". It reads each slide sentence by sentence into 16-bit mono WAV at 24 kHz (the films' rate); a sentence
longer than 240 characters is read in pieces split at , ; : (then at spaces), because the voice cuts what it reads at
510 sounds. A four-digit number gets a thousands comma before it is read ("1250 hours" is read as one thousand two
hundred fifty, not "twelve fifty"), except a likely year (1900 to 2099, not money). An empty line is half a second of
silence. While a download runs, Settings updates the progress line only, so an open Voice list stays open.

**Narration.** With no `voice` given and no Settings voice (**Automatic**), English briefings use the Lumen narrator once
it is downloaded; `voice` (or the Settings voice) `Lumen narrator` asks for it by name. When the narrator can't run (not
downloaded, or it fails), Windows speech reads the briefing instead, with its Automatic voice, and the reason is logged.
`briefing.json` records the voice that read it in `voice`. Otherwise: one Windows speech run for all slides, at 48 kHz
mono, with the text sent in as data (so quotes, apostrophes and dollar signs survive). The voice is the `voice` given,
else the one saved in `settings.briefing.voice`, else "Microsoft Mark", else the first English voice. French never uses
the narrator (it is English only), even when `voice` or Settings names it, and uses a French voice: the given one, the saved one if it is French, else the first
French voice installed. The Windows speech run is stopped after 120 seconds.

**No narration.** When a French briefing is asked for and no French voice is installed (and no `voice` was given), no
voice is used at all, because an English voice would read French badly: the briefing is saved without narration with the
warning "No French voice is installed in Windows, so this briefing has no narration. Add a French voice in Windows
Settings > Time & language > Speech." When no voice at all is found (Windows speech is blocked or missing), a French
briefing gets the "Windows speech isn't available" warning below instead. When Windows speech can't run, or the named
voice isn't installed, the briefing is still saved:
`briefing.json` records `"narration": false` and a `warning` ("Windows speech isn't available on this computer, so the
briefing was saved as a deck without narration." or the same for a named voice), every slide gets 6 seconds, and the
deck has no audio. The tool returns the `warning` for the agent to pass on. The player shows the saved warning followed
by "The slides move on by themselves." (an older `briefing.json` with no warning: "This briefing has no narration. The
slides move on by themselves.") and moves on the slide timings.

**The deck.** Lumen's own PowerPoint writer, with the program's deck template when the folder has one. Each slide with
narration has the audio set to start automatically with the slide, hidden during the show, and the deck moves on 0.8
seconds after the narration ends, so it plays as a self-running slide show. The audio and timing markup is copied from a
deck PowerPoint saved itself. The spoken words are in the speaker notes, with an AI-written tone line on its own line
after the label "Tone line written by AI:" (the label is never spoken, captioned or on the slide).

**What is saved**, in `Briefings/<status date> - <Executive|Team|Decisions>/` of the project folder (the ten-minute
version: `Briefings/<date made> - Onboarding <Role>/`, the role's name without `/` and the like, as in "Onboarding
Delivery lead PM"):
`briefing.json` (the slides, facts, sources, `dropped`, `rejected`, `aiToneLines`, `narration`), `audio/01.wav…`,
`<Project> - <Audience> briefing.pptx`, and `.vtt` and `.srt` captions (one cue per sentence of the written text, timed
by the slide's length shared by word count, with the 0.8 second gaps; in the `.vtt`, `&`, `<` and `>` are escaped and
`-->` becomes `→`). When the `Briefings` folder (or a folder or file in it) is a link leading outside the notebook,
nothing is written and the tool says "The Briefings folder here links to a place outside this notebook, so the briefing
wasn't saved." Existing files are snapshotted first, so
**See changes** and undo work ([13](13-see-file-changes.md), [85](85-undo-file-changes.md)). The tool returns
`{ saved, folder, seconds, slides, narrativeRejected, dropped, video, warning? }`; `video` is "available" or "needs
PowerPoint".

**The player.** The slides are drawn as HTML in a 16:9 frame in the deck's colours, with the current caption line below.
Each slide's narration plays in turn, then the next slide after the same 0.8 second pause. Narration that can't be
played leaves the slide on its timing. **Sources** lists the source files and each bullet's cell or task reference. It
plays at once: nothing is made first.

**The MP4.** Started by **Make a video (MP4)** on the file card, never by the AI. The server makes it in the background,
one video at a time across all decks (two would share one PowerPoint): another deck's video waits its turn and its card
shows it as being made. The card shows a progress bar and checks every 3 seconds. It works on a temporary copy of the
deck, opened read-only and without a window; it closes only that copy; it quits PowerPoint only when PowerPoint had no
presentation open and was not on screen when it started, and nobody has opened a presentation since, so a PowerPoint the
person has open, and their own decks, are left alone. PowerPoint writes the video under a temporary name beside the deck
(`<deck name>.lumen-partial-<random>.mp4`), which becomes `<deck name>.mp4` (1080 p, 30 frames a second) only when
PowerPoint reports it done; a failed or stopped run deletes it, so an unfinished video never counts as done. The card
then shows the MP4 as a file card. The script gives up by itself after 19 minutes, and the server stops it at 20; the
card then says "PowerPoint couldn't make the video. Try again, or open the briefing deck and use File > Export."
PowerPoint's own error text is only logged. A finished MP4 beside the deck counts as done after a restart, unless the
deck is newer than it; and a video whose deck was made again while (or after) PowerPoint worked on it is not offered as
current. In both cases the card says "The video is from an earlier version of this briefing. Make a new one." and offers
**Make a video (MP4)** again.

## Outputs
- The deck, narration, captions and `briefing.json` above; the player page; `<deck name>.mp4` when a video is made.
- API (same-origin, on 127.0.0.1): `GET /api/briefings?workspace=&file=<briefing.json>`;
  `GET /api/briefings/audio?workspace=&file=<…/Briefings/…/audio/NN.wav>` (only narration under a `Briefings` folder);
  `POST /api/briefings/video` (`{ workspace, file: <deck> }`, answers `{ state: "running" }`, or 409 when PowerPoint is
  missing); `GET /api/briefings/video?workspace=&file=<deck>` (`state` none, running, done or failed, with `percent`,
  `mp4` or `error`, and whether PowerPoint is installed). Every path is confined to the project folder.
  `GET /api/briefings/voices` (for Settings: `{ voices: [{ name, culture, gender }], narrator, builtIn: { written: spoken } }`;
  `voices` is `[]` when Windows speech isn't available). `GET /api/briefings/narrator` gives `narrator`:
  `{ name: "Lumen narrator", size, state: "none" | "downloading" | "ready" | "failed", percent?, error? }`;
  `POST /api/briefings/narrator` starts the one download (nothing new while one runs or once it is here) and answers the
  same. The voice and list are saved through `PUT /api/settings`
  (`{ briefing: { voice, say } }`).

## Acceptance criteria
- In the executive briefing, every number, date and ID spoken is written on its slide, and a milestone's slip is said in
  working days, as the status facts give it.
- A narrative line "about 12 days late" (or "about twelve days late", "Slipping into January", "Half the milestones
  have slipped") when the slide does not show those figures is rejected, listed in `narrativeRejected`, and the
  template line is spoken; a tone line with no numbers ("Delivery is holding, with one concern.") is spoken.
- A plan with no milestones, risks or decisions saves a briefing with those slides left out, listed in `dropped`, and the
  title, overall status and close slides kept.
- With no speech voice, the deck, captions and `briefing.json` are still saved, `narration` is `false`, the warning is
  returned, and the player shows the note and plays on the timings.
- A risk titled `Owner's "go/no-go" $5k` is shown and spoken as written, with no error.
- With PowerPoint open on the person's own decks, **Make a video (MP4)** leaves them open and unchanged.
- Without PowerPoint the card shows "Needs PowerPoint for a video", disabled, and `POST /api/briefings/video` is refused.
- With the Lumen narrator downloaded and the voice on **Automatic**, an English briefing is read by the narrator and
  `briefing.json` says `"voice": "Lumen narrator"`; a French one still uses a French Windows voice.
- A narrator download whose file doesn't match its SHA-256 leaves nothing installed, and Settings offers **Try again**.
- A second **Make a video (MP4)** while one is running starts nothing new; a video for another deck waits for the first
  to finish.

## Limits
- **The Lumen narrator is a one-time 326 MB download**, from Hugging Face, and English only. It runs on the computer's
  processor: a two-minute briefing takes about 40 seconds to narrate. Without it the narration uses the voices installed
  in Windows, which are clear but less natural; other platforms get a deck without narration unless the narrator is
  downloaded. Lumen has no button to remove it: delete `<data>/voices/kokoro-82m` to free the space.
- **The MP4 needs PowerPoint** installed on this computer. Without it the narrated deck is the deliverable (it plays as a
  slide show) and so is the player.
- **French needs a French voice installed** in Windows. With none, the briefing is saved without narration and the
  warning says so.
- The onboarding briefing narrates the saved ten-minute version as it is; make it again first for newer facts. The pack
  is in English, so a French onboarding briefing wraps the English facts in French templates: the French voice reads the
  English fact text (headings, milestone and decision names, people's areas), the dates are given in French, and the
  reasons for dropped slides stay in English.
- Email addresses are taken out of every narrative line, and for the onboarding briefing phone numbers too (and every
  "In short" summary), before it is checked, so what is left can read awkwardly ("Ask Marcus first").
- Number words, months and quarters are recognised in English and French only; a number word in another language, or
  a relative time ("next quarter", "a fortnight"), is not checked.
- Making the video takes minutes, and a PowerPoint that is busy or shows a dialog can make it fail; try again.
- The pronunciation list matches whole words with the same capitals, so "Contoso" and "CONTOSO" are two rows. It changes
  only what the voice says: the slides and captions keep the written word. A briefing already made keeps its narration;
  make it again to hear a new voice or pronunciation.
- Narration is made when the briefing is made. Editing the deck by hand does not change the audio, and the `.vtt` and
  `.srt` files and the player follow `briefing.json`, not the edited deck.
- Facts are only as good as the plan and RAID log. Without an earlier saved version of the plan, the "what changed"
  slide is left out.
- The briefing is a draft for the person to watch before sending; French text is generated, not reviewed by a translator.

## Source
- Script, facts check, templates: [tools/briefing/script.js](../tools/briefing/script.js); spoken forms:
  [say.js](../tools/briefing/say.js)
- Narration: [tools/briefing/voice.js](../tools/briefing/voice.js), the Lumen narrator
  [tools/briefing/narrator.js](../tools/briefing/narrator.js) (npm `kokoro-js`), [wav.js](../tools/briefing/wav.js)
- Deck, folder and tool body: [tools/briefing/deck.js](../tools/briefing/deck.js); captions:
  [captions.js](../tools/briefing/captions.js); video: [video.js](../tools/briefing/video.js)
- Tool `build_video_briefing` in [tools/office-mcp.js](../tools/office-mcp.js); label in
  [lib/tool-labels.js](../lib/tool-labels.js); skill [skills/ms-project/SKILL.md](../skills/ms-project/SKILL.md);
  recipe `video-briefing` in [defaults/recipes.json](../defaults/recipes.json); the onboarding kind: skill
  [skills/onboarding/SKILL.md](../skills/onboarding/SKILL.md), **Make a video** in
  [public/js/onboarding-path.js](../public/js/onboarding-path.js), pack from [tools/onboarding.js](../tools/onboarding.js)
- API: [lib/server/routes/briefings.js](../lib/server/routes/briefings.js); the `briefing` setting is checked in
  [lib/server/routes/core.js](../lib/server/routes/core.js) (`cleanBriefing`)
- Settings section: [public/js/briefing-settings.js](../public/js/briefing-settings.js), in
  [public/js/settings.js](../public/js/settings.js)
- Player and file card: [public/js/briefing.js](../public/js/briefing.js), hooks in [public/js/chat.js](../public/js/chat.js),
  [chat-clicks.js](../public/js/chat-clicks.js) and [router.js](../public/js/router.js)
- Tests: [test/briefing-script.test.js](../test/briefing-script.test.js), [briefing-deck.test.js](../test/briefing-deck.test.js),
  [briefing-voice.test.js](../test/briefing-voice.test.js), [briefing-narrator.test.js](../test/briefing-narrator.test.js), [briefing-video.test.js](../test/briefing-video.test.js),
  [briefing-routes.test.js](../test/briefing-routes.test.js), [briefing-settings.test.js](../test/briefing-settings.test.js),
  [e2e/briefing.spec.js](../e2e/briefing.spec.js), [e2e/briefing-settings.spec.js](../e2e/briefing-settings.spec.js),
  [e2e/onboarding.spec.js](../e2e/onboarding.spec.js)
- Plan: [docs/plans/30-video-briefings.md](../docs/plans/30-video-briefings.md)
