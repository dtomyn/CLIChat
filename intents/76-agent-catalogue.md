# 76 — A tidier agent catalogue

## Intent
As someone opening Lumen for the first time, I want the agents grouped by the kind of work they do, with the ones I
can use straight away shown first, so that I can find a helper without reading sixty cards.

## Where
- **Agents** page: a row of tabs above the cards (`#view .agent-tabs`).
- Sidebar **Agents** list (the default four).
- The agent pickers: the agent pill in the message box, the stage **Agent** and **Check agent** lists in the workflow
  builder, and the **Agent** list in the guided task builder.
- **Create an agent** / **Customize**: the **Category** list.

## Inputs & controls
| Control | Effect |
|---|---|
| Tabs **All**, one per category in use, **Other** (only if needed), **My agents**, **Microsoft Foundry** | Show that group's cards. The search box and **Sort by** apply inside the tab. |
| Search box while a tab other than **All** is open | Switches the tab to **All** and searches every agent that **All** lists, so a search never misses an agent in another group. The box keeps its focus and text. Exception: on **Microsoft Foundry** while Foundry is not set up, the search stays on that tab (**All** would hide those agents) and filters its cards. |
| **Open Settings** (on the **Microsoft Foundry** tab) | Opens Settings at the Microsoft Foundry project address. |
| **Category** in the agent builder | Sets where the agent appears. **My agents** is the first choice and the default for a new agent. |

## Behaviour (as implemented)
- **Category.** Each of the 62 built-in agent files has a `category`, using the guided tasks' names: Analysis,
  Architecture, Azure DevOps, Budgets & Excel, Change & training, Data, Delivery lifecycle, Engineering, Everyday,
  Integration, Project plans, Projects, Quality engineering, Release, Security, Writing. The list is
  `CATEGORIES` in `lib/builtin-agents.js`; the browser has the same list as `AGENT_CATEGORIES` in
  `public/js/state.js` (a test checks they match, and that every guided task's category is in it). Each Contoso agent
  has the category of its native twin.
- **Older files.** `GET /api/assistants` fills in a missing `category` when it answers (`withCategory`): the shipped
  file's, else **Other** for an agent marked built-in, else **My agents**. Nothing is rewritten on disk; the value is
  saved only when the agent is next saved.
- **Tabs** (`agentTabs`, `agentsInTab`, `renderAssistantsPage`). **All** lists every agent except Foundry agents while
  Foundry is not set up (`foundryReady()`: the Foundry engine reports `available`). Category tabs list the agents of
  that category (also the user's own agents given that category), under the same Foundry rule. **My agents** lists
  agents that are not built in. Empty tabs are not shown, except **Microsoft Foundry**, which always lists the Foundry
  agents. While Foundry is not set up it starts with: "These agents run in your organisation's Microsoft Foundry
  project. Add its address in Settings to use them." and an **Open Settings** link. The open tab is `S.agentTab`, in
  memory only: the page opens on **All** each time, like the Tasks page.
- **Sidebar default** (`pinnedAgentIds`). With nothing pinned, the sidebar shows recently used agents, topped up to
  four from the server's order (`S.assistantOrder`), leaving out Lumen and Foundry agents. A fresh install shows
  Requirements Coach, Project Partner, Schedule Analyst and Ask the Plan. Pinned agents and recently used agents
  (including a Foundry agent) are unchanged.
- **Pickers** (`pickableAgents`, `agentOptionsHTML` in `public/js/state.js`). Foundry agents come last under a
  **Microsoft Foundry** heading (a group in the `<select>` lists), and only when Foundry is set up or the agent is
  pinned or is the chat's, stage's or task's current agent. In the pill menu a pinned Foundry agent is listed under **Pinned**. The other agents keep today's order (Lumen and pinned first,
  then A to Z, in the pill menu).
- A chat or workflow stage that already uses a Foundry agent is unaffected.
- `agentSearchText` (what the search looks at) is exported from `public/js/agents.js` for other searches to reuse.

## Outputs
- `category` on agents (`agents/<id>.json`, and `data/agents/<id>.json` for agents saved after this change).
- Nothing about the tab is stored.

## Acceptance criteria
- On a fresh data folder with no Foundry address, the sidebar shows four agents and none has "(Contoso)" in its name
  (`e2e/agent-search.spec.js`).
- The **All** tab on that install shows the 39 other agents plus **Create an agent**; the **Microsoft Foundry** tab
  shows 23 and the set-up line. With the Foundry project set up, **All** shows all 62.
- An agent file in `data/agents/` with no `category` still loads and is listed under the category of the shipped agent
  with the same id (`test/agent-files.test.js`).
- Typing in the search box on the **Security** tab switches to **All** and finds **Schedule Analyst** for `schedule`.
- The agent pill's menu lists no Foundry agent when Foundry is not set up, unless one is pinned or current.
- Every shipped agent has a category from the list (`test/agent-files.test.js`).

## Limits
- Whether Foundry is set up is what the engine check reports; until it has answered, the page treats Foundry as not set
  up.
- Saved copies of built-in agents are full copies. A category changed in a newer shipped file reaches an install at
  start-up only when the user has not changed that agent ([81](81-update-built-ins.md)); otherwise the agent is marked
  **Update available**. A missing category is filled in when listed.
- The guided tasks' categories are data in `defaults/recipes.json`, not read from the shared list; a test keeps them
  inside it.

## Source
`agents/*.json` (`category`), `lib/builtin-agents.js` (`CATEGORIES`, `MINE`, `withCategory`), `lib/server/routes/library.js`
(`GET /api/assistants`), `public/js/agents.js` (`agentTabs`, `agentsInTab`, `renderAssistantsPage`,
`openAssistantBuilder`, `agentSearchText`), `public/js/sidebar.js` (`pinnedAgentIds`), `public/js/state.js`
(`AGENT_CATEGORIES`, `foundryReady`, `pickableAgents`, `agentOptionsHTML`), `public/js/composer.js` (`#assistantPill`
menu), `public/js/runs.js`, `public/js/prompts.js`, `public/js/settings.js` (`openSettings('foundry')`),
`public/app.css` (`.foundry-note`), `test/agent-files.test.js`, `e2e/agent-search.spec.js`.
