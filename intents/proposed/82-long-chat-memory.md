# 82 — Keep the thread in long chats (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing ([96](../96-chat-path-tests.md) first is
safer). Ground rules and how to verify: [README](README.md).

## Intent
As someone in a long chat, I want Lumen to remember what we settled earlier even after I switch engine or edit a
message, and to tell me when it is working from a summary, so that it doesn't quietly forget decisions.

## Today
- Normally the AI engine keeps the conversation itself: Lumen stores the engine's own conversation id per engine in
  `conv.sessions` and continues it (`runTurn` in `lib/server/chat.js`).
- When there is no conversation to continue, Lumen **replays** the chat as text in front of the new message
  (`historyPrompt`). That happens after switching engine, after editing a message or rewinding (`truncateFrom` clears
  `conv.sessions`), after changing the chat's agent, when the engine reports the conversation is gone
  (`session_lost`), and on every turn with an engine that cannot continue a conversation (`supportsResume` false).
- `historyPrompt` sends only **the last 12 messages**, each in full, as "Conversation so far: …". Anything earlier is
  dropped, and nothing in the chat says so. ([05](../05-chat-with-lumen.md) lists this under Limits.)
- There is no size limit on those 12 messages, so twelve long replies make a very long prompt.
- Lumen already asks the engine for a short piece of text outside a chat turn: `autoTitle` calls
  `provider.complete({ prompt })`.

## Where
- Inside any chat, on a turn where Lumen has to replay.
- A one-line note above the reply on that turn.

## Inputs & controls
| Control | Effect |
|---|---|
| Note: "Lumen is working from a summary of the earlier part of this chat." | Shown on a reply that was written from a summary. |
| **See the summary** on the note | Opens the summary text, read-only, with the date it was made. |
| Note: "Lumen could only see the last 12 messages for this reply." | Shown instead when a summary could not be made. |

## Behaviour (proposed)
- **When it applies.** Only on a replay turn, and only when the chat has more earlier messages than the replay will
  carry in full. Chats the engine continues by itself are unchanged.
- **What is replayed**, in this order:
  1. *Files used earlier*: a list built in code from every earlier message's attachments and saved files (names
     relative to the project folder). No AI is involved in this list.
  2. *Summary of the earlier conversation*: decisions made, facts and numbers the user gave, open questions, and what
     the user asked for that is not done yet. Written by the engine from the messages that are not replayed in full.
  3. *The most recent messages in full*: the last 12, as today, but within a size budget (about 24,000 characters);
     when over budget, fewer messages are sent in full (never fewer than 4) and the rest go into the summary.
  4. The new message.
- **The summary is kept and extended.** It is stored on the chat as `summary: { upTo, text, createdAt }`, where
  `upTo` is the id of the last message it covers. The next replay summarises only "the old summary plus the messages
  since", so the cost does not grow with the chat.
- **It is thrown away when it no longer fits:** if the message named by `upTo` is no longer in the chat (after an
  edit or rewind), the summary is rebuilt from what remains. A branched chat keeps the summary only if `upTo` is in
  the branch.
- **The user is told.** While the summary is being written, the reply shows a step "Catching up on the earlier
  conversation". The reply then carries the note. The stored reply records it (`contextNote: 'summary' | 'last12'`),
  so it is still there after a reload.
- **If the summary cannot be made** (the engine fails or takes more than 30 seconds), Lumen replays the last 12
  messages as today and shows the second note. The turn is never blocked by the summary.
- **The summary is labelled as AI-written** where it is shown, and is never treated as a source of facts for reports.
- Scheduled runs and workflow stages start new chats and are not affected.

## Outputs
- `summary` on the chat and `contextNote` on a reply. Both are optional; older chats have neither.
- A new stream event `{ type: 'notice', kind: 'summary' | 'last12' }`, sent before the first text of the reply.

## Acceptance criteria
- In a chat of 30 messages, after switching engine, the prompt the engine receives contains a "Summary of the
  earlier conversation" section, the files list, and the most recent messages; the reply shows the summary note.
- A chat of 8 messages replays all 8 with no summary and no note.
- After one summary exists, the next replay asks the engine to summarise only the messages after `upTo`.
- Editing a message that comes before `upTo` discards the summary.
- When `complete` throws, the reply is still written, from the last 12 messages, and shows the "last 12" note.
- With twelve 10,000-character messages, the replay stays near the budget and sends at least 4 messages in full.
- A chat file with no `summary` field opens and replies normally.

## Build notes
1. Split `historyPrompt` into two pure pieces: `replayPlan(messages, budget)` returning `{ full, older }`, and
   `replayText({ files, summary, full }, message)`. Unit-test both in `test/chat-runtime.test.js`.
2. `ensureSummary(conv, provider, older)` beside `autoTitle`: builds the summarising prompt, calls
   `provider.complete`, saves with `store.conversations.save(conv, { touch: false })`.
3. In `runTurn`, both places that call `historyPrompt` (the first attempt and the retry after `session_lost`) use
   the new path. Emit the `tool` / `tool_done` pair for the catching-up step and the `notice` event.
4. Fold `notice` into the stored reply in `runTurn`'s `emit`; render it in `assistantInner` (`public/js/chat.js`)
   and handle the event in `sendMessage` (`public/js/streaming.js`).
5. Clear the summary in the `truncateFrom` branch when `upTo` is gone; copy it in `POST /api/conversations/:id/fork`
   when it still applies.
6. The test engine's `complete` returns a fixed string, which is enough for a browser test of the note.
7. Update [05](../05-chat-with-lumen.md), [03](../03-choose-ai-engine.md) and
   [11](../11-edit-resend-and-branch.md).

## Open questions
- **Summarise when needed, or quietly after every few replies?** Recommended: when needed. It costs nothing in chats
  that never replay, which is most of them.
- **Let the user edit the summary?** Not in this version; **See the summary** is enough to build trust.
- **Budget size.** 24,000 characters is a starting point; check it against the shortest context of the supported
  engines.

## Touches
`lib/server/chat.js` (`historyPrompt`, `runTurn`), `lib/server/routes/chat.js` (fork), `public/js/chat.js`,
`public/js/streaming.js`, `public/app.css`, `test/chat-runtime.test.js`, `intents/03`, `intents/05`, `intents/11`.
