# Plan 32, Release 2: design note (scripts)

**Status:** approved by the owner (2026-12-21) and built ([intent 101](../../intents/101-add-your-own-skills.md)).
**Settles:** who runs a script, how trust is protected, and what is fingerprinted. Everything else follows
[32-user-skills.md](32-user-skills.md) § Release 2 and decisions D1, D8, D9.

## 1. Who runs a script

The AI asks, Lumen's server decides and runs. The tool server never runs anything.

1. **The AI asks.** The lumen MCP server gets `run_skill_script({ skill, script, args? })`.
   - It checks only the shape: `skill` is a `my-*` id named in `LUMEN_SCRIPT_SKILLS`, `script` is `scripts/<name>.<ps1|js|py>`, and `args` is at most 20 strings of 2,000 characters each.
   - It stages `data/script-pending/<conversation>/ls-<uuid>.json` with `{ skill, script, args, folderHash }` and returns `{"pending": "ls-<uuid>"}`. The hash is the one the tool server saw; the server recomputes it.
   - New module `lib/script-proposals.js` does this. It has the same shape as `lib/file-proposals.js`: `stage`, `load`, `save`, `list`, `describe`, `outcomeNote`, `removeConversation`, and a 24-hour expiry.
2. **The server decides.** `runTurn`'s approval handler (`lib/server/chat.js`, the `ev.type === 'approval'` line) learns the fifth store.
   - If a D9 allowance matches (conversation, skill, script, current folder hash), the request is queued to run automatically when the turn ends.
   - Otherwise the reply gets a script approval card.
3. **The server runs it** (`lib/server/script-decisions.js`), only when all of these hold:
   - The person clicked **Run** or **Run and don't ask again**, or the turn ended with an automatic run queued.
   - The chat isn't running another reply.
   - Every check in § 2 passes again at that moment.
   - Runs on one chat go through `changes.serial`, the same chain Apply and Undo use, so they never interleave with them.
4. **The AI hears back.** `addNote` records the outcome: exit code, output (capped at 200 KB, then cut to 20,000 characters in the note), and changed and new files.
   - After a run, Lumen starts a follow-up turn itself through `runTurn`. Its message is stored with `auto: 'script'` and shown as a small line, "Lumen ran tidy-export.ps1 and is continuing", not as the person's message.
   - **Don't run** adds a note and starts no turn.

**Rejected:** a tool call that waits for the decision. Lumen doesn't control how long an engine waits for a tool, and the reply would stay open while nobody is looking.

## 2. Trust (`lib/skill-trust.js`)

**What is approved:** the whole skill folder. This is the same file list `lib/user-skills.js filesOf` gives today: links skipped, dot files skipped, and every real path inside the folder.
- `manifest` = the sorted lines `<relative path with forward slashes>\t<sha256 of the bytes>`, including `SKILL.md`. `.origin.json` is left out: it describes where the skill came from and is not something a script runs.
- `folderHash` = sha256 of the manifest joined with `\n`. Cards and the editor show its first 12 hex characters.

**How trust is stored:** `data/skill-trust.json` = `{ version: 1, entries: { [skillId]: { folderHash, at, mac } } }`.
- `mac` = HMAC-SHA256 over `v1|<skillId>|<folderHash>|<at>`.
- The key is 32 random bytes kept with `lib/secrets.js` under the name `skill-trust-key` (Windows DPAPI). It is created the first time someone allows a skill, then held in memory: one PowerShell call per Lumen start, not one per run.
- A file written by anything else, including the AI, doesn't verify. An entry that doesn't verify is treated as not allowed and logged as `refused: forged`.
- Where `secrets.supported()` is false (not Windows), scripts can't be allowed. The editor says "Running programs from a skill is only available on Windows."

**Never travels:** `skill-trust.json` and the key are not in the backup (the backup kinds are an allow-list; a test proves it), not in skill downloads, and not read from any library. Restoring a skill therefore always needs allowing again.

**Checked just before each run:**
- The server lists and hashes the folder while copying it into a fresh temp folder (`os.tmpdir()/lumen-skill-run-<uuid>/`).
- The hash must equal all three of: the trust entry, the hash on the card the person approved (stored on the staged request when they click), and the hash recorded when the request was staged.
- On any mismatch, nothing runs, and the card asks for approval again: "This skill changed after you allowed it."
- The script runs from the copy, so nothing can swap a file between the check and the run. The copy is deleted afterwards.

**The AI can't change the skill folder:**
- Before a run, the server refuses if Lumen's data folder (`LUMEN_DATA`) or `data/skills` is inside, or equal to, any of the chat's folders (`chatFolders`).
- The skill editor shows a warning when any project folder or every-chat folder contains Lumen's data folder.
- The office tools are already confined to the chat's folders, so in a normal setup the AI can't write to `data/skills`.

## 3. What can run and how (`lib/skill-scripts.js`)

- **Interpreters:**

  | Extension | Started with |
  |---|---|
  | `.ps1` | `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <copy>`, with `env: windowsPowerShellEnv(reduced)` |
  | `.js` | `process.execPath <copy>` |
  | `.py` | `py -3 -I <copy>`, else `python -I <copy>`, found on `PATH` |

  - If neither Python launcher is on `PATH`, the run is refused with "Python isn't installed on this computer."
  - Every other extension is refused, `.bat`, `.cmd`, `.sh` and `.exe` included.
  - Always `spawn` with an argument array, never `shell`.
- **Environment:** an allow-list, not containment.
  - Passed: `PATH`, `PATHEXT`, `SystemRoot`, `SystemDrive`, `windir`, `ComSpec`, `TEMP`, `TMP`, `USERPROFILE`, `USERNAME`, `HOMEDRIVE`, `HOMEPATH`, `APPDATA`, `LOCALAPPDATA`, `ProgramData`, `ProgramFiles`, `ProgramFiles(x86)`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`, `OS`, `LANG`, `PSModuleAnalysisCachePath` (where Windows PowerShell keeps its list of commands), and `HOME` on other systems.
  - Added: `LUMEN_SKILL_DIR` (the temp copy), `LUMEN_WORKSPACE` (the chat's project folder) and `LUMEN_SCRIPT_ARGS_JSON`.
  - Not passed: the Azure DevOps key and every other variable.
  - `windowsPowerShellEnv(env)` already takes a base, so it needs no change. The PowerShell launch check in `test/windows-powershell.test.js` is widened to `windowsPowerShellEnv\([^)]*\)`.
- **Working folder:** the chat's project folder.
- **Time limit:** 2 minutes. Then the new `stopTree(child)` in `lib/cli-bin.js` ends the whole tree:
  - Windows: `taskkill.exe /PID <n> /T /F`, run through `execFile` on `%SystemRoot%\System32\taskkill.exe`, never `cmd.exe`.
  - Elsewhere: the existing `descendants` and kill.
  - A test starts a script whose grandchild writes a file every 100 ms and checks the writes stop.
- **Output:** stdout and stderr interleaved, capped at 200 KB (`…output cut at 200 KB` appended). Decoded as UTF-8.
- **One run at a time per chat.** Different chats may run at the same time.

## 4. See changes, file cards, audit

- **Before the run:** fingerprint the project folder with the start-of-turn rules in `lib/server/changes.js`, keeping copies within `COPY_LIMIT` and its totals, into the reply's snapshot folder (`.lumen/snapshots/<replyId>`). The reply is the one that holds the card.
- **After the run:** fingerprint again. Each changed or new file is recorded on that reply with `recordOnReply`, and its earlier copy is added to the manifest the way `writeForReply` does it. "See changes" and Undo then work.
  - New files become file cards.
  - Files over the copy limit are listed as "changed, no earlier copy" (`noCopy`).
- **Audit:** `data/skill-script-audit.jsonl` gets one line per event: `requested`, `asked`, `run`, `automatic`, `refused` (with a reason: `not-allowed`, `changed`, `forged`, `data-inside-folder`, `wrong-access`, `scheduled`, `python-missing`, `type`, `busy`) and `stopped-allowing`.
  - Each line has: when, chat, reply, skill, script, folder hash, inputs, exit code, time taken, and files changed.
  - It isn't in the backup.

## 5. D9: runs without asking

- **Kept in memory:** a `Map` keyed `<conversation>|<skill>|<script>|<folderHash>`. It is lost when Lumen restarts. Because the key holds the hash, a changed folder never matches. A new chat has a new id.
- **When the card offers it:**
  - For a skill written here: always.
  - For an uploaded or team skill: only once the audit has a `run` line for this chat, skill and script that a person clicked.
- **What the card says:** "Lumen will run it again in this chat, with whatever inputs it chooses, without asking."
- **Each automatic run** shows a "Ran automatically" card with the script, inputs, result and **Stop allowing**, and writes an audit line.

## 6. When the tool exists at all

`toolConfig` gives `lumen:run_skill_script` only when all of these hold:
- the chat's access is `edit`
- `!ctx.scheduled`
- `!ctx.stageChat`
- the platform supports trust
- at least one active `my-*` skill has scripts and a trust entry that verifies against its current folder hash.

Their ids go to the lumen server as `LUMEN_SCRIPT_SKILLS`. This is only a hint for the tool list: the server checks everything again when it runs (§ 2).

The tool appears in no skill's `readTools` or `writeTools`, so no user skill can ask for it by name.

## 7. Tests (TDD)

- **`test/skill-trust.test.js`:**
  - The hash is stable and ignores `.origin.json`.
  - Changing a reference file changes the hash.
  - A forged entry fails; so does an entry copied to another skill id.
  - Trust is never in a backup and never restored.
  - The key is held only through `secrets` (stubbed off Windows).
- **`test/skill-scripts.test.js`:**
  - `.cmd`, `.bat` and `.exe` are refused.
  - No `ADO`, `*_TOKEN` or `*_KEY` variable reaches the script.
  - The timeout ends a grandchild.
  - Refused when `data/skills` is inside a chat folder.
  - The audit line is written.
  - The run works from a copy; changing the original mid-run doesn't matter.
  - The output cap.
  - Python missing.
- **Wiring tests:**
  - An unapproved or changed skill is refused.
  - D9 resets when the hash changes.
  - No tool in scheduled or stage chats, or in read and chat access.
  - The `ls-` id passes `pendingChangeSet`.
  - Apply all skips scripts.
  - Deleting a chat removes its pending requests.
  - The follow-up turn runs once.
- **`e2e/user-skills.spec.js`:**
  - Allow a skill's scripts in the editor.
  - The fake engine asks to run a `.js` script; Run; the file card and output appear; the follow-up line appears.
  - "Run and don't ask again" makes the next request run automatically.
  - Editing the skill shows "Changed since you allowed it".

## Changes from the plan text

- `windowsPowerShellEnv` already takes a base environment, so it doesn't change. Only the test pattern widens.
- A fifth staged store, `lib/script-proposals.js`, alongside the four `runTurn` already loads. The plan said "the new script-pending store"; this names its module.
- The trust entry's HMAC covers `at` too, so an old entry can't be replayed with a new timestamp.
- `.origin.json` is left out of the fingerprint: Lumen writes it itself (where the skill came from), and no script loads it.

## Changes made while building

- Lumen always starts the follow-up turn after a run (the server can't see whether the person is typing). At most five follow-up turns run in a row without a message from the person, so a program allowed for the chat can't loop.
- The trust lookup happens before `runTurn` reads the chat for keeps, next to the folder checks, so nothing waits between reading the chat and starting the reply.
- What a program changed is found by listing the chat's folders before and after the run (with copies of recently changed files, within `lib/server/changes.js` budgets), then merged into the reply's manifest the way `writeForReply` does it.
- The skill editor can add programs (`.ps1`, `.js`, `.py`), not only upload them.
- Export to VS Code now includes your skills (the owner asked for it with this release); the Microsoft 365 export stays Later.
