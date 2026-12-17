# 11 — Edit and resend, rewind, and branch a chat

## Intent
As a business analyst, I want to fix or rephrase a message I already sent, get a fresh answer to the same question, or
try an alternative in a separate copy of the chat, so that I can correct course without losing a good thread.

## Where
- User messages: **Edit** ("Edit and resend") on hover, which turns the bubble into a text box with **Cancel** and
  **Save & send**.
- Replies: **Retry** ("Replace this reply with a new one"), **Branch** ("Continue from here in a new chat"); a failed
  reply's error card has **Try again**.
- The dialog **Replace the rest of this chat?** and the banner **Branched from <chat>** at the top of a branch.

## Inputs & controls
| Control | Effect |
|---|---|
| **Edit** → **Save & send** (or Enter) | Resends the edited text from that message; Shift+Enter adds a line, Esc or **Cancel** leaves edit mode. |
| **Retry** / **Try again** | Resends the user message before that reply, unchanged. |
| **Branch** on a reply | Copies the chat up to and including that reply into a new chat and opens it. |
| **Replace the rest of this chat?** | Shown when later turns would be lost: **Cancel**, **Branch instead**, **Replace**. |
| **Branched from** link | Opens the original chat. |

## Behaviour (as implemented)
- **Rewind** (`rewind`): the message being resent keeps its original attachments. If no later user message exists the
  resend happens at once; otherwise the dialog asks "Everything after this message will be replaced. Want to branch
  instead?".
- **Replace** sends the text with `truncateFrom: <message id>`. The server drops that message and everything after it
  and forgets the engine's own session (`conv.sessions = {}`), so the next turn replays the stored history
  (`replayPlan`, `replayText`) instead of the engine remembering the dropped turns. A summary of the earlier
  conversation that covered a dropped message is thrown away too, and made again from what remains when needed
  ([82](82-long-chat-memory.md)).
- **Branch instead** forks the chat up to the message just before the edited one (an empty branch when it was the
  first message) and sends the new text there; the original is unchanged.
- **Fork** (`POST /api/conversations/:id/fork` `{ uptoMessageId }`): a new chat with the same agent, access, folder,
  pinned files, other folders ([02](02-choose-notebook-folder.md)) and chat skills (such as Azure DevOps on a hand-off chat), title `<title> (branch)`, a deep copy of the messages up to and including `uptoMessageId` with new ids,
  no feedback and a `copied` flag, no engine sessions, and `forkedFrom: { id, messageId, title }`. The chat's summary
  of its earlier conversation goes with it only when the message the summary ends at is in the branch (pointing at the
  branch's copy) ([82](82-long-chat-memory.md)). A message no longer
  in the chat is refused ("That message isn't in this chat any more."), and so is a chat whose project folder is a
  whole drive, saved before Lumen refused them ("This chat's project folder is a whole drive (<path>). Choose a folder
  for this chat, then try again.", [02](02-choose-notebook-folder.md)). The app opens the branch and shows "Branched
  into a new chat".
- **Branched from** links to the source chat; if it was deleted the stored title shows in italics ("a deleted chat" if
  none).
- Edit, Retry and Branch do nothing while that chat's reply is running; the server also refuses a rewind or new turn
  while one runs ("Wait for the current reply to finish first.").
- A chat that is an approved lifecycle stage refuses new turns ("Send this approved stage back before changing it.")
  ([34](34-guided-lifecycle-runs.md)).
- Copied messages are skipped by **Insights**, so a branch does not double-count usage ([19](19-see-usage-insights.md)).

## Outputs
- The same chat with the tail replaced by the new exchange, or a new chat `<title> (branch)` with the banner.

## Acceptance criteria
- Editing the last user message resends at once with no dialog; the old message and reply are gone after reload.
- Editing an earlier message asks **Replace the rest of this chat?**; **Replace** removes every later turn; **Branch
  instead** leaves the original intact and continues in a new chat.
- **Retry** produces a new reply to the same text and attachments, replacing the old reply.
- **Branch** on a reply creates `<title> (branch)` with the messages up to that reply, the same pins and no 👍/👎.
- Forking with an unknown message id returns 400.
- Each line above, plus **Cancel** and Esc in the edit box, the engine being given only the earlier conversation after
  **Replace**, and the **Branched from** link, has a browser test in `e2e/chat-edit-branch.spec.js` (Retry and Try
  again in `e2e/chat-reply-actions.spec.js` and `e2e/chat-basics.spec.js`) ([96](96-chat-path-tests.md)).

## Decisions
- Rewind clears the engine session and replays stored history rather than trying to rewind the CLI's own session
  (plan 02).

## Limits
- The replay after a rewind or in a branch sends only the last 12 messages in full; earlier ones reach the engine
  through the AI-written summary ([82](82-long-chat-memory.md)), which can leave things out.
- A retry is a plain resend of the same message and attachments; the engine isn't told it is a retry.

## Source
- `public/js/chat.js`, `public/js/chat-clicks.js`, `public/js/chat-actions.js`, `public/js/streaming.js`: `msgHTML` (edit box, **Edit**), `assistantInner` (**Retry**, **Branch**, **Try again**), `chatClicks`,
  `renderChat` (Enter/Esc in the edit box), `setEditing`, `saveEdit`, `rewind`, `forkConversation`, `openBranch`,
  `branchFrom`, `branchAndSend`, `forkedFromHTML`, `sendMessage` (`truncateFrom`).
- `lib/server/routes/chat.js`, `lib/server/chat.js`, `lib/server/insights.js`: `handleChat`, `runTurn` (`truncateFrom`, sessions and summary reset), `replayPlan`, `POST
  /api/conversations/:id/fork`, `insights` (`copied`).
- Browser tests: `e2e/chat-edit-branch.spec.js`, `e2e/chat-reply-actions.spec.js` (Retry), `e2e/chat-basics.spec.js`
  (Try again).
