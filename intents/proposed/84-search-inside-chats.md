# 84 — Search inside chats (proposed)

**Status:** proposed, not built · **Size:** S–M · **Needs first:** nothing. If
[75](../75-find-anything.md) is built, its Chats group uses this too. Ground rules and how to verify:
[README](README.md).

## Intent
As someone looking for something Lumen told me last month, I want search to look inside the messages, so that I can
find a chat by what was said and not only by its title.

## Today
- The sidebar's **Search chats** box (`#searchInput`, wired in `bindChrome` in `public/js/main.js`) filters the list
  in the browser (`renderConvList` in `public/js/sidebar.js`, using `S.search`).
- It matches the chat's **title** and its **preview**, which is the first 120 characters of the last message
  (`conversations.list()` in `lib/store.js`). The rest of the chat is not searched.
  ([07](../07-organize-chats.md) lists this under Limits.)
- Chats are one JSON file each in `data/conversations/`. Each message has an `id`, a `role` and `content`; replies
  also have `files`.
- A chat page can already scroll to one message: messages carry `data-mid`, and the notebook drawer jumps to one
  (`data-jump-message` in `bindChrome`).

## Where
The sidebar's **Search chats** box and the results under it.

## Inputs & controls
| Control | Effect |
|---|---|
| Typing in **Search chats** | At once: filters by title and preview, as today. After a short pause, with 2 or more characters: adds a group **In messages**. |
| A result under **In messages** | Opens that chat, scrolls to the message and highlights it for a moment. |
| Clearing the box | Returns to the normal list. |

## Behaviour (proposed)
- **Two steps, so typing stays instant.** Titles filter in the browser on every key, as today. 250 ms after the last
  key, the page asks the server to search message text; an older answer that arrives late is ignored.
- **What is searched:** the text of every message (the user's and Lumen's) and the names of files a reply saved.
  Steps, tool details and attachments' contents are not searched.
- **How it matches:** every word typed must appear in the same message, ignoring case and accents. No special
  syntax.
- **Results:** one row per chat, newest first, at most 30. Each row shows the chat's title, when it was last used,
  and one excerpt of about 120 characters around the first match with the matched words in bold. A chat with several
  matching messages says "+3 more in this chat".
- Chats already shown by the title filter are not repeated under **In messages** unless the match is in an older
  message; then they appear there with the excerpt.
- **Opening a result** goes to `#/c/<id>` and scrolls to the matched message. If the message is no longer there, the
  chat simply opens.
- **Speed.** The server keeps the searchable text of each chat in memory, keyed by the file's modified time, and
  reads only files that changed since the last search. The first search after start reads every chat once.
- Deleted chats ([78](78-chat-trash.md)) are not searched.
- **Nothing matches:** "No chats mention "<text>"."

## Outputs
`GET /api/conversations/search?q=<text>` returns
`{ results: [{ id, title, updatedAt, messageId, excerpt, more }], truncated }`. Nothing is stored.

## Acceptance criteria
- A chat titled "Weekly notes" whose fourth message says "the vendor asked for a two-week extension" is found by
  typing `vendor extension`, and the excerpt shows both words in bold.
- Clicking the result opens the chat scrolled to that message.
- Typing one character runs no server search.
- With 500 chats, the second search answers in well under a second (the first may take longer).
- Editing a chat and searching again finds the new text (the cached text is refreshed for that file only).
- The search text is sent in the query of a request to `127.0.0.1` only, and the route is refused for requests from
  another site.
- An excerpt never contains raw HTML from a message: it is escaped before the bold marks are added.

## Build notes
1. New `lib/server/chat-search.js`: `search(q, limit)`. Normalise text once per message (lower case, accents
   removed with `normalize('NFD')`). Cache `{ mtimeMs, title, updatedAt, messages: [{ id, text }] }` per file.
2. Route in `lib/server/routes/chat.js`: handle `rid === 'search'` before the `:id` routes.
3. `renderConvList` gains the **In messages** group; keep the request and its "latest wins" counter in
   `public/js/sidebar.js`.
4. Scrolling to a message: `openConversation(id)` takes an optional message id, or the hash carries it
   (`#/c/<id>?m=<mid>`); reuse the scroll used for `data-jump-message`.
5. Tests: new `test/chat-search.test.js` (all words, accents, excerpt, cache refresh, limit) and a browser test.
6. Update [07](../07-organize-chats.md).

## Open questions
- **Search a chat's attached file names too?** Recommended: yes for names (cheap), no for contents.
- **A "find in this chat" box inside an open chat?** Left out: the browser's own Ctrl+F covers a chat that is open.

## Touches
`lib/server/chat-search.js` (new), `lib/server/routes/chat.js`, `public/js/sidebar.js`, `public/js/chat.js`,
`public/js/router.js` (if the hash carries the message), `public/app.css`, `test/chat-search.test.js` (new), a new
browser test, `intents/07`.
