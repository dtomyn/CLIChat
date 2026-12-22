# Lumen server modules

`server.js` is the HTTP shell. It serves static files, sets security headers, runs `allowedRequest()`, and passes `/api/*` requests to the route modules in `routes/`.

## Routes

Each file in `routes/` exports `async route(req, res, url, { resource, rid, action, sub, m, parts })`. It either responds or returns without responding. `server.js` tries the routes in the order of its `ROUTES` list and stops at the first one that responds. If none respond, it sends a 404.

| Route file | Resources |
| --- | --- |
| `skills.js` | `skills`: the list, and your own skills' create, update, delete, upload, export and files, and `programs` (allowing a skill to run its programs; intent 101) |
| `core.js` | `status`, `demo`, `reset`, `settings`, `insights` |
| `pipelines.js` | `pipelines` (and `draft`: "Draft it" in the workflow editor; intent 77) |
| `runs.js` | `runs` |
| `files.js` | `diff`, `file-pair`, `changes` (a reply's file changes, `undo`, `redo`; intent 85), `file-status`, `export`, `upload`, `folder` |
| `connections.js` | `connections/workiq`, `connections/ado` |
| `chat.js` | `chat` (send, stop, approvals, including the program cards of your own skills), `conversations` |
| `schedules.js` | `schedules` |
| `library.js` | `assistants`, `recipes`, `prompts` (and `/:id/builtin` for a changed built-in; shared items from the team library added to the lists), `team-library` (status, `refresh`, `share`; intent 80) |
| `backup.js` | `backup` (download a backup, `check` and `restore` one, open the automatic backups `folder`; intent 79) |
| `map.js` | `map` (the program map of a notebook folder: summary, `build`, `node`, `ripple`, `findings`, `columns`; one build per folder at a time; plan 28) |
| `briefings.js` | `briefings` (a briefing.json for the player, its narration from `Briefings/**/audio/`, `video`: making the MP4 with PowerPoint, one job per deck, held in memory; and `voices`, the Windows voices for Settings; plan 30) |
| `onboarding.js` | `onboarding` (New here?: the person's progress per notebook folder, the reading path for a role with Done and "Updated since you read it", `pack` (the ten-minute version), `terms`, `people` (who to ask), `quiz` (without the answers) and `quiz/answer` (checked here), `offer` (whether Home shows the card); plan 31) |

To add an API route, put it in the matching file (or add a new file and list it in `ROUTES`). Keep `allowedRequest()` in front of it.

## Shared logic

| Module | What it holds |
| --- | --- |
| `chat.js` | `runTurn`, `running` (replies in progress: each a `Reply` with its stop handle, the reply so far and its listeners), `markInterrupted`, `buildSystemPrompt`, `replayPlan` / `replayText` / `ensureSummary` (replaying a chat the engine can't continue, intent 82), `autoTitle` |
| `changes.js` | What a reply changed in the chat's files and taking it back (intent 85): `startTurn` / `finishTurn` (start-of-turn copies, the reply's record), `loadManifest`, `status`, `undo`, `redo`, `record`, `serial` (one Undo or Redo at a time per chat), `cleanUp` / `cleanUpAll` (copies older than 30 days, at start), `options` (start-of-turn budgets) |
| `lifecycle.js` | Pipeline validation, `createRun`, `startStage`, `approveStage`, autopilot's `advance` / `advanceLater` / `nudgeAutopilot` / `autopilotBusy` / `pauseAutopilot` / `setAutopilot`, `sendBack`, `resetAttempt` (what every new attempt at a stage forgets), `reconcileRun`, `startRunTurn`, `diffFiles` (with `diffKind` and `sequenceDiff`: line and paragraph comparison) |
| `notes.js` | `addNote`: tell the AI on a chat's next turn what happened to an Approve card (stored as `adoNotes`) |
| `script-decisions.js` | Programs of your own skills (plan 32, Release 2): `decideScript` (Run / Don't run on a card), `afterTurn` (runs a program allowed for the chat after the reply that asked), `stopAllowing`, `describe`; records what a program changed on the reply and starts the follow-up turn; the card says whether it runs in the MXC sandbox (`lib/skill-sandbox.js`, Release 3) |
| `workflow-decisions.js` | Apply / Discard of a chat's proposal to start a lifecycle run or stage (`decideWorkflowProposal`, `describeProposal`; staged by `lib/workflow-proposals.js`) |
| `autopilot.js` | Autopilot's rules, free of the store: `autoApproveBlocker`, `waitingForYou`, `waitingView`, `restartable` (which stages autopilot may start), `isGate`, `MAX_RUNNING` |
| `stage-output.js` | Approval stamp and "unapproved inputs" label in stage output files |
| `stage-kinds.js` | Who does a stage, free of the store: `kindOf` (agent, person or workflow), `runComplete`, `finalStage` |
| `person-stages.js` | Stages a person does: `provideStage` turns a chosen file or a "Mark as done" note into the stage's output |
| `sub-workflows.js` | Stages that run another workflow: `startChild` (the child run), `returnToParent` (its final output back to the stage), `reopenChild` (send back), `releaseChild` (the stage stopped waiting for it), `childLock`, `familyView` (`childRuns` / `parentRun` for the API) |
| `stage-chats.js` | Which lifecycle stage a chat belongs to: `stageOfChat` reads the chat's `lifecycle` link (stamped when the stage's chat is made; older chats once) |
| `stage-facts.js` | Facts counted in a stage's output and inputs (`stageFacts`, `countFacts`, `findIds`, ID pattern checks), with `file:line` refs |
| `conditions.js` | "Runs only when" conditions (decision, otherwise, fact, run setting, all/any) and gate checks: `validateWhen`, `evaluateWhen`, `conditionRulesOut`, `gateBlockers` (gate checks and failed output checks), `hasApprovalChecks`; `stageDeps` (which stages a stage starts after) |
| `pipeline-draft.js` | "Draft it" in the workflow editor (intent 77): `draftPipeline` asks the engine for a workflow, `checkDraft` checks its answer with `validatePipeline` (unknown agents become Lumen, 2 to 8 stages) |
| `output-checks.js` | What a stage's output must have (`requires`: headings, IDs, minimum words), free of the store: `validateRequires`, `outputChecks` (pure, run with the facts), `requiresPrompt`, `describeRequires` |
| `run-inputs.js` | Run settings a workflow asks for at run start, free of the store: `validateInputDefs`, `cleanRunInputs`, `fillInputs` (`{{input.<id>}}`), `unknownPlaceholders`, `inputMatches`, `describeInputs` |
| `gate-override.js` | "Blocked: approve anyway with a reason" (`passGate`, `recordGate`, `clearGateOverride`) |
| `run-audit.js` | The append-only record of each lifecycle run (`audit`, `readAudit`, `readAllAudits`, `AUDIT_EVENTS`) and kept approved versions (`keepVersion`, `versionFile`) and starting sources (`keepSources`) |
| `run-record.js` | What is built from a run's record: History, version comparison, the run record file, the gate pack from a run |
| `rebaseline.js` | New versions of a run: the ID comparison (`diffIds`) and impact preview (`impactOf`, pure), `planRebaseline`, `rebaselineRun` (creates "<run> v2" through `createRun`), `carryForward`, `versionsView` (`previousRun` / `nextRuns` for the API) |
| `ado-decisions.js` | `decideChangeSet` (Apply / Discard of Azure DevOps proposals) |
| `exports.js` | Agent drafting, VS Code kit, Microsoft 365 Copilot export, sample packs |
| `folders.js` | Folder browser, `openPath`, `listFolder` |
| `workspace.js` | Notebook folder resolution (`resolveWorkspace`, async; `resolveWorkspaceSync` only where nothing can wait; `workspaceProblem` refuses a whole drive or share as a project folder, `wholeDriveChat` for a chat saved with one before), `workspaceFile`, `writableFile` (no link out of the project folder), `inside`, `cleanAccess`; a chat's other folders: `cleanFolders`, `chatFolders`, `missingFolders`, `folderFile`, `isDriveRoot`, `samePath`; `folderExists` (checks a folder in the background, giving up after 2 seconds; never use a synchronous stat for a chat's folders) |
| `insights.js` | Usage numbers for the Insights page |
| `workflow-insights.js` | The Insights page's Workflows section, free of the store: `workflowInsights` (stage times, send-back rates and causes, overrides, decisions, rounds; finished runs only, from the run records) |
| `http-util.js` | `send`, `readBody`, `json` |
| `state.js` | Handles set at startup (`scheduleRunner`, `builtinsUpdated`) |

Dependencies go one way: routes → shared logic → `workspace.js` / `http-util.js`. `lifecycle.js` uses `chat.js`, but `chat.js` must not require `lifecycle.js`. That is why the stage labels are in their own module.
