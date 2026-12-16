# 91 — Show the page before the engine check finishes (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone opening Lumen, I want to see my chats and the home screen straight away, so that I am not looking at a
blank page while Lumen checks which AI tools are installed.

## Today
- The page paints nothing until **nine** requests have all answered (`boot` in `public/js/main.js` awaits one
  `Promise.all`): status, agents, guided tasks, chats, prompts, skills, workflows, runs, schedules.
- Eight of them read local files and are quick. The ninth, `GET /api/status` (`lib/server/routes/core.js`), also
  waits for `registry.status()` (`providers/index.js`), which runs every engine's `detect()`: each starts the
  engine's program to ask its version. The result is kept for 60 seconds, so the first load after starting Lumen,
  and any load after a minute's pause, waits for it.
- Until then the main area is empty and the sidebar's engine line says "Checking…". Measured on a scratch copy with
  only the test engine, first paint took about two seconds; with two real engines installed it is longer.
- A failed request in that `Promise.all` (other than prompts) stops the page with "Lumen couldn't start".
- The engine list (`S.providers`) is used by the engine line (`renderUser`), the model choice in the message box,
  Settings, the welcome, and the Foundry tag on agents.

## Where
Page load. Nothing to click.

## Inputs & controls
None.

## Behaviour (proposed)
- **Settings and engines are asked for separately.** `GET /api/status?fast=1` answers at once with the settings,
  the user name and whatever engine list the server already has, however old, or `providers: null` if it has none
  yet. The page paints with that.
- **The engine check runs behind.** The page then asks `GET /api/status` (the full check) and, when it answers,
  updates the engine line and anything on screen that depends on it.
- **The server checks early.** When Lumen starts, it begins the engine check without waiting for a page to ask, so
  the list is usually ready by the time a browser opens. A list older than 60 seconds is still returned at once and
  refreshed behind (the 60-second rule becomes "refresh after", not "wait after").
- **While engines are unknown** the engine line says "Checking…", the message box works, and no "no AI engine
  found" warning is shown. Sending a message in that moment still works: a chat turn looks the engine up by its id
  (`registry.get` in `runTurn`) and does not wait for the check.
- **The welcome** opens as soon as settings are known; its engine step shows "Checking…" until the list arrives.
- **One slow or failed list no longer blocks the rest.** Chats and the home screen appear when their own requests
  answer; a list that fails shows a small "Couldn't load … Try again" in its own place.

## Outputs
None stored. `GET /api/status` gains the `fast` option; its full answer is unchanged.

## Acceptance criteria
- With `detect()` made to take 5 seconds in a test engine, the home screen and chat list are visible in under one
  second, the engine line reads "Checking…", and it updates to the engine's name without a reload when the check
  ends.
- A second load within a minute shows the engine's name immediately.
- No "no engine" warning or welcome error flashes while the list is still unknown.
- If `/api/prompts` fails, the page still loads (true today) and so it does if `/api/schedules` fails (new).
- The full `GET /api/status` still answers with the same fields as before (existing tests pass unchanged).

## Build notes
1. `providers/index.js`: add `cached()` (returns the last list or null without checking) and make `status()` share
   one in-flight check between callers.
2. `lib/server/routes/core.js`: the `fast` branch. `server.js`: call `registry.status()` once after listening.
3. `boot` in `public/js/main.js`: await the fast status and the lists needed for first paint (chats, agents),
   render, then load the rest and the full status; call `renderUser()` and re-render the current view when
   `S.providers` arrives. Treat `S.providers === null` as "unknown" wherever it is read (search for `S.providers`).
4. Tests: a unit test for `cached()` and the shared check; a browser test with a slow `detect()` (add an
   environment switch to `e2e/start-server.js` for the delay).
5. Update [01](../01-get-started.md) and [03](../03-choose-ai-engine.md).

## Open questions
- **Paint from the last session's data before any request answers?** Not proposed. Local requests are fast enough
  once the engine check is out of the way, and it avoids showing stale chats.

## Touches
`providers/index.js`, `lib/server/routes/core.js`, `server.js`, `public/js/main.js`, `public/js/composer.js`,
`public/js/onboarding.js`, `public/js/settings.js`, `e2e/start-server.js`, a new test, `intents/01`, `intents/03`.
