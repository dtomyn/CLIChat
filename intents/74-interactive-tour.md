# 74 — Try Lumen in a browser tour, with nothing to install

## Intent
As someone evaluating Lumen (a business analyst, project manager or delivery lead, or the person deciding whether to
install it), I want to click through the real Lumen screens in my browser, following short guided chapters, so that I
can see what it does and how it feels before I install anything.

## Where
The public site `https://dtomyn.github.io/CLIChat/`, linked from the README ("Try it in your browser"). It opens on a
landing page with ten chapters. Each chapter opens the real Lumen screens at `app/?chapter=NN`.

## Inputs & controls
- **Landing page:** a card per chapter (title, one-line description, minutes), a mark on chapters already
  finished (kept in the browser's local storage), **Reset progress**, **Watch the film** and **Install Lumen**.
- **Tour bar** at the top of a chapter: "Lumen tour · N of 10: title" (the count is the number of chapters in
  `tour/chapters/index.json`), "Step i/n" and **Exit** (back to the landing page).
- **Guide bubble:** the step's text and why it matters, with **Back**, **Skip**, **Exit** and **Next**. A ring marks
  the thing to click. The bubble sits beside the target, never over it. A target that is off screen, or cut off
  by a scrolling box it would fit in (such as the bottom of Settings), is scrolled into view first. Under 900 px
  wide, the bar says the tour works best on a computer and links to the film.
- The screens are the real app: click, type, press keys, open the menus, roam to any page in the left rail, Settings
  or the notebook. A **Back to the tour** button in the bubble returns to the step.

## Behaviour (as implemented)
- The ten chapters, and the features each shows:
  1. Find your way around: the welcome, home, Agents grouped by the kind of work ([76](76-agent-catalogue.md)),
     Tasks, the notebook, **Find** with a typed word and its grouped results, picking an agent there
     ([75](75-find-anything.md)), and Settings: the engine cards' plain-language status
     ([95](95-plain-language-settings.md)) and **Show the welcome again** ([93](93-rerun-welcome.md)), pointed at.
  2. Chat and watch the answer stream: then **Web: on** in the access menu turns the web off for the chat (**No web**,
     [87](87-no-web-switch.md)), and **Search chats** finds the chat by a word in its reply (**In messages**, opening
     at that reply, [84](84-search-inside-chats.md)).
  3. Ask about a project plan.
  4. Update the plan and build an Excel tracker: then, on the tracker's reply, **Undo these changes**, its dialog,
     and **Redo** ([85](85-undo-file-changes.md)). It comes last because an undo or redo adds a note to the next
     message, which would no longer match its recorded answer.
  5. Guided tasks and the Prompt Lab.
  6. Agents: customize, the ⋯ menu (its **Restore original** named, [81](81-update-built-ins.md)), export to
     Microsoft 365 Copilot, and **Pin to sidebar** for the Budget Controller.
  7. Azure DevOps with approval.
  8. Guided lifecycle runs: then **Lifecycle › Create workflow**, a typed description and **Draft it**, the drafted
     stages, **Cancel** ([77](77-simple-workflow-builder.md)).
  9. Insights and scheduling: then **Edit** on the saved schedule, a new time and **Save**
     ([92](92-edit-schedules.md)), and **Tell me when a reply is ready** in Settings, pointed at
     ([83](83-background-replies-and-notify.md)).
  10. Safety nets and your team library: delete a chat from its ⋯ menu, **Deleted chats**, **Restore**
     ([78](78-chat-trash.md)); in Settings the **Team library** ([80](80-shared-team-library.md)), and under
     **Advanced** **Back up and restore** ([79](79-backup-and-restore.md)) and **Restore defaults**
     ([81](81-update-built-ins.md)), pointed at.

  Not in the tour, because nothing shows in a browser demo: long-chat memory (82), local fonts (86), the faster start
  (91), attach errors (94, uploads aren't in the demo) and the chat path tests (96); also the start-up "built-ins
  updated" note (81), which needs an older install, and **Back up now** itself (a download of the build's data).
  Each chapter is a list of steps in `tour/chapters/NN-*.json` (target, action, text, why, and what shows the step
  is done). Menu items a step picks are named by a stable `data-id` (`openMenu` items' `id` in
  `public/js/menu.js`: `access-edit`, `web`, `export-m365`, `pin`, `delete`), never by their position.
- There is no server. `tour/shim.js` wraps `window.fetch` before the app starts and answers every `/api/` request
  from `site/data/chapter-NN.json`: responses recorded from a throw-away Lumen, each tagged with the step it
  happened at. Chat replies are played back at the pace of a real reply, and the app's own **Stop** works.
- Roaming, and the app's own refreshes, show the app as it is at the current step: before the step's action (a click
  on Apply, Send or Save) as it was before it, and after it as it is after it. A run, chat or schedule the step
  creates never shows on another page before the evaluator has created it.
- A chapter starts in a set state (engine GitHub Copilot, light theme, a fixed name, **Can edit files** for chapters
  4 and 8, **Read my files** otherwise; the welcome steps are shown only in chapter 1; chapters 9 and 10 start with
  the chats of chapters 2, 3 and 5 already there). A reload, or leaving and
  coming back with Back, restarts the chapter at step 1.
- Anything the recording doesn't hold gets a plain note instead of an error: "Not available in this demo. Install
  Lumen to try it.", "The demo only answers the suggested questions." (with **Use the suggested question**), or
  "The demo only answers the suggested values." (with **Use the suggested values**). Doing a later step's action early
  gives a note too, never the reply of another step. A second Send while a reply streams is a note.
- Opening a result file in its folder downloads the file instead ("In Lumen this opens on your computer. In the demo,
  the file downloads instead."), when the chapter produced that file; otherwise the not-in-demo note. Uploads
  are not available.
- Insights shows sample 👍/👎 ratings, and the bubble says so.
- If local storage is unavailable, the tour still runs; only the finished marks aren't kept.
- **Building** (`npm run tour:build`, Windows only, about 10 minutes): `scripts/build-tour.js` starts a throw-away Lumen
  per chapter with recorded answers (`LUMEN_REPLAY`, from `film/`: the how-to, workflow tour and "What's new"
  recordings, in that order, so a prompt recorded in more than one keeps its first answer), walks the steps in
  Microsoft Edge and visits every page (and the chapter's own chat or run, which **Back to the tour** reopens) before
  the first step and after each step (after a typed value it first waits 400 ms, so a search the app sends 250 ms
  after the last key is captured as that step's), then writes `site/` (the app's own `public/` files, the tour layer,
  the captured data and the files the chapters produce). Names and folders are replaced with a sample person (Alex),
  notebook folder and install folder (for the build's own copy of Lumen), and the build stops if the machine's user
  name, temp folders or that copy's folder appear anywhere in `site/`, including inside Office files.
  A prompt with no recording stops the build and names the chapter, step and the start of the prompt.
- **Checking** (`npm run test:tour`): serves `site/` on 127.0.0.1:4392 and, for every chapter, follows the guide step
  by step, roams every page, reloads, and tries actions out of order. It fails on any page error or unexpected note.
- **Publishing:** `.github/workflows/pages.yml` runs on a Windows runner for pushes to `main`, pull requests and manual
  runs. It builds and walks the tour, then uploads `site/` as the Pages artifact (pull requests too, so the upload is
  tried before a merge). Only `main` (a push, or a manual run on `main`) then deploys it to GitHub Pages; a pull
  request, or a manual run on another branch, never deploys. If the build or walk fails, nothing deploys and the
  earlier site stays live. A failed run keeps its screenshots and results as a download.

## Outputs
A static site. No chat is sent to an AI and no data leaves the visitor's browser. Nothing in the tour changes Lumen
itself.

## Acceptance criteria
- Every chapter can be walked from step 1 to its end card by following the bubble.
- Each step's bubble points at the element the step acts on.
- Roaming into any rail page, Settings or the notebook renders a screen or a note, with no page errors.
- Before a step's action, roaming shows the state before it (chapter 8: no CR-0142 run on Lifecycle before Apply;
  chapter 9: no schedule before Save; chapter 10: nothing in Deleted chats before Delete, and nothing after Restore);
  after it, the new state.
- An action out of order or repeated gives a note, never another step's reply.
- Reload or Back restarts the chapter at step 1.
- No capture contains the build machine's user name, temp path or the folder of its copy of Lumen.
- A recorded prompt that changed makes the build fail with the chapter and step.
- A pull request run shows `build` (with the site uploaded) and skips `deploy`; only `main` deploys.
- Tests: `test/tour-replayer.test.js`, `test/tour-pace.test.js`, `test/tour-chapters.test.js`,
  `test/tour-sanitize.test.js`, `test/tour-recording.test.js` and `e2e/tour.spec.js` (`npm run test:tour`).

## Limits
- The demo answers only the recorded questions and values. A changed prompt or demo file can need a re-recording
  (see `film/make_howto.py`) before the build passes.
- The build works only on Windows, because the recordings hold Windows paths.
- The owner turns Pages on once: Settings → Pages → Source: **GitHub Actions**.
- Best on a computer; phones show a notice and the film link.
- Feedback ratings and usage numbers in Insights are samples.

## Source
- [scripts/build-tour.js](../scripts/build-tour.js): capture and site build; [scripts/tour/](../scripts/tour/): `sanitize.js`, `recording.js`, `walker.js`, `serve.js`
- [tour/shim.js](../tour/shim.js): the in-browser stand-in for the server; [tour/guide.js](../tour/guide.js): bubble, bar, notes; [tour/lib/](../tour/lib/): `replayer.js`, `pace.js`, `chapters.js`, `progress.js`
- [tour/chapters/](../tour/chapters/): the ten chapters and `index.json`; [tour/landing/](../tour/landing/): the landing page
- [e2e/tour.spec.js](../e2e/tour.spec.js), [playwright.tour.config.js](../playwright.tour.config.js)
- [.github/workflows/pages.yml](../.github/workflows/pages.yml): build, walk, deploy
- [docs/superpowers/specs/2026-12-12-github-pages-tour-design.md](../docs/superpowers/specs/2026-12-12-github-pages-tour-design.md)
