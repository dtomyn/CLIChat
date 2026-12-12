# Plan 23: Run record and gate pack from a run

**Size:** medium (one to two sessions)
**Files:** new `lib/server/run-audit.js`, `lib/server/routes/runs.js`, `lib/server/lifecycle.js`, `lib/store.js`, `public/js/runs.js`, the gate-pack tool behind `assemble_gate_pack` (reuse), `intents/34-guided-lifecycle-runs.md`, `intents/56-gate-packs.md`, `test/run-audit.test.js`
**Needs first:** nothing. [Plan 21](21-workflow-decision-reasons.md) makes the record richer.

## Intent
As a PMO lead, I want a full, unchangeable record of each lifecycle run (who started, overrode, decided, approved and
sent back each stage, and when), and a gate pack built straight from it, so that the board sees what was approved and
how, without anyone assembling it by hand.

## Why
A run stores only the *current* state: one `approvedBy`/`approvedAt` per stage, and these are deleted on Send back.
After two rounds of rework, the history is gone. The intent promises hand-offs that are "visible, auditable". Azure
DevOps changes already have an append-only log (`data/ado-audit.jsonl`); lifecycle runs should have the same.

## Design

### 1. Audit log
- `data/runs/<run id>.audit.jsonl`: one line per event, `{ at, by, stage, event, detail }`. Events:
  `created`, `started`, `override`, `finished` (status, output hash), `decided` (choice, reason, by agent or person),
  `approved` (version, output hash), `sent-back` (cascade list), `skipped`, `included`, `check` (summary hash), `exported`.
- Written by a single `audit(run, event, detail)` helper, called next to each `store.runs.save` in `routes/runs.js` and
  `startRunTurn`. It only appends and never rewrites. The output hash is a SHA-256 of the file, so the record proves which text was approved.
- Each approved version's text is kept under `Lifecycle/<run>/.history/<stage>-v<n>.md`, so the approval stamp on
  older versions survives Send back.

### 2. Run record view
- **History** tab on the run page: a timeline grouped by stage, with "Compare with v1" links that use the existing diff view.
- **Save run record** writes `Lifecycle/<run>/run-record.md` (and `.docx` through `md-export`). It contains a table for each stage, all
  approvals, overrides and decisions with reasons, and the hashes.

### 3. Gate pack from a run
- On a run where every required stage is approved, **Build gate pack** calls the existing gate-pack tool with:
  - artefacts: the approved outputs (latest version);
  - approvals: taken from the audit log (approver and date recorded by Lumen, so they are facts, not claims);
  - open items: stages not yet approved, overrides, and any blocking facts from [plan 20](20-workflow-computed-conditions.md).
- The result is written beside the run and shown as a file card.

## Steps
1. `run-audit.js` with append and read, plus tests (concurrent appends, a missing file, odd lines skipped).
2. Call it from every stage action, and keep the version copies in `.history/`.
3. History tab and **Save run record**.
4. **Build gate pack**, and update intents 34 and 56.

## Acceptance checks
- Sending back an approved stage twice leaves three `approved` events in the log and two older versions in `.history/`.
- The run record lists every override with its stage and person.
- The gate pack built from a run lists exactly the approvals in the log, with matching dates.

## Out of scope
Signing the log cryptographically, and sign-off in Azure DevOps (still out of scope, per plan 06).
