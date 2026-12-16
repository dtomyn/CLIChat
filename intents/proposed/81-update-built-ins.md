# 81 — Update built-in content without losing mine (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone who updates Lumen, I want improved built-in agents, guided tasks and prompts to arrive by themselves,
without losing the ones I changed or created, so that I never have to choose between better defaults and my own work.

## Today
- Built-ins are **copied** into the data folder on first run: agents from `agents/<id>.json` into
  `data/agents/<id>.json` (`folderCollection` in `lib/store.js`); guided tasks, prompts and workflows from
  `defaults/*.json` into `data/*.json` (`collection`).
- **New** built-ins in a later version are added at start-up, unless the user deleted that one (ids are remembered
  in `*.removed.json`). This already works.
- **Changed** built-ins are not picked up. If version 2 improves the instructions of an agent the install already
  has, the install keeps version 1 for ever.
- The only way to get the new text is **Settings › Advanced › Reset built-in content › Restore defaults**
  (`POST /api/reset`), which also **removes every agent, guided task and prompt the user created**: `reset()`
  deletes every file in `data/agents/` and rewrites `recipes.json` and `prompts.json` from the defaults. The dialog
  says so.
- A user can edit a built-in. Saving it goes through `upsert`, which stamps `updatedAt`. A built-in that was only
  copied in has no `updatedAt`.
- Workflows have their own upgrade path (`lib/pipeline-migrate.js`, run from the `migrate` option of `collection`),
  so they are **out of scope** here.

## Where
- At start-up, with nothing to click, for built-ins the user has not changed.
- An **Update available** mark on the card of a built-in the user has changed, on **Agents**, **Tasks** and
  **Prompts**.
- **Settings › Advanced › Restore defaults**, which becomes safe.

## Inputs & controls
| Control | Effect |
|---|---|
| **Update available** on a card | Opens a dialog showing what changed between the user's version and the new one. |
| **Use the new version** | Saves the user's version as their own copy named "<name> (my version)", then replaces the built-in with the new one. |
| **Keep mine** | Leaves it as it is and hides the mark until the built-in changes again. |
| **Restore original** in a changed built-in's **⋯** menu | Puts that one item back to how it ships. |
| **Restore defaults** | Puts every built-in back. Keeps what the user created, unless **Also remove the ones I created** is ticked. |

## Behaviour (proposed)
- **A fingerprint per built-in.** For each shipped agent, guided task and prompt, Lumen computes a short hash of its
  content (leaving out `createdAt` and `updatedAt`). It records, per item, the fingerprint of the shipped version the
  saved copy came from, in a new file `data/builtins.json`:
  `{ agents: { <id>: <hash> }, recipes: {…}, prompts: {…} }`.
  The items themselves gain no new field.
- **At start-up, for each built-in the install has:**

  | Saved copy | Shipped version | Result |
  |---|---|---|
  | Same as shipped | Either | Record the fingerprint. Nothing else. |
  | Unchanged by the user (matches the recorded fingerprint) | Has changed | Replace the saved copy with the new one. Record the new fingerprint. |
  | Changed by the user | Has not changed since it was recorded | Nothing. |
  | Changed by the user | Has changed | Keep the user's. Mark the item **Update available**. |

- **Installs from before this change** have no recorded fingerprints. For them, a saved copy with no `updatedAt` is
  treated as unchanged by the user (it was only ever copied in) and one with `updatedAt` as changed.
- **Fields the user owns are never part of this:** pinned agents, schedules, and chats are untouched. A replaced
  agent keeps its id, so chats and workflow stages that use it carry on with the new instructions.
- **Deleted built-ins stay deleted** (`*.removed.json`), as today.
- **The dialog** for a changed item shows the two versions side by side for the fields that differ: name, tagline,
  instructions, skills, starters (agents); name, description, questions, prompt text (guided tasks); title and text
  (prompts).
- **A quiet note** after a start that updated something: "12 built-in agents and prompts were updated." It appears
  once, as a toast, and never blocks.
- **Restore defaults** changes meaning: built-ins go back to how they ship and deleted built-ins return; items the
  user created are **kept**. A tick box, off by default, restores today's behaviour: "Also remove the ones I
  created." The dialog's text changes to match.

## Outputs
- `data/builtins.json` (new; absent on older installs).
- For "Use the new version": a new own item holding the user's old version.
- Routes: `GET /api/assistants` (and recipes, prompts) add `updateAvailable: true` where it applies;
  `POST /api/<kind>/:id/builtin { action: 'take' | 'keep' | 'restore' }`; `POST /api/reset { removeMine: false }`.

## Acceptance criteria
- Start with data seeded from version A, change the shipped instructions of one agent, restart: that agent's saved
  copy has the new instructions.
- Same, but the user edited that agent first: their text is kept and the card shows **Update available**.
- **Use the new version** leaves two agents: the built-in with the new text, and "<name> (my version)" with theirs.
- **Keep mine** removes the mark; it stays away after a restart; it returns when the shipped version changes again.
- A built-in the user deleted does not come back after an update.
- An install with no `data/builtins.json` starts, updates the built-ins that have no `updatedAt`, and leaves the
  rest.
- **Restore defaults** with the box unticked keeps an agent the user created; with it ticked, removes it.
- Workflows are not touched by any of this.

## Build notes
1. New `lib/builtin-updates.js`: `fingerprint(item)`, `plan(saved, shipped, recorded)` returning what to do per
   item as plain data, and `apply(plan)`. `plan` is a pure function: unit-test the table above against it.
2. Call it once at start-up, after the store has loaded and added new built-ins. The store keeps its own seeding.
3. Change `reset()` in both `collection` and `folderCollection` to take `{ removeMine }` and keep non-default ids by
   default.
4. Card mark and dialog in `public/js/agents.js`, `public/js/prompts.js`, `public/js/prompt-lab.js`; the dialog can
   reuse the side-by-side layout of **See changes** (`showDiff` in `public/js/runs.js`).
5. Tests: new `test/builtin-updates.test.js`; extend `test/store.test.js` for `reset`.
6. If [79](79-backup-and-restore.md) is built, Restore defaults also makes its automatic backup first.
7. Update [14](../14-use-and-pin-agents.md), [15](../15-build-an-agent.md) and
   [17](../17-save-and-build-prompts.md): each describes **Restore defaults** as removing the user's own items.

## Open questions
- **Update silently, or ask each time?** Recommended: silently for items the user never changed, with the one-line
  note. Asking about sixty items the user never touched helps nobody.
- **Old installs: is "no `updatedAt`" a safe sign of "never edited"?** It is for agents, guided tasks and prompts,
  whose only writer besides seeding is `upsert`. Check no start-up step rewrites these lists without stamping it.
- **Should the demo sample's own items take part?** No. They are installed by `installDemo` and are not built-ins.

## Touches
`lib/builtin-updates.js` (new), `lib/store.js` (`reset`), `server.js` (start-up call),
`lib/server/routes/library.js`, `lib/server/routes/core.js` (`/api/reset`), `public/js/agents.js`,
`public/js/prompts.js`, `public/js/prompt-lab.js`, `public/js/settings.js`, `test/builtin-updates.test.js` (new),
`test/store.test.js`, `intents/14`, `intents/15`, `intents/17`.
