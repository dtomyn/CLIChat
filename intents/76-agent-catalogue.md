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
| Tabs **All**, one per category in use, **Other** (only if needed), **My agents**, **Microsoft Foundry** (only once Foundry is set up) | Show that group's cards. The search box and **Sort by** apply inside the tab. |
| Search box while a tab other than **All** is open | Switches the tab to **All** and searches every agent that **All** lists, so a search never misses an agent in another group. The box keeps its focus and text. |
| **Category** in the agent builder | Sets where the agent appears. **My agents** is the first choice and the default for a new agent. |

## Behaviour (as implemented)
- **Category.** Each of the 50 built-in agent files (27 regular, 23 Contoso) has a `category`, using the guided
  tasks' names: Architecture, Azure DevOps, Budgets & Excel, Change & training, Data, Delivery lifecycle, Engineering,
  Everyday, Integration, Project plans, Projects, Quality engineering, Release, Security. (Analysis and Writing went
  when their agents became prompts, [102](102-retired-agents.md).) The list is
  `CATEGORIES` in `lib/builtin-agents.js`; the browser has the same list as `AGENT_CATEGORIES` in
  `public/js/state.js` (a test checks they match, and that every guided task's category is in it). Each Contoso agent
  has the category of its native twin.
- **Older files.** `GET /api/assistants` fills in a missing `category` when it answers (`withCategory`): the shipped
  file's, else **Other** for an agent marked built-in, else **My agents**. Nothing is rewritten on disk; the value is
  saved only when the agent is next saved.
- **Tabs** (`agentTabs`, `agentsInTab`, `renderAssistantsPage`). **All** lists every agent except Foundry agents while
  Foundry is not set up (`foundryReady()`: the Foundry engine reports `available`). Category tabs list the agents of
  that category (also the user's own agents given that category), under the same Foundry rule. **My agents** lists
  agents that are not built in. Empty tabs are not shown. **Microsoft Foundry** lists the Foundry agents and is shown
  only while Foundry is set up; without it there is no Foundry tab and no Contoso card anywhere on the page, search
  included, and the way in is **Settings › Microsoft Foundry project**. If that tab is open when Foundry stops being
  set up, the page falls back to **All**. The open tab is `S.agentTab`, in memory only: the page opens on **All** each
  time, like the Tasks page.
- **Sidebar default** (`pinnedAgentIds`). With nothing pinned, the sidebar shows recently used agents, topped up to
  four from the server's order (`S.assistantOrder`), leaving out Lumen. A fresh install shows Requirements Refiner,
  Project Partner, Schedule Analyst and Story Writer. While Foundry is not set up, Foundry agents are left out of the
  sidebar, pinned or recently used included; the pins stay in Settings and come back once Foundry is set up.
- **Pickers** (`pickableAgents`, `agentOptionsHTML` in `public/js/state.js`). Foundry agents come last under a
  **Microsoft Foundry** heading (a group in the `<select>` lists), and only when Foundry is set up, with no exception
  for a pinned agent or the chat's, stage's or task's current agent. In the pill menu a pinned Foundry agent is listed
  under **Pinned**. The other agents keep today's order (Lumen and pinned first, then A to Z, in the pill menu). Find
  follows the same rule.
- An old chat with a Contoso agent still opens and can be read. Sent in while Foundry is not set up, it is answered by
  the agent's regular twin (`foundry.fallback`), and the reply says so ([102](102-retired-agents.md)); workflow stages
  and scheduled runs that name a Contoso agent do the same.
- `agentSearchText` (what the search looks at) is exported from `public/js/agents.js` for other searches to reuse.

## Outputs
- `category` on agents (`agents/<id>.json`, and `data/agents/<id>.json` for agents saved after this change).
- Nothing about the tab is stored.

## Acceptance criteria
- On a fresh data folder with no Foundry address, the sidebar shows Requirements Refiner, Project Partner, Schedule
  Analyst and Story Writer (`e2e/agent-search.spec.js`).
- The **All** tab on that install shows the 27 other agents plus **Create an agent**, there is no **Microsoft Foundry**
  tab, and searching "Contoso" finds nothing. With the Foundry project set up, **All** shows all 50 and the **Microsoft
  Foundry** tab shows 23.
- Without a Foundry address, a pinned and a recently used Contoso agent are in neither the sidebar nor the agent pill;
  with one, the pinned agent is back.
- An agent file in `data/agents/` with no `category` still loads and is listed under the category of the shipped agent
  with the same id (`test/agent-files.test.js`).
- Typing in the search box on the **Security** tab switches to **All** and finds **Schedule Analyst** for `schedule`.
- The agent pill's menu and Find list no Foundry agent when Foundry is not set up (`e2e/find.spec.js`).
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
menu), `public/js/runs.js`, `public/js/prompts.js`,
`public/js/find.js` (`findableAgents`), `test/agent-files.test.js`, `e2e/agent-search.spec.js`, `e2e/find.spec.js`.
