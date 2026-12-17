# 84 — Search inside chats

## Intent
As someone looking for something Lumen told me last month, I want search to look inside the messages, so that I can
find a chat by what was said and not only by its title.

## Where
The sidebar's **Search chats** box and the results under it, and the **Chats** group of **Find**
([75](75-find-anything.md), Ctrl K).

## Inputs & controls
| Control | Effect |
|---|---|
| Typing in **Search chats** | At once: filters by title and preview ([07](07-organize-chats.md)). 250 ms after the last key, with 2 or more characters: adds a group **In messages**. |
| A result under **In messages** | Opens that chat, scrolls to the message and highlights it for a moment. |
| Clearing the box | Returns to the normal list. |
| Typing in **Find** | Chats found by what was said are added to the **Chats** group after the title matches (same 250 ms pause); picking one opens the chat at that message. |

## Behaviour (as implemented)
- **Two steps, so typing stays instant.** Titles filter in the browser on every key. 250 ms after the last key
  (`onSearchInput` in `public/js/sidebar.js`; `searchInside` in `public/js/find.js`) the page asks
  `GET /api/conversations/search?q=<text>`. A counter makes the latest answer win; an older one arriving late is
  ignored. One character runs no request.
- **What is searched** (`lib/server/chat-search.js`): the text of every message (the user's and Lumen's) and the file
  names a reply saved. Steps, tool details and attachments' contents are not searched.
- **How it matches:** every word typed (split on spaces, at most 200 characters of query) must appear in the same
  message, ignoring case and accents. No special syntax.
- **Results:** one row per chat, newest chat first, at most 30 (`truncated` is true when more matched; the sidebar then
  says so). A row shows the title, when the chat was last used and one excerpt of about 120 characters around the first
  match in the **newest** matching message, with the matched words in bold. A chat with other matching messages says
  "+3 more in this chat". The excerpt is cut from the original text, escaped, and only then are the `<b>` marks added.
- **No double rows:** a chat the title filter already lists is not repeated under **In messages** when the match is in
  its last message; when the match is in an older message it appears there with the excerpt. The same rule applies in
  **Find**, where an excerpt is shown as plain text under the title.
- **Opening a result** goes to `#/c/<id>` and scrolls to the matched message (`S.jumpTo`, read by `jumpToFound` in
  `public/js/chat.js`), which is shaded for about 2.5 seconds (`.msg-found`). If the message is gone, the chat simply
  opens. The address does not carry the message id.
- **Speed.** The server keeps the searchable text of each chat in memory, keyed by the file's modified time and size,
  and reads only files that changed since the last search; chats whose file is gone are dropped. The first search after
  start reads every chat once.
- **Nothing matches:** "No chats mention “<text>”." (when the title filter also lists nothing).

## Outputs
`GET /api/conversations/search?q=<text>` returns
`{ results: [{ id, title, updatedAt, messageId, excerpt, more, last }], truncated }`. `last` is true when the shown
message is the chat's last message (used to avoid double rows). Nothing is stored. The route sits behind
`allowedRequest()` like every API route, so a request from another site is refused.

## Limits
- Word matching only: no phrases, no spelling variants, no ranking beyond newest chat first.
- Each chat shows one excerpt, from its newest matching message.
- Steps, tool details and attachment contents are not searched; file names are.
- Find's open dialog is not re-run when the chat list changes; typing again does.
- Chats deleted from the sidebar are gone for good ([07](07-organize-chats.md)), so they are not searched; there is no
  trash yet.
- No "find in this chat" box: the browser's own Ctrl F covers a chat that is open.

## Source
`lib/server/chat-search.js` (`search`, `excerptOf`, `fold`), `lib/server/routes/chat.js` (`GET /api/conversations/search`),
`public/js/sidebar.js` (`onSearchInput`, `openHit`, `renderConvList`), `public/js/main.js` (`bindChrome`),
`public/js/find.js` and `public/js/find-match.js` (`hitRows`, `plainExcerpt`), `public/js/chat.js` (`jumpToFound`),
`public/js/state.js` (`jumpTo`), `public/app.css` (`.msg-hit`, `.hit-excerpt`, `.msg-found`).
Tests: `test/chat-search.test.js`, `test/find-match.test.js`, `e2e/search-in-chats.spec.js`.
