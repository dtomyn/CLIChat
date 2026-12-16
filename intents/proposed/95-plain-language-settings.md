# 95 — Settings in plain language (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As a business user opening Settings, I want every line to make sense to me and tell me what to do, so that a missing
AI engine or a connection problem doesn't need a developer to translate.

## Today
The project's rule is that interface text is for business users: plain language, never "CLI", "session" or "token".
Most of the app follows it. A few places do not:

- **Settings › AI engine** ends with: "Lumen is pluggable — it runs on whichever AI tool is installed on this
  computer. Add more engines by dropping a file into the `providers` folder." (`openSettings` in
  `public/js/settings.js`, about line 35.) That is a note for a developer.
- **When an engine is missing**, its card shows the engine's own message (`detect()` in `providers/*.js`, shown by
  `providerCards`). Examples:
  - Claude: "Claude Code isn't installed on this computer. Install it from https://claude.com/claude-code, then run
    `claude` once to sign in."
  - GitHub Copilot: "GitHub Copilot isn't installed on this computer. Install it (`winget install GitHub.Copilot` or
    `npm i -g @github/copilot`), then run `copilot` and `/login` once — or sign in with `gh auth login`."
  - Too old: "<version> is too old for Lumen. Update it with `copilot update` (1.0 or later is needed)."
  These are correct, but they are commands to type into a terminal, shown to people who may never have opened one.
- **Errors during a reply** can pass engine output straight through, for example "Claude exited with code 1" or the
  last lines the program printed (`providers/claude-cli.js`, `providers/copilot-cli.js`). Some are already turned
  into friendlier text (`friendlyError`); the rest are raw.
- **Azure DevOps connection**: the help names "Personal access tokens", which is Azure DevOps's own menu name and
  has to stay so the user can find it; the rest already says "access key" (`public/js/connections.js`).

## Where
**Settings** (AI engine, Connections), the welcome's engine step, and the error card under a reply.

## Inputs & controls
| Control | Effect |
|---|---|
| **How to set this up** on a missing engine's card | Opens short numbered steps, with a **Copy** button beside anything to be typed. |
| **Copy these steps for my IT team** | Copies the steps as plain text, ready to paste into an email or ticket. |
| **Check again** (existing) | Re-runs the check after set-up. |
| **Show details** on an error card | Reveals the engine's own words, for whoever is helping. |

## Behaviour (proposed)
- **One plain sentence first, steps second.** A missing engine's card says what is wrong and who can fix it:
  "GitHub Copilot isn't set up on this computer yet. You, or your IT team, can set it up in a few minutes." The
  commands move into **How to set this up**, as numbered steps written for someone doing it for the first time
  ("1. Open the Start menu, type PowerShell and press Enter. 2. Paste this line and press Enter: …").
- **The developer note leaves the interface.** The "pluggable … `providers` folder" line is removed from Settings;
  it already lives in `providers/README.md`. In its place: "Lumen uses an AI tool installed on this computer. Choose
  the one to use by default."
- **Engines give structure, not prose.** `detect()` returns, besides today's `message`, a `problem`
  (`'missing' | 'old' | 'signedOut' | 'other'`) and `steps` (a list of `{ text, command? }`). The page writes the
  sentence from `problem` and draws the steps. An engine that returns only `message` is shown as today.
- **Reply errors are sorted into a few plain causes** before they are shown: not signed in, no access or licence,
  the usage limit was reached, no internet, the engine stopped unexpectedly. Each has one sentence and one next step
  ("Open Settings and choose Check again", "Try again in a few minutes"). The engine's own text is kept under
  **Show details**.
- **A wording check for the whole interface.** A test scans the text in `public/js/*.js` and `public/index.html`
  for words the rule bans ("CLI", "session", "token", "MCP", "stdio", "npm", "provider") outside code, with a short
  allow-list for names that must appear (Azure DevOps's "Personal access tokens" menu).

## Outputs
`problem` and `steps` in each engine's entry from `GET /api/status`. No stored data.

## Acceptance criteria
- With Copilot not installed, its card shows the plain sentence and **How to set this up**; no command is visible
  until that is opened; each command has a **Copy** button.
- **Copy these steps for my IT team** puts readable numbered text on the clipboard.
- Settings no longer contains the words "pluggable" or "`providers` folder".
- A reply that fails because the engine is signed out shows "You're signed out of <engine>" with a next step, and
  the raw text only under **Show details**.
- The wording test passes, and fails if "CLI" is added to a label.
- The welcome's engine step shows the same sentence and steps as Settings.

## Build notes
1. Add `problem` and `steps` to `detect()` in `providers/claude-cli.js` and `providers/copilot-cli.js`; pass them
   through `status()` in `providers/index.js` (it spreads `detect()`'s result already).
2. `providerCards` in `public/js/settings.js` and the engine step in `public/js/onboarding.js` share one function
   that draws a card.
3. Collect the error sorting in one place: extend `friendlyError` (there is one in `providers/copilot-cli.js` and
   one used by `assistantInner` in `public/js/chat.js`; read both before choosing where it lives), keep the
   original text on the reply as `errorDetail`.
4. New `test/ui-wording.test.js`: strip code and identifiers, then scan the quoted and template text.
5. Update [03](../03-choose-ai-engine.md) and `providers/README.md` (the new fields).

## Open questions
- **Link to the organisation's own set-up page?** A setting such as `settings.helpUrl`, shown as "Get help from your
  IT team", would let an organisation point users at its own instructions. Recommended as a small follow-up.
- **How much to hide.** Recommended: keep the engine's own text one click away, never gone; whoever supports the
  user needs it.

## Touches
`providers/claude-cli.js`, `providers/copilot-cli.js`, `providers/index.js`, `providers/README.md`,
`public/js/settings.js`, `public/js/onboarding.js`, `public/js/chat.js`, `public/app.css`,
`test/ui-wording.test.js` (new), `intents/03`.
