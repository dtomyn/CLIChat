# 07 — Find and organize chats

## Intent
As a user with many chats, I want them titled automatically, grouped by date, searchable, and easy to pin, rename or
delete, so that I can get back to earlier work quickly.

## Where
- Sidebar **Chats**: **Search chats** box, the chat list, each chat's ⋯ menu.
- Chat header: the title (click to rename) and the ⋯ menu.
- **New chat**, and **Find** beside it (Ctrl K), which also lists chats ([75](75-find-anything.md)).

## Inputs & controls
| Control | Effect |
|---|---|
| **Search chats** | Filters the list as you type; after a short pause, with two or more characters, also lists chats that mention the words in a message ([84](84-search-inside-chats.md)). |
| Chat ⋯ › **Rename** / title click | Opens **Rename chat** (prefilled, max 80 characters); **Save** stores it. |
| Chat ⋯ › **Pin to top** / **Unpin** | Moves the chat into or out of the **Pinned** group. |
| Chat ⋯ › **Delete** / header ⋯ › **Delete chat** | Moves the chat to Deleted chats at once; the toast has **Undo** ([78](78-chat-trash.md)). |
| Header ⋯ › **Copy whole conversation** | Copies every message as "You:" / "<agent>:" blocks separated by `---`. |
| Header ⋯ › **Open notebook** | Opens the Notebook drawer ([02](02-choose-notebook-folder.md)). |
| **New chat** / Ctrl K, Enter | Clears the draft and returns to the home screen (Ctrl K opens **Find**, whose first row is **Start a new chat**). |

## Behaviour (as implemented)
- **Auto-title** (`autoTitle`): a new chat is first titled with the first 48 characters of the message (… when
  longer); then the engine's `complete` is asked for "a 2-5 word title" from the first 1,500 characters. The first
  line, stripped of quotes, `#`, `*` and a trailing full stop and cut to 60 characters, replaces it and arrives as the
  `title` event. If the engine returns nothing the fallback stays. Chats Lumen creates itself (lifecycle stages,
  scheduled runs, branches) get their own titles instead ([34](34-guided-lifecycle-runs.md),
  [18](18-schedule-prompts.md), [11](11-edit-resend-and-branch.md)).
- **List** (`renderConvList`, `GET /api/conversations`): newest activity first, grouped **Pinned**, **Today**,
  **Yesterday**, **Previous 7 days**, **Older** by `updatedAt` (pinned chats only under **Pinned**). Each row shows the
  agent's emoji and the title, plus 🕘 for a scheduled chat, a dot for unread and a live dot while this page follows
  its reply. Empty:
  "Your conversations will show up here.".
- **Search** matches, case-insensitively, the title or the preview (the first 120 characters of the last message).
  No match: "No chats match your search.".
- **Rename**: an empty title is ignored; the server keeps up to 200 characters. The open chat's header updates at once.
- **Delete**: no question first. It stops a running reply, moves `data/conversations/<id>.json` to
  `data/trash/conversations/<id>.json` (stamped `deletedAt`), discards the chat's pending approvals
  (`changesets.removeConversation` and the Foundry and workflow ones), refreshes the list and returns home if the chat
  was open. Toast **Chat deleted** with **Undo** (8 seconds; Undo does not navigate back). **Deleted chats (N)** at the
  bottom of the list (only when there is one) opens a dialog with each chat's agent, when it was deleted and the day it
  is removed, **Restore**, **Delete forever** and **Empty** (the last two ask once: "This can't be undone."). Restoring
  keeps `updatedAt`, so the chat returns to its old place (pinned if it was); approvals that were waiting are not
  brought back (their cards say the change is no longer available). Chats deleted more than 30 days ago are removed
  when Lumen starts and once a day. Deleted chats are not in the list, **Search chats**, **Find**, Insights or the
  Lumen guide's tools, because the file has left the chats folder.
- **Unread**: scheduled-run chats arrive unread, and so does a chat whose reply finished while nobody was looking at
  it (the page went away, or the person was in another chat or on the home page;
  [83](83-background-replies-and-notify.md)). While any chat is unread the tab's title reads "(N) Lumen". Opening a chat
  marks it read (`PATCH { unread: false }`). With **Settings › Notifications › Tell me when a reply is ready** on, a
  reply that finishes while the Lumen tab is hidden also shows a desktop notification naming the chat.
- A chat whose agent was deleted still opens and shows the first agent's look.

## Outputs
- `title`, `pinned` and `unread` in `data/conversations/<id>.json`; the grouped, filtered sidebar list.

## Acceptance criteria
- The first reply of a new chat ends with a `title` event, and the saved chat has that title.
- `PATCH /api/conversations/:id { pinned: true }` moves the chat to **Pinned**; `{ title }` longer than 200 characters
  is cut to 200.
- `DELETE /api/conversations/:id` moves the chat file to the trash and removes its change sets (`test/ado-integration.test.js` › discard
  writes nothing; a changed connection blocks apply; read-only chats get no proposals, which also checks that deleting
  returns 200; `test/ado-changesets.test.js` › expired proposals cannot be applied and conversations clean up).
- Unread is set for scheduled chats and cleared by `PATCH { unread: false }` (`test/schedules-api.test.js` › schedule
  API enforces permissions and runs paused checks without elevating access), and set for a reply that finished unseen
  (`test/chat-runtime.test.js`, `e2e/background-replies.spec.js`).
- Searching "budget" shows only chats whose title or last message contains it.

## Limits
- The title filter covers titles and the last message's preview; whole conversations are searched after a short pause, under **In messages** ([84](84-search-inside-chats.md), also in **Find**'s Chats group).
- Deleted chats are kept 30 days (fixed), then removed; there is no archive. Restoring does not bring back approvals that were waiting.
- Pinned chats have no manual order (newest activity first).

## Source
`public/js/sidebar.js`, `public/js/chat.js`, `public/js/main.js`, `public/js/notify.js` (`noteConvs`, `renderConvList`, `convMenu`, `renameConv`, `deleteConv`, `refreshConvs`, `renderChat` header menu, `openDeletedChats`, `loadTrash`,
`newChat`, `bindChrome`); `lib/server/chat.js` (`autoTitle`, `runTurn` `title` event, `GET|PATCH|DELETE /api/conversations`);
`lib/store.js` (`conversations.list`, `save`, `remove`, `trash`, `restore`, `trashed`, `purge`, `purgeOlderThan`); `lib/server/routes/chat.js` (trash routes); `server.js` (daily purge); `test/chat-trash.test.js`, `e2e/chat-trash.spec.js`; `tools/ado/changesets.js` (`removeConversation`).
