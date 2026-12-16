# 76 — A tidier agent catalogue (proposed)

**Status:** proposed, not built · **Size:** S–M · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone opening Lumen for the first time, I want the agents grouped by the kind of work they do, with the ones I
can use straight away shown first, so that I can find a helper without reading sixty cards.

## Today
- Lumen ships 62 built-in agents, one file each in `agents/<id>.json` (`lib/builtin-agents.js` lists them by their
  `order` number). 23 of them are the "(Contoso)" agents that run in Microsoft Foundry (`foundry.agent` is set; ids
  start `contoso-`; `order` 600 and up). Most have a native twin: **ADR & Reuse (Contoso)** beside **ADR & Reuse
  Advisor**, **Functional Design (Contoso)** beside **Functional Designer**, and so on.
- The **Agents** page shows every agent as a card, with a search box and a **Sort by** list (`AGENT_SORTS`,
  `sortedAgents` in `public/js/agents.js`). There is no grouping. A Foundry agent's card carries a **Microsoft
  Foundry** tag. Agents have no `category` field; guided tasks do (`category` in `defaults/recipes.json`, shown as
  tabs by `renderRecipesPage`).
- The browser keeps agents A to Z (`setAssistants` in `public/js/state.js`), and keeps the server's order in
  `S.assistantOrder`.
- **Sidebar.** Until someone pins agents, the sidebar shows the agents used most recently, topped up to four with
  "the first built-ins" (`pinnedAgentIds` in `public/js/sidebar.js`). The top-up takes from the A-to-Z list, so a
  fresh install shows **ADO-to-Plan Progress (Contoso)**, **ADR & Reuse (Contoso)**, **ADR & Reuse Advisor** and
  **API Designer**: two of the four need a Foundry project before they can answer.
- Every agent picker lists all of them: the agent pill in the message box (`#assistantPill` in `bindComposer`), the
  stage **Agent** list in the workflow builder (`pipelineEditorHTML` in `public/js/runs.js`), and the **Agent** list
  in the guided task builder (`#rAsst` in `openRecipeBuilder`, `public/js/prompts.js`).
- Whether Foundry is set up is known in the browser: `S.providers.find((p) => p.id === 'foundry')?.available`.
- Saved copies of built-in agents live in `data/agents/<id>.json` and are full copies, so a field added to
  `agents/<id>.json` does not reach an existing install by itself (see [81](81-update-built-ins.md)).

## Where
- **Agents** page: a row of tabs above the cards.
- Sidebar **Agents** list (the default four).
- The agent pickers.

## Inputs & controls
| Control | Effect |
|---|---|
| Tabs **All**, one per category, **My agents**, **Microsoft Foundry** | Show that group's cards. The search box and **Sort by** apply inside the tab. |
| Search box while a tab other than **All** is open | Searches all agents and switches the tab to **All**, so a search never misses an agent in another group. |
| **Category** in the agent builder (a list, with **My agents** as the default) | Sets where the user's own agent appears. |

## Behaviour (proposed)
- **Category.** Each built-in agent file gets a `category`, using the guided tasks' names so the two pages read the
  same: Analysis, Architecture, Azure DevOps, Budgets & Excel, Change & training, Data, Delivery lifecycle,
  Engineering, Everyday, Integration, Project plans, Projects, Quality engineering, Release, Security, Writing.
  A user's own agent defaults to **My agents**.
- **Older files.** `GET /api/assistants` fills in a missing `category` when it answers: from the shipped file with the
  same id, else **My agents** for a user's own agent, else **Other**. Nothing is rewritten on disk.
- **Tabs.** **All** lists every agent except Foundry agents while Foundry is not set up. **Microsoft Foundry** always
  lists the Foundry agents; while Foundry is not set up it starts with one line: "These agents run in your
  organisation's Microsoft Foundry project. Add its address in Settings to use them." with a **Open Settings** link.
  **My agents** lists agents that are not built in. Empty tabs are not shown, except **Microsoft Foundry**.
- **Sidebar default.** The top-up uses the server's order (`S.assistantOrder`) instead of A to Z, and skips Lumen and
  Foundry agents. On a fresh install that gives Requirements Coach, Project Partner, Schedule Analyst and Ask the
  Plan. Agents the user pinned, and agents they used recently, are unchanged.
- **Pickers.** Foundry agents come last under a **Microsoft Foundry** heading, and only when Foundry is set up or
  the agent is pinned or is the chat's current agent. The other agents keep today's order (pinned first, then A to Z).
- A chat or workflow stage that already uses a Foundry agent is unaffected.

## Outputs
- `category` on agents (`agents/<id>.json`, and `data/agents/<id>.json` for agents saved after this change).
- `settings.agentTab` is **not** stored: the page opens on **All** each time, like the Tasks page.

## Acceptance criteria
- On a fresh data folder with no Foundry address, the sidebar shows four agents and none has "(Contoso)" in its name.
- The **All** tab on that install shows 39 cards plus **Create an agent**; the **Microsoft Foundry** tab shows 23 and
  the set-up line.
- With a Foundry address saved and the provider available, **All** shows all 62.
- An agent file in `data/agents/` with no `category` still loads and appears under the category of the shipped agent
  with the same id.
- Typing in the search box on the **Security** tab switches to **All** and finds **Schedule Analyst** for `schedule`.
- The agent pill's menu lists no Foundry agent when Foundry is not set up, unless one is pinned.
- `test/agent-files.test.js` checks that every shipped agent has a category from the list above.

## Build notes
1. Add `category` to the 62 files in `agents/`. A short script is fine; do not hand-edit `demo/` or `samples/`.
2. Fill in the missing category in the `GET` branch of `lib/server/routes/library.js` for `assistants`
   (`require('../../builtin-agents').all()` gives the shipped files).
3. Tabs in `renderAssistantsPage`; keep the open tab in `S.agentTab` (in memory). Reuse the `.tabs` / `.tab` styles
   the Tasks page uses.
4. `pinnedAgentIds`: build `fill` from `S.assistantOrder`, leaving out `lumen` and agents with `foundry?.agent`.
5. One helper, e.g. `pickableAgents(currentId)` in `state.js`, used by the three pickers.
6. Add **Category** to `openAssistantBuilder`.
7. Tests: extend `e2e/agent-search.spec.js` (tabs, search across tabs, sidebar default) and
   `test/agent-files.test.js`. Update [14](../14-use-and-pin-agents.md) and [15](../15-build-an-agent.md), and
   [73](../73-contoso-foundry-agents.md) for where the Contoso agents are found.

## Open questions
- **Hide Foundry agents from All, or only move them last?** Recommended: hide them from **All** until Foundry is set
  up, because a card that cannot answer is a dead end for a new user. Their own tab keeps them findable.
- **Should agents and guided tasks share one category list in code?** Recommended: yes, one exported list, so a new
  category appears in both places.

## Touches
`agents/*.json`, `lib/server/routes/library.js`, `public/js/agents.js` (`renderAssistantsPage`,
`openAssistantBuilder`), `public/js/sidebar.js` (`pinnedAgentIds`), `public/js/state.js`, `public/js/composer.js`,
`public/js/runs.js`, `public/js/prompts.js`, `public/app.css`, `e2e/agent-search.spec.js`,
`test/agent-files.test.js`, `intents/14`, `intents/15`, `intents/73`.
