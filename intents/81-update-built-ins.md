# 81 — Update built-in content without losing mine

## Intent
As someone who updates Lumen, I want improved built-in agents, guided tasks and prompts to arrive by themselves,
without losing the ones I changed or created, so that I never have to choose between better defaults and my own work.

## Where
- At start-up, with nothing to click, for built-ins the user has not changed. A quiet toast says how many were updated.
- An **Update available** mark on a built-in the user changed: on its card on **Agents** and **Tasks** (guided tasks),
  and on its row in the **Prompt Lab** (Prompts page and dialog).
- **Restore original**: in a changed built-in agent's **⋯** menu; the guided task editor (**Edit** on a changed
  built-in guided task); a restore icon on a changed built-in prompt's row in the Prompt Lab.
- **Settings › Advanced › Reset built-in content › Restore defaults**, which now keeps what the user created.

## Inputs & controls
| Control | Effect |
|---|---|
| **Update available** | Opens a dialog with the user's version and the new one side by side, for the fields that differ. |
| **Use the new version** (dialog) | Saves the user's version as their own item "<name> (my version)", then puts the shipped version in place of the built-in. Toast: "Now using the new version. Yours is saved as “<name> (my version)”." |
| **Keep mine** (dialog) | Leaves the user's version and hides the mark until the shipped version changes again. |
| **Restore original** | Asks once ("Your changes to it are not kept."), then puts that one item back to how it ships. |
| **Restore defaults** | Asks once. Every built-in goes back to how it ships and deleted built-ins return; what the user created is kept. |
| **Also remove the ones I created** (tick box in the Restore defaults dialog, off) | Also removes the user's own agents, guided tasks and prompts (the old behaviour). |

## Behaviour (as implemented)
- **A fingerprint per built-in.** `fingerprint(item)` is the first 16 hex characters of a SHA-256 of the item's JSON
  with keys sorted, leaving out `createdAt` and `updatedAt`. `data/builtins.json` records, per kind, the fingerprint of
  the shipped version each saved copy came from: `{ agents: { <id>: <hash> }, recipes: {…}, prompts: {…} }`. The
  items gain no field.
- **At start-up** (`server.js`, once, after the store has loaded and added new built-ins), `sync` plans each built-in
  the install has (`plan(saved, shipped, recorded)`, a pure function) and applies the plan:

  | Saved copy | Shipped version | Result |
  |---|---|---|
  | Same as shipped | Either | Record the fingerprint. |
  | Unchanged by the user (its fingerprint is the recorded one) | Has changed | Replace the saved copy with the shipped one (no `updatedAt` stamp), record the new fingerprint. Counted for the toast. |
  | Changed by the user | Not changed since it was recorded | Nothing. |
  | Changed by the user | Has changed | Keep theirs. Listed with `updateAvailable`. |

- **Installs from before this** have no recorded fingerprint for an item. Then a saved copy with no `updatedAt` counts
  as never changed (only ever copied in; `upsert` is the only other writer and always stamps) and is replaced if it
  differs; one with `updatedAt` counts as changed. Whether the shipped one changed since is unknown, so a changed copy
  that differs from the shipped one is marked **Update available**; **Keep mine** records the shipped fingerprint.
- **Agents saved before categories** ([76](76-agent-catalogue.md)): a saved agent with no `category` is compared as if
  it had the shipped one, the way the Agents list fills it in, so the missing field alone is never taken for the user's
  change.
- **Not part of this:** workflows (they have their own upgrade, `lib/pipeline-migrate.js`), schedules, pinned agents
  (in settings) and chats. A replaced built-in keeps its id, so chats, schedules and workflow stages that use it carry
  on with the new version. The demo sample's items are not built-ins.
- **Deleted built-ins stay deleted** (`*.removed.json`), as before; the plan skips any built-in the install does not
  have.
- **Retired built-ins** (an agent Lumen no longer ships because another one does its work, [101](101-retired-agents.md))
  are handled right after this check: a saved copy the user never changed is removed (and listed in
  `assistants.removed.json`), a changed one becomes the user's own agent under **My agents**, and the Agents page says
  so once.
- **The note** "12 built-in agents and prompts were updated." ("1 built-in agent or prompt was updated.") shows once
  per start as a toast (6 seconds), from `builtinsUpdated: { count, at }` in `GET /api/status`; the page remembers `at`
  in `localStorage` so a reload does not repeat it. A start that updated nothing sends no note.
- **The dialog** compares, for agents: Name, Description (tagline), Instructions, Capabilities (skill titles),
  Starter prompts; guided tasks: Name, Description, Questions (labels), Prompt text; prompts: Title, Prompt. Lists show
  one entry per line. When only other fields differ (icon, colour, access), it says so instead of a table.
- **Use the new version** writes the copy before replacing the built-in. The copy keeps every field of the user's
  version (category, skills, access…) except the id, `builtin`, `order` and the time stamps, so it is the user's own
  (it appears under **My agents** / **Your saved prompts**). When the user's version is the same as the shipped one,
  no copy is made.
- **Restore defaults** writes every shipped built-in back and clears `*.removed.json`; the user's own items stay (after
  the built-ins in a list file). With the box ticked it first removes everything, as before. A list that cannot be read
  is left unchanged and the restore fails, rather than losing the user's items. The fingerprints are then recorded, so
  nothing is marked afterwards. Workflows are not touched. A backup of what was there is saved first
  (`data/backups/before-reset-<time>.zip`, [79](79-backup-and-restore.md)); if it can't be saved nothing is reset.
- `customized` and `updateAvailable` are worked out when listed and never stored: the server drops them from saved
  bodies.

## Outputs
- `data/builtins.json` (absent on older installs until the first start with this version).
- For **Use the new version**: a new own item holding the user's old version.
- Routes: `GET /api/assistants`, `/api/recipes`, `/api/prompts` add `customized: true` (a built-in the user changed)
  and `updateAvailable: true` where they apply; `GET /api/<kind>/:id/builtin` → `{ name, kind, updateAvailable,
  changes: [{ field, mine, shipped }] }`; `POST /api/<kind>/:id/builtin { action: 'take' | 'keep' | 'restore' }` →
  `{ ok, copy? }` (404 for an id that is not a built-in, 400 for another action); `POST /api/reset { removeMine }`
  (`removeMine` defaults to false) → `{ ok, backup }`; `GET /api/status` adds `builtinsUpdated` after a start that updated something.

## Acceptance criteria
- A saved agent from an older version, unchanged by the user, gets the shipped instructions at the next start
  (`test/builtin-updates.test.js`).
- Same, but edited by the user first: their text is kept and the agent is listed with `updateAvailable`.
- **Use the new version** leaves two agents: the built-in with the new text, and "<name> (my version)" with theirs.
- **Keep mine** removes the mark; it stays away after a restart; it returns when the shipped version changes again.
- A built-in the user deleted does not come back after an update.
- An install with no `data/builtins.json` starts, updates the built-ins that have no `updatedAt`, and leaves the rest.
- **Restore defaults** unticked keeps an agent, guided task and prompt the user created; ticked, removes them
  (`test/store.test.js`, `test/builtin-updates.test.js`).
- Workflows are not touched by any of this.
- In the browser: the mark, the dialog, both choices, **Restore original** from the ⋯ menu and the Restore defaults
  dialog (`e2e/builtin-updates.spec.js`).

## Limits
- Built-in prompts cannot be edited from the Prompt Lab, so their mark only appears for a prompt changed another way
  (for example through the API or by hand in `data/prompts.json`).
- Guided tasks have no ⋯ menu, so **Restore original** is in their editor instead.
- On an install from before this, a built-in the user changed is marked **Update available** even if the shipped
  version has not changed since they changed it (nothing recorded says which version they started from).
- A field the user did not change is not merged: **Use the new version** takes the whole shipped item, and **Keep
  mine** keeps the whole of theirs.

## Source
`lib/builtin-updates.js` (`fingerprint`, `plan`, `apply`, `sync`, `annotate`, `compare`, `decide`), `lib/store.js`
(`builtins`; `put`, `shipped` and `reset({ removeMine })` in `collection` and `folderCollection`), `server.js`
(start-up `sync`), `lib/server/state.js` (`builtinsUpdated`), `lib/server/routes/library.js` (listing flags,
`/:id/builtin`), `lib/server/routes/core.js` (`/api/reset`, `/api/status`), `public/js/builtin-updates.js`
(`updateMarkHTML`, `openBuiltinUpdate`, `restoreOriginal`), `public/js/agents.js`, `public/js/prompts.js`,
`public/js/prompt-lab.js`, `public/js/settings.js` (Restore defaults dialog), `public/js/main.js` (`builtinsNote`),
`public/app.css` (`.update-mark`, `.builtin-diff`); tests `test/builtin-updates.test.js`, `test/store.test.js`,
`test/request-guard.test.js`, `e2e/builtin-updates.spec.js`.
