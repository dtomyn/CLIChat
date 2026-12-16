# 95 — Settings in plain language

## Intent
As a business user opening Settings, I want every line to make sense to me and tell me what to do, so that a missing
AI engine or a connection problem doesn't need a developer to translate.

## Where
**Settings › AI engine**, the welcome's engine step ([01](01-get-started.md)), and the error card under a reply.

## Inputs & controls
| Control | Effect |
|---|---|
| **How to set this up** on a missing engine's card | Opens numbered steps, with a **Copy** button beside each line to type. |
| **Copy these steps for my IT team** | Copies the steps as plain numbered text for an email or ticket. |
| **Check again** (Settings) | Re-runs the engine check after set-up ([03](03-choose-ai-engine.md)). |
| **Show details** on an error card | Shows the engine's own words, for whoever is helping. |

## Behaviour (as implemented)
- **One plain sentence, steps second.** `detect()` in `providers/claude-cli.js` and `providers/copilot-cli.js` returns,
  besides `message`, a `problem` (`missing` | `old` | `signedOut` | `other`) and `steps` (`[{ text, command? }]`);
  `providers/index.js` passes them through to `GET /api/status`. `problemSentence` (`public/js/engine-text.js`) writes
  the card's sentence ("GitHub Copilot isn't set up on this computer yet. You, or your IT team, can set it up in a few
  minutes."); an engine that gives only `message` is shown as before. No command is visible until **How to set this
  up** is opened.
- **One card for both places.** `engineCards` (`public/js/engine-card.js`) draws the cards for Settings and for the
  welcome's engine step, so they show the same sentence and steps.
- **The developer note is gone.** Settings says "Lumen uses an AI tool installed on this computer. Choose the one to use
  by default."; the "pluggable … `providers` folder" text lives only in `providers/README.md`.
- **Reply errors are sorted** by `classifyError` into: signed out, no access or licence, usage limit or busy, no
  internet, could not start, stopped unexpectedly. Each shows one sentence and one next step; the engine's text is
  under **Show details**. Text that fits none is shown as it is; Microsoft 365 messages are never reworded.
- **Wording check.** `test/ui-wording.test.js` reads the quoted and template text in `public/js/*.js` and the text and
  labels in `public/index.html` (tags, `${…}`, comments and regular expressions skipped) and fails on "CLI", "session",
  "token", "MCP", "stdio", "npm", "provider" or "pluggable". Allowed: "Personal access tokens" (Azure DevOps's own menu).

## Outputs
`problem` and `steps` in each engine's entry from `GET /api/status`. Nothing is stored.

## Limits
- The steps are written for Windows (PowerShell, `winget`); other systems get the same steps.
- Only Claude and Copilot give `problem` and `steps`; Foundry and any other engine show their own message.
- Errors are sorted by matching the engine's text, so an unusual message stays as it is (nothing hidden).
- The reply keeps the engine's text in `error`; there is no separate `errorDetail` field.
- No organisation help link ("Get help from your IT team") yet.

## Source
`providers/claude-cli.js`, `providers/copilot-cli.js` (`detect`); `providers/index.js` (`check`); `providers/README.md`;
`public/js/engine-text.js` (`problemSentence`, `stepsText`, `classifyError`); `public/js/engine-card.js`
(`engineCards`); `public/js/settings.js` (`providerCards`); `public/js/chat.js` (`errorCard`); `public/app.css`
(`.engine-card`, `.engine-how`, `.error-details`); `test/engine-text.test.js`, `test/ui-wording.test.js`,
`e2e/plain-settings.spec.js`.
