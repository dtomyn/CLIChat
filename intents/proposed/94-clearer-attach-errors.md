# 94 — Say why a file could not be attached (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone attaching files, I want Lumen to tell me why a file was refused and when a file list is incomplete, so
that I know what to do next instead of guessing.

## Today
- **Uploads.** A file dropped on the page or chosen with **Upload from this computer** is sent to
  `POST /api/upload` and saved in `<project folder>/Attachments` (`lib/server/routes/files.js`). The body is read by
  `readBody` (`lib/server/http-util.js`), which refuses anything over 25 MB with "That is too large. The limit is
  25 MB."
- The page throws that message away. `uploadFiles` in `public/js/composer.js` catches every failure and shows only
  "Couldn't attach <name>", whether the file was too large, the folder was missing, or the disk was full. The
  browser also sends the whole file before the server can refuse it. ([08](../08-attach-and-reference-files.md)
  lists this under Limits.)
- **File lists.** The server stops listing a folder at 5,000 files or 12 folders deep and says so with
  `truncated: true` (`ALL_FILES` and `ALL_DEPTH` in `lib/server/folders.js`). Three places show that list:
  - the **Choose from notebook** dialog shows a note when the list was cut short (`chooseWorkspaceFiles` uses
    `truncatedNote`): already done;
  - the **"/" file list** in the message box drops the flag (`notebookFiles` keeps only `files`), so a file beyond
    the limit silently never appears;
  - the **file questions of a guided task** (`openRecipeRunner` in `public/js/prompts.js` calls
    `/api/folder/files?all=1` and uses only `files`) do the same.

## Where
- The message box: toasts when attaching, and the "/" file list.
- A guided task's form: its file questions.

## Inputs & controls
None new.

## Behaviour (proposed)
- **Too large is caught before sending.** A file over 25 MB is not uploaded at all. The toast says: "<name> is 31 MB.
  Files you upload can be up to 25 MB. Put it in your project folder and attach it from there instead." (Files
  already in the project folder have no size limit for attaching, because they are not copied.)
- **Other failures show the server's reason:** "Couldn't attach <name>: <reason>." The reason is the server's
  message when it sent one (folder not found, no permission to write), and "the connection was interrupted" when the
  request itself failed.
- **Several files at once:** each failure gets its own line in one toast that stays long enough to read, and the
  files that worked stay attached.
- **Cut-short lists say so, everywhere.**
  - "/" list: a last, non-selectable line: "Showing the first 5,000 files. Type more of the name, or use Choose
    from notebook."
  - Guided task file questions: the same note under the list, with "Choose another file…" opening the notebook
    dialog.
- The 25 MB limit is stated in one place in code and used for both the check and the messages.

## Outputs
None stored.

## Acceptance criteria
- Dropping a 30 MB file shows the size message, sends no upload request, and leaves the message box usable.
- Dropping a 1 MB and a 30 MB file together attaches the first and reports the second.
- With the project folder renamed away, attaching shows the server's "folder can't be found" reason, not the bare
  "Couldn't attach".
- With a folder of more than 5,000 files, the "/" list and a guided task's file question both show the "first 5,000"
  note; with a small folder neither does.
- The Limits lines about these in [08](../08-attach-and-reference-files.md) are removed, including the stale one
  about the notebook dialog.

## Build notes
1. `uploadFiles`: check `f.size` first; keep the caught error's message; collect failures and show one toast.
   `toast` may need a longer stay for longer text (see also [78](78-chat-trash.md), which gives it an option).
2. Export the limit from `lib/server/http-util.js`, include it in `GET /api/status` (for example
   `limits: { uploadBytes }`), and read it in the page, so the number is not written twice.
3. `notebookFiles` returns `{ files, truncated }`; `fileMention` draws the note. `openRecipeRunner` keeps
   `truncated` from its own request and draws the same note.
4. Tests: a browser test for the three cases is part of [96](../96-chat-path-tests.md); a unit test that a 26 MB body
   to `/api/upload` answers 413 with the message.
5. Update [08](../08-attach-and-reference-files.md) and [16](../16-run-a-prompt.md).

## Open questions
- **Raise the 25 MB limit?** Not proposed here. Large workbooks belong in the project folder, where Lumen reads them
  in place; the message now says so.

## Touches
`public/js/composer.js` (`uploadFiles`, `notebookFiles`, `fileMention`), `public/js/prompts.js`
(`openRecipeRunner`), `public/js/utils.js` (`toast`), `lib/server/http-util.js`, `lib/server/routes/core.js`,
tests, `intents/08`, `intents/16`.
