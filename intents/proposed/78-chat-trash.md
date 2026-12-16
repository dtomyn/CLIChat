# 78 — Trash and undo for chats (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone who tidies the chat list, I want a deleted chat to be recoverable for a while, so that one wrong click
doesn't cost me a conversation I still needed.

## Today
- The chat's **⋯** menu has **Delete** (`convMenu` and `deleteConv` in `public/js/sidebar.js`). It asks "Delete this
  chat? This can't be undone. Files it created in your project folder are kept."
- `DELETE /api/conversations/:id` (`lib/server/routes/chat.js`) stops a reply that is still running, removes the
  chat's file for good (`conversations.remove` in `lib/store.js` deletes `data/conversations/<id>.json`), and removes
  anything waiting for approval in that chat (`changesets.removeConversation`, `foundryApprovals.removeConversation`,
  `workflowProposals.removeConversation`).
- A workflow stage keeps the id of its chat (`stage.conversationId`, see `lib/server/stage-chats.js`), and a schedule
  keeps the id of the chat its last run made (`lastConversationId`).
- `toast()` in `public/js/utils.js` shows text for 2.8 seconds and cannot carry a button.
- Everything that lists chats reads `data/conversations/*.json`: the sidebar (`conversations.list()`), Insights
  (`lib/server/insights.js`) and the Lumen guide's tools (`tools/lumen-mcp.js`).

## Where
- The chat's **⋯** menu › **Delete**.
- A toast with **Undo**.
- **Deleted chats** at the bottom of the sidebar's chat list, shown only when there is at least one.

## Inputs & controls
| Control | Effect |
|---|---|
| **Delete** on a chat | Moves the chat to Deleted chats straight away. No question first. |
| **Undo** on the toast (stays 8 seconds) | Puts the chat back. |
| **Deleted chats (N)** | Opens a list: title, agent, when it was deleted, and the day it will be removed. |
| **Restore** on a row | Puts that chat back. |
| **Delete forever** on a row | Asks once, then removes the chat for good. |
| **Empty** | Asks once, then removes every deleted chat for good. |

## Behaviour (proposed)
- **Delete moves the file** from `data/conversations/<id>.json` to `data/trash/conversations/<id>.json` and stamps
  `deletedAt`. Because it leaves the folder, the chat disappears from the sidebar, search, Insights and the Lumen
  guide without any of them changing.
- **As today**, a reply still running in that chat is stopped, and anything waiting for approval in it is discarded.
  A restored chat therefore shows those approval cards as no longer available (check what `ado-approvals.js` and the
  Foundry and workflow cards show when their pending item is gone, and make it a plain sentence if it is not).
- **Restore** moves the file back and removes `deletedAt`. `updatedAt` is not touched, so the chat returns to its old
  place in the list, pinned if it was pinned.
- **Kept for 30 days.** Chats deleted more than 30 days ago are removed when Lumen starts and once a day after that.
- **Chats of a workflow run** can be deleted and restored like any other. While its chat is in Deleted chats, the
  stage behaves as it does today when its chat has been deleted.
- **Delete forever** and **Empty** are the only steps that ask first, and say "This can't be undone."
- The toast reads "Chat deleted" with **Undo**. Deleting the open chat goes to the home screen, as today; **Undo**
  does not navigate back.

## Outputs
- `data/trash/conversations/<id>.json`: the chat as it was, plus `deletedAt` (a time in milliseconds).
- Routes, all in `lib/server/routes/chat.js`:
  - `DELETE /api/conversations/:id` now moves to trash.
  - `GET /api/conversations/trash` returns `[{ id, title, assistantId, deletedAt, removesAt }]`.
  - `POST /api/conversations/:id/restore`.
  - `DELETE /api/conversations/trash/:id` and `DELETE /api/conversations/trash` remove for good.

## Acceptance criteria
- Deleting a chat removes it from the sidebar at once and shows a toast with **Undo**; clicking **Undo** within 8
  seconds puts it back in the same group, with the same messages.
- After a delete, `data/conversations/<id>.json` is gone and `data/trash/conversations/<id>.json` exists.
- A deleted chat is not found by **Search chats**, is not counted in **Insights**, and is not listed by the Lumen
  guide.
- **Deleted chats** lists it with the date it will be removed; **Restore** returns it; **Delete forever** asks, then
  removes the file.
- A chat whose `deletedAt` is 31 days old is removed at the next start; one that is 29 days old is kept.
- Deleting a chat that is replying stops the reply (as today).
- An install with no `data/trash` folder starts and behaves normally.

## Build notes
1. `lib/store.js`: add `conversations.trash(cid)`, `restore(cid)`, `trashed()`, `purge(cid?)` and
   `purgeOlderThan(ms)`. Move files with a rename, using the store's retry for Windows file locks (see `writeJson`).
   Keep `remove` for the permanent delete.
2. Routes: handle `rid === 'trash'` before the `:id` routes so "trash" is never read as a chat id.
3. Call `purgeOlderThan` at start-up in `server.js` beside the other start-up work, and from a daily timer that is
   cleared on shutdown.
4. `toast(text, icon, { action })` in `public/js/utils.js`: an optional button and a longer stay when there is one.
5. `deleteConv` and a new `openDeletedChats` in `public/js/sidebar.js`; the row at the end of `renderConvList`.
6. Tests: `test/store.test.js` (move, restore, purge by age), a route test beside `test/chat-runtime.test.js`, and
   one browser test (delete, undo, restore from the list). Update [07](../07-organize-chats.md).

## Open questions
- **Ask before deleting?** Recommended: no. With **Undo** and a 30-day trash the question only adds a click.
- **How long to keep.** Recommended: 30 days, fixed. A setting can come later if someone asks.
- **Should restoring bring back approvals that were waiting?** Recommended: no. A change proposed days ago should be
  proposed again against the current state.

## Touches
`lib/store.js`, `lib/server/routes/chat.js`, `server.js` (start-up purge), `public/js/sidebar.js`,
`public/js/utils.js` (`toast`), `public/app.css`, `test/store.test.js`, a new route test, a new
`e2e/chat-trash.spec.js`, `intents/07`.
