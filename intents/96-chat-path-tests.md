# 96 — Tests for the main chat paths

## Intent
As the owner, I want the things people do most in a chat covered by automated tests, so that a change elsewhere
can't quietly break attaching a file or resending a message.

## Where
The browser tests in `e2e/` (run with `npm run test:e2e` in the installed Edge, against the throw-away server on port
4391 that `e2e/start-server.js` starts). Nothing in the app itself changed.

## Inputs & controls
Phrases the stand-in **Test engine** understands, added for these tests. They exist only on the throw-away server and
are read from the typed message alone, never from the conversation replayed with it:

| Message contains | The Test engine |
|---|---|
| `Say "<text>"` | Replies with exactly that text (everything up to the message's last quote, so it can hold lines, lists, tables and code). |
| `Take <n> seconds` | Streams "Part 1. Part 2. …" four pieces a second for that long, then "All done.". Stop ends it at once (it listens to the turn's abort signal), keeping the parts already written. |
| `Fail with "<text>"` | Ends with that error, every time. |
| `Fail once with "<text>"` | Ends with that error the first time the message is sent in a chat; sent again (Try again), it carries on with the other phrases, e.g. `… then Say "<text>"`. |
| `What did I send?` | Replies with a code block listing what it was given: the message, the attachments (relative to the project folder), the pinned files, the access level, the file tools allowed, and the prompt (with the conversation replayed). |

## Behaviour (as implemented)
Four test files and a small helper module (`e2e/chat-helpers.js`: start a chat from the home screen, send and wait for
the reply, read the saved chat through the API, find the project folder, make unique file names). Every test starts
from the home screen, makes its own chat and its own uniquely named files, and depends on no other test. Each test's
name starts with the number of the intent it checks ("08 · …"), so a failure points at the intent.

**`e2e/chat-basics.spec.js`** ([05](05-chat-with-lumen.md), [06](06-control-access-and-response-mode.md))
- A message and its reply appear; the chat is listed in the sidebar with its title, and the saved chat holds both.
- A turn streams `conversation` first and `done` last; a new chat's `title` follows `done` (through the API).
- **Stop** ends a slow reply: "Stopped" shows, the parts written stay (saved with `stopped: true`), the live dot shows
  while it runs, and the message box sends again.
- **Esc** in the message box stops a reply; an Esc that closes a menu does not.
- A second message to a chat that is still replying gets 409 "Wait for the current reply to finish first." and is not
  saved.
- After a refresh mid-reply the chat shows the reply as running (**Stop** button, the text so far at once, live dot)
  and then the whole reply; **Stop** still works on a reply picked up that way
  ([83](83-background-replies-and-notify.md)).
- Closing the page mid-reply still saves the whole reply.
- A message sent while a chat clicked in the sidebar is still opening (its load made to take 1.5 seconds) stays where
  the page showed it: from the home page it starts a new chat and the page stays on that chat; from another chat it is
  added to that chat and the page stays there. The clicked chat is left as it was.
- An error shows **Something went wrong.** with the reason and **Try again**, and is still there after a reload; Try
  again replaces the failed reply rather than adding a turn, and with `Fail once with` it produces a reply.
- Switching a chat to **Read my files** and back: the access pill and the saved chat agree, also after a reload.

**`e2e/chat-attach.spec.js`** ([08](08-attach-and-reference-files.md), [09](09-pin-files-to-chat.md))
- **+ › Upload from this device**: the chip appears, the file (named `100% plan-….txt`, so the % is kept) is in
  `Attachments/`, the sent message shows the chip and the engine gets the file in `[Attached files: …]`.
- The same name uploaded twice is saved as `name (2).txt`; both files keep their own content.
- Dragging a file over the home screen shows **Drop files to attach**; dropping it attaches it. On a page without a
  message box (Insights) the overlay doesn't show and nothing is saved.
- `/` and part of a name lists the matching files, a name starting with the text first even when older; Enter attaches
  it and removes `/text` from the message.
- **+ › Reference a file in your notebook** picks a file in a subfolder (its folder shows in the list) and the engine
  gets it with its path.
- A chip removed before sending is not sent, and its uploaded copy stays in `Attachments/`.
- A file pinned with **+ › Pin a file to this chat** is given to the engine on the next two messages without
  attaching it again.
- A file over 25 MB is refused with "Couldn't attach <name>" and not saved.
- Sending only a file sends "Please take a look at the attached file(s)." and the file is named with it.
- A **Just chat** turn with an attached workbook runs with read access and the spreadsheet reading tools (no writing
  tools); the chat itself stays on Just chat.

**`e2e/chat-reply-actions.spec.js`** ([10](10-act-on-a-reply.md), [11](11-edit-resend-and-branch.md),
[12](12-export-a-reply.md))
- **Copy** puts a reply's Markdown on the clipboard; Ctrl+Shift+C copies the last reply ("No reply to copy yet" on the
  home screen); **⋯ › Copy whole conversation** copies the "You:" / "Lumen:" blocks.
- **Retry** replaces the reply with a new one and keeps the message and its attachment.
- 👍 then 👍 again leaves no rating; 👍 and 👎 with **Too long** and a note (capped at 2,000 characters) are saved, shown
  after a reload (the 👎 tooltip repeats the reason) and appear in **Insights**.
- Three suggested next steps show as chips: Shift-click fills the message box, click sends; the older reply then shows
  none, and none show while a reply streams. One "**Suggested next step:**" line gives one chip and ↑ in the empty box
  fills it in.
- A reply that saved a file shows its file card; **Export › Word document** saves a `.docx` in `Exports/` and adds its
  card.
- **Copy** on a code block copies the code; **Copy table** copies tab-separated text and an HTML table.
- `/` jumps to the message box, Ctrl+/ shows **Keyboard shortcuts**, Ctrl+K then Enter starts a new chat (Ctrl+K opens **Find**, [75](75-find-anything.md)).

**`e2e/chat-edit-branch.spec.js`** ([11](11-edit-resend-and-branch.md), [07](07-organize-chats.md))
- Editing the second of three messages asks **Replace the rest of this chat?**; **Replace** drops the later turns and
  the engine is given only the first exchange and the new text.
- Editing the last message resends at once; after a reload only the new message and reply are there.
- **Cancel** or Esc leaves a message being edited as it was.
- **Branch instead** leaves the original chat untouched and continues in a new chat with the earlier messages.
- **Branch** on a reply opens "Test chat (branch)" with the messages up to it, the same pinned file and no 👍; its
  **Branched from** link opens the original; a fork with an unknown message id gets 400.
- A chat is renamed, pinned (it moves under **Pinned**) and deleted from its ⋯ menu in the sidebar.

What the tests found against the intent files:
- The proposal named a "Choose from notebook" control for attaching; there is none. Attaching a notebook file is
  **+ › Reference a file in your notebook** (which opens the `/` list), so that is what the test uses.
- Try again resends the same message, so a reply that always fails can't show "trying again produces a reply"; the
  `Fail once with` phrase was added for that.
- [11](11-edit-resend-and-branch.md)'s Limits said Retry passes a `retryNote` flag that is ignored; no such flag exists
  any more (a retry is a plain resend), so that line was corrected.
- No other difference from intents 05 to 12 turned up while writing the tests (the slow-reply, refresh, Stop,
  Try again, edit, branch and `/` flows were also tried by hand against the throw-away server).

## Outputs
- `e2e/chat-basics.spec.js`, `e2e/chat-attach.spec.js`, `e2e/chat-reply-actions.spec.js`,
  `e2e/chat-edit-branch.spec.js` (35 tests) and `e2e/chat-helpers.js`.
- The extended Test engine in `e2e/start-server.js`.

## Acceptance criteria
- `npm run test:e2e` passes with the four files, and no test depends on a real AI engine, the internet or the user's
  `data/` folder (the server's data and project folders are `%TEMP%/lumen-e2e`).
- Each Test engine phrase is used by at least one test (`Say`, `Take n seconds`, `Fail with`, `Fail once with`,
  `What did I send?`).
- Breaking `uploadFiles` fails the upload, drop and remove tests; ignoring `truncateFrom` fails the edit and Retry
  tests (more saved messages than expected); breaking the fork route fails both branch tests.
- `npm test` is unaffected.

## Limits
- The browser tests need Edge and take a few minutes; they are meant to run before merging to `main`, while the unit
  tests (`npm test`) run on every change.
- The tests check text and saved state, not screenshots.
- The slowest tests wait for real time (a 6-second reply after a refresh).
- The clipboard tests rely on the browser granting clipboard access to the test page.
- The project folder isn't emptied between runs of the same server, so tests use unique file names rather than
  counting files.

## Source
- `e2e/start-server.js`: the `fake` engine's `run` (the phrases above, `failedOnce`, `pause`, `whatWasSent`).
- `e2e/chat-helpers.js`: `startChat`, `send`, `idle`, `busy`, `stored`, `workspace`, `sentReport`, `unique`, `writeFile`.
- `e2e/chat-basics.spec.js`, `e2e/chat-attach.spec.js`, `e2e/chat-reply-actions.spec.js`, `e2e/chat-edit-branch.spec.js`.
