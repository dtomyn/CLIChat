# 93 — Run the welcome again (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone who clicked through the welcome too fast, or who is showing Lumen to a colleague, I want to open the
welcome steps again, so that I can redo my name, AI engine and project folder in one guided pass.

## Today
- The welcome is three steps (name, AI engine, project folder) in one dialog (`openOnboarding` in
  `public/js/onboarding.js`). It opens by itself when `settings.onboarded` is not set (`boot` in
  `public/js/main.js`), and finishing it saves the choices with `onboarded: true`.
- The dialog cannot be closed without finishing (`dismissable: false`), which is right for a first run.
- After that there is no way to open it. Each choice can be changed separately in **Settings**, but nothing walks
  the user through them. ([01](../01-get-started.md) lists this under Limits.)
- The welcome already fills its steps from the saved settings (`draft` at the top of `openOnboarding`), so opening
  it a second time needs no new data handling.

## Where
**Settings**, at the bottom: **Show the welcome again**. Also in the **?** / **Keyboard shortcuts** dialog as a
link.

## Inputs & controls
| Control | Effect |
|---|---|
| **Show the welcome again** | Closes Settings and opens the welcome. |
| **Close** (only when re-run) | Leaves the welcome and changes nothing. |
| **Back** / **Continue** / **Finish** | As in the first run. |

## Behaviour (proposed)
- **Re-run starts from what is saved:** the name, the chosen engine and the project folder are filled in.
- **Re-run can be closed** at any step with **Close** or Esc; nothing is saved unless **Finish** is clicked. The
  first run stays as it is (cannot be closed).
- **Finish saves the three choices**, as today. Chats, agents, pins and other settings are untouched.
- The closing "you're set" moment (`celebrate`) is shown again on **Finish**.
- If an AI engine has been installed since the first run, it appears in the engine step, because the step reads the
  current engine list.

## Outputs
The same three settings as the first run. No new stored fields.

## Acceptance criteria
- **Settings › Show the welcome again** opens the welcome with the current name, engine and folder filled in.
- Pressing Esc at step 2 closes it and `GET /api/status` shows the settings unchanged.
- Changing the name and clicking **Finish** updates the name shown in the sidebar.
- On a fresh data folder, the first-run welcome still cannot be closed without finishing.
- A folder that is not allowed (a whole drive) shows the same message as in the first run and keeps the dialog open.

## Build notes
1. `openOnboarding({ again = false } = {})`: when `again`, pass `dismissable: true` and add the **Close** control.
   The draft already comes from `S.settings`.
2. Button in `openSettings` (`public/js/settings.js`); link in `openShortcuts` (`public/js/main.js`).
3. Browser test: extend an existing spec (the scratch server starts with `onboarded: true`, so the re-run path is
   the one it can reach).
4. Update [01](../01-get-started.md).

## Open questions
- **Add a short "what's where" tour to the welcome?** Separate idea; not part of this. This intent only makes the
  existing three steps reachable again.

## Touches
`public/js/onboarding.js`, `public/js/settings.js`, `public/js/main.js`, one browser test, `intents/01`.
