# 101 — Add your own skills

## Intent
As a BA, PM or delivery lead, I want to add a skill of my own (my team's status report steps, our estimation
checklist, our Word template for design documents) and switch it on for an agent the same way I switch on the
built-in skills, so that Lumen follows my team's practice without me pasting the same instructions into every chat.

## Where
- **Agents › Your skills** (page header): the list of skills you added, with **Add a skill** and **Upload a skill**.
  Clicking one opens it in the skill editor.
- **Agents › Create agent / Customize › Capabilities**: your skills are listed with the built-in ones (same compact
  rows, same order and search, [15](15-build-an-agent.md)), marked **Yours**, **Uploaded** or **Team**. Under the list,
  **Add a skill** and **Upload a skill**; a skill added there is switched on for the agent being edited.
- **Settings › Advanced › Back up now / Restore from a backup** ([79](79-backup-and-restore.md)): your skills are part
  of a backup (the **Your skills** row).
- In chat, two tools Lumen adds by itself: `read_skill_file` ("Reading <file> from your skill “<name>”") and, in
  **Create & edit files** chats, `use_skill_template` ("Copying the template <file> into your project folder").

## Inputs & controls
**The skill editor** (dialog titled **Add a skill** or **Edit <name>**):
| Control | Effect |
|---|---|
| **Name** | Required, up to 80 characters. A new skill's id is `my-<name in lower case with dashes>` (`-2`, `-3`… when taken); it never changes. |
| **Description**, **Icon** | One line (up to 300 characters); one of a dozen emojis. |
| **Instructions** + **Write / Preview** | The skill's text (Markdown). **Preview** shows it formatted. The line below says how much of the per-chat allowance it uses: "Uses 3 KB of the 100 KB a chat allows for your skills' instructions together." |
| **What it can use** | A checklist of Lumen's own tools, in plain words, grouped **Read** and **Change** ("only in chats set to Create & edit files"). Only tools the built-in skills use are offered (office, lumen and Azure DevOps tools; not Microsoft 365). Tools an uploaded skill asked for that Lumen doesn't have are listed under "Left out because Lumen doesn't have them: …". |
| **Join chats automatically when these file types are attached** | File types such as `.xlsx, .csv`. Once typed, a tick box says "This skill will join any chat where you attach .xlsx, .csv files."; the skill joins by file type only when it is ticked. |
| **Files** | **Reference files** (notes, examples, checklists the AI reads) and **Templates** (Word, Excel, PowerPoint or text files to fill in), each with **Add a reference file** / **Add a template** and a remove button per file. A new skill says "Add reference files and templates after you save the skill." Programs in an uploaded skill are listed under **Programs (not run yet)**: "Lumen doesn't run a skill's programs yet. They are kept with the skill." |
| **Add skill** / **Save changes** | Saves; toast "<name> is ready. Switch it on for an agent." or "Skill saved". |
| **Download** (existing skills) | A zip of the skill folder. |
| **Delete** (existing skills) | Asks "Delete <name>?" ("Agents that use it stop using it. The skill moves to Lumen's trash folder."), then "Skill deleted". |

**Upload a skill** takes a `SKILL.md` (or `.md`) file or a `.zip` of a skill folder (SKILL.md at the top or inside one
top folder, with optional `references/`, `templates/` and `scripts/`). The toast says what was added and what was left
out ("Added Team status pack. Left out tools Lumen doesn't have: run_anything. Its programs (1) are kept but not run."),
and the editor opens on the new skill so its file types can be confirmed.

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
  using this computer.)", "(Skill uploaded from a file.)" or "(Skill from the team library.)" (from `.origin.json`,
  which Lumen writes) — then its instructions and a list of its files by name, telling the AI to open them with
  `read_skill_file` and copy templates with `use_skill_template`. Programs are listed with "Lumen can't run a skill's
  programs yet; don't try". No path into the data folder is given.
- **read_skill_file** `{ skill, file, startAt? }` (lumen server, every access level, read-only) returns the file's text in
  pages of 60,000 characters; Word, Excel, PowerPoint and PDF files are read as text. It refuses ids that don't start
  with `my-`, paths with `..`, absolute paths, dot files and anything outside the skill folder once links are followed.
- **use_skill_template** `{ skill, template, saveAs? }` (office server, edit only) copies `templates/<file>` into the
  project folder (or `saveAs`, with the same file type), never over a file ("Status (2).md" instead), records it for
  Undo, and returns `saved`, which becomes a file card. The skill's folder is passed to the office server as
  `OFFICE_MCP_SKILLS` and is never one of the folders its other tools can write.
- **Size allowance.** The instructions of the skills of yours that are on in a chat may be 100 KB together (UTF-8);
  built-in skills and files don't count. Over it the reply doesn't start and the chat says "This chat's skills are too
  long together (110 KB of 100 KB). Turn off one of: Huge A (60 KB), Huge B (50 KB)." (largest first). A scheduled check
  records the same message as its error.
- **Limits on a new chat.** A new chat accepts at most 5 extra skills besides its agent's (built-in and yours together).
- **API** (`lib/server/routes/skills.js`, behind the same request checks as every route): `GET /api/skills` (built-in
  first, then yours with `source`, `origin`, `body`, `tools`, `dropped`, `templates`, `scripts`; never file paths),
  `GET /api/skills/tools`, `POST /api/skills`, `PUT /api/skills/:id`, `DELETE /api/skills/:id` (to
  `data/trash/skills/<id>-<time>`), `GET /api/skills/:id/export` (without `.origin.json`), `POST /api/skills/upload?name=`,
  `POST /api/skills/:id/files?kind=references|templates&name=` and `DELETE /api/skills/:id/files?path=`. Built-in ids are
  refused (403). Raw uploads sent as a form or plain text are refused (415).
- **Upload checks**, all before anything is written (then into a temporary folder renamed into place): SKILL.md at most
  64 KB; a zip at most 20 MB, at most 200 files and 20 MB unpacked (counted while unpacking); no `..`, absolute paths,
  backslashes, links, names with `:`, Windows device names (`NUL.txt`), names ending in a dot or space, or names that
  differ only in capitals. `__MACOSX` and dot files in the zip are skipped (the zip's own `.origin.json` too). An uploaded
  skill never joins chats by file type until confirmed: `autoExtensions` is removed from its SKILL.md.
- **Agents keep the id** of a deleted skill; it is ignored while missing. Exports to VS Code and Microsoft 365 Copilot
  leave skills of yours out for now.
- **Backup** holds each skill of yours file by file under `skills/<id>/`, with `.origin.json`. Replace makes your skills
  match the backup; Add adds the ones whose id isn't here and keeps the rest. A backup holding `skill-trust.json` (whether
  a skill may run programs, a later release) is refused.

## Outputs
- Your skills in the Capabilities list, the **Your skills** dialog, and the chats of agents that use them; copied
  templates as file cards; a downloaded `<id>.zip`.

## Acceptance criteria
- Built-in skills give exactly the tools they gave before grants, at every access level and context:
  `test/user-skills.test.js` › every built-in skill gives the same tools… (`test/fixtures/builtin-tool-config.json`).
- Loading, tools kept and dropped, write tools, file types only when confirmed, files by kind, links and junctions left
  out, `LUMEN_DATA`, no folder, edits on disk, the prompt's provenance line, the size allowance (also on a real turn),
  `read_skill_file` and `use_skill_template` confinement, the API with every upload check, export, the tool checklist and
  the backup: `test/user-skills.test.js`.
- Writing a skill, switching it on for an agent and seeing its text reach the engine; uploading a zip with a template and
  copying it in an edit chat (twice: a numbered copy); deleting; adding a skill from the agent builder:
  `e2e/user-skills.spec.js`.

## Limits
- A skill's programs (`scripts/`) are kept and listed but never run (Release 2 of plan 32).
- No "start from a built-in skill", team library skills or exports of your skills yet.
- Tools are limited to the ones built-in skills use; a skill can't bring its own tool server.
- Chats don't have their own skill switches in the UI: a skill is switched on through an agent (or by file type).

## Source
`lib/user-skills.js`, `lib/skills.js` (`grants`, `catalogue`, `toolConfig`, `promptFor`, `budgetProblem`),
`lib/server/routes/skills.js`, `lib/server/chat.js` (size check), `tools/lumen-mcp.js` (`read_skill_file`),
`tools/office-mcp.js` (`use_skill_template`), `lib/tool-labels.js` (`toolTitle`, labels), `lib/backup.js` (`skillFile`),
`public/js/skills.js`, `public/js/agents.js`, `public/app.css`; plan `docs/plans/32-user-skills.md`.
