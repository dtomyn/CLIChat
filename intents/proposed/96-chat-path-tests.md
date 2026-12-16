# 96 — Tests for the main chat paths (proposed)

**Status:** proposed, not built · **Size:** M · **Needs first:** nothing. Do this before
[82](82-long-chat-memory.md), [83](83-background-replies-and-notify.md) and
[85](85-undo-file-changes.md), which change the same code. Ground rules and how to verify: [README](README.md).

## Intent
As the owner, I want the things people do most in a chat covered by automated tests, so that a change elsewhere
can't quietly break attaching a file or resending a message.

## Today
- The project has about 70 unit test files (`test/*.test.js`, run with `npm test`) and about 20 browser tests
  (`e2e/*.spec.js`, run with `npm run test:e2e` in the installed Edge against a throw-away server on port 4391).
- The browser tests cover agent search, prompts, extra folders, Foundry agents, samples, the tour and the workflows
  in depth. The intent files say plainly what they do **not** cover:
  - [08](../08-attach-and-reference-files.md): "No automated test covers upload, `/` mention or drag-and-drop."
  - [10](../10-act-on-a-reply.md): "No automated test covers these actions" (copy, retry, feedback, suggested
    next steps, shortcuts).
  - [11](../11-edit-resend-and-branch.md): "No automated test covers edit, retry or fork."
  - [05](../05-chat-with-lumen.md): "Stop and background polling have no automated test."
- The stand-in "Test engine" in `e2e/start-server.js` answers instantly with fixed text. It can report saved files
  (a message containing `Save "<file>"`) and a proposal, but it cannot be slow, fail on purpose, or echo what it
  was sent, which the tests below need.
- The server side of a chat turn has unit tests (`test/chat-runtime.test.js`, `test/lifecycle-context.test.js`).

## Where
`e2e/` and `e2e/start-server.js`. No change to the app itself, except fixes for whatever the tests find.

## Inputs & controls
Phrases the Test engine understands, added for these tests (they only exist on the throw-away server):

| Message contains | The Test engine |
|---|---|
| `Say "<text>"` | Replies with exactly that text. |
| `Take <n> seconds` | Streams its reply in pieces over that time, so Stop and refresh can be tested. |
| `Fail with "<text>"` | Ends with that error. |
| `What did I send?` | Replies with the message, attachment names and the conversation text it was given, so a test can see what the engine received. |

## Behaviour (proposed)
Four new browser test files. Each test starts from the home screen of the throw-away server and cleans up nothing
(the data folder is deleted at every start).

**`e2e/chat-basics.spec.js`**
1. Send a message: the user's message and the reply appear; the chat appears in the sidebar with a title.
2. Stop: start a slow reply, press **Stop** (and, in a second test, Esc): the reply ends, what was written stays,
   and the message box is usable.
3. Refresh while replying: the page shows the chat as still replying, and the full reply once it ends.
4. An error: the error card appears with **Try again**, and trying again produces a reply.
5. Access: switch the chat to **Read my files** and back; the pill and the stored chat agree.

**`e2e/chat-attach.spec.js`**
1. Upload from this computer: the chip appears, the file is in `Attachments/`, and "What did I send?" lists it.
2. A file with the same name twice: the second is saved as "name (2)" and nothing is overwritten.
3. Drag and drop onto the page: the overlay shows, the file attaches.
4. The "/" list: typing `/` and part of a name lists the file; Enter attaches it.
5. Choose from notebook: pick a file in a subfolder; it attaches with its path.
6. Remove an attachment before sending: it is not sent.
7. Pin a file to the chat: it is sent on the next two messages without attaching again.
8. A file over 25 MB: is refused with a message (today the generic one; the specific one after
   [94](94-clearer-attach-errors.md)).

**`e2e/chat-reply-actions.spec.js`**
1. **Copy** puts the reply's text on the clipboard; `Ctrl+Shift+C` copies the last reply.
2. **Try again** replaces the reply with a new one and keeps the user's message.
3. Thumbs up and down are saved and shown after a reload; they appear in **Insights**.
4. A suggested next step, when present, fills or sends as the intent describes.
5. A reply that saved a file shows a file card; **Save as** Word produces a file in `Exports/`.
6. Copy on a code block and on a table copy the right content.
7. `/` focuses the message box; `Ctrl+/` opens the shortcut list.

**`e2e/chat-edit-branch.spec.js`**
1. Edit and resend the second of three messages: later messages are removed, a new reply appears, and "What did I
   send?" shows the engine was given only the earlier conversation.
2. Cancel an edit: nothing changes.
3. Branch from a reply: a new chat opens with the messages up to that point; the original is unchanged.
4. Rename, pin and delete a chat from the sidebar menu.

- **Every acceptance line in intents 05, 08, 10 and 11 that can be checked in a browser has a test**, and each test's
  name starts with the intent number ("08 · upload saves into Attachments") so a failure points at the intent.
- **What the tests find is fixed or recorded.** A behaviour that differs from the intent file is either a bug to
  fix (with the test kept) or a correction to the intent.
- The "No automated test covers…" lines are removed from the four intent files, and their **Source** sections name
  the new files.

## Outputs
Four test files, an extended Test engine, and updated intent files.

## Acceptance criteria
- `npm run test:e2e` passes, including the four new files, three times in a row (no flaky test is left in).
- The new files add no more than about two minutes to the browser test run.
- No test depends on a real AI engine, the internet, or the user's `data/` folder.
- Each new Test engine phrase has at least one test that uses it.
- Breaking `uploadFiles`, `truncateFrom` or the fork route on purpose makes at least one new test fail (checked
  once by hand while writing them).
- `npm test` is unaffected.

## Build notes
1. Extend `run` in the `fake` engine of `e2e/start-server.js` with the four phrases. For "Take n seconds", emit
   `text` events on a timer and stop when `opts.signal` (or whatever the abort hook is called in the options
   `runTurn` passes) fires; read `runTurn` in `lib/server/chat.js` to see how Stop reaches the engine.
2. Read `e2e/chat-prompts.spec.js` and `e2e/extra-folders.spec.js` first and reuse their helpers and style
   (`e2e/paths.js` has the folders).
3. For uploads use Playwright's `setInputFiles`; for drag and drop dispatch `dragenter`/`drop` with a `DataTransfer`.
   For the clipboard, grant the permission in the test's context.
4. The 25 MB case can use a buffer made in the test; do not add a large file to the repository.
5. Keep each file independent: no test relies on a chat made by another.

## Open questions
- **Run the browser tests on every change?** They need Edge and take minutes; recommended: unit tests on every
  change, browser tests before merging to `main`.
- **Screenshots as part of the tests?** Not proposed; they break on small visual changes. Check text and state.

## Touches
`e2e/start-server.js`, `e2e/chat-basics.spec.js`, `e2e/chat-attach.spec.js`, `e2e/chat-reply-actions.spec.js`,
`e2e/chat-edit-branch.spec.js` (all new), `intents/05`, `intents/08`, `intents/10`, `intents/11`, and fixes for
whatever the tests find.
