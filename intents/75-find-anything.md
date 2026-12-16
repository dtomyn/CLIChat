# 75 — Find anything from one search box

## Intent
As a user who knows what I want to do but not where Lumen keeps it, I want one search box that finds agents, guided
tasks, prompts, workflows and chats, so that I don't have to look on four pages.

## Where
- **Find** button at the top of the sidebar, beside **New chat**, with its keyboard hint (`#findBtn`, **Ctrl K**;
  **⌘ K** on a Mac).
- `Ctrl+K` (`⌘K` on a Mac) from anywhere, also while typing in a box.
- A centred dialog (`.find-modal`): one text box, the results below in groups.

## Inputs & controls
| Control | Effect |
|---|---|
| Text box | Filters as you type. Every word typed must appear in an item's text (the rule the Agents page uses). |
| ↑ / ↓ | Move the highlight through the results, across groups (wrapping at either end). |
| Enter / click | Picks the highlighted row (see the table below). |
| **Show all N** (a row under a group with more than five matches) | Shows the whole group; the box keeps the focus. |
| Esc / a click outside | Closes the dialog; the focus returns to the element that had it. |
| **Ask Lumen instead** (shown when nothing matches) | Closes the dialog and puts the typed text in the message box of a new chat (nothing is sent). |

## Behaviour (as implemented)
- **Groups**, in this order, at most 5 rows each until **Show all N** is picked (typing again folds them back):

  | Group | Items | Text matched | Picking it does |
  |---|---|---|---|
  | Agents | `S.assistants`: those the Agents page's **All** tab shows (Microsoft Foundry agents only once Foundry is set up, `foundryReady()`), plus any agent the person has pinned | `agentSearchText(a)`: name, tagline, description, skill titles | What **Start chat** does on the Agents page: `S.draft.assistantId`, `S.draft.access = a.access \|\| null`, home screen. |
  | Guided tasks | `S.recipes` | name, description, category | `openRecipeRunner(id)`: its question form. |
  | Prompts | `S.prompts` | title, text, topic, group | `usePrompt(p)`: the prompt lands in the message box (the open chat's, or the home screen's), with its first [blank] selected. |
  | Workflows | `S.pipelines` | name and stage names | The **Start** dialog for that workflow (`startNewRun`). |
  | Chats | `S.convs` | title and preview (the first 120 characters of the last message) | Opens the chat. |
  | Go to | Settings, Notebook, Samples, Insights, Create an agent, New guided task, Keyboard shortcuts | the label | Opens that page, drawer or dialog. |

- **Ranking** inside a group: rows whose name holds every word come before rows that match only in other text, then
  A to Z. Chats keep newest first. Groups with no match are left out.
- **Empty box**: the first row is **Start a new chat** (so `Ctrl+K`, Enter starts a new chat, as `Ctrl+K` alone did
  before), then **Recent chats** (the three newest) and **Pinned agents** (the sidebar list, `pinnedAgentIds`).
- **Nothing matches**: "Nothing matches “<text>”." and the **Ask Lumen instead** row, already highlighted.
- Each row shows the item's emoji (a chat shows its agent's), its name and one muted line: the agent's tagline, the
  task's category, the prompt's text, the workflow's stage count, or how long ago the chat was last used. Guided tasks
  carry the **Lumen only** badge where the Tasks page shows one (`needsLocalTools`).
- The dialog opens only when no other dialog is open; a second `Ctrl+K` while it is open does nothing. It is built
  with `modal()` and sits in `#modalRoot`, so the page's "is a dialog open" checks see it.
- Keys pressed in the dialog are not passed on to the page: Esc closes only the dialog, so a reply being written keeps
  going.
- Accessibility: the box is a combobox over a listbox; the highlighted row is its `aria-activedescendant`, and each
  group is a labelled `group`. The focus stays in the box while the arrows move.
- The lists come from what the browser loaded at start; one still loading simply has no rows yet (typing again
  shows it once it arrives). The page searches (Agents page, agent picker, Prompt Lab, sidebar **Search chats**) are
  unchanged.
- The keyboard shortcut list (Ctrl+/) shows Ctrl+K as "Find agents, tasks, prompts and chats (Enter on an empty box
  starts a new chat)". The **New chat** button no longer shows a keyboard hint.

## Outputs
Nothing is stored. The user lands on the chat, the form, the dialog or the message box for what they picked.

## Acceptance criteria
- Typing `status` lists the **Weekly executive status** guided task, the **Program Status Report (Contoso)** agent
  (Foundry set up) and a chat with "status" in its last message, each under its own group heading; the guided tasks
  group shows five rows and **Show all** (`e2e/find.spec.js`, `test/find-match.test.js`).
- Typing `plan health` lists **Project health check** ("health" in its name, "plan" in its category **Project plans**).
- Enter on an agent opens the home screen with that agent in the agent pill; on a guided task, its question form; on a
  workflow, its start dialog; on a chat, the chat.
- `Ctrl+K`, Enter with an empty box starts a new chat (also `e2e/chat-reply-actions.spec.js`).
- With the dialog open over a chat that is replying, Esc closes the dialog and the reply finishes.
- The dialog works from the keyboard alone (also from the **Find** button), and the focus returns to the element that
  had it; it does not open over another dialog.
- Without Foundry set up, a Contoso agent is listed only when it is pinned.
- Ranking, the five-row cut, the empty box and the Go to list: `test/find-match.test.js`.

## Limits
- Chats are matched on their title and the start of the last message, and, after a short pause, on the text of their
  messages ([84](84-search-inside-chats.md)); steps, tool details and attachment contents are not searched.
- Notebook file names are not searched (the "/" picker in the message box does that).
- Built-in prompts made from guided tasks are not listed under Prompts; the guided task itself is listed.
- Open dialogs are not refreshed when a list finishes loading; typing again picks it up.
- Microsoft Foundry agents are not found until Foundry is set up (unless pinned); the Agents page's **Microsoft
  Foundry** tab still lists them.

## Source
`public/js/find.js` (`openFind`, `pick`, `findableAgents`), `public/js/find-match.js` (`findGroups`, `rank`, `GO_TO`:
the matching, kept free of the page); `public/js/main.js` (`bindChrome`: `#findBtn`, `Ctrl+K`; `openShortcuts`;
`newChat`); `public/js/agents.js` (`agentSearchText`); `public/js/runs.js` (`startNewRun`); `public/js/home.js`
(`needsLocalTools`); `public/index.html` (`.sidebar-actions`); `public/app.css` (Find section).
Tests: `test/find-match.test.js`, `e2e/find.spec.js`.
