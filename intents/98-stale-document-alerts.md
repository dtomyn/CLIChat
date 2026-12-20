# 98 — Be told when something I depend on has changed (possibly out of date)

## Intent
As a BA, PM or delivery lead, I want Lumen to tell me when a requirement, design section or control that my document
refers to has changed since I last checked it, show me exactly what changed, and draft the update for me to approve, so
that designs, stories, tests, security statements and training stop drifting apart without anyone noticing.

## Where
- **Program map** page (`#/map`, [97](97-program-map.md)): the tab **Possibly out of date**, beside **Map** and **Gaps**.
- The **Program map** item in the left rail: a number badge when something may be out of date in the default notebook.
- In chat: two tools of the **Program map** skill, `map_stale` (read) and `propose_section_update` (write), shown as
  "Checking what may be out of date" and "Drafting an update to <file> › <heading>". The drafted update arrives as an
  **Approve** card under the reply.
- The recipe **What's out of date?** (Projects) for scheduled checks.

## Inputs & controls
**On the tab**, one group per item that changed, newest first: "BR-004 changed in <file> › <heading> · noticed 18 Dec 14:05".
- **See what changed**: a line-by-line comparison of the earlier and the present text (the table of **See changes**,
  [13](13-see-file-changes.md)). **Hide what changed** closes it.
- Under it, every item that refers to it: ID, kind, title, where it refers to it, and the tag **Edited since the change**
  when it applies. Per item: **Open**, **Still correct** and **Draft an update**.
- Per group: **Mark all as checked** and, when some are tagged, **Mark edited ones as checked (n)**.

**Draft an update** starts a new chat in the folder the Program map page shows (the notebook folder unless another one
is chosen there) with edit access, the changed file and the citing file
attached, and a first message built in code from the earlier and present text. The agent is chosen by the citing item:
functional design, technical design, story, test case, security control and change impact items go to their specialist
agent; anything else to Lumen. The message ends with a line giving the exact link to record, which the agent passes
back to `propose_section_update`.

**In chat**
- `map_stale {}`: what may be out of date, grouped by what changed.
- `propose_section_update { path, heading, text, reason, links? }`: drafts the whole new section of a Markdown or text file.

**Elsewhere**: the recipe **What's out of date?** (agent Traceability Analyst, which has the Program map skill; read
access, no fields) can be scheduled like any prompt, for example every Monday at 9:00.

## Behaviour (as implemented)
**What counts as a change.** Each place an ID is defined carries a fingerprint of its text (`tools/program-map/changes.js`):
a heading's section body in a Markdown, text or Word file, or a table row's or workbook row's cells as "Header: value"
lines (up to 2,000 characters are kept). Text is normalised first (line endings, leading and trailing spaces, runs of
spaces, empty lines), so re-saving without editing changes nothing. Workbook columns headed like *Last updated*, *Modified*,
*Updated by*, *Reviewer* or *Reviewed on* are ignored, so a workbook re-saved by Excel with only those changed is no
change. A definition is matched by ID and file ("Reqs.md" and "Reqs (updated).md" count as one file); one that moved to
another file is gone from the old file and not reported as changed. A file that could not be read this time, or lies in a
folder this check did not cover, is skipped rather than reported as emptied.

**What is remembered** in `<notebook>/.lumen/program-map/`, beside the index, so it travels with the folder. All of it
is about the notebook folder's own files: nothing from a chat's other folders (no text, path or fingerprint) is saved.
- `changes.jsonl`: one line per detected change, appended, with the earlier and present text and the time noticed. It
  stays after an alert is cleared, so "what changed and when" can still be answered.
- `checks.json`: for each link ("<citing item>→<cited item>"), the version of the cited item (and of the citing item) when
  the link was last checked, who checked it and how: `baseline`, `reviewed` or `applied`.
- A missing, empty, damaged or older file reads as a first check: nothing is reported.

**First check, no alerts.** The first time a folder is checked, and for every link seen for the first time, the link is
recorded as checked against the version that exists now. So a new notebook opens with no alerts. A link recorded while
the cited item had no definition gets one the first time there is a definition.

**When it is checked.** The map is refreshed (only changed files are read again) when the Program map page opens, on
**Check again**, right after any reply that created or changed files in a chat's folder, and by a timer every ten minutes
(`lib/server/map-watch.js`). The timer covers the saved notebook folder, then folders the Program map page showed in the last 7 days (except one so large that its walk stopped at 20,000 files; remembered in
memory while Lumen runs), then the folders of chats used in the last 7
days, up to 10 folders that can be found, one folder at a time (through the same one-build-per-folder guard as the page).
Each folder is looked for with the same time-limited check as a chat's folders, so a network share that is not connected
counts as not found after a few seconds instead of holding Lumen up; a whole drive or share is never built. A tick that
comes while the previous one is still running is skipped. It polls rather than watching the folder, because
file-change events are unreliable on OneDrive and network folders. A refresh saves the
map first and only then records the changes and the new links' checks, so a failed save never leaves a change recorded
against a map that was not kept. The timer is off when `LUMEN_NO_MAP_WATCH=1` (the e2e server).

**What is listed as out of date.** Links of kind traces, mentions and evidences whose cited item's version differs from
the one the link was checked against. Plan order (depends) and superseded ADRs are not. A link counts once even when it is
written in several places. An item that was removed from a file this check did cover counts (it is "no longer in the
file"); one that is simply not found, because its folder was not covered or its file could not be read, does not. The tag
**Edited since the change** is shown when the citing item's own text differs from when the link was last checked.

**Marking as checked.** **Still correct**, **Mark all as checked** and **Mark edited ones as checked** call
`POST /api/map/checked` with `how: "reviewed"`; the server accepts only `reviewed` there (400 otherwise), at most 500
links, only links that are in the saved map, and records the user name from Settings. Applying a drafted update records
`applied` for the links the card named that are written in the edited document (its "(updated)" copies count as the
same document), as the notebook's saved map has them; a link the AI named that is written elsewhere is left as it was.
The AI cannot mark anything as checked.

**Drafting an update.** `propose_section_update` accepts `.md`, `.markdown` and `.txt` files inside the chat's folders; the
heading must appear exactly once (a missing or repeated heading is refused, naming the headings or line numbers; a `#`
line inside a fenced code block, ``` or ~~~, is code, not a heading); text over 50,000 characters or identical to the
present section is refused. `links` are kept only in the shape `<citing item>→<cited item>`; the citing item may be a
document, `DOC:<path>`, whose path can hold spaces. It stages a proposal (`lf-…`) in
`data/file-pending/<chat>/` and returns `{"pending": "lf-…"}`; nothing is written. The tool is left out of scheduled runs
(`FILE_NO_PROPOSALS=1`, nobody is there to approve). A proposal lives 24 hours.
- The **Approve** card shows the section before and after as a line comparison, the file it will be saved as, and the
  links it will mark as checked. It is not part of **Apply all** (that button is for Azure DevOps change sets).
- **Apply** writes `<name> (updated).<ext>` with only that section replaced; every other byte, including line endings, is
  kept, and the original is never changed. Of `<name>.<ext>`, `<name> (updated).<ext>` and `<name> (updated) (n).<ext>`
  in the same folder, the most recently changed one is the one updated (on a tie, the later copy), as the program map
  reads it: so earlier applied updates are kept, and an "(updated)" or "(updated) (n)" copy keeps its own name. A copy
  that is a link leading out of the chat's folders is passed over. Apply is refused, writing nothing, when the section's
  text is no longer what the draft was made from ("This section changed after the draft was made. Ask for a new
  draft."), while any reply in that chat is still running ("Wait for the reply to finish, then click Apply."), when
  the draft is more than 24 hours old ("This draft has expired."), when the chat's folder is not the one the draft was
  made in, or when the file cannot be written (for example open in another program, or a link leading out of the
  chat's folders).
- Applies on one chat run one at a time (with its Undo and Redo), and the chat is read again just before it is saved,
  so two Applies clicked at once both keep their note for the AI and their place in the reply's record of changes.
- The write joins the reply's record of file changes, so the file appears in **See changes** and can be undone
  ([13](13-see-file-changes.md), [85](85-undo-file-changes.md)). The AI is told on the chat's next turn what the person
  applied or rejected. **Reject** only records the decision.

**Rail badge.** The number of out-of-date links in the saved default notebook, from `GET /api/map/stale/count`, read from
the saved map only (asking never starts a build). It always counts the default notebook, also while the Program map page
shows another folder ([97](97-program-map.md)): the page's own tab counts that folder, and only the default notebook's tab
sets the badge. A folder named to the count that can't be used counts the default notebook instead (the badge never
shows an error). It is refreshed every 60 seconds, like the Lifecycle badge, and when the
tab loads. Page text avoids "stale", "hash", "fingerprint" and "edge".

## Outputs
- The tab, the badge and the **Approve** card above; `<name> (updated).<ext>` when a draft is applied.
- `changes.jsonl` and `checks.json` in `<notebook>/.lumen/program-map/`; the drafts in `data/file-pending/`.
- API (same-origin, on 127.0.0.1, `workspace=`): `GET /api/map/stale` (groups with the line comparison),
  `GET /api/map/stale/count` (`{ count }`), `POST /api/map/checked` (`{ workspace, keys, how: "reviewed" }`) and
  `GET /api/map/changes?id=` (recorded changes, optionally of one item).

## Acceptance criteria
- A new notebook opens with an empty tab and no badge; so does a folder with no earlier check records.
- After `BR-004`'s section is edited, the tab lists "BR-004 changed" with the earlier and present text, and every item that
  refers to it; editing only a *Last updated* column, or re-saving a file unchanged, changes nothing.
- A renamed or moved source file raises no alerts.
- **Still correct** removes that one item and lowers the badge; **Mark edited ones as checked** removes only the tagged ones.
- **Draft an update** opens a chat with the changed text in the first message; the agent's drafted section arrives as an
  **Approve** card; **Apply** saves `(updated)`, leaves the original alone, clears that item from the tab and shows the
  file in **See changes**.
- **Apply** after someone else edited the same section writes nothing and shows the plain-language message.
- A heading that appears twice in one file makes `propose_section_update` refuse, naming the lines.
- A first refresh of a folder that has no saved map records a baseline and raises no alerts.
- `POST /api/map/checked` with any `how` other than `reviewed` is refused.

## Limits
- **Word documents are not updated through a card.** `propose_section_update` takes only `.md`, `.markdown` and `.txt`;
  for a `.docx` the agent gives the new text to paste. A workbook row is updated with the existing propose tools
  (`write_sctm`, `propose_change_impacts`, `propose_raid_updates`), not a section card.
- **Some items get no fingerprint:** OpenAPI operations and plan tasks (Project XML) have none, so a change to them is
  never reported; workbook rows and Markdown, text and Word sections do.
- **"Edited since the change"** means the citing item's text differs from when its link was last checked, which can include
  edits made before the change (and a typo fix is not a review, so it does not clear the alert).
- **No check at startup.** The first check runs when the page opens, after a reply that changed files, or at the first
  ten-minute tick. A file changed while Lumen was not running is noticed then, not when Lumen starts, and the badge
  reads the saved map until then.
- **Alerts are not shared with other people.** The records live in the notebook folder's `.lumen` folder; a shared or
  synced folder carries them, but another person does not see "your" alerts, and a check recorded on one machine is only as
  fresh as the sync.
- **Only the notebook's own items are watched.** An item defined only in a chat's other folder is not tracked, and a link
  written in another folder is never recorded as checked or out of date. An item defined both in the notebook and in
  another folder is compared by its notebook definition only, so checks with and without that folder agree.
- The badge and the chat tool `map_stale` show the notebook folder's own links; the page shows those of the folder it
  maps (the default notebook, or one chosen there), and **Draft an update** starts its chat in that folder. A chat whose
  own folder is another notebook gets that folder's map, checked by the timer and after replies.
- Only the first 2,000 characters of a changed text are kept and compared on screen; longer text still counts as changed.
- Only links of kind traces, mentions and evidences are watched; dependencies between plan tasks and superseded ADRs are not.
- Folders are polled, not watched: a change is noticed at the next check, up to ten minutes later, and only for the saved
  notebook folder, folders shown on the Program map page in the last 7 days while Lumen runs, and chats used in the last
  7 days (up to 10 folders).

## Source
- Fingerprints and changes: [tools/program-map/changes.js](../tools/program-map/changes.js),
  [build.js](../tools/program-map/build.js) (`refresh`), [extractors.js](../tools/program-map/extractors.js),
  [store.js](../tools/program-map/store.js)
- Keeping maps current: [lib/server/map-watch.js](../lib/server/map-watch.js),
  [lib/server/map-build.js](../lib/server/map-build.js); started in [server.js](../server.js), called after a reply in
  [lib/server/chat.js](../lib/server/chat.js)
- Drafted updates: [lib/file-proposals.js](../lib/file-proposals.js), [lib/server/file-decisions.js](../lib/server/file-decisions.js);
  tools `map_stale` and `propose_section_update` in [tools/office-mcp.js](../tools/office-mcp.js); labels in
  [lib/tool-labels.js](../lib/tool-labels.js); skill [skills/program-map/SKILL.md](../skills/program-map/SKILL.md);
  recipe `stale-docs` in [defaults/recipes.json](../defaults/recipes.json)
- API: [lib/server/routes/map.js](../lib/server/routes/map.js)
- Page: [public/js/map.js](../public/js/map.js), [public/js/stale-prompt.js](../public/js/stale-prompt.js), the badge in
  [public/index.html](../public/index.html)
- Tests: [test/map-changes.test.js](../test/map-changes.test.js), [test/map-watch.test.js](../test/map-watch.test.js),
  [test/file-proposals.test.js](../test/file-proposals.test.js), [test/stale-alerts.test.js](../test/stale-alerts.test.js),
  [e2e/stale-alerts.spec.js](../e2e/stale-alerts.spec.js)
- Plan: [docs/plans/29-stale-document-alerts.md](../docs/plans/29-stale-document-alerts.md)
