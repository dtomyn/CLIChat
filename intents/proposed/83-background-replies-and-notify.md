# 83 — See a running reply after a refresh, and know when it is ready (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing ([96](../96-chat-path-tests.md) first is
safer). Ground rules and how to verify: [README](README.md).

## Intent
As someone who starts a long task and goes to do something else, I want to see the reply's progress when I come back
to the chat, and to be told when it is ready, so that I don't sit watching or keep checking.

## Today
- A reply keeps running when the tab is closed or refreshed; only **Stop** ends it (`running` in
  `lib/server/chat.js`, a map from chat id to the reply's stop handle).
- The reply is streamed only to the browser request that started it (`handleChat` in
  `lib/server/routes/chat.js` writes each event to that one response). The reply is saved to the chat's file **once,
  at the end**; while it runs there is nothing on disk and nothing another request can read.
- Coming back to a chat that is still replying, the page shows an empty placeholder and asks the server every 2
  seconds whether it has finished (`waitForBackground` in `public/js/chat.js`). No text, no steps, no progress until
  the whole reply appears. ([05](../05-chat-with-lumen.md) lists this under Limits.)
- Nothing tells the user a reply has finished in a chat they are not looking at. Only chats made by a schedule are
  marked unread (`unread` is set in `lib/scheduler.js` and cleared by `openConversation`). The sidebar shows a
  dot on a chat while this page is following its reply (`S.live` in `renderConvList`).
- The page title never changes, and Lumen never asks for permission to show desktop notifications.

## Where
- Any chat that is replying when it is opened or refreshed.
- The sidebar chat list and the browser tab's title.
- **Settings › Notifications**: one switch.

## Inputs & controls
| Control | Effect |
|---|---|
| Opening a chat that is replying | Shows the reply so far (text, steps, files) and carries on live. |
| **Stop** | Works as today, from any tab. |
| **Tell me when a reply is ready** (Settings, off by default) | Asks the browser for permission once, then shows a desktop notification when a reply finishes while Lumen is not the tab in front. |

## Behaviour (proposed)
- **The server keeps the reply in progress.** For each running reply it holds the reply as built so far (the same
  object it will save) and a list of listeners. Every event goes to every listener.
- **Joining a running reply.** `GET /api/chat/:id/stream` answers with the same line-by-line format as a new reply:
  first one `snapshot` event with the reply so far (text, steps with their done state, files, approvals), then live
  events, then `done`. If the chat is not replying it answers at once with `done`.
- **The page uses it.** `waitForBackground` joins the stream instead of polling, and the reply renders exactly as a
  reply the tab started itself, including the step list and approval cards.
- **Two tabs** on the same chat both see the reply. A listener that goes away never affects the reply.
- **Saved along the way.** The reply so far is also written to the chat's file about every 10 seconds while it runs,
  marked `partial: true`, and that mark is removed at the end. If Lumen is closed mid-reply, the chat opens next time
  with what was written and a line "This reply was interrupted" with **Try again**.
- **Unread.** When a reply finishes and no page is listening to it, the chat is marked unread, as scheduled chats
  already are. The sidebar's existing unread dot shows it.
- **Tab title.** While at least one chat is unread, the title reads "(2) Lumen"; it goes back when they are opened.
- **Desktop notification**, only when the switch is on, permission was given, and the Lumen tab is hidden:
  "Reply ready" with the chat's title. Clicking it brings the tab forward and opens the chat. The notification never
  includes the reply's text. An error ends with "A reply needs your attention" instead.
- **Approvals.** A reply that stops to wait for the user's approval counts as "needs your attention" for unread, title
  and notification.

## Outputs
- `GET /api/chat/:id/stream` (new).
- `partial: true` on a reply while it is being written (absent on older files and on finished replies).
- `unread: true` on chats that finished unseen.
- `settings.notifyWhenReady` (absent means off).

## Acceptance criteria
- Start a reply, refresh the page while it is running: the text and steps written so far appear at once and the
  reply carries on to the end without a second reload.
- Open the same running chat in a second tab: both tabs show the same text as it arrives; closing one does not stop
  the reply; **Stop** in either stops it.
- Joining a chat that is not replying returns `done` straight away and the page shows the saved chat.
- Start a reply, switch to another chat, wait for it to finish: the first chat shows the unread dot and the tab
  title starts with "(1)". Opening it clears both.
- Stop the server mid-reply and start it again: the chat shows the partial text and "This reply was interrupted".
- With the switch off, the browser is never asked for notification permission.
- A chat file written by an older version (no `partial`) opens normally.

## Build notes
1. In `lib/server/chat.js`, change `running` entries from the stop handle alone to `{ ac, msg, listeners }` (keep a
   helper so the many `running.has(id)` and `running.get(id)?.abort()` callers still read naturally; search for
   `running.` across `lib/server/` first, the workflow routes use it too).
2. `runTurn`'s `out` fans out to the listeners; the request that started the turn is just the first listener.
3. The join route goes in `lib/server/routes/chat.js`; send the snapshot from `msg`, add the listener, remove it on
   `close`.
4. A timer per running reply for the periodic save; clear it at the end. Write with `touch: false`.
5. On start-up, a reply still marked `partial` gets the interrupted line (the scheduler does the same for schedules
   that were running: see the top of `start` in `lib/scheduler.js`).
6. Browser: `waitForBackground` in `public/js/chat.js` reuses the event handling in `sendMessage`
   (`public/js/streaming.js`): pull that switch into one function both call.
7. Title and notification live in one small module, driven by `refreshConvs`.
8. Tests: `test/chat-runtime.test.js` (two listeners, late joiner gets a snapshot, listener leaving, partial save);
   one browser test for refresh-while-running (make the test engine slow enough with a delay). Update
   [05](../05-chat-with-lumen.md) and [07](../07-organize-chats.md).

## Open questions
- **Notification switch on by default?** Recommended: off. A permission prompt nobody asked for is unwelcome; the
  unread dot and the tab title work with no permission at all.
- **Save along the way: every 10 seconds, or on every step?** Recommended: on a timer. It bounds the writes however
  chatty the engine is.

## Touches
`lib/server/chat.js`, `lib/server/routes/chat.js`, `server.js` (start-up check), `public/js/chat.js`,
`public/js/streaming.js`, `public/js/sidebar.js`, `public/js/settings.js`, `public/js/main.js`,
`test/chat-runtime.test.js`, a new browser test, `e2e/start-server.js` (a slow reply), `intents/05`, `intents/07`.
