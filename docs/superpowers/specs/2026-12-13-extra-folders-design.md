# Other folders Lumen can use — design

Date: 2026-12-13. Status: approved in conversation (the owner chose "Allow editing" for extra folders).

## Intent

The best-practices review limited Claude's built-in file tools to the chat's project folder (before that, a "Read my
files" chat could read, and an editing chat could change, any file on the computer). The owner found that too tight:
business users keep documents in several places (a team folder, their own OneDrive, a shared drive). Like Claude Code's
additional working directories, a person should be able to give a chat more folders, and keep the boundary everywhere
else.

## Goals

- A chat can use extra folders besides its project folder: per chat, and for every chat (Settings).
- The AI, Lumen's own Office tools, attachments, pins and file cards all work with files in those folders.
- The chat's access level applies the same way in every folder: "Read my files" reads, "Create & edit files" may also
  change and create files there.
- It is always visible which folders a chat can reach.

## Non-goals

- Guided lifecycle runs keep working in their one run folder (run sources, stage outputs, `lumen` run proposals).
  Settings-level folders do reach a run stage's chat, as they reach every chat.
- Azure DevOps backlog exports keep saving into the project folder.
- No per-folder access levels (a read-only folder in an editing chat). The owner chose editing for all folders.

## Anti-goals

- Giving back "anywhere": a whole drive (`C:\`, `/`, `\\server\share`) is refused as an extra folder.
- A path an AI reply names is never trusted on its own: every check is against the chat's folder list, computed by the
  server, never one the browser or the AI supplies.

## Approaches considered

1. **Extra folders as a list on the chat and in Settings, passed to every engine and tool (chosen).** Both engines have
   `--add-dir`; Lumen's tool servers get the list in their environment; the server checks files against the list.
   Matches Claude Code's model and the owner's request.
2. **Let the project folder be a parent folder** (e.g. `C:\Users\me`). Works today with no code, but widens every chat
   to everything under that parent and moves where new files and `.lumen` history land. Rejected: it is the "anywhere"
   problem again, one level down.
3. **Undo the restriction** (allow Claude to read and edit anywhere). Rejected: any page or document with hidden
   instructions could have the AI read or change any file.

## Design

### What people see

- **Chat folder pill menu** gains **Other folders…** (in a chat: this chat's list; on the home screen: the every-chat
  list). It opens a small window listing the folders, each with **Remove**, plus **Add a folder** (the existing in-app
  folder picker, action "Use this folder too"). In a chat the every-chat folders are listed too, marked "every chat ·
  change in Settings".
- The pill shows the project folder's name and `+N` when the chat can use N other folders; its tooltip lists them.
- **Settings** gains **Other folders Lumen can use** under the default notebook, with the same list, Add and Remove.
- File pickers ("/" in the composer, **Choose files**) and the Notebook drawer list the other folders' files after the
  project folder's, each group headed with the folder's name.
- A folder that can't be found (a disconnected drive) is shown as "can't be found" and skipped until it is back.
- Toasts: "Lumen can now use <name> in this chat" / "…in every chat"; refusal messages: "Choose a folder, not a whole
  drive."; "That folder doesn't exist."; "That's already this chat's project folder."

### Rules

- Stored fields: `conversation.extraFolders` and `settings.extraFolders`, arrays of absolute paths. Older files lack them
  and mean `[]`. Saved through a cleaner that keeps existing folders only, drops duplicates (case-insensitive on Windows),
  the project folder itself, whole drives, and anything that isn't a string; at most 20.
- A chat's folders: the project folder first, then the chat's own extra folders, then the every-chat ones, minus
  duplicates and folders that can't be found. The server computes this for each turn (`chatFolders`).
- A file belongs to the chat if it is inside one of these folders, both as written and once links are followed (the same
  two-step check as `workspaceFile`). Relative paths resolve against the project folder.
- Attachments, pinned files, file cards from AI replies and file events are filtered with that check.
- **Engines.** Claude: one `--add-dir <folder>` per extra folder, plus `Read(//…/**)` for each (and `Edit(//…/**)` in
  editing chats), the same rules the project folder gets. Copilot: one `--add-dir <folder>` per extra folder.
  Changing the list doesn't clear the engines' saved conversations (the folders are given on every turn).
- **System prompt.** Lists the other folders by full path; says new files go in the project folder unless the user names
  another of the chat's folders.
- **Office tools** (`office` server). `OFFICE_MCP_FOLDERS` carries the extra folders as a JSON list (not joined with the
  platform's path separator: a folder name may hold `;`, which would split it into folders nobody added). A path is accepted if it is inside any of the chat's folders (links followed). The name-only lookup and
  `list_files` cover every folder (other folders' files shown with full paths). Read-only chats stay read-only in every
  folder.
- **Where tool output lands.** A file the AI names without a folder goes in the project folder. A tool that files output
  beside its input (status reports, gate packs, cutover snapshots, plan history, "(updated)" copies) uses the folder that
  holds that input. "See changes" snapshots go to `<that folder>/.lumen/snapshots/<reply id>/`, so each folder keeps its
  own history. (Builder's call, recorded here: it keeps a file's history with the file.)
- **File routes** (open, file-pair, diff, file-status, files list) keep taking a `workspace`; the browser passes the chat
  folder that holds the file. Snapshot lookup then finds `<that folder>/.lumen/snapshots/…` unchanged.
- Access levels are unchanged: "Just chat" still reaches no files in any folder.

## Left to the builder

- Exact markup and CSS of the Other folders window and the Settings section (reuse the existing modal and list styles).
- How the file-picker groups look (reuse the existing list rows with a small group heading).
- Test layout: unit tests for the cleaner, `chatFolders`, the file check, Claude args, Copilot args, office tool
  confinement with two roots and per-folder snapshots; a browser test for adding and removing a folder.
- Intents to update: 02 (folder), 06 (access), 08 (attach), 09 (pin), 13 (see changes), 61 (local and private).
