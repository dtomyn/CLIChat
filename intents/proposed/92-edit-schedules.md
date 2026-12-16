# 92 — Change a schedule without recreating it (proposed)

**Status:** proposed, not built · **Size:** S · **Needs first:** nothing. Ground rules and how to verify:
[README](README.md).

## Intent
As someone with a guided task that runs every Monday, I want to change its time, days, answers or folder in place,
so that I don't have to delete it and set it all up again.

## Today
- A schedule is made from a guided task's form with **Repeat…** (`openRecipeRunner`, then `openScheduleForm` in
  `public/js/prompts.js`), which sends `POST /api/schedules`.
- **Tasks › Scheduled** lists schedules as cards with **Pause / Resume**, **Run now** and **Delete** only
  (`renderRecipesPage`). There is no **Edit**. ([18](../18-schedule-prompts.md) lists this under Limits.)
- **The server can already change one.** `PUT /api/schedules/:id` (`lib/server/routes/schedules.js`) accepts `when`,
  `values`, `recipeId`, `workspace`, `allowEdit` and `enabled`, checks `when` with `scheduler.validateWhen`, and
  restarts the timing when `when` changes. Only the page is missing.
- "Every few minutes" offers 15, 30, 45 and 60 minutes in the form, while the server accepts any whole number from
  5 to 720 (`intervalWindow` in `lib/scheduler.js`).

## Where
**Tasks › Scheduled**, on each schedule's card.

## Inputs & controls
| Control | Effect |
|---|---|
| **Edit** on a schedule card | Opens the schedule form filled in with the schedule's current choices. |
| **When** part of the form | Repeat (daily, weekly, monthly, every few minutes), time, days, day of month, or the window. As when creating. |
| **Answers** part of the form | The guided task's questions, filled in with the saved answers. |
| **Project folder** and **May change files** | As saved; can be changed. |
| **Save** | Updates the schedule. |
| **Every** (for "every few minutes") | Now offers 5, 10, 15, 30, 45 and 60 minutes, and 2, 4 and 12 hours. |

## Behaviour (proposed)
- **Edit changes the same schedule.** Its history (last run, last result, the chat of the last run) is kept.
- **Timing restarts from the new choice.** After a change to **When**, the next run is worked out from now; runs
  that were due under the old timing are not made up.
- **Paused stays paused.** Editing does not resume a paused schedule.
- **While it is running**, **Edit** is disabled with the hint "Running now. Try again when it finishes."
- **Answers are checked like a new one:** required questions must be filled, and a file answer must still be in the
  project folder; a file that has gone is shown as missing so the user can pick another.
- **The guided task was deleted:** the card already says "Deleted prompt". **Edit** is not offered; **Delete** is.
- The card shows the next run straight after saving, without a reload.

## Outputs
`PUT /api/schedules/:id` with only the fields that changed. No new stored fields.

## Acceptance criteria
- Change a daily 09:00 schedule to weekly, Monday and Thursday at 14:30: the card shows the new next run, and the
  saved schedule has the same `id` and its `lastRunAt` unchanged.
- Change one answer: the next run's message uses the new answer.
- Editing a paused schedule leaves it paused.
- An invalid choice (weekly with no day) shows the server's message and saves nothing.
- "Every 5 minutes" can be chosen and is accepted; "every 4 hours" too.
- **Edit** is disabled while the schedule is running.
- Existing schedules made before this change open in the form with their values.

## Build notes
1. Give `openScheduleForm(recipe, values, onSaved)` an optional fourth argument, the existing schedule. When
   present: fill the controls from `schedule.when`, title it "Change the schedule", and send `PUT` with the id.
2. For the answers, reuse the question fields the task form builds (`fieldInput`), inside the same dialog under a
   heading, filled from `schedule.values`.
3. Add **Edit** to the card and to the click handler in `renderRecipesPage` (`data-schedule-edit`).
4. Add the extra interval choices to the list in `openScheduleForm`.
5. Tests: `test/schedules-api.test.js` already covers the route; add cases for "paused stays paused" and "history
   is kept" if missing. One browser test: create, edit, check the card.
6. Update [18](../18-schedule-prompts.md).

## Open questions
- **Change which guided task a schedule runs?** The server allows it (`recipeId`). Recommended: not in the page; a
  different task has different questions, and making a new schedule is clearer.

## Touches
`public/js/prompts.js` (`openScheduleForm`, `renderRecipesPage`), `test/schedules-api.test.js`, a new browser test,
`intents/18`.
