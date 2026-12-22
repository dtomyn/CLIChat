# 91 — Show the page before the engine check finishes

## Intent
As someone opening Lumen, I want to see my chats and the home screen straight away, so that I am not looking at a
blank page while Lumen checks which AI tools are installed.

## Where
Page load. Nothing to click.

## Inputs & controls
None.

## Behaviour (as implemented)
- **First paint needs three requests**: `GET /api/status?fast=1`, `GET /api/assistants` and `GET /api/conversations`
  (`boot` in `public/js/main.js`). The page then draws the sidebar, the rail and the current page.
- **Quick status** (`fast=1`, `lib/server/routes/core.js`): answers at once with the settings, the user name and the
  engine list the server already has (`registry.cached()`), however old, or `providers: null` if it has none yet. It
  also starts a check behind (`registry.status()`) if none is running or the list is older than a minute. Without
  `fast`, `GET /api/status` is unchanged (same fields, waits for the check when there is no list yet, and `refresh=1`
  always waits for a new one).
- **The server checks early**: `server.js` calls `registry.status()` once after listening, so the list is usually ready
  when a browser opens.
- **One check at a time** (`providers/index.js`): callers who ask while a check runs share it. A list older than 60
  seconds is returned at once and refreshed behind ("refresh after", no longer "wait after").
- **The rest loads behind the first paint** (`loadLists`): guided tasks, prompts, skills, workflows, runs and schedules
  each fill in when their own request answers, and the open page is drawn again (`refreshView`) unless a reply is
  streaming or a message is being typed. An empty message box that had the focus gets it back in the same step, so a
  key pressed just as the page is drawn again lands in the new box instead of being lost. Focus outside the page (a
  sidebar or rail button) stays where it is: only opening a page moves it to that page's
  box, and the home page leaves it alone if you moved it to something else meanwhile. The full status (`loadEngines`) updates the engine line, then fires a
  `lumen:engines` event that the open Settings and welcome dialogs listen for.
- **A page drawn again keeps working**: its buttons answer while it waits for the server (the Lifecycle page asks for its
  workflows again first), and the Prompts page keeps the chosen section.
- **While engines are unknown** (`S.providers === null`, `enginesKnown()` false) the sidebar's engine line says
  "Checking…", the engine cards in Settings and the welcome say "Checking…", the message box works, and no "no AI
  engine" warning is shown. Sending still works: a chat turn looks the engine up by its id and does not wait. If the
  full check cannot be asked at all, the list becomes empty and the line shows "No engine · Not set up" rather than
  "Checking…" for ever.
- **A list that fails** no longer stops the page. A small notice at the bottom right names what could not be loaded
  ("Couldn't load your schedules.") with **Try again**, which asks again for just those lists.

## Outputs
None stored. `GET /api/status` gains the `fast` option.

## Acceptance criteria
- With the engine check held back, the home screen and chat list are visible in under a second, the engine line reads
  "Checking…", and it updates to the engine's name without a reload when the check ends (`e2e/fast-start.spec.js`).
- A second load shows the engine's name at once.
- No "no engine" warning or welcome error shows while the list is unknown; a message can be sent in that time.
- If any of the six later lists fails, the page still loads and shows the notice (`e2e/fast-start.spec.js`).
- A click on **Customize** while the Lifecycle page is being drawn again opens the workflow (`e2e/fast-start.spec.js`).
- `cached()`, the shared check and the refresh-behind rule are unit tested (`test/engine-check.test.js`).

## Limits
- Only the engine check is taken off the first paint. Agents and chats are still waited for, so a slow disk still
  delays it.
- The failed-list notice is one shared notice, not a message in each list's own place.
- The first message sent before the check ends is accepted even if the saved engine turns out not to be installed; the
  chat then ends with the engine's usual "could not be started" error.
- `LUMEN_E2E_DETECT_DELAY_MS` (read only by `e2e/start-server.js`) makes the test engine's check slow, for trying this
  by hand with the `lumen-scratch` preview.

## Source
`providers/index.js` (`status`, `cached`, `check`); `lib/server/routes/core.js` (`GET /api/status`); `server.js`
(early check); `public/js/main.js` (`boot`, `loadLists`, `loadEngines`, `refreshView`, `renderUser`);
`public/js/router.js` (`route({ redraw })`, `pageMayFocus`); `public/js/state.js` (`enginesKnown`, `provider`); `public/js/composer.js`, `public/js/settings.js`,
`public/js/onboarding.js`, `public/js/connections.js` (reading `S.providers` while it may be unknown);
`e2e/start-server.js`; `test/engine-check.test.js`; `e2e/fast-start.spec.js`.
