# 92 — Change a schedule without recreating it

## Intent
As someone with a guided task that runs every Monday, I want to change its time, days, answers or folder in place,
so that I don't have to delete it and set it all up again.

## Where
**Tasks › Scheduled**, on each schedule's card.

## Inputs & controls
| Control | Effect |
|---|---|
| **Edit** on a schedule card | Opens **Change the schedule**, filled in with the schedule's current choices. |
| **Repeat** / **Time** / **Days** / **Day of month** / window | As when creating ([18](18-schedule-prompts.md)), filled from the saved `when`. |
| **Answers** | The guided task's questions (`fieldInput`), filled with the saved answers. A file answer is a list of the project folder's files. |
| **Project folder** › **Change…** | Shows the saved folder; **Change…** picks another (the file lists reload and file answers are cleared). |
| **May change files** | Shown only for tasks that save files; as saved. |
| **Every** (interval) | 5, 10, 15, 30, 45 minutes, Hour, 2, 4 and 12 hours (a saved value outside this list is added). |
| **Save** | `PUT /api/schedules/:id`, then the list refreshes and the card shows the new next run. |

## Behaviour (as implemented)
- Edit changes the same schedule: `id`, `lastRunAt`, `lastStatus` and the last chat are kept (the server merges onto
  the stored schedule).
- A change to **When** restarts the clock (`resumedAt`), so runs due under the old timing are not made up.
- A paused schedule stays paused; **Resume** is separate.
- While a schedule is running or waiting, **Edit** is disabled with the hint "Running now. Try again when it
  finishes."
- Required answers are checked like **Start** does ("Please fill in …"). A saved file that is no longer in the project
  folder shows "Missing: <name>. Choose another file…" (not shown as missing when the folder's file list was cut
  short). The server's message (for example no day chosen) is shown and nothing is saved.
- A schedule whose guided task was deleted shows "Deleted prompt" with **Delete** only; **Edit** is not offered.
- The guided task itself cannot be changed here; make a new schedule for a different task.
- Older schedules open with their stored values; no new stored fields.

## Outputs
`PUT /api/schedules/:id` with `when`, `values`, `workspace`, `allowEdit`.

## Limits
- Which guided task a schedule runs cannot be changed (the server would allow it).
- Scheduled runs still use the default AI engine and model in Settings.

## Source
`public/js/prompts.js` (`openScheduleForm` with the optional schedule, `renderRecipesPage` `data-schedule-edit`),
`lib/server/routes/schedules.js` (`PUT`), `lib/scheduler.js` (`validateWhen`, `intervalWindow`).
Tests: `test/schedules-api.test.js` › changing a schedule keeps its id and history…; `e2e/edit-schedule.spec.js`.
