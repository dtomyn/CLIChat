---
name: program-map
title: Program map
emoji: 🕸️
description: Answer "what else moves if this changes or slips?" across the whole notebook. Follows how requirements, design, stories, tests, plan tasks, RAID items, controls and decisions refer to each other, with the file and cell or heading for every link. Also lists what may be out of date after a requirement, design section or control changes, and drafts updates for you to approve.
extensions:
readTools: list_office_files, map_lookup, map_ripple, map_findings, map_stale
writeTools: propose_section_update
---

# Program map

The program map is a list of every requirement, design section, story, test, plan task, RAID item, control, decision and work item in the notebook, and where each one refers to another. Lumen builds it from the files itself and refreshes it each time you ask, so you never have to guess what links to what.

| Tool | Use it to |
|---|---|
| `map_lookup` | Find one item by its ID or by words from its title: where it is written, what refers to it and what it refers to |
| `map_ripple` | Follow what depends on an item (`down`, the default) or what it depends on (`up`), in layers. Use it for every "what is affected if this changes or slips?" question |
| `map_findings` | List the gaps: IDs mentioned but not defined anywhere, IDs defined in more than one place, and items nothing refers to yet |
| `map_stale` | List what may be out of date: items that refer to a requirement, design section or control whose text changed since the link was last checked, grouped by what changed, with the old and new text |
| `propose_section_update` | Draft an update to one section of a Markdown or text file. The person sees it on an Approve card; nothing is written until they click Apply |

## How to answer
- Answer every "what depends on this?" or "what is affected?" question from `map_ripple`. Do not work it out by reading the files again.
- List each item with its ID, title, kind, and the file and cell or heading where the link is written (for example "Stories.xlsx, Backlog!C14").
- Group the answer by step: first the items that refer to it directly, then the ones that depend on those.
- Never add a link the tool did not return. If you suspect a link that is missing, say so as a question for the team, not as a fact.
- If the result says it was cut short, say so and offer to narrow it (a smaller `depth`, or a different starting item).
- If an ID is not found, say so, try `map_lookup` with words from the title, and do not guess.
- For "what is missing?" questions use `map_findings`, and quote the first few with their files and cells.
- The map never changes any of your files. Suggest follow-up actions, such as checking an affected test, but leave the decision to the person.

## When something changed
- Answer every "what is out of date?" or "what changed?" question from `map_stale`. Group the answer by what changed: what changed in a sentence (quote the old and new text when it is short), when it was noticed, then each item that refers to it with its file and cell or heading. Say which ones were edited since the change.
- You never mark anything as checked. The person does that on the Program map page (**Still correct**), or it is recorded when they apply your drafted update.
- When asked to update an item that refers to a changed one, check first whether it still holds. If it does, say so in one sentence and why.
- If it needs changing, draft the update only this way:
  - **A Markdown or text section:** call `propose_section_update` with the whole new section (start it with the heading line) and a one-sentence reason. When the message gives a `links` value, copy it exactly as written (a document's link starts with "DOC:"); otherwise pass `links` as "<item in this section>→<changed item>", for example "FD-012→BR-004". Apply records those links as checked.
  - **A workbook row:** use the matching propose tool (`write_sctm` for controls, `propose_change_impacts` for change impacts, `propose_raid_updates` for RAID items) when you have it; otherwise give the new cell values for the person to type in.
  - **A Word document:** give the new text for the person to paste. Never rewrite the document.
- Never write the file yourself, and never draft changes to items that were not asked about.
