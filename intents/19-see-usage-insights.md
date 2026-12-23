# 19 — See usage and feedback insights

## Intent
As a delivery lead or the person who maintains the agents and prompts, I want to see which agents and prompts are used
and how people rate their replies, so that I can fix the ones that get 👎 and promote the ones that work. As a delivery
lead, I also want to see where lifecycle workflows slow down or get sent back, so that I can improve the agents and
instructions that cause rework.

## Where
**Insights** in the left rail (`#/insights`).

## Inputs & controls
- None besides navigation. Each row in **Recent 👎 replies** links to its chat (the reply excerpt is the tooltip).
- In **Workflows**, every number links to the runs behind it: one run opens its page (`#/run/<id>`), several open a
  list of their names, each linking to its run.

## Behaviour (as implemented)
- `GET /api/insights` (`insights()`) reads every saved conversation on each visit; nothing is cached or sent anywhere.
- **Agents**: per agent, **Chats** (conversations), **Replies** (assistant messages with content or an error),
  **👍**, **👎** and **Typical reply time** (median `usage.durationMs`: the engine's reported duration, else the
  measured wall-clock time; "—" when none).
  Sorted by replies.
- **Prompts**: per prompt, **Runs** (user messages carrying `recipeId`, from **Start** or a scheduled run) and the
  👍/👎 on the replies that follow that message. Sorted by runs.
- **Recent 👎 replies**: the 20 newest 👎, with **Chat** (agent emoji and chat title), **Reason**, **Note**, **When**.
  Reasons and notes come from the 👎 form (see [10](10-act-on-a-reply.md)).
- Messages copied into a branch (`copied: true`, see [11](11-edit-resend-and-branch.md)) are skipped, so a branch does
  not double-count runs or ratings; a branch still counts as a chat for its agent.
- Agents or prompts that no longer exist show as **Deleted assistant** / **Deleted prompt** with 🗑️. A built-in agent Lumen retired keeps its old name ([102](102-retired-agents.md)).
- **Workflows** (plan 26, `lib/server/workflow-insights.js`): worked out in code from the record of every lifecycle run
  (`readAllAudits()`, one pass over each `data/runs/<id>.audit.jsonl` per visit; a record is parsed again only when its
  file's time or size changed, kept in memory until then; see
  [34](34-guided-lifecycle-runs.md)), never by the AI. Only **finished** runs count: every stage approved or skipped
  (from the saved run; for a run whose file is gone, from its record). Runs from before the record existed have no log
  and add nothing. A workflow with no finished runs isn't listed at all (no zeros); with none anywhere the section says
  "No workflow runs have finished yet. …". One block per workflow (its current name, else the name in the run),
  "<n> finished runs", then a table per stage (stages in the order of the newest finished run's workflow; a stage with
  nothing to show is left out):
  - **Running**: from `started` to the next `finished` (a stage Lumen found interrupted isn't timed, nor one whose
    workflow's run went missing or finished without an output: `finished` with `via: 'workflow'` and an `error`). **Waiting for
    review**: from `finished` in review (or `provided` / `carried`) to `approved` or a send-back that takes it
    (directly, by cascade or by a loop); autopilot's approvals (`auto`) waited for no one and aren't timed. Each shows
    the median and the slowest (linked to that run); every round counts.
  - **Sent back**: of the finished runs in which the stage was approved, the % in which an approval of it was later
    sent back (linked), with "of <n> runs" (linked). Only an approved stage counts: a stage in review that goes back
    isn't an approval sent back. **Most often because of**: the stage whose send-back caused it most often: "Sent back
    directly" (a person sent it back), the stage whose send-back cascaded into it, the reviewer whose loop sent it back,
    or "the run it is part of" (a stage that runs another workflow); ties go to the cause seen first.
  - **Review rounds**: for a stage a review loop sends work to, the average rounds per finished run in which it was
    approved (1 plus its loop send-backs, one decimal), and the most.
  - **Overrides**: "Started before approval <n> times" (`override` kind `start`) and "Approved anyway <n> times"
    (kind `gate`), or "none".
  - **<stage> decisions**: how often each choice was approved (a loop choice counts when it sent work back), and "a
    person changed the agent's choice <n> of <m> agent decisions" (`decided` by a person with `changedFrom` straight after the agent's).
  `GET /api/insights` adds `workflows` (per workflow: `id`, `name`, `emoji`, `runs`, `stages` with `running`,
  `waiting`, `sentBack`, `decisions`, `rounds`, and `overrides`, each carrying run ids) and `runNames` (run id → name).
- Empty states: "No chats yet.", "No prompts have been run yet.", "No 👎 yet. When someone marks a reply as not
  helpful, it shows up here with their note."

## Outputs
- Three tables on the **Insights** page; clicking a 👎 row opens that chat. A **Workflows** section with a table per
  workflow that has finished runs.

## Acceptance criteria
- Counts match the saved chats: one run per prompt-started message, ratings attributed to the agent and to the prompt
  that started the turn, branch copies excluded.
- At most 20 recent 👎 rows, newest first.
- No automated test covers the chat counts of `/api/insights`.
- A stage sent back after approval in 2 of 4 finished runs shows 50%, linked to those two runs; a workflow with no
  finished runs shows nothing (`test/workflow-insights.test.js`, on fixture logs).
- A stage that runs another workflow is timed until that run handed back; a missing run or one without an output isn't
  timed (`test/workflow-insights.test.js`).

## Limits
- Covers chats on this computer only (one user's `data/` folder); there is no team-wide roll-up.
- Workflow numbers are as good as the run records: runs started before the record existed are left out, and a run
  started before it may miss its early events. Runs still under way don't count until they finish. Times are wall-clock
  (nights and weekends included). There is no AI-written summary: every number is counted in code.
- A stage that runs another workflow is timed as its run's whole elapsed time, from starting it to that run handing its
  output back (every stage of that run, and the waits for its people, included). The runs of such stages are listed
  under their own workflow, not folded into the parent's.

## Source
`lib/server/insights.js`, `lib/server/workflow-insights.js`, `lib/server/run-audit.js` (`readAllAudits`), `lib/server/routes/core.js` (`insights`, `GET /api/insights`), `public/js/insights.js`, `public/js/chat.js`, `public/js/utils.js` (`renderInsightsPage`, `fmtDuration`, `timeAgo`),
`public/index.html` (**Insights** rail item), `test/workflow-insights.test.js`.
