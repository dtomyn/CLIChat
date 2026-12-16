# 94 — Say why a file could not be attached

## Intent
As someone attaching files, I want Lumen to tell me why a file was refused and when a file list is incomplete, so
that I know what to do next instead of guessing.

## Where
- The message box: the toasts when attaching, and the "/" file list.
- A guided task's form ([16](16-run-a-prompt.md)): its file questions.

## Inputs & controls
None new. The guided task's file question gains **Choose another file…** when its list was cut short.

## Behaviour (as implemented)
- **Too large is caught before sending** (`uploadFiles`, `tooLargeMessage`). A file over the upload limit is not sent.
  The toast: "<name> is 31 MB. Files you upload can be up to 25 MB. Put it in your project folder and attach it from
  there instead." Files already in the project folder are attached in place and have no limit. The guided task's
  **Upload from my computer…** applies the same check.
- **Other failures show the reason:** "Couldn't attach <name>: <reason>." The reason is the server's message, or "the
  connection was interrupted" when the request itself failed. If the Attachments folder can't be created the server
  answers 400 "Couldn't save the file: the Attachments folder can't be created (…)."
- **Several files at once:** one toast with a line per failure, shown longer (`toast(text, icon, { ms })`; a new line in
  the text is a new line on screen). Files that worked stay attached; the message box stays usable.
- **Cut-short lists say so.** The "/" list ends with a line that can't be picked: "Showing the first 5,000 files, so
  some may be missing. Use Upload from this device, or choose a smaller project folder." A guided task's file question
  shows "Showing the first 5,000 files, so the one you want may be missing." with **Choose another file…**, which opens
  the file dialog (`chooseWorkspaceFiles`, which already shows its own note) and puts the chosen file in the list.
- **The limit is stated once.** `UPLOAD_LIMIT` in `lib/server/http-util.js` is the default for `readBody` (so the 413
  message uses it) and `GET /api/status` returns it as `limits.uploadBytes`; the page keeps it in `S.limits`. Until the
  page has it, no size check is made and the server's 413 answer is shown instead.

## Outputs
None stored.

## Limits
- The "first 5,000" wording is fixed text; the server's limit is `ALL_FILES` in `lib/server/folders.js`.
- The "/" list filters the first 5,000 files only, so typing more of a name cannot find a file beyond them.
- Pasted and dropped files use the same `uploadFiles`, so they get the same messages.

## Source
- `public/js/composer.js`: `uploadFiles`, `notebookFiles`, `fileMention`.
- `public/js/prompts.js`: `openRecipeRunner` (file questions, **Choose another file…**, upload check).
- `public/js/utils.js`: `toast`, `tooLargeMessage`; `public/js/main.js` (`S.limits`); `public/app.css` (`.menu-note`).
- `lib/server/http-util.js` (`UPLOAD_LIMIT`), `lib/server/routes/core.js` (`limits`), `lib/server/routes/files.js`.
- Tests: `test/upload-limit.test.js` (413 answer, `limits.uploadBytes`); `e2e/chat-attach.spec.js` (the `94 ·` tests).
- Details of attaching: [08](08-attach-and-reference-files.md).
