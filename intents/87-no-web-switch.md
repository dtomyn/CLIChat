# 87 — Turn the web off

## Intent
As someone working with sensitive material, I want to stop Lumen's AI from searching or reading the web, for one chat
or for all of them, so that nothing from my question goes into a web search I didn't ask for.

## Where
- **Settings**, after **Default file access**: the switch **Let Lumen use the web**. On by default.
- The access pill's menu in the message box: a line **Web: on** / **Web: off** for this chat.
- A small **No web** mark on the access pill, and "The web is off for this chat." under the message box, when it is off.

## Inputs & controls
| Control | Effect |
|---|---|
| **Let Lumen use the web** (Settings) | The default for chats that have no choice of their own. Off: no chat can search or read the web unless it is switched on for that chat. Saved with **Save**. |
| **Web: on / off** in the access menu | Overrides the default for this chat only. On the home screen it is the choice for the chat about to start. |

## Behaviour (as implemented)
- **Off means the engine is started without web tools**, at every access level (`runTurn` passes `web` to
  `provider.run`; scheduled prompts, workflow stages and hand-offs all go through `runTurn`, so they follow it).
  - Claude: `toolsFor(access, web)` drops `WebSearch` and `WebFetch` from `--tools` and the allow rules (so **Just
    chat** gets `--tools ""` and no `--allowedTools` unless a skill adds its own tools), and `--disallowedTools
    WebSearch,WebFetch` refuses them by name for every level, `full` included. With the web on the arguments are
    exactly as before.
  - GitHub Copilot: `accessFlags(access, web)` leaves out `--allow-all-urls` (and turns `--allow-all` into
    `--allow-all-tools --allow-all-paths`), adds `--excluded-tools=web_fetch,web_search` (the tools the
    model sees) and `--deny-tool=url` (every address, per `copilot help permissions`), and for **Just chat** replaces
    `--available-tools=web_fetch` with `--available-tools=lumen_no_tools`: a name that is no real tool, because an
    empty list means "no limit" to Copilot and would hand **Just chat** every built-in tool. The flags are all in
    `copilot --help` of version 1.0.51; the tool names `web_fetch` and `web_search` are the ones Lumen already
    recognises in Copilot's tool events.
  - Microsoft Foundry agents run in the organisation's Foundry project; Lumen does not choose their tools, so the
    switch does not change them.
- **The choice is stored** as `settings.web` and `conv.web`, both booleans and both optional. `webOn(conv, settings)`
  (`lib/server/chat.js`) reads them on every turn: the chat's own value if it is a boolean, else the setting, else on.
  A stored value that is not a boolean is ignored, so the setting decides (and the web is on when neither is a boolean).
- **Validation.** `PUT /api/settings` and `PATCH /api/conversations/:id` answer 400 "Choose whether Lumen may use the
  web." for a `web` that is not `true` or `false`. A message to an existing chat cannot change its `web`; only a new
  chat's first message may carry one (the home screen's choice). Branching a chat keeps its `web` value.
- **It is visible.** With the web off the pill shows **No web**, the line under the message box says "The web is off
  for this chat.", and the **Just chat** description reads "Answers questions. Won't look at your files." (it mentions
  web search only while the web is on).
- **What it does not cover**, said in Settings: the AI service still receives the conversation, connections set up in
  Settings (Azure DevOps, Microsoft 365) keep working, and Foundry agents follow their Foundry project.
- Changing the switch applies from the next message; the conversation is not started over.

## Outputs
`settings.web` and `conv.web`. Older files lack both and behave as before (web on).

## Acceptance criteria
- `test/claude-args.test.js` › with the web off, no level lists a web tool and every level refuses them by name; with
  the web on the arguments are unchanged.
- `test/copilot-args.test.js` › with the web off no level allows addresses and the web tools are removed and every address is denied.
- `test/no-web-switch.test.js`: no `web` field means on; `PUT` and `PATCH` refuse non-booleans; every level gets
  `web:false` under an off setting; a chat on under an off setting (and the reverse) gets what it chose; chats created
  without a value (scheduled runs, workflow stages) follow the setting.
- `e2e/no-web-switch.spec.js`: the Settings switch, the **No web** mark, the menu line, the new-chat choice and the
  **Just chat** description.

## Limits
- It cannot stop the AI service receiving the conversation, and does not touch connections the user set up.
- Microsoft Foundry agents are not covered; the **No web** mark and note are not shown for them.
- Copilot has no option to load only Lumen's connections, so the person's own Copilot MCP servers (their
  `~/.copilot/mcp-config.json`, plugins) still load and are approved; the switch removes Copilot's own web tools only.
- Which Copilot tool names exist depends on the installed version; a future web tool with another name would need
  adding to `WEB_TOOL_NAMES`.
- A person can ask for a web page's content in a pasted message; the switch only controls the AI's own web tools.

## Source
`lib/server/chat.js` (`webOn`, `takeTurn`), `lib/server/routes/core.js`, `lib/server/routes/chat.js`,
`providers/claude-cli.js` (`toolsFor`, `buildArgs`, `allowRules`), `providers/copilot-cli.js` (`accessFlags`),
`public/js/state.js` (`webOn`, `accessDesc`), `public/js/composer.js`, `public/js/settings.js`,
`public/js/streaming.js`, `test/claude-args.test.js`, `test/copilot-args.test.js`, `test/no-web-switch.test.js`,
`e2e/no-web-switch.spec.js`.
