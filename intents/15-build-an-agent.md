# 15 — Create or customize an agent

## Intent
As a business analyst (or any user), I want to describe a helper in one sentence, or fill in a few fields, and get an
agent with its own instructions, starter prompts and capabilities, so that I don't have to write a system prompt
from scratch.

## Where
- **Agents › Create agent** (also the **Create an agent** card, the home **Create an agent** chip and the pill menu).
- **Customize** on an agent card or **⋯ › Customize**: the same form titled **Customize <name>**.

## Inputs & controls
| Control | Effect |
|---|---|
| **Describe** box + **Draft it** (new agents only) | Asks the AI engine to propose name, emoji, description, instructions, 3 starters and skills; fills the form ("Drafted! Tweak anything you like.") and says under **Capabilities** which ones it switched on ("Lumen switched on: Excel workbooks. Change them below." or "Lumen didn't switch any on. Add any it needs below."). |
| **Name** | Required, up to 40 characters. |
| **Description** | One line, up to 80 characters (the agent's tagline). |
| **Instructions** | The system prompt, in plain English. |
| **Capabilities** (**Lumen only**) | One compact row per skill, built-in (`skills/`) or your own ([101](101-add-your-own-skills.md), marked **Yours**, **Uploaded** or **Team**) (emoji, title, description cut to one line, full text on hover over it; screen readers hear it once) in a short scrolling box. Switched-on ones are listed first, then the rest alphabetically; the order is set when the form opens and after **Draft it**, never on a click. The label shows **· N on**. With more than 10 skills a **Search capabilities** box filters by title or description ("No capabilities match.", announced to screen readers); Escape clears it, and Escape in an empty box closes the form as usual. Under the list, **Add a skill** and **Upload a skill** open the skill editor ([101](101-add-your-own-skills.md)); the new skill is switched on for this agent. |
| **File access** | **Use my default**, **Just chat**, **Read my files** or **Create & edit files**. |
| **Starter prompts** | Three inputs, shown as suggestions on home. |
| **Icon** / **Color** | One of 24 emojis and 7 colours. |
| **Category** | **My agents** (the default for a new agent) or one of the 16 categories; sets the tab the agent appears under on the Agents page ([76](76-agent-catalogue.md)). |
| **Create agent** / **Save changes** | Saves; a new agent is then selected on home. |
| **Delete** (left, only for agents the user made) | Removes the agent. |

The fields come in that order: what the agent does first, how it looks last. A live **Preview** card follows every edit.

## Behaviour (as implemented)
- **Draft it** (`POST /api/assistants/draft`, `draftAssistant`) calls the selected engine's `complete` (Claude Code CLI
  if none is set) with the list of skill ids and descriptions, and parses the first `{…}` JSON in the answer. Skills
  Lumen doesn't have are dropped (your own skills are offered too). Failure toast: "Could not draft the assistant — try describing it differently."
- **Looks like a prompt** (new agents only, `looksLikePrompt`): on **Create agent**, when no capabilities are on, file
  access is **Use my default**, no starter prompt is filled in and the instructions are 300 characters or fewer and
  start with a task word (Summarize, Write, Turn, Draft, Create, List, Analyze, Find, Check, … or "Help me", optionally after "Please" or "Please,"), a dialog says
  **This looks like a one-off prompt** — "Prompts are quicker to reuse from the prompt gallery. You can still make it an
  agent." **Save as a prompt instead** opens **Save a prompt** with the name as title and the instructions as the
  prompt; the builder closes once the prompt is saved, and **Cancel** goes back to it as typed, with the keyboard focus back in it; **Create agent anyway** saves the agent. Closing the dialog goes back to the form as typed.
  **Save changes** on an existing agent never asks.
- Saving with an empty name is refused ("Give your agent a name"). Empty instructions become
  `You are <name>, a helpful assistant. <description>`. Blank starters are dropped.
- The server keeps ids to `[A-Za-z0-9_-]{1,80}`, drops odd colour values and normalises `access` (`cleanItem`); a new
  agent never gets `builtin`. Customizing a built-in edits it in place (it stays built-in). Its **⋯ › Restore
  original**, or **Settings › Advanced › Restore defaults** for every built-in, puts it back; Restore defaults keeps
  the agents the user created unless **Also remove the ones I created** is ticked, and saves a backup first
  ([79](79-backup-and-restore.md)). When a newer Lumen ships a changed
  version of an agent the user customized, the card shows **Update available** ([81](81-update-built-ins.md)).
- **Skills**: the built-in ones (one folder each under `skills/` with `SKILL.md`), then your own from
  `<data>/skills/my-*/` ([101](101-add-your-own-skills.md)). Built-in: Microsoft Project plans, Excel workbooks,
  Azure DevOps work items & wiki, Meeting → RAID log, AI-assisted delivery lifecycle, Program knowledge layer,
  Requirements traceability, Test design & defect triage, Test automation (Playwright), Change impacts & training,
  Bilingual EN/FR, Release & cutover, Architecture & governance, Security & SA&A, Data engineering, Integration and
  APIs, Developer workflow, Pipeline and environment readiness, Lumen guide, Microsoft 365, Program map, Program
  onboarding.
- At each turn `skills.resolve` switches on the agent's skills plus any skill whose `extensions` match an attached,
  pinned or earlier-attached file (`.mpp`/`.xml` → Microsoft Project, `.xlsx`/`.xlsm`/`.csv` → Excel, `.vtt` → RAID,
  `.docx`/`.docm` → program knowledge, `.sql`/`.ddl`, `.yaml`/`.yml`, `.env`/`.properties`).
- A skill of yours joins by file type only once you confirm it in the skill editor. A new chat accepts at most 5
  skills besides its agent's, built-in and yours together, and the instructions of your skills that are on in a chat may
  be 100 KB together ([101](101-add-your-own-skills.md)).
- `skills.toolConfig` gives no tools in **Just chat**; read tools in **Read my files**; read and write tools in
  **Create & edit files**. Azure DevOps tools load only when a connection is set up (see [37](37-connect-azure-devops.md)).
  It works from each skill's `grants` ([101](101-add-your-own-skills.md)); a built-in skill's come from its
  `readTools`/`writeTools`. Each skill's text and reference files are added to the system prompt (`promptFor`).

## Outputs
- The agent on the Agents page, home row and pill menu; a toast "<name> is ready!" or "Changes saved".

## Acceptance criteria
- An agent cannot be saved without a name; a drafted agent only contains known skill ids.
- Which new agents look like a prompt, and the Capabilities order and search: `test/agent-check.test.js`. Compact rows, switched-on first, rows not moving on a click, search and Escape, Draft it's picks first, the count ignoring removed skills: `e2e/agent-builder-guidance.spec.js`. The field order, the Draft it note and both dialog
  buttons, closing the dialog, and Customize never asking: `e2e/agent-builder-guidance.spec.js`.
- Your own skills in the Capabilities list (marked **Yours** or **Uploaded**) and **Add a skill** switching the new one on:
  `e2e/user-skills.spec.js`.
- An agent's skills give its chats the matching tools, limited by the chat's access level: `test/ado-integration.test.js`
  › tool server: read-only chats get read tools only; scheduled runs get no proposals.
- Attaching or pinning a file of a known type turns its skill on: `test/lifecycle-context.test.js` › pinned context
  persists, activates skills and ignores removed and outside files.

## Decisions
- The form uses the same fields as Microsoft 365 Copilot's Agent Builder (name, description, instructions, starter
  prompts) so it exports cleanly (see [20](20-export-to-m365-copilot.md)); capabilities and file access are marked
  **Lumen only**.

## Limits
- The builder edits 3 starters; extra starters on an existing agent are kept but not shown.
- Built-in skills can't be edited here; write or upload a skill of your own instead ([101](101-add-your-own-skills.md)).
- **Draft it** needs a working AI engine.

## Source
`public/js/agents.js`, `public/js/agent-check.js` (`looksLikePrompt`, `draftSkillsNote`, `orderSkills`, `skillMatches`), `public/js/prompt-lab.js` (`openPromptEditor`), `public/js/home.js`, `public/js/state.js` (`openAssistantBuilder`, `skillChips`, `lumenOnlyBadge`, `COLORS`, `EMOJIS`, `ACCESS`), `lib/server/exports.js`, `lib/server/routes/library.js`, `lib/clean-item.js`, `lib/server/routes/core.js`, `lib/server/chat.js`
(`draftAssistant`, `cleanItem`, `/api/assistants`, `/api/skills`, `buildSystemPrompt`, `runTurn`), `lib/skills.js`
(`all`, `parse`, `referencesOf`, `resolve`, `toolConfig`, `promptFor`), `skills/*/SKILL.md`.
