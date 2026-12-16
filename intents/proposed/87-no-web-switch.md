# 87 — Turn the web off (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone working with sensitive material, I want to stop Lumen's AI from searching or reading the web, for one chat
or for all of them, so that nothing from my question goes into a web search I didn't ask for.

## Today
- Each chat has one of three access levels (`ACCESS` in `public/js/state.js`): **Just chat**, **Read my files**,
  **Create & edit files**. Web search and web page reading are **on at every level**, including when files are readable.
  ([06](../06-control-access-and-response-mode.md) says so under Limits.)
- The level's description for **Just chat** reads "Answers questions and can search the web. Won't look at your
  files."
- Where the web tools are switched on:
  - Claude: `ACCESS_TOOLS` in `providers/claude-cli.js` lists `WebSearch` and `WebFetch` at all three levels; the
    list feeds `--tools`, `--allowedTools` and the allow rules (`buildArgs`, `allowRules`), which
    `test/claude-args.test.js` checks exactly.
  - GitHub Copilot: `ACCESS_FLAGS` in `providers/copilot-cli.js` passes `--allow-all-urls` at every level, and
    `--available-tools=web_fetch` for **Just chat**.
  - Microsoft Foundry agents run in the organisation's own Foundry project; Lumen does not choose their tools.
- Some skills use connections that reach online services on purpose (Azure DevOps, SharePoint and Microsoft 365).
  Those are set up and switched on separately and are not "the web" in this intent.

## Where
- **Settings**, under **Default file access**: a switch, **Let Lumen use the web**. On by default.
- The access pill's menu in the message box: a line **Web: on / off** for this chat.
- A small "No web" mark on the access pill when it is off.

## Inputs & controls
| Control | Effect |
|---|---|
| **Let Lumen use the web** (Settings) | The default for new chats. Off: no chat can search or read the web unless it is switched on for that chat. |
| **Web** in a chat's access menu | Overrides the default for this chat only. |

## Behaviour (proposed)
- **Off means the engine is started without web tools.**
  - Claude: `WebSearch` and `WebFetch` are left out of the tools list and the allow rules.
  - GitHub Copilot: `--allow-all-urls` is not passed, and the web tools are denied with `--deny-tool` (and
    `--available-tools` for **Just chat** lists no web tool). Check the exact tool names against the installed
    version (`copilot --help`) before relying on them.
- **The choice is stored** as `settings.web` (`true` when absent) and `conv.web` (absent means "follow the
  setting"). The server reads both when it builds the engine's options in `runTurn`; the browser cannot widen it
  beyond what is stored.
- **It is visible.** With the web off, the access pill shows "No web", and the level descriptions drop the mention
  of web search. If the AI says it cannot look something up, the boundary note under the message box (`boundaryNote`
  in `public/js/composer.js`) explains: "The web is off for this chat."
- **Scheduled runs and workflow stages** follow the setting (they have no per-chat menu).
- **What it does not cover, said in Settings in one sentence:** the AI service itself still receives the
  conversation, and connections the user has set up (Azure DevOps, Microsoft 365) keep working. Foundry agents use
  whatever their Foundry project allows.
- Changing the switch applies from the next message; it does not start the conversation over.

## Outputs
`settings.web` and `conv.web`. Both optional; older files behave as today (web on).

## Acceptance criteria
- With the setting off, the Claude arguments for each of the three levels contain neither `WebSearch` nor
  `WebFetch` (added cases in `test/claude-args.test.js`); with it on, the existing expectations still pass unchanged.
- With the setting off, the Copilot arguments contain no `--allow-all-urls`.
- A chat with **Web: on** under a setting that is off gets the web tools; a chat with **Web: off** under a setting
  that is on does not.
- `PUT /api/settings { web: "yes" }` is refused or stored as a true/false value, never as a string.
- `PATCH /api/conversations/:id { web: false }` is accepted; any other type is refused.
- A `settings.json` with no `web` field starts chats with the web on.
- The access pill shows "No web" when it is off, and the **Just chat** description no longer promises web search.

## Build notes
1. Add `web` to the options `runTurn` passes to `provider.run` (resolve `conv.web ?? settings.web ?? true` in
   `lib/server/chat.js`).
2. `providers/claude-cli.js`: filter the two tool names out where `ACCESS_TOOLS[access]` is used (`buildArgs`,
   `allowRules`). `providers/copilot-cli.js`: build the flags from `ACCESS_FLAGS` and the `web` option.
3. Validate `web` in `PUT /api/settings` (`lib/server/routes/core.js`) and in the conversation `PATCH`
   (`lib/server/routes/chat.js`, beside `access`).
4. UI: the switch in `openSettings` (`public/js/settings.js`), the menu line and mark in `bindComposer` and
   `composerHTML` (`public/js/composer.js`), descriptions in `ACCESS` (`public/js/state.js`).
5. Tests: `test/claude-args.test.js`, the Copilot argument test beside it, and a settings or conversation API test.
6. Update [06](../06-control-access-and-response-mode.md) and [61](../61-local-and-private.md).

## Open questions
- **Default on or off?** Recommended: on, as today, so nothing changes for people who rely on it. An organisation
  that wants it off can say so in its set-up notes.
- **A fourth access level instead of a switch?** Not recommended: web and files are independent choices, and a
  switch keeps the three levels people already know.
- **Copilot's own web tool names** differ by version; confirm them when building.

## Touches
`lib/server/chat.js`, `lib/server/routes/core.js`, `lib/server/routes/chat.js`, `providers/claude-cli.js`,
`providers/copilot-cli.js`, `public/js/settings.js`, `public/js/composer.js`, `public/js/state.js`,
`test/claude-args.test.js`, the Copilot argument test, `intents/06`, `intents/61`.
