# 02 — Choose the notebook (project) folder Lumen works in

## Intent
As a business analyst or project manager, I want to point Lumen at the folder that holds my documents (ideally in
OneDrive) and see what is in it, so that the AI reads and saves files in the right place and Microsoft 365 Copilot can
find the same files later.

## Where
- Welcome step 3 **Where do you keep your work?** › **Choose a different folder** ([01](01-get-started.md)).
- **Settings › Default notebook (project folder)** › **Change**.
- In a chat: the folder pill in the chat header (shows the folder name, and `+N` when the chat can use N other folders
  that can be found now; its tooltip lists them all, marking any that can't be found with "(can't be found)". The server
  sends each chat with `missingFolders`, worked out when the chat is opened or changed and never stored, so a drive that
  comes back counts again the next time the chat is opened; a folder that doesn't answer within 2 seconds, such as a
  network share while the VPN is off, counts as can't be found) › **Show files**, **Open in Explorer**, **Change folder…**, **Other folders…**.
- **Settings › Other folders Lumen can use**: folders every chat can use, with **Add a folder** and **Remove**.
- Rail **Notebook**: the Notebook drawer with **Open in Explorer** and **Change folder**.

## Inputs & controls
| Control | Effect |
|---|---|
| Folder picker: places (**Home**, **Documents**, **Desktop**, any **OneDrive…**), **Drives** | Jumps to that location. |
| Folder list | Opens a subfolder. |
| **Up** | Goes to the parent folder (disabled at the drive list). |
| Path box ("Type or paste a folder path and press Enter") | Opens the typed folder. |
| **New folder name (optional)** + **Create folder** | Creates a subfolder in the open folder and opens it. |
| **Use this folder** / **Cancel** | Returns the open folder; ×, Escape or the backdrop count as Cancel. A whole drive or share is refused with the toast "Choose a folder, not a whole drive." and the picker stays open, so a folder in it can be chosen. |
| Notebook drawer file row / 📌 | Opens the file ([13](13-see-file-changes.md)) / pins it to the chat ([09](09-pin-files-to-chat.md)). |

## Behaviour (as implemented)
- **Default folder** (`defaultWorkspace`): `<OneDriveCommercial>\Lumen`, else `<OneDrive>\Lumen`, else
  `<home>\Documents\Lumen`; it is created if missing. `resolveWorkspace` uses the requested folder if it can be found
  and isn't a whole drive, then the saved setting on the same terms, then this default (so while the default notebook is
  on a share that doesn't answer, Lumen opens in this default instead).
- **In-app picker** (`pickFolder`, `/api/folder/browse`): Lumen lists folders itself rather than opening a native dialog
  (which could open behind the browser). With no path it lists the existing drive letters (`/` elsewhere). Folders
  starting with `.` or `$`, `node_modules` and `System Volume Information` are hidden; names sort case-insensitively.
  A missing folder gives "That folder doesn't exist."; an unreadable one "Lumen isn't allowed to open that folder.".
  Only the last folder asked for is shown: one that answers late never replaces a path typed or opened since, and
  **Use this folder** waits for a folder that is still opening. If the start folder can't be opened, the picker falls
  back to the drive list. Each listing says whether the open
  folder is a whole drive or share (`drive`, from `isDriveRoot`); the picker then refuses it ("Choose a folder, not a
  whole drive.") unless the caller allows one (`allowDrive`: only **Save packs here** for the engineering skill packs,
  which writes files into a code repository and gives the AI nothing, [21](21-use-in-vscode.md)).
- **Create folder** (`/api/folder/mkdir`): strips `< > : " / \ | ? *` and trailing dots/spaces; an empty name or `..`
  gives "Type a name for the new folder.".
- **Where the change applies** (`changeFolder`): inside a saved chat it changes only that chat's folder
  (`PATCH /api/conversations/:id`); on the home screen it changes the default notebook (`PUT /api/settings`). Both
  refuse a whole drive or share ("Choose a folder, not a whole drive.") and a path that is not an existing folder
  ("Choose an existing project folder.") (`workspaceProblem`); a refusal shows as a toast and the folder stays as it
  was. Toast: **Now working in <name>**. Settings › **Change** and the welcome step only change the default (the
  welcome step shows a refusal as a toast and stays open).
- **Never a whole drive** (`isDriveRoot`, `workspaceProblem`): a project folder can't be a whole drive or share (`C:\`,
  `C:`, `/`, `\\server\share`, also written as `\\?\C:\` or `\\?\UNC\server\share`), since the AI engine would get
  everything on it. The path is judged as written, so a share is never looked up on the network. Refused with "Choose a
  folder, not a whole drive." by `PUT /api/settings`, `PATCH /api/conversations/:id`, a message that starts a chat or
  moves one (`runTurn`), `POST /api/schedules` ([18](18-schedule-prompts.md)) and a new workflow run (`createRun`,
  [34](34-guided-lifecycle-runs.md)); `GET /api/folder/files?strict=1` answers 400 with it, and every other request
  that names a folder (uploads, diffs, exports, the drawer's listing) passes a whole drive over like a missing folder
  (`resolveWorkspace`).
- **Whole drives saved before this rule** keep loading, but nothing new is saved with them and no reply runs in them:
  a Settings value is passed over (the app shows and uses the default notebook; other settings still save); a chat
  still lists, opens, can be renamed and can be given a folder with **Change folder…**, but a message in it and
  **Branch** are refused with "This chat's project folder is a whole drive (<path>). Choose a folder for this chat,
  then try again." (`wholeDriveChat`); a schedule's run fails with "This schedule's project folder is a whole drive
  (<path>). Remove it and schedule the prompt again." and starts no chat.
- A chat keeps the folder it started in; new chats take the default. Uploads, the `/` file picker, pins, exports and
  every AI tool work relative to the chat's folder.
- **Notebook drawer** (`openDrawer`): header **Project folder · <path>**; a tip when the path doesn't contain "OneDrive"
  ("This folder isn't in OneDrive…"); **Files changed in this chat** (each with time or **Missing**, **Go to reply**
  scrolls to the reply that changed it); **Recently changed**: up to 60 newest files, newest first, from the folder
  and two levels of subfolders, skipping names that start with `.` and `node_modules` (`listFolder`). An empty
  folder shows "This notebook is empty.". The chat's other folders follow, each under its name with its newest files,
  or "This folder can't be found."
- **Other folders** (`otherFoldersWindow`, `otherFoldersList`, `cleanFolders`, `chatFolders`): besides its project folder
  a chat can use other folders, its own (`conversation.extraFolders`, from **Other folders…**; on the home screen that
  window edits the every-chat list) and the ones Settings gives every chat (`settings.extraFolders`). **Add a folder**
  opens the folder picker ("Choose another folder", **Use this folder too**) and saves at once: toast **Lumen can now
  use <name> in this chat** / **in every chat**; **Remove** (named "Remove <name>" for screen
  readers) toasts **Lumen no longer uses <name> …** and keeps focus in the list: on the folder now in that row, else the
  one before it, else **Add a folder** (`e2e/extra-folders.spec.js` › Remove buttons name their folder…). The server stores
  at most 20 per list ("Lumen can use at most 20 other folders."), once each however written (trailing separator, letter
  case on Windows), never the project folder itself ("That's already this chat's project folder."; in Settings "That's already your
  default notebook."), never a whole drive
  or share (`C:\`, `/`, `\\server\share`, also written as `\\?\C:\` or `\\?\UNC\server\share`: "Choose a folder, not a
  whole drive.") and only existing folders ("That
  folder doesn't exist."). A saved folder that can't be found now (an unplugged drive, or a share that doesn't answer
  within 2 seconds) stays in the list, marked **can't be found**, can still be removed, and is skipped by chats until it is back. In a chat's window, every-chat
  folders are listed as **every chat · change in Settings**. Moving a chat to one of its other folders removes that
  folder from its list. Changing the list doesn't make the engine forget the chat: the folders are given on every turn.
  What a chat may do in them follows its access level ([06](06-control-access-and-response-mode.md)).
- **Checking folders** (`folderExists`): every check of whether a chat's folders exist (the project folder and the
  other folders, when opening, changing or replying in a chat, listing and checking files, the folder picker, Settings,
  scheduled prompts) looks in the background and gives up
  after 2 seconds, counting the folder as can't be found, so the rest of Lumen keeps answering meanwhile. A folder is
  looked at once at a time however often it is asked about; while a look that ran out of time is still out, the
  answer is "can't be found" at once. Only creating a workflow run still looks synchronously (`resolveWorkspaceSync`).
- **Open in Explorer** opens the folder with `explorer.exe` (`open`/`xdg-open` elsewhere) via `/api/folder/open`.

## Outputs
- `settings.workspace` (default notebook) or the chat's own `workspace`.
- The Notebook drawer listing; the folder opened in Explorer.

## Acceptance criteria
- `PUT /api/settings` with a `workspace` that is not an existing folder returns 400 "Choose an existing project folder."
- A whole drive is refused as a project folder by Settings, a chat (its folder change, a message that starts or moves
  it), a schedule and a workflow run, in every spelling, and is never what `resolveWorkspace` gives; one saved before
  still loads, but no reply, branch or scheduled run uses it (`test/notebook-drive.test.js`). The folder picker refuses
  one and stays open, for a chat's folder and for the default notebook in Settings (`e2e/notebook-drive.spec.js`).
- Other folders are cleaned, refused with the exact messages, kept when they can't be found, and saved for a chat and in
  Settings (`test/extra-folders.test.js`); adding, seeing `+1`, picking a file with `/`, removing, the whole-drive
  refusal, a missing folder and the Settings list work in the browser (`e2e/extra-folders.spec.js`).
- `GET /api/folder/files?strict=1` answers 404 "That folder can't be found." instead of listing the default notebook.
- `PATCH /api/conversations/:id` with a non-folder `workspace` returns 400 and leaves the chat unchanged.
- A folder that doesn't answer within 2 seconds counts as can't be found in every folder check, and the server keeps
  answering other requests meanwhile (`test/folder-checks.test.js`).
- Changing the folder from a chat does not change the default notebook, and vice versa.
- The browse list never shows hidden (`.`/`$`) folders or `node_modules`.
- The drawer warns when the notebook is not in OneDrive.
- Apart from the whole-drive refusal and picking other folders, no automated test covers the folder picker;
  `test/lifecycle-context.test.js` and the other API tests run against a `workspace` passed in the request.

## Decisions
- **Browse in the page, not a native dialog**: a dialog spawned by the server can open behind the browser or on another
  screen and looks like a dead button.
- **Folders are checked in the background, for at most 2 seconds**: on Windows a network share that can't be reached
  takes about 20 seconds to fail, and a synchronous look held up every other request, the whole app, for that long.
- **OneDrive by default**: files made in Lumen are already where Microsoft 365 Copilot can find them
  ([20](20-export-to-m365-copilot.md)).
- **No whole drive, even one chosen before**: other folders already refused one; the project folder now does too, in
  the same words. Older chats, Settings and schedules that hold one still load, so nothing is lost and a chat can be
  given a folder, but no AI reply runs with the whole drive. The picker refuses one too, so the person stays where they
  can choose a folder in it.

## Limits
- "In OneDrive" is detected by the word "onedrive" in the path only.
- The drawer's recent list stops two subfolder levels down and after about 300 files.
- `POST /api/folder/check` exists but the UI does not use it.
- A workflow run started before this rule in a whole drive keeps it: its stage chats are made there, but their replies
  are refused like any chat's.

## Source
`lib/server/workspace.js`, `lib/server/folders.js`, `lib/server/routes/files.js`, `lib/server/routes/core.js`, `lib/server/routes/chat.js` (`oneDriveRoot`, `defaultWorkspace`, `resolveWorkspace`, `resolveWorkspaceSync`, `workspaceProblem`, `wholeDriveChat`, `WHOLE_DRIVE`, `folderExists`, `browseFolder`, `listFolder`, `openPath`,
routes `/api/folder/browse|mkdir|open|files|check`, `PUT /api/settings`, `PATCH /api/conversations/:id`, `POST /api/conversations/:id/fork`);
`lib/server/chat.js` (`runTurn`), `lib/server/routes/schedules.js`, `lib/scheduler.js`, `lib/server/lifecycle.js` (`createRun`);
`public/js/folder.js`, `public/js/composer.js`, `public/js/settings.js`, `public/js/onboarding.js`, `public/js/agents.js` (`pickFolder`, `changeFolder`, `folderMenu`, `openDrawer`, `currentWorkspace`, `openSettings`,
`openOnboarding`, `otherFoldersWindow`, `otherFoldersList`, `listChatFiles`); `public/js/state.js` (`chatFolders`,
`folderOf`, `pillFolders`, `savedTo`); `lib/server/workspace.js` (`cleanFolders`, `folderProblem`, `isDriveRoot`, `samePath`,
`chatFolders`, `missingFolders`, `folderFile`); `lib/scheduler.js`; `public/index.html` (`#filesDrawer`).
