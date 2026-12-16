# 75 — Find anything from one search box (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing. [84](84-search-inside-chats.md) later adds
whole-chat text to the Chats group. Ground rules and how to verify: [README](README.md).

## Intent
As a user who knows what I want to do but not where Lumen keeps it, I want one search box that finds agents, guided
tasks, prompts, workflows and chats, so that I don't have to look on four pages.

## Today
Lumen has about 60 agents, 73 guided tasks, 26 quick prompts and 6 workflows, on four pages with four different ways
to search:

| Place | How you search it now | Code |
|---|---|---|
| **Agents** page | Search box: every word must match the name, tagline, description or a skill title. | `agentSearchText`, `filterAgentCards` in `public/js/agents.js` |
| Agent picker in the message box | A filter box in the menu. | `#assistantPill` in `bindComposer` (`public/js/composer.js`), `openMenu(..., { search })` in `public/js/menu.js` |
| **Tasks** page | Category tabs only. No search. | `renderRecipesPage` in `public/js/prompts.js` |
| **Prompts** page and Prompt Lab | A search box inside the page. | `#promptSearch` in `public/js/prompt-lab.js` |
| **Lifecycle** page | A list. No search. | `renderRuns` in `public/js/runs.js` |
| Sidebar **Search chats** | Title and the first 120 characters of the last message. | `renderConvList` in `public/js/sidebar.js`, `#searchInput` in `bindChrome` (`public/js/main.js`) |

Everything except whole-chat text is already loaded in the browser at start (`S.assistants`, `S.skills`, `S.recipes`,
`S.prompts`, `S.pipelines`, `S.convs` in `public/js/state.js`), so this needs no server change.

`Ctrl+K` starts a new chat (`bindChrome`), and the **New chat** button shows that hint. No browser test presses it.

## Where
- A **Find** button at the top of the sidebar, beside **New chat**, with its keyboard hint.
- `Ctrl+K` (`⌘K` on a Mac) from anywhere.
- A centred dialog: one text box, results below in groups.

## Inputs & controls
| Control | Effect |
|---|---|
| Text box | Filters as you type. Every word typed must appear in an item's text (the rule the Agents page uses). |
| ↑ / ↓ | Move through the results, across groups. |
| Enter / click | Picks the highlighted result (see the table below). |
| Esc | Closes the dialog and returns focus to where it was. |
| **Ask Lumen instead** (shown when nothing matches) | Closes the dialog and puts the typed text in the message box of a new chat. |

## Behaviour (proposed)
- **Groups and what is matched**, in this order, at most 5 rows a group (a **Show all N** row expands one group):

  | Group | Items | Text matched | Picking it does |
  |---|---|---|---|
  | Agents | `S.assistants` | `agentSearchText(a)` | What **Start chat** does on the Agents page: `S.draft.assistantId = a.id`, `S.draft.access = a.access \|\| null`, `go('')`. |
  | Guided tasks | `S.recipes` | name, description, category | `openRecipeRunner(id)`. |
  | Prompts | `S.prompts` | title, text, topic, group | `usePrompt(p)`: the prompt lands in the message box. |
  | Workflows | `S.pipelines` | name and stage names | The **Start** dialog for that workflow (`startNewRun(pipelineId)`). |
  | Chats | `S.convs` | title and preview | `go('c/<id>')`. |
  | Go to | A fixed list: Settings, Notebook, Samples, Insights, Create an agent, New guided task, Keyboard shortcuts | the label | Opens that page or dialog. |

- **Ranking** inside a group: items whose name contains every word come before items that match only in other text,
  then by name. Chats keep newest first.
- **Empty box**: the first row is **Start a new chat**, so `Ctrl+K` then Enter still starts a new chat. Below it: the
  three most recent chats and the pinned agents (`pinnedAgentIds` in `public/js/sidebar.js`).
- **Nothing matches**: "Nothing matches "<text>"." and the **Ask Lumen instead** row.
- Each row shows the item's emoji, its name, and one muted line (agent tagline, task category, prompt text, the
  workflow's stage count, the chat's date), plus a **Lumen only** badge where the Tasks page shows one
  (`needsLocalTools` in `public/js/home.js`).
- The dialog does not open while another dialog is open, and it never opens over a reply in progress in a way that
  stops it: Esc inside it closes only the dialog (stop the key from reaching the page, as `openMenu` does).
- The existing page searches stay as they are.

## Outputs
Nothing is stored. The user lands on the chat, the form or the message box for what they picked.

## Acceptance criteria
- Typing `status` lists the **Weekly executive status** guided task, the **Program Status Report (Contoso)** agent and
  any chat with "status" in its title, each under its own group heading.
- Typing `plan health` lists **Project health check** ("health" is in its name and "plan" in its category,
  **Project plans**).
- Enter on an agent opens the home screen with that agent in the agent pill. Enter on a guided task opens its
  question form. Enter on a workflow opens its start dialog. Enter on a chat opens it.
- `Ctrl+K`, Enter with an empty box starts a new chat, as `Ctrl+K` does today.
- With the dialog open over a chat that is replying, Esc closes the dialog and the reply keeps going.
- The dialog can be used with the keyboard alone, and focus returns to the element that had it.

## Build notes
1. New module `public/js/find.js` exporting `openFind()`. Build the list from `S`, reuse `agentSearchText`
   (export it from `agents.js`) and the keyboard handling pattern of the `search` branch in `openMenu`.
2. Use `modal()` from `public/js/modal.js` with a custom `head`, or a small overlay of its own; either way append
   to `#modalRoot` so the existing "is a dialog open" checks (`$('#modalRoot').children.length`) keep working.
3. Export `startNewRun` from `public/js/runs.js` (it is module-private today).
4. In `bindChrome`, change `Ctrl+K` from `newChat()` to `openFind()`; add the sidebar button in
   `public/index.html`; update the list in `openShortcuts` (`public/js/main.js`).
5. Tests: a browser test `e2e/find.spec.js` for the acceptance criteria. Pure matching and ranking can sit in a
   small function with a unit test if it is kept free of DOM calls.
6. Update [07](../07-organize-chats.md), [10](../10-act-on-a-reply.md) (the shortcut list) and
   [14](../14-use-and-pin-agents.md).

## Open questions
- **The shortcut.** Recommended: `Ctrl+K` opens Find, with **Start a new chat** as the first row. The alternative is
  to leave `Ctrl+K` alone and give Find another key; browsers already use most of the obvious ones, so a new key would
  need checking in Edge and Chrome.
- **Search the notebook's file names too?** Left out: the "/" picker already does it, and listing a large folder is
  slow. It can be added as another group later.

## Touches
`public/js/find.js` (new), `public/js/main.js` (`bindChrome`, `openShortcuts`), `public/js/agents.js` (export
`agentSearchText`), `public/js/runs.js` (export `startNewRun`), `public/index.html` (sidebar button),
`public/app.css`, `e2e/find.spec.js` (new), `intents/07`, `intents/10`, `intents/14`.
