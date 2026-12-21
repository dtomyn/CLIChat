# Plan 32, Later: skills in the team library (design)

Status: built, 2026-12-21 (intents 80 and 101 describe it as implemented). Builds on plan 32 (`32-user-skills.md`, intent 101) and the team library (intent 80,
`lib/team-library.js`).

## Intent and why

A team keeps its own skills (its status-report steps, estimation checklist, design-document template) in the shared
team library, and everyone's Lumen can switch them on for an agent like any other skill. The point is **one source of
truth**: the team lead improves a skill once and everyone's chats follow it within minutes, without anyone uploading
anything again.

## Goals

- Team skills are **used straight from the library**, not copied by each person (decided with the owner).
- They appear in the agent builder's Capabilities list, marked **Team**, with who shared them and when.
- A skill of yours can be shared with **Share with my team**; sharing it again replaces the library's version.
- A shared agent keeps the team skills it uses.
- Chats keep working when the library can't be reached (offline, OneDrive not synced yet).
- Team skills can carry programs, allowed by each person on their own computer.

## Non-goals

- Editing a team skill in place in Lumen. To change one for yourself: **Start from this skill** (your own copy).
- Any server, sign-in or permission model. The folder's own sharing decides who can add or change skills.
- Microsoft 365 Copilot export.

## Anti-goals (a failure even if it works)

- A chat fed half a skill because OneDrive was mid-sync.
- A program changed in the library running on someone's computer without them allowing it again.
- The library being slow or offline holding up Lumen's pages or chats.
- Team skills ending up in a person's backup, or a person's allowances travelling through the library.

## Constraints (project conventions)

No new npm dependencies, no new ports, vanilla JS UI, one CSS file. UI words for business users (never CLI, session,
token, npm). New stored fields tolerate older files. Update intents 80 and 101.

## Approaches considered

1. **Checked local copy, loaded like your own skills (chosen).** Each read of the library also reads
   `<library>/skills/*`, checks each folder like an upload, and copies the ones that pass into Lumen's data folder as
   `team-<name>`. Everything else uses that copy. Works offline, never sees a half-synced folder, and the tool servers
   (separate programs that open skill files by path) get real files.
2. **Read the library folder live during a chat.** Rejected: fails offline, and can read a folder mid-sync.
3. **Hold team skills in memory only.** Rejected: reference files, templates and programs must be on disk for the tool
   servers and the sandbox.

## How it behaves

### In the library

```
<library>/skills/<name>/SKILL.md
<library>/skills/<name>/references/…, templates/…, scripts/…
<library>/skills/<name>/.shared.json      written by Share with my team (optional)
```

- `<name>`: lower-case letters, digits and dashes, 1–60 characters (the same rule as a `my-` id without `my-`). The
  skill's id here is `team-<name>`. Other folder names are skipped and listed in Settings with the reason, as other
  team files are today.
- `.shared.json` = `{ sharedBy, sharedAt, files: { "<rel>": "<sha256>" } }`. When it is there, a folder is accepted only
  when every listed file is present with that hash and nothing else is there (dot files aside). Otherwise the folder is
  "still arriving": the previous copy is kept and Settings says "<name> is still being copied into the folder". A
  folder dropped in by hand (no `.shared.json`) is accepted once it has stopped changing (below). **(Our call: guards against half-synced folders.)**
- **Edited by hand after sharing (decided with the owner):** a folder that doesn't match its `.shared.json` but has
  stayed exactly the same (same files, sizes and hashes) across two reads in a row is accepted as it now is, and
  Settings notes "<name> was changed in the folder since it was shared". So a team lead can fix a typo straight in
  OneDrive and everyone gets it a few minutes later, while a folder still syncing never reaches a chat. The same
  two-reads rule applies to a hand-dropped folder (no `.shared.json`) that is still changing.
- The same checks and limits as an upload (`lib/user-skills.js`, `readUpload`'s rules applied to a folder): SKILL.md
  ≤ 64 KB, ≤ 200 files, ≤ 20 MB, no links or junctions, nothing leading outside, no device names, tools Lumen doesn't
  have dropped (and listed), `autoExtensions` ignored (a team skill joins chats by file type only after the person
  confirms, see below). At most 100 team skills and 200 MB in all; over that, the rest are skipped and named.

### On this computer

- Copies live in `<LUMEN_DATA>/team-skills/team-<name>/` with `.origin.json` `{ origin: 'team', sharedBy, sharedAt }`.
- A copy is replaced only when the library's folder changed (its file list, sizes and hashes), by writing a complete new
  copy beside it and swapping it in. A copy that can't be finished leaves the old one in place.
- A skill gone from the library is removed from this computer at the next good read. Agents that used it go on without
  it (as for a deleted skill of yours today).
- The copies belong to the library in Settings: choosing another folder, or none, removes them. A read that fails
  (offline, slow) keeps them, so chats go on with the last good copy, also after Lumen restarts.
- Reading happens with the existing background read (at start, every few minutes, on **Refresh**). Skills are read
  before shared agents, so a shared agent's `team-` skills count as known. **(Our call, after review:)** skills have
  their own time budget and never fail the rest of the read: a skill that runs out of time keeps its old copy (or none
  yet) and is tried again next read, while finished skills stay finished, so a large library fills in over a few reads.
  Agents, tasks and prompts are read as today. Copying one file gets a longer limit than a look (30 s, since OneDrive
  may download an online-only file when it is opened); listing and hashing keep the 5 s limit per look.
- **Removing (our call, after review):** a skill is removed from this computer only when two good reads in a row
  don't find it. A missing `skills/` folder counts as "not read" (copies kept); an empty one counts as no skills, under
  the same two-reads rule. OneDrive creating the folder before its contents arrive therefore never wipes the copies.

### Everywhere a skill is used

- `skills.all()` lists built-in skills, then yours (`my-`), then team skills (`team-`, `source: 'team'`, read with
  `parseUser`).
- In the prompt: "(Skill from the team library.)" (already in `PROVENANCE`), then its instructions and files.
- Allowed for team skills (`team-` accepted alongside `my-`): `read_skill_file`, `use_skill_template` (the office server
  gets both folders), allowing and running programs, the fingerprint and trust check, VS Code export (as for yours).
- Refused for team skills: edit, delete, add or remove files, download as zip, backup and restore.
- Tool labels: "from your team's skill “<name>”".

### Programs

- Each person allows a team skill's programs on their own computer (the existing **Allow this skill to run programs**).
  The fingerprint is taken from the local copy, so any change that arrives from the library shows "Changed since you
  allowed it" and needs allowing again.
- "Run and don't ask again in this chat" is offered only after the person ran that program by hand in that chat (the
  rule uploaded skills already follow, `ranByHand`).
- Programs run in the MXC sandbox when it's there, as for any skill.

### File types

A team skill never joins chats by file type on its own. Its file types are shown; the person can tick "Join chats when
these file types are attached" for themselves, stored in Lumen's settings by skill id (not in the library). **(Our
call: the same rule as uploads, D3.)**

### Sharing (Share with my team)

- In the skill editor of a skill of yours: **Share with my team** with the usual confirmation naming the folder. It
  copies SKILL.md and its files (never `.origin.json` or other dot files) to `<library>/skills/<name>/`, `<name>` being
  the id without `my-`, and writes `.shared.json` last.
- If `skills/<name>/` is there already: the existing answer, "<who> shared it on <date>", and nothing is written
  unless the person chooses **Replace**. Replace writes the new folder beside the old one, then swaps it in.
- The person who shared it sees both their own skill (Yours) and the team one (Team). **(Our call: simple and honest;
  the team copy is what others get.)**
- Sharing an agent that uses skills of yours: the confirmation lists those skills and offers to share them too; the
  shared agent then names them as `team-<name>`. Skills not shared are dropped from the shared agent, as today.
  **(Our call, after review:)** when a skill's name is already taken in the library, the confirmation says by whom and
  when and offers **Replace** for that skill (off by default). Not replaced means not shared, and the agent drops it:
  an agent is never linked by name to someone else's skill. One request carries the agent and the chosen skills.

### Where people see it

- **Capabilities list** (agent builder): team skills with the **Team** mark and "Shared by <who> · <date>".
- **Agents › Your skills**: a second section, **From your team**, listing team skills. Clicking one opens it read-only:
  name, description, instructions (Preview), tools, files with **View**, the programs' allow box, file-type tick box,
  and **Start from this skill** (opens Add a skill filled in from it, as for built-in skills; the copy's
  `.origin.json` is `{ origin: 'copied', from: 'team' }`, its prompt line reads "(Skill started from the team library
  and changed by the person using this computer.)", and its programs follow the `ranByHand` rule like a team skill's).
- **Settings › Team library**: the counts include skills; skipped skill folders are listed with their reason.

## Left to the builder

- Module layout (a new `lib/team-skills.js` beside `lib/team-library.js` is expected), how the "changed?" comparison is
  computed, and the order of steps inside the read, as long as every look keeps the existing time limits.
- Exact wording of new messages, following intent 80's and 101's tone.
- Test split between unit (`test/team-skills.test.js`) and browser (`e2e/team-skills.spec.js`).
