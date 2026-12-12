# 74 — Try Lumen in a browser tour, with nothing to install

## Intent
As someone evaluating Lumen (a business analyst, project manager or delivery lead, or the person deciding whether to
install it), I want to click through the real Lumen screens in my browser, following short guided chapters, so that I
can see what it does and how it feels before I install anything.

## Where
The public site `https://dtomyn.github.io/CLIChat/`, linked from the README ("Try it in your browser"). It opens on a
landing page with nine chapters. Each chapter opens the real Lumen screens at `app/index.html?chapter=NN`.

## Inputs & controls
- **Landing page:** a card per chapter (title, one-line description, minutes), a mark on chapters already
  finished (kept in the browser's local storage), **Reset progress**, **Watch the film** and **Install Lumen**.
- **Tour bar** at the top of a chapter: "Lumen tour · N of 9: title", "Step i/n" and **Exit** (back to the landing page).
- **Guide bubble:** the step's text and why it matters, with **Back**, **Skip**, **Exit** and **Next**. A ring marks
  the thing to click. The bubble sits beside the target, never over it. Under 900 px wide, the bar says the tour works
  best on a computer and links to the film.
- The screens are the real app: click, type, press keys, open the menus, roam to any page in the left rail, Settings
  or the notebook. A **Back to the tour** button in the bubble returns to the step.

## Behaviour (as implemented)
- The nine chapters: find your way around, chat and watch the answer stream, ask about a project plan, update the
  plan and build an Excel tracker, guided tasks and the Prompt Lab, agents, Azure DevOps with approval, guided
  lifecycle runs, insights and scheduling. Each is a list of steps in `tour/chapters/NN-*.json` (target, action,
  text, why, and what shows the step is done).
- There is no server. `tour/shim.js` wraps `window.fetch` before the app starts and answers every `/api/` request
  from `site/data/chapter-NN.json`: responses recorded from a throw-away Lumen, each tagged with the step it
  happened at. Chat replies are played back at the pace of a real reply, and the app's own **Stop** works.
- A chapter starts in a set state (engine GitHub Copilot, light theme, a fixed name, **Can edit files** for chapters
  4 and 8, **Read my files** otherwise; the welcome steps are shown only in chapter 1). A reload, or leaving and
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
- **Building** (`npm run tour:build`, Windows only, about 6 minutes): `scripts/build-tour.js` starts a throw-away Lumen
  per chapter with recorded answers (`LUMEN_REPLAY`, from `film/`), walks the steps in Microsoft Edge and visits every
  page after each step, then writes `site/` (the app's own `public/` files, the tour layer, the captured data and the
  files the chapters produce). Names and folders are replaced with a sample person (Alex) and notebook folder, and the
  build stops if the machine's user name or temp folders appear anywhere in `site/`, including inside Office files.
  A prompt with no recording stops the build and names the chapter, step and the start of the prompt.
- **Checking** (`npm run test:tour`): serves `site/` on 127.0.0.1:4392 and, for every chapter, follows the guide step
  by step, roams every page, reloads, and tries actions out of order. It fails on any page error or unexpected note.
- **Publishing:** `.github/workflows/pages.yml` runs on a Windows runner for pushes to `main`, pull requests and manual
  runs. It builds and walks the tour; pushes and manual runs then deploy `site/` to GitHub Pages. A pull request builds
  and walks only. If the build or walk fails, nothing deploys and the earlier site stays live. A failed run keeps its
  screenshots and results as a download.

## Outputs
A static site. No chat is sent to an AI and no data leaves the visitor's browser. Nothing in the tour changes Lumen
itself.

## Acceptance criteria
- Every chapter can be walked from step 1 to its end card by following the bubble.
- Each step's bubble points at the element the step acts on.
- Roaming into any rail page, Settings or the notebook renders a screen or a note, with no page errors.
- An action out of order or repeated gives a note, never another step's reply.
- Reload or Back restarts the chapter at step 1.
- No capture contains the build machine's user name or temp path.
- A recorded prompt that changed makes the build fail with the chapter and step.
- A pull request run shows `build` and skips `deploy`.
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
- [tour/chapters/](../tour/chapters/): the nine chapters and `index.json`; [tour/landing/](../tour/landing/): the landing page
- [e2e/tour.spec.js](../e2e/tour.spec.js), [playwright.tour.config.js](../playwright.tour.config.js)
- [.github/workflows/pages.yml](../.github/workflows/pages.yml): build, walk, deploy
- [docs/superpowers/specs/2026-12-12-github-pages-tour-design.md](../docs/superpowers/specs/2026-12-12-github-pages-tour-design.md)
