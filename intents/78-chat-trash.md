# 78 — Trash and undo for chats

## Intent
As someone who tidies the chat list, I want a deleted chat to be recoverable for a while, so that one wrong click
doesn't cost me a conversation I still needed.

## Where
- The chat's **⋯** menu › **Delete** (and the chat header's ⋯ › **Delete chat**).
- A toast with **Undo**.
- **Deleted chats (N)** at the bottom of the sidebar's chat list, shown only when there is at least one (and not while
  the search box has text).

## Inputs & controls
| Control | Effect |
|---|---|
| **Delete** on a chat | Moves the chat to Deleted chats straight away. No question first. |
| **Undo** on the toast (stays 8 seconds) | Puts the chat back. |
| **Deleted chats (N)** | Opens a list: title, agent, when it was deleted, and the day it will be removed. |
| **Restore** on a row | Puts that chat back (toast **Chat restored**). |
| **Delete forever** on a row | Asks once ("This can't be undone."), then removes the chat for good. |
| **Empty** | Asks once, then removes every deleted chat for good. |

## Behaviour (as implemented)
- **Delete moves the file** from `data/conversations/<id>.json` to `data/trash/conversations/<id>.json` and stamps
  `deletedAt`. Because it leaves the chats folder, the chat disappears from the sidebar, **Search chats** (including
  the search inside messages, [84](84-search-inside-chats.md)), **Find**, Insights and the Lumen guide's tools without
  any of them changing. The folder is created on first use; an install without it behaves normally.
- A reply still running in that chat is stopped, and anything waiting for approval in it is discarded. A restored chat
  shows those approval cards as "This proposed change is no longer available. Ask again to get a new one." The part of
  that reply saved along the way ([83](83-background-replies-and-notify.md)) comes back marked **Stopped**.
- **Restore** moves the file back and removes `deletedAt`. `updatedAt` is not touched, so the chat returns to its old
  place in the list, pinned if it was pinned, and is found by search again. It refuses (404) if the chat is not in the
  trash.
- **Kept for 30 days** (fixed). Chats deleted more than 30 days ago are removed when Lumen starts and once a day after
  that (the timer is cleared on shutdown). A trash file without `deletedAt` is stamped at the next clean-up pass and counts from then; it is never judged by its file time.
- **Delete forever** removes the chat's current file and any older copy of the same chat kept aside (`<id>.json.<time>.old`).
- A workflow stage's chat can be deleted and restored like any other; while it is in Deleted chats the stage behaves as
  when its chat was deleted before.
- The toast reads "Chat deleted" with **Undo**. Deleting the open chat goes to the home screen; **Undo** does not
  navigate back.
- `toast(text, icon, { ms, action })` takes an optional button (`action: { label, run }`), which makes it stay 8
  seconds unless `ms` is given.

## Outputs
- `data/trash/conversations/<id>.json`: the chat as it was, plus `deletedAt` (milliseconds).
- Routes in `lib/server/routes/chat.js`: `DELETE /api/conversations/:id` (moves to trash),
  `GET /api/conversations/trash` (`[{ id, title, assistantId, deletedAt, removesAt }]`),
  `POST /api/conversations/:id/restore`, `DELETE /api/conversations/trash/:id` and `DELETE /api/conversations/trash`
  (remove for good).

## Limits
- Replies that were still arriving when the chat was deleted are not kept.
- Approvals that were waiting are not brought back by Restore.
- The 30 days cannot be changed.

## Source
`lib/store.js` (`conversations.trash`, `restore`, `trashed`, `purge`, `purgeOlderThan`), `lib/server/routes/chat.js`,
`server.js` (`purgeTrash`), `public/js/sidebar.js` (`deleteConv`, `openDeletedChats`, `loadTrash`), `public/js/utils.js`
(`toast`), `public/js/ado-approvals.js`, `public/app.css`; tests `test/store.test.js`, `test/chat-trash.test.js`,
`e2e/chat-trash.spec.js`.
