# 05 — Chat and watch the reply stream

## Intent
As a user, I want to type a request, watch the answer appear with plain-language progress steps ("Reading
budget.xlsx…"), stop it if it goes the wrong way, and find it finished if I closed the tab, so that working with the
AI feels like a chat, not a command line.

## Where
The message box on the home screen and at the bottom of every chat; the reply area of the chat.

## Inputs & controls
| Control | Effect |
|---|---|
| Message box (placeholder "Message Lumen · type / to add a file" on home, "Message <agent>…" in a chat) | Enter sends, Shift+Enter adds a line; grows up to 280 px. |
| Send button | Disabled until there is text or a finished attachment; turns into **Stop** while a reply runs. |
| **Stop** / Esc | Stops the running reply (Esc only when no menu, dialog or drawer is open, and not while typing in another box such as the chats search). |
| **N steps completed** | Expands the list of steps the AI took. |
| **Try again** (on an error card) | Re-runs the turn ([11](11-edit-resend-and-branch.md)). |

## Behaviour (as implemented)
- **Sending** (`submit`, `sendMessage`): an empty message with attachments is sent as "Please take a look at the
  attached file(s).". A first message on the home screen creates the chat with the selected agent, access and folder
  ([06](06-control-access-and-response-mode.md), [02](02-choose-notebook-folder.md)); the URL becomes `#/c/<id>`.
- **A message goes where the page showed it.** Sending sets the address to the page it was sent from (`#/c/<id>`, or
  `#/` for a new chat) at once. A chat clicked in the sidebar that is still loading when the message is sent (the home
  page or the previous chat is still on screen) is then not drawn when it arrives (`openConversation` draws only the
  chat the address names): the page stays on the chat the message went to, and the reply carries on in view. The
  typed message is never moved into the clicked chat, since the person could not see that chat when sending.
- **Streaming**: `POST /api/chat` answers with NDJSON events: `conversation` (ids), `text`, `tool`, `tool_done`,
  `file`, `approval`, `error`, `done` (files that exist, usage) and `title`. Text is repainted once per animation
  frame with a blinking cursor; the view follows the bottom only if the user was already near it.
- **Progress steps**: each engine tool call becomes a step with an icon and a friendly label from the provider
  (`friendlyTool`, `lib/tool-labels.js`), e.g. **Reading budget.xlsx**, **Searching the web for "…"**, **Planning the
  steps**. While running, the header shows a spinner and the latest label with "…"; afterwards **N steps completed**
  with ✓ or ✗ per step. Before any text or step: **<agent> is thinking…**. Steps of helper sub-agents are hidden.
- **Files** the AI writes appear as file cards ([13](13-see-file-changes.md)); Azure DevOps proposals as Approve cards
  ([39](39-approve-ado-changes.md)). At the end a toast says **Saved <file> to your folder**.
- **One reply at a time per chat**: a second send to a running chat is refused (409 "Wait for the current reply to
  finish first."). Different chats can run at once; running chats show a live dot in the sidebar.
- **Stop** (`stopConv`): calls `POST /api/chat/:id/stop`, which aborts the engine process, and cancels the stream. The
  partial reply is saved with `stopped` and shows **Stopped**.
- **Closing the tab does not cancel**: the server keeps the engine running and saves the reply when it ends (and,
  marked partial, every 10 seconds along the way). Opening the chat again while it runs (`running: true`), after a
  refresh or in a second tab, joins the reply (`waitForBackground` → `GET /api/chat/:id/stream`): the text and steps so
  far appear at once and it carries on live; **Stop** works from any tab. A reply that finishes unseen marks its chat
  unread; a reply cut off by Lumen ending shows "This reply was interrupted" with **Try again**
  ([83](83-background-replies-and-notify.md)).
- **Deleting a chat while it replies** stops the reply, and the finished turn doesn't bring the chat back
  (`store.conversations.exists`). Access and folder changed while a reply runs are kept; a folder change also makes
  the next turn start the engine afresh from the stored history.
- **The chat's folder** must exist: if it is missing (a disconnected drive, a renamed folder) the turn is refused with
  "This chat's project folder "<name>" can't be found. Reconnect the drive or folder, or choose another folder for
  this chat, then send your message again." The chat never moves to another folder by itself. A whole drive or share
  is never a chat's folder: a message that would start or move a chat there is refused ("Choose a folder, not a whole
  drive."), and in a chat saved with one before, the turn is refused with "This chat's project folder is a whole drive
  (<path>). Choose a folder for this chat, then try again." ([02](02-choose-notebook-folder.md)). Moving a chat to
  another folder (the folder button, or the message itself) forgets the engine's memory of it, which belongs to the
  old folder ([03](03-choose-ai-engine.md)).
- **Files a reply names** become file cards only when they are inside the chat's folder, judged on the path alone
  ([61](61-local-and-private.md)).
- **Outcomes told to the AI** (applied or discarded proposals, `adoNotes`) are cleared only after a turn that went
  through, not one that failed or was stopped.
- **What the engine is told** (`buildSystemPrompt`): the agent's instructions, the user's name, that it runs inside
  Lumen for non-technical users, to answer in GitHub-flavoured Markdown, never ask the user to run terminal commands,
  call the working directory "your project folder", today's date, and optionally to end with
  "**Suggested next step:** …" ([10](10-act-on-a-reply.md)), plus active skill instructions and pinned files.
- **Memory**: the engine's own session is resumed per chat; when there is none (new engine, after a rewind, after a
  folder or agent change, or when the engine has lost it) the chat is replayed as text, naming the files attached
  to its messages ([03](03-choose-ai-engine.md)). A chat longer than that replay carries in full (the last 12 messages,
  fewer when they are very long) also gets a list of the files used earlier and an AI-written summary of its earlier
  part, kept on the chat; the reply then says "Lumen is working from a summary of the earlier part of this chat." with
  **See the summary**, or "Lumen could only see the last 12 messages for this reply." when no summary could be made
  ([82](82-long-chat-memory.md)).
- **Rendering**: `marked` (GFM) + DOMPurify + highlight.js; tables get **Copy table**, code blocks **Copy**; links open
  in a new tab ([61](61-local-and-private.md)).
- **Errors** show **Something went wrong.** with a plain-language reason and **Try again**; a failed request shows
  its own error message.
- **Reply footer**: the response mode label (when the engine reports it) and duration ("Think deeper · 14 s"); the
  cost only with **Settings › Advanced › Show the cost of each reply** and only when the engine reports it; and
  "AI-generated content may be incorrect".

## Outputs
- The chat saved as `data/conversations/<id>.json` with user and assistant messages (content, tools, files, approvals,
  error, stopped, usage, providerId; `partial` while a reply is being written, `interrupted` on one cut off by Lumen
  ending; `contextNote` on a reply written from a replay of a long chat), and `summary` on a long chat
  ([82](82-long-chat-memory.md)).
- Streamed reply, step list, file and Approve cards.

## Acceptance criteria
- A turn streams `conversation` first and `done` last; a new chat also gets `title`
  ([07](07-organize-chats.md)).
- Sending to a chat that is still replying returns 409 and changes nothing.
- After Stop, the saved reply keeps the partial text and `stopped: true`.
- Closing the browser mid-reply still saves the complete reply.
- Chat turns are exercised through `/api/chat` with a stand-in engine in `test/lifecycle-context.test.js` › pinned
  context persists, activates skills and ignores removed and outside files, and `test/ado-integration.test.js` › a
  proposal becomes an Approve card; only Apply writes, once, and the AI hears the outcome.
- In the browser, `e2e/chat-basics.spec.js` ([96](96-chat-path-tests.md)): a message and its reply appear and the chat
  is listed with its title; the event order; Stop and Esc keep the partial reply (an Esc that closes a menu doesn't
  stop); a second message mid-reply gets 409; after a refresh the reply so far shows at once and carries on to the end,
  and Stop still works; closing the page still saves the whole reply; an error card with Try again; a message sent
  while a clicked chat is still opening (made to take 1.5 seconds) stays where it was sent, from the home page (a new
  chat) or from another chat, and the page stays on it.
- `test/chat-runtime.test.js`: a lost conversation is retried once only before anything was shown; one engine keeps
  its memory; moving a chat to another folder starts afresh; a missing folder is reported and the chat isn't moved;
  outcomes are kept until a turn goes through; deleting a chat mid-reply stops it and it stays deleted; access and
  folder changed mid-reply are kept; replayed history names attached files; files outside the folder (including
  `\\server\share` paths) are dropped; long chats are replayed with a summary ([82](82-long-chat-memory.md)).

## Limits
- When the engine has no session, messages before the last 12 reach it only through the AI-written summary
  ([82](82-long-chat-memory.md)), which can leave things out.
- Stop from the browser reaches the server only once the chat has an id (after the first `conversation` event).
- A chat that is an approved lifecycle stage can't take new messages until it is sent back
  ([34](34-guided-lifecycle-runs.md)).

## Source
`public/js/composer.js`, `public/js/streaming.js`, `public/js/chat.js`, `public/js/markdown.js` (`composerHTML`, `bindComposer`, `submit`, `sendMessage`, `stopConv`, `openConversation`,
`waitForBackground`, `joinReply`, `foldEvent`, `renderChat`, `assistantInner`, `usageMeta`, `friendlyError`, `md`); `lib/server/routes/chat.js`, `lib/server/chat.js` (`handleChat`,
`runTurn`, `buildSystemPrompt`, `replayPlan`, `replayText`, `ensureSummary`, `running`, `POST /api/chat`, `POST /api/chat/:id/stop`, `GET /api/chat/:id/stream`,
`GET /api/conversations/:id`); `providers/claude-cli.js`, `providers/copilot-cli.js` (`friendlyTool`, `run`);
`lib/tool-labels.js`. Browser tests: `e2e/chat-basics.spec.js` (with the Test engine's phrases in `e2e/start-server.js`
and the steps in `e2e/chat-helpers.js`).
