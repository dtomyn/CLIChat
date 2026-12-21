# Plan 32: Add your own skills

**Size:** large (three releases built)
**Files:**
- Release 1: changes to `lib/skills.js`, `lib/server/chat.js` (size budget), `server.js` (route list), `tools/lumen-mcp.js` (`read_skill_file`), `tools/office-mcp.js` (`use_skill_template`), `lib/tool-labels.js`, `lib/backup.js`, `public/js/agents.js`, `public/js/main.js`, `public/app.css`; new `lib/user-skills.js`, `lib/server/routes/skills.js`, `public/js/skills.js`; new tests `test/user-skills.test.js`, `e2e/user-skills.spec.js`; new intent `intents/101-add-your-own-skills.md`; updates to `intents/15-build-an-agent.md`.
- Release 2 (scripts): new `lib/skill-scripts.js`, `lib/skill-trust.js`; changes to `tools/lumen-mcp.js` (`run_skill_script`), `lib/tool-labels.js`, `lib/server/chat.js`, `lib/server/routes/chat.js`, `providers/claude-cli.js`, `providers/copilot-cli.js`, `lib/cli-bin.js` (tree kill), `public/js/ado-approvals.js`; new test `test/skill-scripts.test.js`; a widened check in `test/windows-powershell.test.js`.
- Later: `lib/copilot-export.js`, `lib/team-library.js`.

**Needs first:** nothing for Release 1. Release 2 starts only after its design note is written and approved (see Tasks).

## Intent
As a BA, PM or delivery lead, I want to add a skill of my own (my team's status report steps, our estimation
checklist, our Word template for design documents, a script that tidies our tracker export) and switch it on for an
agent or a chat, the same way I switch on the built-in skills, so that Lumen follows my team's practice without me
pasting the same instructions into every chat.

A skill folder has the shape Claude Code and VS Code already use:

```
my-status-pack/
  SKILL.md            instructions + front matter
  references/…        notes, examples, checklists the AI reads
  templates/…         .docx / .dotx / .xlsx / .pptx / .md files to fill in
  scripts/…           .ps1 / .js / .py programs the skill runs
```

## Why there is no way to do this today
This was never built, and it was never needed: every skill so far shipped with Lumen. The code assumes that in five places:

1. **One folder, inside the app.** `lib/skills.js` reads only `./skills/<id>/SKILL.md` next to the code (`DIR`).
   Nothing reads `data/`, so a skill can't be added without editing the install, and the next update would overwrite it.
2. **A skill is mostly a tool grant, on one server.** Front matter `server:` (one value, `skills.js:42`) plus
   `readTools` / `writeTools` turns on one of Lumen's MCP servers and adds tool names to the engine's allow-list
   (`toolConfig`). A user's file could ask for any tool, including write tools and `ado_propose_*`, which are what file
   access (Just chat / Read / Create & edit) controls.
3. **Reference files are read straight from disk.** `providers/claude-cli.js` adds `Read(<skills folder>/**)` only for
   the built-in folder. Copilot has no equivalent.
4. **Nothing can run a script.** No access level gives the AI a shell (`ACCESS_TOOLS` in `providers/claude-cli.js`
   has no `Bash`/`PowerShell`, not even in edit), so a skill's `scripts/` folder is unusable. This is deliberate: it is
   Lumen's main safety line for business users.
5. **The API is read-only.** `GET /api/skills` (`lib/server/routes/core.js:47`) lists skills; there is no create,
   upload or delete, and the agent builder only shows toggles for what that list returns.

Loading the engines' own skill folders (`~/.claude/skills`) is ruled out. It would get around `--strict-mcp-config`,
the fixed `--tools` list and Copilot's `--disable-builtin-mcps`, which keep each chat to the access the user chose.

## Decisions

Decided with the owner on 2026-12-20:

| # | Question | Decision |
|---|---|---|
| D1 | Scripts | **Lumen runs a skill's own scripts itself, with approval.** The AI never gets a shell. It *asks* to run a named script from the skill's folder. The person approves the skill once ("this skill runs programs on your computer") and then each run. Only in "Create & edit files" chats a person started: never in scheduled checks or any workflow stage's chat. |
| D2 | Built-in tools | **Yes, from a checklist.** A user skill may switch on tools Lumen already has (`office`, `lumen`, and `ado` reads/proposals when connected; not `m365`). The editor shows them in plain words, with read tools selected by default. Write tools still need "Create & edit files". Unknown names in an uploaded skill are dropped and the person is told which. |
| D3 | Turning on by file type | **Yes, after confirming.** The editor shows "This skill will join any chat where you attach .xlsx files" and the person confirms. Uploaded skills arrive with this off until confirmed. |
| D4 | Limits | **A per-chat total, not a count.** No cap on how many skills a person keeps. `SKILL.md` ≤ 64 KB; a zip ≤ 20 MB and ≤ 200 files. Each chat has a fixed budget for the switched-on user skills' instructions (see Size budget). Over it, Lumen says which skills to turn off instead of failing later. |
| D8 | Script languages | **PowerShell, Node and Python.** `.py` runs only when Python is installed; otherwise the AI tells the person Python is missing. |
| D9 | Asking per run | **The card offers "Run and don't ask again in this chat"** for that one script. This resets on a new chat, a changed skill folder or a Lumen restart (kept in memory only). For uploaded and team skills it is offered only after the person has run that script once by hand (confirmed 2026-12-20). See Runs without asking. |

Recommended (not yet confirmed):

| # | Question | Recommendation | Why |
|---|---|---|---|
| D5 | Where are they stored? | `data/skills/<id>/`, id always `my-<slug>` (the folder name, never the front matter `name`). | `data/` is the person's folder, kept across updates. The prefix stops a user skill from shadowing `excel` and keeps saved agents unambiguous. |
| D6 | Templates | The AI reads templates through `read_skill_file`. `use_skill_template` on the **office** server (edit only) **copies** one into the project folder as a new file, never overwriting, so the office tools can fill it. Word templates with `{{content}}` reuse plan 18's template filling. | The skill folder stays unchanged. The office server already has workspace confinement, the read-only refusal, snapshots and file cards. The lumen server has none of these (`claude-cli.js:256` ignores its `"saved"`). |
| D7 | Trust | Instructions are treated like a chat message. Each skill records where it came from (written here, uploaded, team library), and the prompt labels it that way. Scripts are treated as programs: nothing runs without approval, and a changed skill folder needs approving again. | Same model as custom agents' `instructions`. Scripts are the only new kind of risk. |

## Release 1: skills without scripts

### Loading (`lib/skills.js` + new `lib/user-skills.js`)
- **Where:** `all()` returns built-in skills (`source: 'builtin'`) followed by user skills (`source: 'user'`) from `<LUMEN_DATA>/skills/`. It reads only folders matching `/^my-[a-z0-9-]{1,60}$/` that contain a `SKILL.md`.
- **Tool grants instead of one server.** Every parsed skill gains `grants: [{ server, tool, write }]`, and `toolConfig` loops over grants instead of `s.server` + `readTools`/`writeTools`.
  - Built-in skills derive their grants from today's front matter, so they behave as before. A test compares the allow-list for each built-in skill before and after.
  - User skills list tools as `tools: office:read_spreadsheet, lumen:lumen_overview, …`. A bare name is looked up on the server that has it.
  - A tool counts as a write tool when any built-in skill lists it under `writeTools` for that server. The office server's own `write()` guard (`OFFICE_MCP_READONLY`) still refuses writes in read-only chats, so a mistake here can't widen access.
  - Unknown tools, `m365`, and `ado_propose_*` in scheduled runs are dropped, as `toolConfig` already does for built-ins.
- **For user skills, `parse()`:**
  - sets `id` from the folder name;
  - reads `autoExtensions: confirmed` (D3: `extensions` only count when it is present);
  - lists `references`, `templates` and `scripts` separately. Every file is resolved through `realpath` and must stay inside the skill folder (`inside()` from `lib/server/workspace.js:51`); links and junctions are refused;
  - reads its origin from `.origin.json` (`{ origin: 'written' | 'uploaded' | 'team', at }`), which Lumen writes. Dot files are already left out of references (`referencesOf`).
- **Cache:** per `SKILL.md`, keyed on its stat (mtime + size), plus a listing of the skills folder, so edits in Explorer and restores show up. Writes through the API clear the cache.
- **Prompt:** `promptFor` puts a provenance line before a user skill's text: *(Skill written by the person using this computer.)* or *(Skill uploaded from a file.)*, or *(Skill from the team library.)*. It lists templates and scripts by name and purpose, and tells the AI to open the skill's files with `read_skill_file`.
- **Limit on new chats:** `chat.js:238` accepts at most 5 skills when a chat starts. User skills share that limit; the intent says so.

### Reading skill files (`read_skill_file`, lumen server)
- `read_skill_file({ skill, file })` returns a user skill file's text. `.md/.txt/.csv/.json` are read directly; `.docx/.xlsx/.pptx/.pdf` go through the readers `read_document` already uses.
- It is confined to `<LUMEN_DATA>/skills/<skill>/`, is read-only, and works in every access level (the lumen server runs even in "Just chat").
- It works the same for Claude and Copilot. That avoids a Claude `Read` rule for `data/skills` and avoids `--add-dir` for Copilot, which would also allow writing there in edit chats (`copilot-cli.js:66`).
- It is granted automatically whenever a user skill is active (added in `toolConfig`, not in `SKILL.md`).

### Templates (`use_skill_template`, office server)
- `use_skill_template({ skill, template, saveAs? })` is edit only. It copies `templates/<file>` into the project folder using the `'wx'` loop from `/api/upload`, so it never replaces a file. It returns `"saved"`, which becomes a file card, and the copy is recorded like any office tool write.
- The office server receives the user skills folder as `OFFICE_MCP_SKILLS` (read-only use). It is never added to `OFFICE_MCP_FOLDERS`, so no other office tool can write there.

### Size budget (`lib/server/chat.js`)
- Claude's "too long" error is Lumen's own command-line check (`cli.tooLong`, `cli-bin.js:79`). It doesn't apply when instructions go in a file (`claude-cli.js:187`), and Copilot reads them from stdin, so there is no engine limit to aim just under.
- Instead, a fixed budget: the UTF-8 bytes of the active **user** skills' bodies, at most **100 KB** per turn. References and built-in skills are not counted. It is checked in `runTurn` before `promptFor`.
- Over budget: the turn doesn't start, and the chat shows "This chat's skills are too long together. Turn off one of: …" with the largest skills first. A scheduled run logs the same and skips. The `tooLong` fallback stays.

### API (`lib/server/routes/skills.js`, behind `allowedRequest` like every route)
- **`GET /api/skills`:** as now, plus `source`, `origin`, `templates`, `scripts`. User skills also return `body`.
- **`POST /api/skills` / `PUT /api/skills/:id`:** form data written as `SKILL.md` with the store's atomic write. Built-in ids return 403.
- **`POST /api/skills/upload?name=…`** (raw body, `readBody(req, 20 * 1024 * 1024)`): accepts `.md` or `.zip`, read with `jszip`. The zip checks reuse `lib/backup.js`:
  - names from `unsafeOriginalName` (`backup.js:251`) and `readEntry`'s streaming budget (`:224`);
  - entries are refused for `..`, absolute paths, Windows device names (`DEVICE`), names containing `:`, trailing dots or spaces, names that differ only in capitals, links, or more than 200 files / 20 MB unpacked;
  - the zip may have one top folder or none;
  - everything is checked before anything is written.

  It returns the parsed skill plus `dropped` (tools), `scripts`, and `autoExtensions: false`.
- **`DELETE /api/skills/:id`:** moves the folder to `data/trash/skills/` (the store's trash is `data/trash/`, `store.js:230`). Agents keep the id; `resolve()` already ignores ids that don't exist.
- **`GET /api/skills/:id/export`:** a zip of the folder, without `.origin.json`.

### UI
- **Agents page › Capabilities:** user skills appear after built-in ones with a "Yours" chip (or "Uploaded"), plus an **Add a skill** card.
- **Skill editor** (`public/js/skills.js`, a dialog like the agent builder):
  - **About:** name, emoji, description.
  - **Instructions:** a large text box with markdown preview, showing how much of the per-chat budget this skill uses.
  - **What it can use:** a tool checklist with plain labels from `lib/tool-labels.js`, grouped as "Read" and "Change"; "Join chats automatically when these file types are attached" with the confirm sentence (D3).
  - **Files:** references and templates, with add/remove. In Release 1, scripts are listed as "Programs (not run yet)".
  - **Upload a skill** (`.md`/`.zip`), **Download**, **Delete**.
- Wording follows the UI rules: "skill", "program", "instructions", "files"; never "MCP", "CLI", "front matter", "token" or "session".

### Backup (`lib/backup.js`)
- Backups are a structured model (`backup.js:179-193`), so this needs a new `skills/` entry kind in `entryKind` (`:68`) and restore code, not just "include the folder".
- Restore writes skills back with `origin` kept. `skill-trust.json` and the trust key are **never** backed up or restored (Release 2).

## Release 2: scripts

A short design note settles the three hard parts (who runs a script, how trust is protected, what is fingerprinted) and is approved before any code. The design below is its starting point.

### Who runs a script: Lumen's server, never the tool server
- The pending-proposal pattern ends the AI's turn: the tool returns `{"pending": id}` and the AI only hears the outcome on a later turn, through a note (`lib/server/notes.js`). The tool server is a child process the engine starts, so it can't hold the in-memory D9 allowance either. So:
  1. **The AI asks.** `run_skill_script({ skill, script, args? })` on the lumen server checks only the shape, stages `data/script-pending/<conversation>/ls-<uuid>.json` and returns `{"pending": "ls-<uuid>"}`. It never runs anything.
  2. **The server decides.** In `runTurn`'s approval handler (`chat.js:352`): if a D9 allowance matches, the request is marked to run automatically. Otherwise the reply gets a script approval card.
  3. **The server runs it**, once the person clicks **Run**, or right after the turn ends for an automatic run, and only while the chat isn't running another reply.
  4. **The AI hears back.** Output, exit code and changed files go to the chat as a note (`addNote`). Lumen then starts a follow-up turn on its own, shown as "Lumen ran tidy-export.ps1 and is continuing". A run that is **Don't run**'d adds a note and starts no turn.
- Rejected alternative: making the tool call wait for the decision. How long an engine waits for a tool isn't under Lumen's control, and the turn would sit open while nobody is looking.

### Approval wiring (every place that changes)
- `pendingChangeSet` accepts the `ls-` prefix (`tool-labels.js:134`); `proposalTool` includes `lumen:run_skill_script` (`:142`).
- `runTurn` (`chat.js:352`) loads the new `script-pending` store next to its four others; an unknown id is dropped as today.
- `routes/chat.js`: the approvals GET list (`:67`), the "apply all" exclusion (`:89`, scripts are never applied in bulk), the decision route, and chat-delete cleanup (`:189`).
- Both providers' event code (`claude-cli.js:253`, `copilot-cli.js:289`) already emit `approval` for `proposalTool` results; check both with the new prefix.
- `toolConfig` grants `run_skill_script` only when **all** of these hold: access is `edit`, `!ctx.scheduled`, `!ctx.stageChat`, and an active user skill has trusted scripts. It passes `LUMEN_SCRIPT_SKILLS` (the ids) to the lumen server. The server checks everything again when it runs, so the env var is a hint for the tool list, not the control.

### Trust (`lib/skill-trust.js`)
- **What is approved:** the whole skill folder, not just `scripts/`. A script can load files from `references/` or `templates/`, so Lumen fingerprints a manifest of every file (relative path + SHA-256), sorted, and takes the SHA-256 of that.
- **How it is stored:** `data/skill-trust.json` holds `{ skillId, folderHash, at, mac }`. `mac` is an HMAC-SHA256 of `skillId|folderHash` with a random key kept through `lib/secrets.js` (Windows DPAPI). A file written by anything else, including the AI, doesn't verify. Where DPAPI isn't available (`secrets.supported()` is false), scripts can't be allowed.
- **Never travels:** trust is never backed up, restored, exported or read from the team library.
- **Checked just before each run:** the folder is fingerprinted again, and the result must equal both the trust entry and the hash shown on the card the person approved. A mismatch refuses the run and asks for approval again. Running from a fresh copy (fingerprint while copying into a temp folder, then run from the copy) closes the remaining gap between check and run.
- **The AI can't reach the skills folder:** before a run, the server refuses if `data/skills` (or `LUMEN_DATA`) is inside any of the chat's folders. The skill editor warns when a project folder contains Lumen's data folder.

### Runs without asking (D9)
- The allowance is kept in memory, keyed on (conversation, skill, script, folderHash). It covers **any inputs** the AI chooses. The card says so: "Lumen will run it again in this chat, with whatever inputs it chooses, without asking."
- Each automatic run still shows a small "Ran automatically" card (script, inputs, result, **Stop allowing**) and writes an audit line.
- A chat whose files come from outside (an uploaded skill, or documents the person didn't write) is where planted instructions could trigger runs. The card for an uploaded or team skill doesn't offer D9 until the person has run that script once by hand.

### What can run and how
- **Interpreters:**
  - `.ps1`: Windows PowerShell, `-NoProfile -ExecutionPolicy Bypass -File`, with `env: windowsPowerShellEnv(reducedEnv)`.
  - `.js`: `process.execPath`.
  - `.py`: `py -3 -I` or `python -I`, found on PATH; otherwise refused with "Python isn't installed".
  - `.bat` / `.cmd` / `.sh` / `.exe` are refused.
  - Always `spawn` with an argument array, never a shell string.
- **The environment is hygiene, not containment.** It is a short allow-list (`PATH`, `SystemRoot`, `TEMP`, `USERPROFILE`, …), so the ADO PAT and `*_TOKEN`/`*_KEY` variables don't leak into script output by accident. A script runs as the person and can still read their files and credentials. The approval card and the intent say this plainly.
- `windowsPowerShellEnv()` today returns all of `process.env` (`windows-powershell.js:17-18`), so it gains an optional base argument. `test/windows-powershell.test.js:46` widens its pattern to `windowsPowerShellEnv\([^)]*\)`.
- **Working folder:** the chat's project folder. The script receives `LUMEN_SKILL_DIR`, `LUMEN_WORKSPACE` and its arguments.
- **Time limit:** 2 minutes, then `taskkill.exe /PID <n> /T /F` (not `cmd.exe`) to end the whole tree. `cli.stop` only kills the direct child on Windows (`cli-bin.js:100-103`). Add this as a `stopTree` helper in `lib/cli-bin.js` with a test.
- **Output:** capped at 200 KB, passed to the AI in the note.

### "See changes" for script runs
- Before the run, copy the project folder's files with the start-of-turn rules in `lib/server/changes.js`: `COPY_LIMIT` (20 MB a file) and its total budgets.
- After the run, fingerprint again. Record each changed or new file against the reply that owns the card, the same way plan 29's `writeForReply` / `recordOnReply` do (`file-decisions.js:30-60`).
- New files become file cards. Files over the copy limit are listed as "changed, no earlier copy".

### Audit
Every request, decision and run is appended to `data/skill-script-audit.jsonl`: when, chat, skill, script, folder hash, inputs, decision (asked / run / automatic / refused, with reason), exit code, and files changed.

### UI additions
- **Skill editor › Files:** each script has **View** (as text). A section shows the folder's fingerprint (short form) and **Allow this skill to run programs**, with the plain warning. After an edit or re-upload, the editor shows "Changed since you allowed it".
- **Script approval card:** skill and where it came from, script and purpose, inputs, folder, fingerprint (short form), "This runs a program on your computer with your permissions". Buttons: **Run** / **Run and don't ask again in this chat** / **Don't run**. After the run: exit status, a short output preview, and file cards.

## Tasks
**Release 1**
1. **Grants refactor:** `grants` for every skill; `toolConfig` loops over grants. Test: the allow-list for each built-in skill and access level is unchanged.
2. **Load user skills:** second folder, id prefix, tool parsing and filtering, auto-extensions flag, file listing with containment, origin, stat cache. Tests: built-in id shadowing refused, unknown tools dropped, write tools detected, junction/`..` refused, `LUMEN_DATA` respected, missing folder fine.
3. **Write API + upload:** create, update, delete (to `data/trash/skills/`), upload, export. Tests for every limit and zip-name rule, built-in ids refused, nothing written on failure.
4. **Reading and templates:** `read_skill_file` (lumen), `use_skill_template` (office), labels, the provenance line, the size budget.
5. **UI:** Add a skill card, skill editor, chips. Playwright on `lumen-scratch`: create a skill, switch it on for an agent, check its text reaches the fake engine's prompt; upload a zip with a template; fill the template in an edit chat; delete.
6. **Backup:** the new `skills` entry kind and restore. Test: trust files are never included.
7. **Docs:** intent `intents/101-add-your-own-skills.md`; update `intents/15-build-an-agent.md` (the "18 shipped" line, the Capabilities row and the 5-skill limit) and the plans README.

**Release 2**
8. **Design note** settling: who runs scripts, trust and HMAC, what is fingerprinted. The owner approves it before Task 9.
9. **Trust:** `lib/skill-trust.js` (manifest hash, HMAC via DPAPI, verify). Tests: a forged entry fails, a changed reference file invalidates, never restored.
10. **Runner:** `lib/skill-scripts.js` (interpreters, reduced environment, `stopTree`, output cap, copy-then-run, snapshots, audit). Tests: `.cmd` refused, no secrets in the environment, the timeout kills a grandchild, refused when `data/skills` is inside a chat folder, the audit line is written; plus the widened PowerShell check.
11. **Wiring:** `run_skill_script`, the `ls-` prefix, the `runTurn` store, routes, both providers, notes and the follow-up turn, the D9 allowance. Tests: an unapproved or changed skill is refused, D9 resets on a hash change, no tool in scheduled or stage chats.
12. **UI + e2e:** allow scripts, the approval card, the "Ran automatically" card; Playwright with the fake engine requesting a run.

**Later:** M365 export of user skills (`lib/copilot-export.js`; the VS Code export was built with Release 2), and Release 3 below. The team library's skills (`<library>/skills/<name>/`, read-only, the same cleaning and limits, programs allowed per computer) are built: see `32-team-skills-design.md`, intent 80 and intent 101.

**Start from a built-in skill (built 2026-12-21).** Agents › Your skills and the agent builder offer **Start from a built-in skill**: pick one and **Add a skill** opens filled in from it (name "<name> (my copy)", its instructions, tools and file types, the tick box for file types not ticked). Nothing is written until **Add skill**; then its reference files are copied under `references/` and `.origin.json` says `copied`, so the prompt reads "(Skill started from one of Lumen's built-in skills and changed by the person using this computer.)". Lumen's guide and Microsoft 365 (tools a skill of yours can't use) can't be copied. A copy doesn't follow later changes to its built-in skill. `GET /api/skills/:id/draft`, `POST /api/skills` with `from` (`lib/user-skills.js` `draftFrom`, `create`).

## Release 3 (built 2026-12-21): a sandbox under the approvals (Microsoft MXC)

Approvals stay the control. This release adds a containment layer under them: when the computer supports it, an approved program runs inside a Microsoft eXecution Container ([microsoft/mxc](https://github.com/microsoft/mxc), MIT) instead of as a plain child process. Where MXC isn't available, Lumen runs programs as Release 2 does, and the card says which one the person is getting.

### What a spike showed (2026-12-21, Windows 11 build 26300, SDK 1.3.0, no administrator rights)

A throw-away test outside Lumen ran a Node and a PowerShell script with the request Release 2 already builds.

| Check | Node | PowerShell |
|---|---|---|
| Write in the project folder | allowed | allowed |
| Read or write a file elsewhere in the user folder | blocked | blocked |
| Internet | blocked (name lookup fails) | blocked |
| Time limit ends child programs too | yes (a grandchild writing every 100 ms stopped at the limit) | not checked |
| Startup overhead | about 0.2 s | about 1.4 s |

Settings it needed:
- `ui: { disable: false, clipboard: 'none', allowInputInjection: false }`. With UI fully disabled (the default), Node and PowerShell fail to start (exit `0xC0000142`, denial `ConvertToGui`). Clipboard and input injection stay blocked.
- Node needs `--preserve-symlinks-main`; otherwise it fails resolving the script's path through parent folders it may not read (`EPERM lstat C:\Users\<name>\AppData`).
- `readonlyPaths` includes the interpreter's own folder (Node's; `System32` is already readable) and the skill's temp copy; `readwritePaths` is the project folder only; `network.egress.default: 'deny'`; `environment` is Release 2's allow-list.

What didn't work or costs something:
- **Microsoft Store Python cannot run**: MXC refuses packaged (MSIX) apps. A python.org install is needed. It hasn't been tested yet. Until it is, `.py` programs keep Release 2's behaviour.
- **The npm SDK** (`@microsoft/mxc-sdk`) needs Node 24+ (Lumen supports 18+), is about 125 MB unpacked, is ESM only, and brings native add-ons (`koffi`, `node-pty`).
- **Telemetry:** on Windows, four "Required" diagnostic events are sent and can't be turned off by the caller.
- The SDK finds `whoami` on `PATH`; a `PATH` where Git's `whoami` comes first breaks it. Lumen passes a clean `PATH`.
- **Windows 11 only** (24H2 and later). Windows 10 is not listed.

### Decisions (settled 2026-12-21: built as recommended)

| # | Question | Recommendation |
|---|---|---|
| S1 | SDK package or the bundled `wxc-exec.exe`? | **`wxc-exec.exe` with a JSON request**, started with `execFile` (never `cmd.exe`). Keeps Node 18+ and adds no npm dependency. Lumen ships the program for x64 and arm64, or finds it on the computer; either way it needs the owner's OK (it is a new third-party binary). |
| S2 | Sandbox on by default? | **On where available, with the fallback labelled.** The card says "Runs in a sandbox: only your project folder, no internet" or "Runs without a sandbox on this computer". |
| S3 | Network | **Blocked.** A skill that needs the internet asks for it in its front matter (`network: [hosts]`). The person approves those hosts with the skill, and they're part of the folder fingerprint. |
| S4 | Python | **Sandboxed only with a python.org install**; Store Python is refused in the sandbox with a plain message ("Install Python from python.org to run this skill's program safely"). |
| S5 | Telemetry | Owner's call. Say so in the intent and the editor. If that's not acceptable, don't build this release. |

The owner accepted the recommendations: S1 `wxc-exec.exe` found through `LUMEN_MXC_EXEC` (nothing vendored), S2 on where
available with the fallback labelled, S3 blocked with `network:` hosts, S4 python.org only, S5 accepted and stated.

### As built: what the `wxc-exec` spike showed, and rulings
A second spike called `wxc-exec.exe` (from `@microsoft/mxc-sdk@1.3.0`, installed with `--ignore-scripts` outside the
repo) directly with a JSON request, as Lumen now does. Node and PowerShell ran; writes outside the project folder and
reads of `Documents` failed (`EPERM` / `UnauthorizedAccessException`); name lookups failed with the network denied;
MXC's time limit ended a grandchild; inputs with quotes, `&`, `|` and `%VAR%` arrived unchanged. What the request
needs that wasn't written down:
- **The request** is contract `1.0.0`: `{ version, containment: "processcontainer", filesystem: { readonlyPaths,
  readwritePaths }, network: { egress: { default: "deny", allow } }, ui: { disable: false, clipboard: "none", injection:
  false }, telemetry: { enabled: false }, process: { commandLine, cwd, env: ["K=V", …], timeout } }`. The SDK's
  `allowInputInjection` is `ui.injection` on the wire; `commandLine` is one Windows command line, so Lumen quotes each
  argument as `CommandLineToArgvW` reads it back. It is passed base64 in `MXC_CONFIG_BASE64` with `--config-env`, so it
  stays off the command line. The program's exit code is `wxc-exec`'s; its stdout and stderr pass through.
- **`process.env` must contain `LOCALAPPDATA`** (any value), or MXC refuses the request (`policy_validation`).
- **MXC's own errors** are one JSON line on stderr, `{"error":{"code","message"}}`. A timeout is `backend_error`
  "script timed out after …" with exit `0xFFFFFFFF`. But the program's own stderr shares that pipe, so the program can
  print such a line too (code review, 2026-12-21). Ruling: Lumen first runs the same request with `wxc-exec --dry-run`
  (MXC parses and checks it, about 40 ms, nothing starts); only a dry run that fails is "The sandbox couldn't start the
  program." with MXC's message. Once the real run starts it is always a run: its file changes are recorded and its output
  kept as written. MXC's "timed out" line counts only when the time limit has really passed; it is then shown as
  Release 2's "stopped after … seconds". Exit codes are kept as numbers (a crash such as `0xC0000005` shows as
  3221225477, as in Release 2); only a timed-out run has none. Lumen also ends `wxc-exec` itself 20 s after the limit, in
  case MXC doesn't.
- **Node reads the nearest `package.json` above the script.** One in a parent folder the sandbox can't read stops Node
  with `ERR_INVALID_PACKAGE_CONFIG` (`EPERM`). Lumen writes an empty `{}` `package.json` into the temporary copy when the
  skill has none of its own (after the fingerprint check; the skill folder itself is untouched). Empty, so Node still
  detects a program written with `import` by itself, as it does without the sandbox.
- **TEMP** inside the container is its own private folder (`…\Packages\sandbox.{…}\AC\Temp`), whatever is passed.
- **Availability** also asks `wxc-exec --probe`: it answers JSON with a `tier` when native ProcessContainer works. A probe
  that passed is kept per `wxc-exec` file (path and time changed); one that failed or was slow is tried again next time,
  so a slow first start doesn't leave programs without the sandbox until Lumen restarts.
- **Network rules take addresses only** (`to: [{ cidr }]`, optional `ports`), no host names. Ruling (S3): Lumen looks
  the skill's names up when the program starts and allows those addresses on TCP 80 and 443. Spike: with such a rule,
  name lookups work for every name (not only the allowed ones), connections to allowed addresses work, and others fail
  with `EACCES`. So DNS itself is open while any site is allowed; documented in intent 101. A name Lumen can't look up
  doesn't stop the run: the program would fail to reach it anyway, and the output names it. Addresses that change
  between Lumen's lookup and the program's (round-robin, CDNs) can be refused.

Rulings beyond S1–S5:
- **Where `wxc-exec.exe` is found:** only `LUMEN_MXC_EXEC` (a full path). MXC documents no install location of its own
  (the SDK looks in its own package folder or `MXC_BIN_DIR`), so there is no second place to look.
- **Contract version** is fixed at `1.0.0`, what SDK 1.3.0's `wxc-exec` takes. A `wxc-exec` from another release that
  needs another version refuses the request, which shows as "The sandbox couldn't start the program." with MXC's message.
- **Writable folder:** the project folder only. The chat's other folders are neither readable nor writable in the
  sandbox (Release 2's before/after listing still covers them).
- **The editor** has an "Internet sites its programs may reach" field, because saving from the editor rewrites SKILL.md;
  without it a hand-written `network:` line would be lost on the next save.
- **Python (S4):** Lumen asks the Python it found (`py -3 -I` or `python -I`) for `sys.executable` and
  `sys.base_prefix`; the sandbox runs that `python.exe` and makes both folders readable, so a virtual environment's
  base install (its standard library) is there too. A Python whose executable or base install is under `WindowsApps` is
  refused as Store Python. Only answers are kept: a Python that didn't answer, or was installed while Lumen runs, is asked
  again next time. Store Python's `python.exe` is an app execution alias that `stat` can't open, so it
  is detected with `lstat`. Untested with a real python.org install: the development computer has only Store Python
  3.12, where the refusal was checked for real.

### Tasks (built)
1. `lib/skill-sandbox.js`: detect support (`wxc-exec` present, Windows 11 build), build the request from Release 2's run plan, run it with a timeout, and map the results. Tests: the request has only the project folder writable, the network denied and the clipboard blocked; Store Python is refused; it falls back when unsupported.
2. `lib/skill-scripts.js` uses it when available. Its audit line records `sandbox: mxc | none`.
3. The card and editor show which one is in use. The intent (101) is updated.
4. e2e: a real sandboxed run, skipped where MXC isn't available; it proves a write outside the project folder fails.

## Out of scope
- Giving the AI a general shell, at any access level.
- User skills that bring their own MCP servers.
- Loading the engines' own skill folders (`~/.claude/skills`, Copilot skills).
- Editing built-in skills in place.
- A sandbox that replaces approvals. Release 3 (MXC) adds one under them; Windows Sandbox and VM-based isolation stay out.

## Open questions for the owner
- D5–D7 confirmed as built (2026-12-21).
- Release 2's design note (Task 8) approved (2026-12-21); Release 2 built. VS Code export of your skills built with it.
- Release 3 (MXC sandbox): S1–S5 decided as recommended and built (2026-12-21). Still the owner's: whether Lumen should
  ship `wxc-exec.exe` itself, and a python.org test of S4. Decided 2026-12-21: Lumen doesn't ship it; it finds Microsoft's
  npm package installed for the whole computer (`npm install -g --ignore-scripts @microsoft/mxc-sdk@1.3.0`), never on
  PATH, with `LUMEN_MXC_EXEC` still first, and the skill editor says how to turn the sandbox on (built 2026-12-21).
