# 101 — Add your own skills

## Intent
As a BA, PM or delivery lead, I want to add a skill of my own (my team's status report steps, our estimation
checklist, our Word template for design documents) and switch it on for an agent the same way I switch on the
built-in skills, so that Lumen follows my team's practice without me pasting the same instructions into every chat.

## Where
- **Agents › Your skills** (page header): the list of skills you added ("Skills you wrote, copied or uploaded."), with
  **Upload a skill**, **Start from a built-in skill** and **Add a skill**. Clicking one opens it in the skill editor.
  Below, **From your team** lists the team library's skills ([80](80-shared-team-library.md)) with the **Team** mark and
  "Shared by <who> on <date>"; clicking one opens it read-only (see below).
- **Agents › Create agent / Customize › Capabilities**: your skills are listed with the built-in ones (same compact
  rows, same order and search, [15](15-build-an-agent.md)), marked **Yours** or **Uploaded**; team skills are marked
  **Team** with "Shared by <who> on <date>" under their description. Under the list,
  **Add a skill**, **Upload a skill** and **Start from a built-in skill**; a skill added there is switched on for the
  agent being edited.
- **Settings › Advanced › Back up now / Restore from a backup** ([79](79-backup-and-restore.md)): your skills are part
  of a backup (the **Your skills** row).
- In chat, tools Lumen adds by itself: `read_skill_file` ("Reading <file> from your skill “<name>”"), in **Create &
  edit files** chats `use_skill_template` ("Copying the template <file> into your project folder"), and, for a skill
  you allowed to run programs, `run_skill_script` ("Asking to run <program> from your skill “<name>”"), which shows a
  **Run <program>** card in the reply.
- **Agents › Export to VS Code** ([15](15-build-an-agent.md)): an exported agent takes the skills of yours it uses.

## Inputs & controls
**The skill editor** (dialog titled **Add a skill** or **Edit <name>**):
| Control | Effect |
|---|---|
| **Name** | Required, up to 80 characters. A new skill's id is `my-<name in lower case with dashes>` (`-2`, `-3`… when taken); it never changes. |
| **Description**, **Icon** | One line (up to 300 characters); one of a dozen emojis. |
| **Instructions** + **Write / Preview** | The skill's text (Markdown). **Preview** shows it formatted. The line below says how much of the per-chat allowance it uses: "Uses 3 KB of the 100 KB a chat allows for your skills' instructions together." |
| **What it can use** | A checklist of Lumen's own tools, in plain words, grouped **Read** and **Change** ("only in chats set to Create & edit files"). Only tools the built-in skills use are offered (office, lumen and Azure DevOps tools; not Microsoft 365). Tools an uploaded skill asked for that Lumen doesn't have are listed under "Left out because Lumen doesn't have them: …". |
| **Join chats automatically when these file types are attached** | File types such as `.xlsx, .csv`. Once typed, a tick box says "This skill will join any chat where you attach .xlsx, .csv files."; the skill joins by file type only when it is ticked. |
| **Files** | **Reference files** (notes, examples, checklists the AI reads), **Templates** (Word, Excel, PowerPoint or text files to fill in) and **Programs** ("PowerShell, Node or Python programs the AI can ask to run"), each with **Add a reference file** / **Add a template** / **Add a program** (`.ps1`, `.js` or `.py` only) and a remove button per file. Each program has **View** (its text). A new skill says "Add reference files and templates after you save the skill." |
| **Allow this skill to run programs** (under Programs, when the skill has any) | Shown with the warning "A program runs on your computer with your permissions: it can read and change your files and use your accounts. The AI can only ask to run one; Lumen asks you before each run, and only in chats set to Create & edit files. Allow only programs you trust, and look at each with View first." and the folder's **Fingerprint** (12 characters). Once allowed: "Allowed to run its programs, as it is now." with **Stop allowing**. After any change to the skill's files (an edit, a new upload, a file added or removed, or a change in Explorer): "Changed since you allowed it. Look at the programs again before you allow it." On other systems than Windows: "Running programs from a skill is only available on Windows." When Lumen's data folder is inside the default project folder or a folder every chat uses, a warning says programs won't run until it isn't. |
| **Add skill** / **Save changes** | Saves; toast "<name> is ready. Switch it on for an agent." or "Skill saved". |
| **Download** (existing skills) | A zip of the skill folder. |
| **Delete** (existing skills) | Asks "Delete <name>?" ("Agents that use it stop using it. The skill moves to Lumen's trash folder."), then "Skill deleted". |

**Upload a skill** takes a `SKILL.md` (or `.md`) file or a `.zip` of a skill folder (SKILL.md at the top or inside one
top folder, with optional `references/`, `templates/` and `scripts/`). The toast says what was added and what was left
out ("Added Team status pack. Left out tools Lumen doesn't have: run_anything. It has a program: look at it under Files
before you allow it to run."), and the editor opens on the new skill so its file types can be confirmed. An uploaded
skill is never allowed to run programs until you allow it.

**Start from a built-in skill** opens a list of Lumen's built-in skills ("Pick one to copy. You get your own version to
change; the built-in skill stays as it is."). Lumen's own guide and Microsoft 365 (its tools can't be used by a skill of
yours) aren't listed. Picking one opens **Add a skill** filled in from it: "A copy of Lumen's built-in skill "<name>".
Change it to fit how your team works; the built-in skill stays as it is." The name is "<name> (my copy)"; its icon,
description, instructions and tools are the built-in's; its file types are filled in but the tick box isn't ticked (as
for an upload); **Files** says "Its reference files are copied when you add it: …". Nothing is saved until **Add skill**.
Cancel leaves nothing behind. The built-in skill is never changed.

**A team skill** opens read-only: its name as the title and "Shared by <who> on <date> in your team library. You can use
it here as it is; to change it, start your own version from it." Name, description, icon, instructions, tools and file
types can't be changed (Write / Preview still switch); Files lists its files without add or remove, with **View** on
programs and the sites its programs may reach as text; **Allow this skill to run programs** works as for yours (on this
computer only). The tick box "This skill will join any chat where you attach …" is this person's own choice, saved at
once (`<data>/team-skills/.file-types.json`, with the file types shown); it starts unticked. A file type the
team adds later needs ticking again (the tick covers exactly the list shown when it was made), and it is dropped when the
skill leaves the library (so a skill later shared under the same name starts unticked) and when the library in Settings
changes. There is no Save, Delete, Download or Share; the
buttons are **Close** and **Start from this skill**, which opens **Add a skill** filled in from it: "A copy of your team's
skill "<name>". Change it to fit how you work; the team's skill stays as it is." **Files** says "Its files are copied
when you add it: …": on **Add skill** all its files (references, templates and programs, where they were) are copied
and `.origin.json` reads `{ origin: 'copied', from: 'team' }`. Changing, deleting, adding or removing files of, or
downloading, a team skill is refused (403): "Team skills are kept in the team library. Start from this skill to make
your own version." Team skills are never part of a backup, and can't be restored from one.

**Share with my team** (in the editor of a skill of yours, shown when a team library is set): after the usual
confirmation naming the folder, it writes the skill's folder into the library (`skills/<name>/`, `<name>` the id without
`my-`, never `.origin.json`). A skill with links, over the upload limits or with a file name Lumen can't share is refused
with the reason. If the library has that folder already, the answer says who shared it and when, and **Replace** writes
over it. You then see both your skill (**Yours**) and the team's (**Team**). Sharing an agent that uses skills of yours
offers those skills as ticked boxes, see [80](80-shared-team-library.md).

**The program card** in a reply (**Run <program>**, "Program"): the skill and where it came from (yours / uploaded /
from your team's library), the program, its inputs, "Runs in: This chat's project folder", the fingerprint, and "This
runs a program on your computer with your permissions. It can read and change your files."
| Control | Effect |
|---|---|
| **Run** | Runs it now (toast "Ran <program>"). The card then shows **Ran** with "Ran successfully." / "Ended with exit code N." / "Stopped after two minutes.", **Files changed: …**, and the **Output**. |
| **Run and don't ask again in this chat** | Runs it, and later requests for the same program in this chat run without a card's click, "with whatever inputs the AI chooses" (the card says so). For an uploaded or team skill it is offered only after you have run that program by hand in this chat. |
| **Don't run** | Nothing runs; the card shows **Not run** and the AI is told. |
| **Stop allowing** (on a **Ran automatically** card) | Lumen asks again before the next run of that program in this chat. |
When the skill isn't allowed, or changed since, the card says so and offers only **Don't run**.

## Behaviour (as implemented)
- **Where skills live.** `<LUMEN_DATA>/skills/my-<slug>/` (the data folder, kept across updates). Lumen loads only
  folders named `my-` + up to 60 lower-case letters, digits or dashes that hold a `SKILL.md`; a folder that is a link or
  junction is never read. The id is always the folder name: a `name:` in the front matter can't shadow a built-in skill.
  Edits made in Explorer show up: the parsed skill is kept while SKILL.md, `.origin.json` and the skill's folders are
  unchanged (`lib/user-skills.js`, `loadAll`).
- **SKILL.md** front matter: `title`, `emoji`, `description`, `tools` (comma separated, `server:tool` or a bare name
  looked up on office, then lumen, then ado), `extensions`, and `autoExtensions: confirmed` (written by the editor when
  the file types are confirmed). The rest is the instructions.
- **Tools.** Every skill, built-in or yours, has `grants: [{ server, tool, write }]`; `toolConfig` gives tools from those
  alone. A built-in skill's grants come from its `readTools`/`writeTools`, so its tools are unchanged. A tool of yours is
  a write tool when a built-in skill lists it under `writeTools` on that server. The chat's file access still decides:
  **Just chat** gives only Lumen's own tools, **Read my files** only read tools, **Create & edit files** both. Azure
  DevOps tools load only once it is connected; proposal tools are left out of scheduled checks and workflow stage chats,
  as for built-ins. Lumen adds `lumen:read_skill_file` to every skill of yours and `office:use_skill_template` (a write
  tool) to one with templates.
- **Files** are sorted by folder: `templates/…` are templates, `scripts/…` are programs, everything else (usually
  `references/…`) is a reference. Dot files are left out. A link or junction inside the folder, or anything whose real
  path is outside it, is left out.
- **In the prompt** a skill of yours reads `## Skill: <title>`, then where it came from — "(Skill written by the person
  using this computer.)", "(Skill uploaded from a file.)", "(Skill started from one of Lumen's built-in skills and
  changed by the person using this computer.)", "(Skill started from the team library and changed by the person using
  this computer.)" or "(Skill from the team library.)" (from `.origin.json`,
  which Lumen writes) — then its instructions and a list of its files by name, telling the AI to open them with
  `read_skill_file` and copy templates with `use_skill_template`. Programs are listed with how to ask for a run
  (`run_skill_script`), and "If you don't have run_skill_script in this chat, don't try to run it another way: tell the
  person what it would do, and that it can run in a chat set to "Create & edit files" once they allow this skill to run
  programs". No path into the data folder is given.
- **read_skill_file** `{ skill, file, startAt? }` (lumen server, every access level, read-only) returns the file's text in
  pages of 60,000 characters; Word, Excel, PowerPoint and PDF files are read as text. It refuses ids that start with neither `my-` nor `team-`,
  paths with `..`, absolute paths, dot files and anything outside the skill folder once links are followed.
- **use_skill_template** `{ skill, template, saveAs? }` (office server, edit only) copies `templates/<file>` into the
  project folder (or `saveAs`, with the same file type), never over a file ("Status (2).md" instead), records it for
  Undo, and returns `saved`, which becomes a file card. The skill's folder is passed to the office server as
  `OFFICE_MCP_SKILLS` and is never one of the folders its other tools can write.
- **Size allowance.** The instructions of the skills of yours that are on in a chat may be 100 KB together (UTF-8);
  built-in skills and files don't count. Over it the reply doesn't start and the chat says "This chat's skills are too
  long together (110 KB of 100 KB). Turn off one of: Huge A (60 KB), Huge B (50 KB)." (largest first). A scheduled check
  records the same message as its error.
- **Team skills** (`source: 'team'`, [80](80-shared-team-library.md)) are loaded by `loadTeam` from the checked copies in
  `<LUMEN_DATA>/team-skills/team-<name>/`, parsed like yours, after yours in `skills.all()`; they use `read_skill_file`,
  `use_skill_template`, the size allowance, the VS Code export and the programs' allowing (by the local copy's
  fingerprint, per computer; "Run and don't ask again" needs a run by hand first) like yours, and are refused edit,
  delete, files, zip download and backup. Their file types apply only when this person confirmed exactly that list.
- **Limits on a new chat.** A new chat accepts at most 5 extra skills besides its agent's (built-in and yours together).
- **API** (`lib/server/routes/skills.js`, behind the same request checks as every route): `GET /api/skills` (built-in
  first, then yours with `source`, `origin`, `body`, `tools`, `dropped`, `templates`, `scripts`; never file paths),
  `GET /api/skills/tools`, `POST /api/skills` (with `from: <built-in id>`: a copy of that skill, its reference files
  copied under `references/`, origin `copied`; with `from: <team- id>`: a copy of that team skill with all its files,
  origin `{ origin: 'copied', from: 'team' }`; a `from` that isn't a built-in skill that can be copied or a team skill
  this computer has is refused, 400), `GET /api/skills/:id/draft` (a built-in or team skill as the editor's fields,
  writing nothing; built-in skills in the list carry `copyable`), `POST /api/skills/:id/file-types` (a team skill only:
  `{ on }` ticks or unticks its file types on this computer, as the list shows them now; answers the skill; another
  id is 404), `PUT /api/skills/:id`, `DELETE /api/skills/:id` (to
  `data/trash/skills/<id>-<time>`), `GET /api/skills/:id/export` (without `.origin.json`), `POST /api/skills/upload?name=`,
  `POST /api/skills/:id/files?kind=references|templates|scripts&name=` (programs: `.ps1`, `.js`, `.py`),
  `GET /api/skills/:id/files?path=` (a file as text, for **View**), `DELETE /api/skills/:id/files?path=`, and
  `GET|POST|DELETE /api/skills/:id/programs` (whether it may run programs: `{ supported, state, short, dataInFolder }`;
  allow; stop allowing). Built-in ids are refused (403). Raw uploads sent as a form or plain text are refused (415).
  Deleting a skill also stops allowing it.
- **Upload checks**, all before anything is written (then into a temporary folder renamed into place): SKILL.md at most
  64 KB; a zip at most 20 MB, at most 200 files and 20 MB unpacked (counted while unpacking); no `..`, absolute paths,
  backslashes, links, names with `:`, Windows device names (`NUL.txt`), names ending in a dot or space, or names that
  differ only in capitals. `__MACOSX` and dot files in the zip are skipped (the zip's own `.origin.json` too). An uploaded
  skill never joins chats by file type until confirmed: `autoExtensions` is removed from its SKILL.md.
- **Agents keep the id** of a deleted skill; it is ignored while missing.
- **Export to VS Code** includes your skills: each skill of yours an exported agent uses is written to
  `.claude/skills/<id>/` and `.github/skills/<id>/` with its SKILL.md and all its reference, template and program files,
  and the agent files list them. `.origin.json`, hidden files and anything behind a link are never copied; built-in
  skills export exactly as before. The Microsoft 365 Copilot export still leaves skills of yours out.
- **Backup** holds each skill of yours file by file under `skills/<id>/`, with `.origin.json`. Replace makes your skills
  match the backup; Add adds the ones whose id isn't here and keeps the rest. Whether a skill may run programs is never
  backed up or restored (nor the key that signs it, the program log or requests waiting for a decision): a restored
  skill must be allowed again. A backup holding `skill-trust.json` is refused.

### Programs (plan 32, Release 2; design note `docs/plans/32-user-skills-design-note.md`)
- **The AI only asks.** `run_skill_script { skill, script, args?, reason? }` (lumen server) checks the request's shape
  (`scripts/<name>.ps1|.js|.py`, at most 20 inputs of 2,000 characters), stages it as
  `data/script-pending/<chat>/ls-<id>.json` and returns `{"pending": "ls-<id>"}`; the reply shows the card. It never
  runs anything. It is offered only in **Create & edit files** chats a person started (never a scheduled check or a
  workflow stage's chat), and only for skills that are on in the chat and allowed to run programs with their files
  unchanged since. No skill can ask for the tool by name.
- **Allowing** (`lib/skill-trust.js`) records the skill folder's fingerprint: SHA-256 over the sorted list of every file
  (SKILL.md, references, templates, programs; not `.origin.json`, dot files or links) with each file's SHA-256. It is
  stored in `data/skill-trust.json` with an HMAC under a random key kept with Windows DPAPI (`data/secrets/`), so an
  entry written by anything else, copied to another skill, or re-dated, doesn't count.
- **Lumen runs it** (`lib/server/script-decisions.js`, `lib/skill-scripts.js`) only when, at that moment: the chat is
  set to **Create & edit files** and isn't a scheduled check or stage chat; no reply is running in it; Lumen's data folder
  isn't inside (or the same as) any of the chat's folders; the skill is allowed and its fingerprint now equals both the
  allowed one and the one on the card that was clicked. The folder is copied into a fresh temporary folder while it is
  fingerprinted again, and the copy is what runs (removed afterwards). `.ps1` runs in Windows PowerShell (`-NoProfile
  -NonInteractive -ExecutionPolicy Bypass -File`), `.js` in Lumen's own Node, `.py` with `py -3 -I` or `python -I` from
  PATH (the Microsoft Store stand-in doesn't count; otherwise "Python isn't installed on this computer, so this program
  can't run."); anything else is refused. It starts directly with an argument list (never a shell), in the chat's project
  folder, with the inputs as arguments, `LUMEN_SKILL_DIR` (the copy) and `LUMEN_WORKSPACE`, and only a short list of
  environment variables (`PATH`, `SystemRoot`, `TEMP`, `USERPROFILE`, `APPDATA`, …): no Azure DevOps key, tokens or
  other variables. This keeps secrets out of its output by accident; without the sandbox (below) the program runs as
  you.
- **Limits:** two minutes, then the program and everything it started are ended (`taskkill /T /F`); output kept up to
  200 KB.
- **What it changed.** The chat's folders are listed (and recently changed files copied, 20 MB each, 100 MB and 2 s in
  all) before the run and listed again after. Changed and new files are recorded on the reply that holds the card: they
  become file cards, and **See changes** / **Undo** work as for any reply; a file with no earlier copy is listed as
  changed with no earlier version.
- **The AI hears back** in a note on its next turn: who ran it, the inputs, the exit code (or the two-minute stop), the
  files changed and the first 20,000 characters of output. After a run, Lumen starts that next turn itself: the chat shows
  a small line "Lumen ran <program> and is continuing." instead of a message from you. **Don't run** adds a note and starts
  nothing. At most five such turns follow one another without a message from you.
- **Run and don't ask again** is kept in memory only, for that chat, skill, program and fingerprint: it ends when Lumen
  restarts, the skill changes, or you click **Stop allowing**; another chat never has it. Programs run this way show
  **Ran automatically** and run after the reply that asked has ended.
- **Program log.** Every request decision and run is added to `data/skill-script-audit.jsonl`: when, chat, reply,
  skill, program, inputs, fingerprint, what happened (`run`, `automatic`, `refused` with the reason, `not-run`,
  `stopped-allowing`), exit code, time taken and files changed (never the output).
- **Apply all** never runs a program; deleting a chat removes its waiting requests.

### The sandbox (plan 32, Release 3: Microsoft MXC, under the approvals)
- **Where it's used.** On Windows 11 24H2 or later (build 26100+), when Lumen finds Microsoft's `wxc-exec.exe` (below)
  and its `--probe` reports support, every approved program runs inside a Microsoft eXecution Container
  (`lib/skill-sandbox.js`). It runs after every check above (allowed, fingerprint, the card, the folders) and never
  instead of the approvals. Anywhere else programs run as in Release 2.
- **What it says.** The program card and the **Ran automatically** card have a **Protection** line: "Runs in a sandbox:
  only your project folder, no internet" (with the skill's sites: "…, the internet only at api.example.com") or "Runs
  without a sandbox on this computer". A card that already ran says where that run happened (a run from before Release 3
  ran without one); a card refused, not run or expired has no Protection line. The skill editor's Programs
  part says the same, and why there's none: "It needs Windows 11 24H2 or later.", "This computer's Windows doesn't
  support it.", or, when it isn't installed, a closed **How to turn the sandbox on** with the install command below. Each `run` and `automatic` line of the program log has `sandbox: "mxc"` or `"none"`.
- **What a program gets in the sandbox:** read and write in the chat's project folder only (not the chat's other
  folders); read-only access to the skill's temporary copy and the interpreter's own folder (for Python also its base install); its own private temp folder;
  no clipboard and no keyboard or mouse injection; no internet; the same short environment with a clean `PATH`
  (System32 first); the two-minute limit, which ends the programs it started too. A write anywhere else in your folders
  fails.
- **Internet sites.** A skill can name the hosts its programs need in its SKILL.md front matter, `network:
  api.example.com, example.org` (or in the editor: **Internet sites its programs may reach**). Names only (an `https://`
  prefix or path is dropped; wildcards and anything else that isn't a host name are ignored), at most ten. They are shown
  when you allow the skill, and SKILL.md is part of the fingerprint, so changing them needs allowing again. MXC's rules
  take addresses, not names: when the program starts Lumen looks each name up and allows those addresses on ports 80 and
  443. While any site is allowed, name lookups work for every name, but connections go only to the allowed addresses. A
  name Lumen can't look up is named at the end of the output. Without the sandbox, `network:` has no effect.
- **Python** runs in the sandbox only from a python.org install (`python.exe` on PATH, or the `py` launcher's target).
  When the only Python is the Microsoft Store one, the run is refused: "Install Python from python.org to run this
  skill's program safely." (MXC can't start packaged apps.)
- **Results.** Lumen asks MXC to check the request first (`--dry-run`); only a refusal there shows "The sandbox couldn't
  start the program." with MXC's message, and nothing ran. Once a program has started it is always recorded as a run,
  with its files and output, whatever it prints; it counts as stopped by the time limit only when the two minutes really
  passed. Exit codes show as numbers, as without the sandbox.
- **Diagnostic events.** The sandbox is Microsoft's: on Windows it sends four "Required" diagnostic events to Microsoft,
  which Lumen can't turn off (Lumen asks MXC to leave out the optional ones). The editor's Programs part says so.
- **Getting `wxc-exec.exe`.** Lumen ships no MXC program, and MXC (MIT, github.com/microsoft/mxc) has no installer: it
  publishes `wxc-exec.exe` in its npm package. Whoever looks after the computer runs
  `npm install -g --ignore-scripts @microsoft/mxc-sdk@1.3.0` and restarts Lumen. Lumen then finds it on its own in npm's
  global folder (`NPM_CONFIG_PREFIX`, else `%APPDATA%\npm`): `node_modules\@microsoft\mxc-sdk\bin\<x64|arm64>\wxc-exec.exe`,
  the folder for this computer's chip. Lumen never looks on PATH or in a project folder, since it runs this file and
  believes what it says about the sandbox. Installed elsewhere (or a global folder set only in `.npmrc`): set
  `LUMEN_MXC_EXEC` to the full path of `wxc-exec.exe`; once set it is the only place Lumen looks, and
  `LUMEN_MXC_EXEC=off` turns the sandbox off. Keep the other files of `bin/<arch>/` next to `wxc-exec.exe`. Lumen sends contract version `1.0.0`; a
  `wxc-exec.exe` from another MXC release may need another contract version, and then refuses the request ("The sandbox
  couldn't start the program. …").

## Outputs
- Your skills in the Capabilities list, the **Your skills** dialog, and the chats of agents that use them; copied
  templates as file cards; a downloaded `<id>.zip`.

## Acceptance criteria
- Built-in skills give exactly the tools they gave before grants, at every access level and context:
  `test/user-skills.test.js` › every built-in skill gives the same tools… (`test/fixtures/builtin-tool-config.json`).
- Loading, tools kept and dropped, write tools, file types only when confirmed, files by kind, links and junctions left
  out, `LUMEN_DATA`, no folder, edits on disk, the prompt's provenance line, the size allowance (also on a real turn),
  `read_skill_file` and `use_skill_template` confinement, the API with every upload check, export, the tool checklist and
  the backup, starting from a built-in skill (what is offered, the draft, the copy and its files, bad `from`):
  `test/user-skills.test.js`.
- Writing a skill, switching it on for an agent and seeing its text reach the engine; uploading a zip with a template and
  copying it in an edit chat (twice: a numbered copy); deleting; adding a skill from the agent builder; starting from a
  built-in skill in the agent builder and seeing the changed copy reach the engine:
  `e2e/user-skills.spec.js`.
- Team skills: shown read-only with who shared them, the draft and copy of all their files, the file-type tick box,
  the refused changes and their wording, a tick not covering a file type the team adds later or surviving a skill
  that left, sharing an agent with its skills (a name already taken is dropped unless replaced): `test/team-skills.test.js`;
  copying, settled folders, removal after two reads, limits, links, time limits, sharing and Replace:
  `test/team-skills-sync.test.js`; From your team, the read-only editor, Start from
  this skill, Share with my team and a team skill's text reaching the engine: `e2e/team-skills.spec.js`.
- Export to VS Code with your skills' files, never `.origin.json` or links, built-in output unchanged:
  `test/vscode-export-user-skills.test.js`, `test/copilot-export.test.js`.
- Programs. The fingerprint, allowing, a forged, moved or re-dated entry, a changed file, no key store:
  `test/skill-trust.test.js`. Only .ps1/.js/.py from `scripts/`, run from a copy in the project folder, no secrets in the
  environment, refused when the data folder is inside a chat folder, the time limit ends a grandchild, the output cap,
  Python missing, the log: `test/skill-scripts.test.js`. The tool only in edit chats a person started and only for
  allowed active skills, the staged request, Run with the card's fingerprint, files recorded on the reply, the note and
  the follow-up turn, Don't run, "don't ask again" and what ends it, uploaded skills, read-only chats, Apply all, chat
  delete, at most five automatic turns: `test/skill-script-wiring.test.js`. Allowing in the editor, running from the
  card, the automatic run and allowing again after an edit: `e2e/user-skills.spec.js`.
- The sandbox. When it counts as available, the request (only the project folder writable, network denied with the
  skill's addresses allowed, clipboard and injection blocked, clean PATH, PowerShell's module path), argument quoting,
  host rules, Store Python refused (also behind the launcher or a virtual environment), MXC's time limit, a refusal only
  from the dry run, a program printing MXC's error line still a run, crash codes kept, Lumen's own stop when `wxc-exec`
  hangs, a failed probe tried again, where `wxc-exec.exe` is looked for: `test/skill-sandbox.test.js`. The sandbox
  used only after every Release 2 check, the hosts taken from the checked copy, `mxc` / `none` on each result:
  `test/skill-scripts.test.js`; on the card (a run from before Release 3 shows "none") and the log: `test/skill-script-wiring.test.js`; `network:` through the
  editor: `test/user-skills.test.js`. Real runs (skipped where Lumen finds no sandbox): Node and PowerShell can't write
  outside the project folder or reach the internet, a named host is reachable and others aren't, a program written with `import`, a program
  printing MXC's error line, the time limit, Store Python: `test/skill-sandbox-real.test.js`; the card, the editor and the log through the browser:
  `e2e/skill-sandbox.spec.js`; the editor's **How to turn the sandbox on**: `e2e/user-skills.spec.js`.

## Limits
- Without the sandbox (Windows 10, older Windows 11, or `LUMEN_MXC_EXEC` not set), programs run as you, with your files
  and accounts. The approvals are the control either way; the sandbox only limits what an approved program can reach.
- The sandbox lets a program write anywhere in the project folder, including files it shouldn't change; **See changes** /
  **Undo** are the remedy, as without it. It doesn't cover the chat's other folders.
- No Microsoft 365 Copilot export of your skills yet.
- A copy doesn't follow later changes to the built-in skill it started from.
- Tools are limited to the ones built-in skills use; a skill can't bring its own tool server.
- Chats don't have their own skill switches in the UI: a skill is switched on through an agent (or by file type).

## Source
`lib/user-skills.js`, `lib/skills.js` (`grants`, `catalogue`, `toolConfig`, `promptFor`, `budgetProblem`),
`lib/server/routes/skills.js`, `lib/server/chat.js` (size check), `tools/lumen-mcp.js` (`read_skill_file`),
`tools/office-mcp.js` (`use_skill_template`), `lib/tool-labels.js` (`toolTitle`, labels), `lib/backup.js` (`skillFile`),
`lib/copilot-export.js` (`vsCodeKitFiles`, `skillFiles`), `lib/server/exports.js`,
`public/js/skills.js`, `public/js/agents.js`, `public/app.css`. Team skills: `lib/team-skills.js`,
`lib/team-library.js`, `public/js/team-library.js`, `test/team-skills.test.js`, `test/team-skills-sync.test.js`,
`e2e/team-skills.spec.js`; design `docs/plans/32-team-skills-design.md`. Programs: `lib/skill-trust.js`, `lib/skill-scripts.js`,
`lib/script-proposals.js`, `lib/server/script-decisions.js`, `lib/skill-sandbox.js` (Release 3), `lib/cli-bin.js` (`stopTree`), `tools/lumen-mcp.js`
(`run_skill_script`), `lib/server/chat.js` (`runTurn`'s `auto` turn, `afterTurn`), `lib/server/routes/chat.js` (the
card's routes), `public/js/ado-approvals.js` (`scriptCard`, `followRun`), `public/js/chat.js` (the "is continuing"
line). Plan `docs/plans/32-user-skills.md` and its design note `docs/plans/32-user-skills-design-note.md`.
