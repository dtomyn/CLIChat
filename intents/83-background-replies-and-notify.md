# 83 — See a running reply after a refresh, and know when it is ready

## Intent
As someone who starts a long task and goes to do something else, I want to see the reply's progress when I come back
to the chat, and to be told when it is ready, so that I don't sit watching or keep checking.

## Where
- Any chat that is replying when it is opened, refreshed or opened in a second tab.
- The sidebar chat list (the unread dot) and the browser tab's title.
- **Settings › Notifications**: **Tell me when a reply is ready**.

## Inputs & controls
| Control | Effect |
|---|---|
| Opening a chat that is replying | Shows the reply so far (text, steps with their done state, files, Approve cards) at once and carries on live. |
| **Stop** / Esc | Works as before, from any tab showing the reply. |
| **Tell me when a reply is ready** (Settings, off unless turned on) | Turning it on asks the browser for permission (only then). If the browser says no it stays off, with a toast saying to allow notifications in the browser's site settings. **Save** stores it. |

## Behaviour (as implemented)
- **The server keeps the reply in progress.** Each entry of `running` (`lib/server/chat.js`) is a `Reply`: its stop
  handle (`abort()`, so `running.get(id)?.abort()` still stops it), the reply as built so far (`msg`, the object that is
  saved at the end) and its listeners. Every event goes to every listener; a listener that fails or goes away never
  affects the reply. The page that sent the message is the first listener.
- **Joining a running reply.** `GET /api/chat/:id/stream` answers in the same line-by-line format as `POST /api/chat`:
  first one `snapshot` event (`message`: id, text, steps with `ok`, files, approvals, error; `null` while the turn is
  still checking the chat's folders), then the live events, then `done` and, for a new chat, `title`. A chat that is
  not replying (or an unknown id) gets `{"type":"done"}` at once. Leaving (closing the tab) only removes the listener.
- **The page uses it.** Opening a chat whose `running` is true (`openConversation` → `waitForBackground` →
  `joinReply` in `public/js/streaming.js`) joins the stream. Events are folded by the same `foldEvent` that
  `sendMessage` uses, so a joined reply renders exactly like one the tab started, steps and Approve cards included.
  When the stream ends the page reads the saved chat again and shows it as saved (a chat that had already finished
  just shows the saved chat). If the chat is still replying then (the connection dropped, or another tab started a new
  reply) the page joins again, waiting longer each time a join brings nothing (1, 2, 4… up to 30 seconds). A dropped
  connection never counts as the reply finishing. A joined reply that is stopped ends when the server saves it as stopped (`done` carries
  `stopped: true`); if the server doesn't answer within 5 seconds the page stops following it anyway.
- **Two tabs** on the same chat both see the reply as it arrives; closing either does not stop it; **Stop** in either
  stops it.
- **Saved along the way.** While a reply runs, the reply so far is written to the chat's file every 10 seconds
  (`options.partialSaveMs`), only when something changed, marked `partial: true`, with `updatedAt` left alone and never
  for a chat deleted meanwhile. The final save replaces it without the mark. A chat deleted mid-reply (deleting stops
  the reply) that is restored from Deleted chats shows the partial reply as **Stopped**. A page opened meanwhile shows the partial
  reply until the snapshot arrives. Closing Lumen normally (Ctrl+C) still stops replies so each is saved as **Stopped**.
- **Interrupted.** When Lumen starts (`markInterrupted`, called from `server.js` before anything can run), a reply still
  marked `partial` (Lumen was ended without finishing it) keeps what was written, loses the mark and gets
  `interrupted: true`; the chat shows "This reply was interrupted." with **Try again** (which replaces the reply, like
  Retry). Only files that mention `partial` are read in full; their place in the chat list is kept.
- **Unread.** A reply started from a chat page that finishes when no page is listening any more (the tab was closed or
  refreshed and nobody opened the chat) marks the chat `unread: true`. A stopped reply never does (Stop, deleting the
  chat, or closing Lumen are the person's own doing). A reply a page is still following finishes as
  read in the chat being looked at; in any other chat (the person moved to another chat or the home page) the page
  marks it unread itself (`replyFinished`, `PATCH { unread: true }`), only for a reply the server says has ended (not a
  refused send or a lost connection). Scheduled chats were already created unread
  ([18](18-schedule-prompts.md)); replies Lumen starts by itself for workflow stages and hand-offs are left as before
  (the Lifecycle page has its own badge). Opening a chat marks it read, as before.
- **Watching replies the page isn't following.** `GET /api/conversations` marks chats replying to a message sent from a
  chat page with `running: true` (not Lumen's own turns for schedules and workflow stages); while one is listed that
  the page isn't following, the page asks for the list again every 3 seconds until it ends, so the unread dot and the
  title appear without a reload. If the list can't be read it tries again later and later, up to once a minute.
- **Tab title** (`noteConvs`, `public/js/notify.js`, after every fresh chat list and at start): "(2) Lumen" while two
  chats are unread, "Lumen" when none are.
- **Desktop notification**, only when the switch is on, the browser allows it and the Lumen tab is hidden: "Reply
  ready" with the chat's title, for a chat that has just become unread or a reply that finished in the chat open in the
  hidden tab. A reply that ended with an error, or with an Approve card waiting, says "A reply needs your attention"
  instead (`attention: true` in the chat list for an unread chat whose last reply has an error or approvals). The
  notification never includes the reply's text. Clicking it brings the tab forward and opens the chat. With the switch
  off the browser is never asked for permission.

## Outputs
- `GET /api/chat/:id/stream` (NDJSON: `snapshot`, live events, `done`).
- `partial: true` on a reply while it is being written (absent on older files and on finished replies);
  `interrupted: true` on a reply cut off by Lumen closing.
- `unread: true` on chats that finished unseen; `running: true` and `attention: true` in `GET /api/conversations`.
- `done.message.stopped` when the reply was stopped.
- `settings.notifyWhenReady` (absent means off; `PUT /api/settings` accepts only true or false).

## Acceptance criteria
- `test/chat-runtime.test.js`: a page that joins gets the reply so far first, then the same live events as the starting
  page, and both end with `done`; the chat list says the chat is replying; joining a chat that is not replying answers
  `done` at once; a listener that leaves never affects the reply, and Stop asked for while another page is joined ends
  both streams with `stopped: true`; the reply is saved along the way with `partial: true` and the mark goes at the end
  (one reply, not two); a `partial` reply becomes `interrupted` at the next start with its text and `updatedAt` kept,
  and older files are untouched; a reply that ends with no page listening marks the chat unread, one a joined page saw
  doesn't, and an error that ends unseen is listed with `attention`; the notification setting is a yes or no; a reply stopped
  from its page or by closing Lumen is not unread; Lumen's own turns aren't listed as running; a chat deleted mid-reply
  and restored shows the partial reply as stopped.
- `e2e/background-replies.spec.js`: after a refresh mid-reply the step and the text so far appear at once and the reply
  carries on to the end without a second reload; two tabs both see the reply, closing one doesn't stop it, Stop in the
  other does; joining a chat that is not replying answers `done` and the page shows the saved chat; a reply that
  finishes while another chat is open shows the unread dot and "(1) Lumen", and opening it clears both; a reply whose
  page went away is unread when Lumen is opened again; with the switch off the browser is never asked; with it on and
  the tab hidden, "Reply ready" names the chat, and an error says "A reply needs your attention".
- `e2e/chat-basics.spec.js` › after a refresh mid-reply the chat shows the reply so far and carries on to the whole reply.

## Limits
- The reply is saved along the way every 10 seconds, so a reply cut off by Lumen ending abruptly loses at most the last
  10 seconds of text. Closing Lumen normally saves it as **Stopped** instead of interrupted.
- The page follows the list of running chats by asking every 3 seconds, not by being told.
- While the Lumen tab is hidden the browser pauses redrawing it; the reply shows up to date when the tab comes back.
- Notifications need the Lumen tab to be open (hidden is fine); nothing is shown when no Lumen page is open.
- Replies Lumen starts by itself for workflow stages don't mark their chats unread.
- Each tab following a reply decides on its own: a tab where the chat isn't open marks it unread even when another tab
  shows it (the dot goes when the chat is next opened).
- A reply both interrupted and failed shows only the error card's **Try again**.

## Source
`lib/server/chat.js` (`Reply`, `running`, `runTurn`, `takeTurn` partial save, `markInterrupted`, `options`);
`lib/server/routes/chat.js` (`handleChat`, `joinReply`, `GET /api/chat/:id/stream`, `running` in
`GET /api/conversations`); `lib/store.js` (`conversations.list` `attention`, `conversations.restore`); `lib/server/routes/core.js`
(`notifyWhenReady`); `server.js` (start-up `markInterrupted`); `public/js/streaming.js` (`sendMessage`, `readEvents`,
`foldEvent`, `finishReply`, `joinReply`, `stopConv`); `public/js/chat.js` (`openConversation`, `waitForBackground`,
interrupted line in `assistantInner`); `public/js/notify.js` (`noteConvs`, `replyFinished`, `askToNotify`);
`public/js/sidebar.js` (`refreshConvs`); `public/js/settings.js` (Notifications switch); `public/js/main.js` (`boot`);
`public/app.css` (`.msg-meta.interrupted`); `test/chat-runtime.test.js`; `e2e/background-replies.spec.js`,
`e2e/chat-basics.spec.js`, `e2e/start-server.js` ("Take n seconds with a step").
