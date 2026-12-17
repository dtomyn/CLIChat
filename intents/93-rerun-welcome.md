# 93 — Run the welcome again

## Intent
As someone who clicked through the welcome too fast, or who is showing Lumen to a colleague, I want to open the
welcome steps again, so that I can redo my name, AI engine and project folder in one guided pass.

## Where
**Settings**, at the bottom: **Show the welcome again**. Also in the **Keyboard shortcuts** dialog (bottom left).

## Inputs & controls
| Control | Effect |
|---|---|
| **Show the welcome again** (Settings, Keyboard shortcuts) | Closes that dialog and opens the welcome. |
| **Close** (re-run only), Esc, click outside | Leaves the welcome and changes nothing. |
| **Back** / **Continue** / **Start using Lumen** | As in the first run ([01](01-get-started.md)). |

## Behaviour (as implemented)
- `openOnboarding({ again: true })` opens the same three steps, filled in from the saved name, engine and folder.
  If the saved engine is not available, the first available one is pre-selected, as in the first run.
- A re-run can be closed at any step; nothing is saved unless **Start using Lumen** is clicked. The first run
  (`openOnboarding()`, from `boot` when `onboarded` is not set) still cannot be closed.
- **Start using Lumen** saves name, engine and folder, as in the first run, and shows the confetti again. Chats,
  agents, pins and other settings are untouched. A folder that is not allowed (a whole drive) shows the same message
  and keeps the dialog open.
- The engine step reads the current engine list, so an engine installed since is offered.
- Opening the welcome closes any dialog still open (such as Settings, behind the shortcuts list), so its Save cannot undo the welcome's changes; unsaved Settings edits are dropped.

## Outputs
The same three settings as the first run. No new stored fields.

## Acceptance criteria
- Settings › Show the welcome again opens the welcome with the current name, engine and folder.
- Esc at step 2 closes it and `GET /api/status` shows the settings unchanged.
- Changing the name and finishing updates the name in the sidebar.
- On a fresh data folder the first-run welcome still cannot be closed without finishing.
- Browser test: `e2e/rerun-welcome.spec.js`.

## Limits
- No "what's where" tour; only the three steps.

## Source
`public/js/onboarding.js` (`openOnboarding`), `public/js/settings.js` (`openSettings`), `public/js/main.js`
(`openShortcuts`); `e2e/rerun-welcome.spec.js`.
