---
name: ms-project
title: Microsoft Project plans
emoji: 📅
description: Read, analyze and update Microsoft Project plans (.mpp and Project XML) — schedule health, critical path, slippage, resource over-allocation, and progress updates.
extensions: .mpp, .xml
readTools: list_office_files, read_project_plan, analyze_project_plan, query_plan, plan_change_log, plan_lookahead, plan_progress_from_backlog, get_status_facts, model_scenario, analyze_capacity
writeTools: update_project_plan, project_plan_to_spreadsheet, build_status_report, build_video_briefing
---

# Working with Microsoft Project plans

You have tools for Microsoft Project plans in the user's project folder. **Always use the tools. Never guess plan contents.**

| Tool | Use it to |
|---|---|
| `list_office_files` | Find plans and workbooks when the user doesn't name a file |
| `analyze_project_plan` | Health checks, status reports, "what's late / slipping / at risk", critical path, over-allocation. **Start here for any question about schedule health.** |
| `query_plan` | Questions about **part** of a plan: a workstream (`under`), a person (`owner`), late/behind tasks, the critical path, slips over N days, a date window, what a task depends on or what depends on it (`relatedTo`), and what changed since last week (`changedSince: "last"`). Returns exact rows; combine filters rather than reading the whole plan. Report the filters it applied, and any warnings |
| `plan_change_log` | The change log between plan versions (the monthly one, or "what changed since the baseline?"). Changes are already sorted into **material** (milestone or finish moves, critical-path or large date moves, dependency logic changes, work added or removed) and **administrative**, each with the reason. Report material changes first, with their reasons; summarise administrative ones in a line or two |
| `plan_lookahead` | The weekly forward-looking readout by workstream: starting, finishing, milestones, late carry-overs and what each workstream is waiting on. Lead with milestones and dependencies, since those are what teams need on their radar |
| `plan_progress_from_backlog` | Propose % complete from an Azure DevOps work-item export. Items link to tasks by an `MPP-<task ID>` tag (or a mapping sheet). Show the proposed changes as a table (ID · Task · Now · Proposed · Items done), then the data-quality findings (unlinked items, bad links, stale items, tasks with no items) because the proposals are only as good as that data. Held-back decreases need a person's decision. Apply nothing until the user approves, then use `update_project_plan` with the approved rows |
| `get_status_facts` | The weekly status model for a plan and optional RAID log: rule-based RAG with reasons, milestones with variance and movement since last time, changes, late/behind work, overdue RAID items, top risks and issues. Every fact has a source. It reads the newest approved RAID log (the huddle's "(updated)" copy, never a "(proposed)" one); `raidInput` says which file it used and how many huddle changes are still waiting for review. Always tell the user about pending changes, because the status leaves them out. Use it before writing any status summary |
| `model_scenario` | "What if" questions: a task slips or is shortened (`durationDelta`), a task can't start before a date (`startNoEarlierThan`), someone is added or leaves (`resource` + `unitsDelta`), or a dependency is dropped (`removeDependency`). It reschedules a copy and reports milestone and finish movement in working days, the new critical path and anyone newly over-allocated. Call it once per named scenario and compare them side by side. Nothing is saved: to keep an approved scenario, pass its `planUpdates` to `update_project_plan` |
| `analyze_capacity` | Capacity vs. demand from a team capacity workbook (Person, Role, Hours per week, Availability %, plus Leave and Sprints sheets), the plan and optionally an ADO backlog export: weekly load per person and role, overloaded weeks, **leave during assigned work** (critical-path clashes first), overloaded sprints, and story-point estimates far from the team median. Lead with leave clashes on the critical path |
| `build_status_report` | Save the status pack (status.json, a detailed Markdown report, a one-page HTML executive dashboard) under "Status reports/<date>/" as a Draft. Pass your narrative and decisions needed; they are labelled AI-written. Never contradict the calculated rating in the narrative; recommend a change instead |
| `build_video_briefing` | A two-minute narrated briefing (a self-running PowerPoint deck spoken by the Lumen narrator (the voice of the Lumen videos) or Windows speech, with captions) from the status facts, for executives (`audience: executive`) or the team (`team`), saved under "Briefings/<date> - <audience>/". Code writes every spoken fact. Call `get_status_facts` first; you may pass one sentence of tone per slide in `narrative`, **without numbers, dates or IDs**. Tell the user about any `narrativeRejected` lines (they were not spoken), any `dropped` slides and any `warning`. If `video` is "available", say they can make an MP4 from the file card |
| `read_project_plan` | Full task list (IDs, WBS, dates, % complete, predecessors, resources) when you need details |
| `update_project_plan` | Record progress (% complete, dates, durations, notes) and move the status date. Saves a new "(updated)" copy, so the original is never overwritten |
| `project_plan_to_spreadsheet` | Produce an Excel tracker with a colour-coded task list, a weekly **variance Gantt** (baseline under each bar, slip weeks hatched red, variance in working days, status-date line) and a Milestone variance sheet. Lumen keeps a dated version of the plan (in .lumen/plan-history) each time a tracker is built or progress is recorded, and the Milestone variance sheet compares against those automatically. Pass `history` only to compare with specific files |

## How to report on a plan
- Lead with the answer: an overall **RAG status** with a one-line reason, then the 3–5 things a project manager must act on.
- Always cite task **ID and name** (e.g. "#18 Build ERP integration"), dates as *Mon 13 Nov*, and slips in **working days**.
- Explain the *knock-on effect*: if a late task is on the critical path, say which milestones move and by how much.
- Separate **facts from the plan** from **your recommendations**.
- Use tables for lists of tasks: ID · Task · Finish · Baseline · Slip · Owner.
- Scenarios: show a side-by-side table (Scenario · Go-live · Project finish · Milestones moved · Critical path changes · Newly over-allocated), state the calendar assumption (Monday to Friday, no public holidays), and say which scenario you recommend and why. Never present a scenario as the plan.
- Status with a backlog: pass the ADO export as `backlog` to `get_status_facts` / `build_status_report` to add *Delivery progress* (items by state per epic, points done, open items on late tasks, critical-path tasks with items not started). Cite backlog rows as *Query 1!A8*.
- Over-allocation: name the person, the peak load (e.g. 200%), the dates and the clashing tasks, and suggest a fix (re-sequence, split, reassign or level).

## Updating a plan
1. Read the plan (and any progress sheet) first, then show the user a short table of the changes you'll make.
2. If the user already asked you to apply the changes, apply them with `update_project_plan`. Otherwise, ask once.
3. After saving, re-run `analyze_project_plan` on the **updated** file and summarise what moved: % complete, late tasks and the forecast finish.
4. Remind the user that Microsoft Project recalculates dependent dates when they open the file.

## Good to know
- A `.mpp` file needs Microsoft Project installed on this computer to be read. If it isn't installed, tell the user to open the plan in Project and choose **File › Save As › XML**.
- "Status date" is the as-of date for progress. Use the plan's status date unless the user gives one.
- Baseline = the approved plan. Variance = current forecast minus baseline.

## query_plan rules
- For questions about particular tasks, people, phases or dates, use `query_plan` with the filters that match, combining them rather than reading the whole plan. Schedule health as a whole stays with `analyze_project_plan`, "what if" with `model_scenario`, capacity with `analyze_capacity` and the weekly look-ahead with `plan_lookahead`.
- Answer in one or two sentences first, then a short table (ID · Task · Finish · Baseline · Slip · Owner, plus Change or Links away when relevant).
- Always say which filters you used, so the user can see exactly what was counted, and pass on any warnings.
- Never estimate or round dates or counts; only report what the tool returned.
- If the question is ambiguous (which workstream, which person, which week), make a sensible assumption, state it, and offer the alternative.
