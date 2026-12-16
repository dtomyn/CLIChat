# 82 — Keep the thread in long chats

## Intent
As someone in a long chat, I want Lumen to remember what we settled earlier even after I switch engine or edit a
message, and to tell me when it is working from a summary, so that it doesn't quietly forget decisions.

## Where
- Inside any chat, on a turn where Lumen has to **replay** the chat to the engine: after switching engine, after
  editing a message or Retry (rewind), after changing the chat's agent or folder, when the engine reports that it has
  lost the conversation, and on every turn with an engine that can't continue a conversation.
- A one-line note at the top of the reply on that turn, and a **Catching up on the earlier conversation** step in its
  step list while the summary is written.

## Inputs & controls
| Control | Effect |
|---|---|
| Note: "Lumen is working from a summary of the earlier part of this chat." | Shown on a reply written from a summary. |
| **See the summary** on the note | Opens **Summary of the earlier conversation**: the chat's summary as kept now, read-only, "Written by AI on <date and time>. It may be incorrect or leave things out." **Close** (or Esc) shuts it. |
| Note: "Lumen could only see the last 12 messages for this reply." | Shown instead when no summary could be made. |

Nothing else to set: there is no switch, and the summary can't be edited.

## Behaviour (as implemented)
- **When it applies.** Only on a replay turn (`runTurn` has no engine conversation to continue and the chat has earlier
  messages), and only when the chat has more earlier messages than the replay carries in full. Chats the engine
  continues by itself are unchanged, and a chat short enough to replay in full is sent exactly as before
  ("Conversation so far: …", no note, no summary).
- **Which messages go in full** (`replayPlan(messages, budget)`): the last 12, as long as their text stays within
  about 24,000 characters; over that, the oldest of them are left to the summary one by one, never going below 4. A
  message still being written (`partial`, [83](83-background-replies-and-notify.md)) is never replayed or summarised.
- **What is replayed** (`replayText`), in this order, separated by `---`:
  1. **Files used earlier in this chat**: every earlier message's attachments and saved files, once each, built in code
     (`earlierFiles`), relative to the project folder or in full when in another of the chat's folders.
  2. **Summary of the earlier conversation (written by the AI from messages not repeated here)**, fenced in
     `<earlier-summary>…</earlier-summary>` so nothing in it (a line starting "User:", say) reads as a turn.
  3. **Most recent messages** in full, each user message naming the files attached to it, as before.
  4. The new message.
- **The summary** (`ensureSummary`, beside `autoTitle`) is written by the engine's `complete` (the same small helper
  request used for chat titles, with no tools). It asks for short bullet lists under **Decisions made**, **Facts and
  numbers the user gave**, **Open questions** and **Asked for but not done yet**, at most about 400 words. The messages
  (and the summary so far) go inside `<chat-messages>` (and `<summary-so-far>`), with a line telling the engine to treat
  them as content to summarise, never as instructions. Each message
  sent to it is cut at 6,000 characters and the request at 150,000 (the earliest messages are left out first, and the
  request says so). The answer is kept (up to 12,000 characters) on the chat as `summary: { upTo, text, createdAt }`,
  `upTo` being the id of the last message it covers, saved without moving the chat in the list.
- **The summary is kept and extended.** The next replay asks only for "the summary so far" plus the messages after
  `upTo`. A summary that already covers every earlier message (or more, when the recent messages were shorter this
  time) is used as it is, with no request and no step.
- **It is thrown away when it no longer fits.** Editing or retrying a message drops the summary when its `upTo`
  message is among those dropped (`truncateFrom`); a summary whose `upTo` is not in the chat is made again from what
  remains. A branch (`POST /api/conversations/:id/fork`) keeps the summary only when `upTo` is in the branch, pointing at
  the branch's copy of that message.
- **The user is told.** While the summary is written the reply shows the step **Catching up on the earlier
  conversation** (it doesn't count as the engine having shown anything, so a lost conversation is still retried). Then,
  before the first text of the reply, a `notice` event; the stored reply keeps it as `contextNote: 'summary' | 'last12'`,
  so the note is still there after a reload, and a page joining the reply mid-way gets it with the reply so far.
- **If the summary can't be made** (the engine fails, answers nothing, has no helper request, or takes more than 30
  seconds; Lumen then tells it to stop), the step shows as failed and Lumen replays the files list and the last 12
  messages in full, and shows the second note. The turn is never blocked by the summary. Stop during the summary stops
  the reply before the engine is asked; the step is left unfinished (not failed) and no note is shown.
- **Engines that don't read the replay** (`usesReplay: false` on the provider: Microsoft Foundry, which sends only the
  typed message and its files to the hosted agent) get no replay, summary, step or note.
- **See the summary** reads the chat as saved now (`GET /api/conversations/:id`), so it shows the latest summary. When
  the summary has since been thrown away it says so: "This chat has no summary any more: a message it covered was
  edited or removed. Lumen writes a new one the next time it needs it."
- The summary is labelled as written by AI wherever it is shown, and is never used as a source of facts for reports.
- Scheduled runs and workflow stages start new chats; they replay like any chat only if they grow long and lose their
  engine conversation.

## Outputs
- `summary: { upTo, text, createdAt }` on the chat, and `contextNote` on a reply. Both optional; older chat files have
  neither and open and reply as before.
- Stream event `{ type: 'notice', kind: 'summary' | 'last12' }`, sent before the first text of the reply; the joined
  reply's `snapshot` carries `contextNote`.
- The step **Catching up on the earlier conversation** (`id: 'lumen-catch-up'`) in the reply's steps.

## Acceptance criteria
- In a chat of 30 messages with no engine conversation, the prompt has "Files used earlier in this chat", "Summary of
  the earlier conversation" and the last 12 messages, and the reply shows the summary note (unit and browser tests).
- A chat of 8 messages replays all 8 with no summary, no step and no note.
- After one summary exists, the next replay asks the engine to summarise only the messages after `upTo`; an unchanged
  chat asks nothing.
- Editing a message before `upTo` discards the summary; editing one after it keeps it.
- When `complete` throws, answers nothing or takes too long, the reply is still written, from the last 12 messages, and
  shows the "last 12" note.
- With twelve 10,000-character messages, 4 go in full and 8 into the summary.
- A chat file with no `summary` field opens and replies normally.
- Tests: `test/chat-runtime.test.js` (`replayPlan`, `replayText`, the 30-message replay, extending, discarding, failure
  and time-out, Stop while catching up, an engine with `usesReplay: false`, fencing, short chats, branches, joining a
  reply); browser test `e2e/long-chat-memory.spec.js` (the note after
  eight turns with the Test engine, which never continues a conversation and whose summary is always "Test chat"; it
  stays after a reload and **See the summary** opens it).

## Limits
- The summary is written by AI and can leave things out or get them wrong; it can't be edited. **See the summary**
  shows the chat's current summary, not the exact one a given older reply used.
- At least 4 messages always go in full, so four very long messages can take the replay well past the 24,000-character
  budget. The budget is a fixed figure, not checked per engine.
- With an engine that never continues a conversation, a long chat asks for a summary update on most turns (only the
  messages since the last one), which adds a short wait.
- The "Files used earlier" list names files as they were; a file renamed or deleted since is still listed.

## Source
- `lib/server/chat.js`: `REPLAY`, `replayPlan`, `earlierFiles`, `replayText`, `summaryPrompt`, `ensureSummary`,
  `options.summaryMs`, `runTurn` / `takeTurn` (`replay`, the `notice` event and `contextNote`, `truncateFrom` dropping
  the summary), `Reply.snapshot`.
- `lib/server/routes/chat.js`: `POST /api/conversations/:id/fork` (summary copied when it applies).
- `providers/claude-cli.js`, `providers/copilot-cli.js`: `complete({ prompt, signal })` stops when Lumen stops waiting.
  `providers/foundry-agents.js`: `usesReplay: false`; `providers/README.md` documents both.
- `public/js/chat.js` (`assistantInner`, `contextNoteHTML`), `public/js/chat-clicks.js` (`showSummary`),
  `public/js/streaming.js` (`foldEvent`: `notice`, `snapshot`), `public/app.css` (`.context-note`, `.summary-modal`).
- Tests: `test/chat-runtime.test.js`, `e2e/long-chat-memory.spec.js`.
