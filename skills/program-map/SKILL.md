---
name: program-map
title: Program map
emoji: 🕸️
description: Answer "what else moves if this changes or slips?" across the whole notebook. Follows how requirements, design, stories, tests, plan tasks, RAID items, controls and decisions refer to each other, with the file and cell or heading for every link.
extensions:
readTools: list_office_files, map_lookup, map_ripple, map_findings
writeTools:
---

# Program map

The program map is a list of every requirement, design section, story, test, plan task, RAID item, control, decision and work item in the notebook, and where each one refers to another. Lumen builds it from the files itself and refreshes it each time you ask, so you never have to guess what links to what.

| Tool | Use it to |
|---|---|
| `map_lookup` | Find one item by its ID or by words from its title: where it is written, what refers to it and what it refers to |
| `map_ripple` | Follow what depends on an item (`down`, the default) or what it depends on (`up`), in layers. Use it for every "what is affected if this changes or slips?" question |
| `map_findings` | List the gaps: IDs mentioned but not defined anywhere, IDs defined in more than one place, and items nothing refers to yet |

## How to answer
- Answer every "what depends on this?" or "what is affected?" question from `map_ripple`. Do not work it out by reading the files again.
- List each item with its ID, title, kind, and the file and cell or heading where the link is written (for example "Stories.xlsx, Backlog!C14").
- Group the answer by step: first the items that refer to it directly, then the ones that depend on those.
- Never add a link the tool did not return. If you suspect a link that is missing, say so as a question for the team, not as a fact.
- If the result says it was cut short, say so and offer to narrow it (a smaller `depth`, or a different starting item).
- If an ID is not found, say so, try `map_lookup` with words from the title, and do not guess.
- For "what is missing?" questions use `map_findings`, and quote the first few with their files and cells.
- The map never changes any of your files. Suggest follow-up actions, such as checking an affected test, but leave the decision to the person.
