# 08 — Attach and reference files

## Intent
As a business user, I want to hand Lumen a document from my computer or point it at a file already in my notebook, so
that the reply is based on my real files rather than on what I paste into the message.

## Where
- The composer's **+** button (**Add content** menu), the message box (`/` mention), paste into the message box, and
  drag-and-drop anywhere on the page while a composer is shown (overlay **Drop files to attach** · "They'll be saved to
  your notebook (project folder)").
- Attachment chips above the message box; the sent message shows the same chips.

## Inputs & controls
| Control | Effect |
|---|---|
| **+ › Upload from this device** | Opens the browser file picker (several files allowed) and uploads each file to the notebook's `Attachments/` folder. |
| **+ › Reference a file in your notebook** | Inserts `/` at the caret and opens the file picker (hint "Or type / in the message box"). |
| **+ › Pin a file to this chat** | See [09](09-pin-files-to-chat.md). |
| `/` typed at the start or after a space | Opens **Files in your notebook**: up to 8 files whose relative path contains the typed text. ↑/↓ move, Enter or Tab picks, Esc closes. |
| Paste (files on the clipboard) | Uploads the pasted files instead of inserting text. |
| Drag and drop | Uploads the dropped files (only when a message box is on screen). |
| **×** on a chip | Removes the attachment from the draft (the uploaded file stays in `Attachments/`). |

## Behaviour (as implemented)
- **Upload** (`uploadFiles` → `POST /api/upload?workspace=&name=`): the raw file body (at most 25 MB, `readBody`) is
  saved in `<notebook>/Attachments/`. The name is reduced to its base name, characters `<>:"/\|?*` and control
  characters become `_`, trailing dots/spaces are removed, and it is cut to 200 characters (`file` if empty). Files are
  written with the `wx` flag, so an existing file is never replaced: a clash becomes `name (2).ext`, `name (3).ext`…
  (up to 999). The notebook is the open chat's folder, else the default one ([02](02-choose-notebook-folder.md)).
- While a file uploads its chip shows a spinner and does not count toward enabling **Send**; sending before it has
  finished (Enter with text typed) is refused with "Wait for the file to finish attaching", so the file is not left out.
  A failed upload removes only its own chip ([94](94-clearer-attach-errors.md)).
- **Refused files say why** (`uploadFiles`): a file over the upload limit (25 MB, `UPLOAD_LIMIT` in
  `lib/server/http-util.js`, told to the page by `GET /api/status` as `limits.uploadBytes`) is not sent at all; the toast
  says "<name> is 31 MB. Files you upload can be up to 25 MB. Put it in your project folder and attach it from there
  instead." (A file already in the project folder is attached in place and has no limit.) Any other failure reads
  "Couldn't attach <name>: <reason>.", the reason being the server's message, or "the connection was interrupted" when
  the request itself failed. Several failures from one drop share one toast, a line each, which stays longer; files that
  worked stay attached. If the Attachments folder can't be created the server answers 400 with that reason.
- **`/` mention** (`fileMention`): the trigger is `/` followed by text without spaces or slashes. The list comes from
  `GET /api/folder/files?all=1` (whole notebook, recursive, skipping dot-files/folders and `node_modules`), cached for
  30 s per folder. Files whose name starts with the typed text come first, then the most recently changed. Picking a
  file removes the `/text` from the message and attaches the file **by reference** (its path); nothing is copied. The
  same file is never attached twice. The chat's other folders ([02](02-choose-notebook-folder.md)) are listed too
  (`listChatFiles`, `GET /api/folder/files?strict=1` per folder, skipping one that can't be found); a file from one of
  them shows that folder's name in its hint (`team\…`). When the list was cut short (`truncated: true`), a last line that
  can't be picked says "Showing the first 5,000 files, so some may be missing…".
- **Send**: Enter (or the send button) sends text plus the finished attachments. With attachments and no text the
  message is "Please take a look at the attached file(s)." Without a connected engine Lumen opens **Settings** on the
  engine section with "Connect an AI engine first" ([03](03-choose-ai-engine.md)).
- **Server** (`runTurn`): only paths that are existing files in one of the chat's folders are kept (`folderFile`). The
  prompt sent to the engine gets `[Attached files: "rel/path", …]` appended (paths relative to the notebook; a file in
  another of the chat's folders is named in full); the stored message keeps the user's own
  text and the attachment list.
- **Access**: when a turn has attachments (or pinned files) and the chat is on **Just chat**, that turn runs with read
  access ([06](06-control-access-and-response-mode.md)).
- **Skills**: file skills switch on by extension of the attached files (`skills.resolve`), and files attached earlier in
  the same chat keep their skills on, so follow-ups ("apply the approved changes") have the same tools.

## Outputs
- Uploaded files in `<notebook>/Attachments/`.
- Attachment chips on the user message; each has a 📌 button that pins it to the chat ([09](09-pin-files-to-chat.md)).

## Acceptance criteria
- Uploading two files with the same name keeps both (`report.docx`, `report (2).docx`); no existing file is overwritten.
- A name such as `100% plan.xlsx` is saved unchanged (the query value is decoded once only).
- Typing `/bud` lists notebook files whose path contains "bud", names starting with it first; Enter attaches the
  highlighted file and removes `/bud` from the message.
- Sending only an attachment sends "Please take a look at the attached file(s)." with the file listed in the prompt.
- A chat on **Just chat** with an attached workbook gets read access and the spreadsheet skill for that turn.
- Dropping files on the home or chat page uploads them; dropping on a page without a composer does nothing.
- Each line above, and removing a chip, **Reference a file in your notebook** with a file in a subfolder and the 25 MB
  refusal, has a browser test in `e2e/chat-attach.spec.js` ([96](96-chat-path-tests.md)).
- A 30 MB file sends no upload request and names its size and the limit; a 1 MB and a 30 MB file together attach the
  first and report the second; a server refusal shows its reason; a cut-short "/" list shows the note, a small one
  doesn't (`e2e/chat-attach.spec.js`, and `test/upload-limit.test.js` for the 413 answer and `limits.uploadBytes`).

## Limits
- Pasting files into the message box has no browser test.
- The whole-notebook list (`all=1`) stops at 5,000 files and 12 folders deep; the "/" list and the **Pin a file** dialog
  say so, but the cut-off files can only be reached by uploading them or by choosing a smaller project folder.
- Attachments must be existing files inside one of the chat's folders (`folderFile`); any other path is dropped
  silently rather than reported (`test/chat-runtime.test.js` › files in the chat's other folders can be attached and
  pinned; files elsewhere cannot).
- Removing a chip does not delete the uploaded copy.

## Source
- `public/js/composer.js`, `public/js/main.js`: `composerHTML` (**+**, `#fileInput`), `bindComposer` (paste, **Add content** menu, Enter), `fileMention`,
  `notebookFiles`, `uploadFiles`, `tooLargeMessage` (`public/js/utils.js`), `attachChips`, `refreshAttach`, `submit`, `bindChrome` (drag and drop).
- `public/index.html`: `#dropOverlay`.
- `lib/server/routes/files.js`, `lib/server/folders.js`, `lib/server/chat.js`: `/api/upload`, `/api/folder/files` (`listFolder`), `runTurn` (attachments, access upgrade, skills).
- `lib/server/http-util.js`: `UPLOAD_LIMIT`, `readBody`; `lib/server/routes/core.js`: `limits` in `/api/status`.
- `lib/skills.js`: `resolve`.
- Browser tests: `e2e/chat-attach.spec.js` (with `e2e/chat-helpers.js` and the Test engine's "What did I send?" in
  `e2e/start-server.js`).
