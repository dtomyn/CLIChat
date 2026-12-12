// Generates small source files for trying the built-in lifecycle workflows, in ./samples/workflows (synthetic, no real data):
//   change-triage/    a change request, to run "Change request triage" (it reads as a Major change)
//   release/          a release checklist with evidence, to run "Release readiness to hypercare"
//   architecture/     a short solution design, to run "Architecture review to decisions"
//   change-training/  a description of a change, to run "Change impact to training"
// "Source to target" (data-mapping) uses the existing ./samples/data pack, so it has no files here.
// Run:  node scripts/make-workflow-samples.js

const fs = require('fs');
const path = require('path');

const OUT = process.env.WORKFLOW_SAMPLES_OUT ? path.resolve(process.env.WORKFLOW_SAMPLES_OUT) : path.join(__dirname, '..', 'samples', 'workflows');
const write = (rel, text) => { const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text.replace(/^\n/, '')); };

write('change-triage/Change request CR-0142.md', `
# Change request CR-0142: Let clients renew by text message reminder

**Requested by:** Client Services, 3 Nov 2026
**Related requirements:** REQ-014 (renewal reminders), REQ-021 (client contact preferences)

## What we want
Today clients get a renewal reminder by email only. Client Services wants to send the same reminder by text message
for clients who have given a mobile number and agreed to texts.

## Why
About 18% of reminder emails bounce or go unread. Client Services expects fewer late renewals if clients can also be
reached by text.

## What we know
- The Online Permit Renewal service calls the Notification Gateway to send email. The gateway has no text channel today.
- Consent to text messages is not recorded anywhere yet. The client profile has a mobile number field but no consent field.
- A text message provider would be a new external supplier and would need a security and privacy review.
- Target: live before the January renewal peak.
`);
write('change-triage/Change request CR-0143.md', `
# Change request CR-0143: Fix the wording of the renewal confirmation page

**Requested by:** Client Services, 4 Nov 2026
**Related requirements:** REQ-017 (confirmation page)

## What we want
The confirmation page says "Your application has been submitted". Renewals are not applications, so the page should
say "Your renewal has been submitted".

## What we know
- The text sits in one place in the web page content file. No data, interface or rule changes.
- The French wording is already correct.
`);

write('release/Release checklist - Online Permit Renewal 2.4.md', `
# Release checklist: Online Permit Renewal 2.4

Planned go-live: Saturday 14 Nov 2026, 22:00. Must-have criteria are marked (M).

| # | Criterion | Evidence |
|---|---|---|
| 1 (M) | All SIT test cases passed, no open severity 1 or 2 defects | SIT summary: 212 of 214 passed, defects D-311 (severity 3) and D-318 (severity 3) open |
| 2 (M) | UAT signed off by the business owner | UAT sign-off email, 9 Nov 2026 |
| 3 (M) | Production deployment rehearsed once in the pre-production environment | Rehearsal log 10 Nov 2026: completed in 1 h 40 min, one manual step needed |
| 4 (M) | Rollback tested | Rollback tested in pre-production, 10 Nov 2026 |
| 5 (M) | Support team trained on the new screens | Training attendance: 11 of 14 support staff |
| 6 | Monitoring alerts in place for the new service | Alerts configured; no on-call owner named yet |
| 7 (M) | Security scan passed | Scan report 6 Nov 2026: no high findings |
| 8 | Client communications scheduled | Draft notice approved; send date not set |
`);

write('architecture/Solution design - Renewal reminders.md', `
# Solution design: Renewal reminders service

## Overview
A new Reminder Service finds permits that expire within 60 days and asks the Notification Gateway to send a reminder.
Clients see the reminder in an email and in their online account.

## Components
- **Reminder Service** (new): a scheduled job that runs nightly and reads permit expiry dates directly from the Permit database.
- **Notification Gateway** (existing): sends email. The Reminder Service calls it with the client's email address and the message text.
- **Client Profile API** (existing): holds contact details. Not used by the Reminder Service today.

## Data
- The Reminder Service keeps its own copy of client names and email addresses so it can send without calling another service.
- Sent reminders are logged in a table with the client name, address and message text. Logs are kept for as long as the table exists.

## Security and access
- The Reminder Service connects to the Permit database with a shared administrator account stored in its configuration file.
- The Notification Gateway call is not authenticated; it is only reachable from inside the network.

## Availability
- If the nightly job fails, it is rerun by hand the next morning.
- There is a single instance of the job.
`);

write('change-training/Change description - New renewal screens.md', `
# Change: New renewal screens, release 2.4

From 14 Nov 2026 the renewal process changes for staff and clients.

## What changes
- Clients renew through a three-step page instead of one long form. They see a summary before paying.
- Support staff no longer retype renewals taken by phone: they use a new "Renew for a client" screen, and the old
  data-entry screen is switched off.
- Processing staff get a work queue that shows renewals needing a document check; approvals over $500 need a second person.
- Team leads get a daily report of renewals waiting more than 2 days.
- All client-facing text is available in English and French.

## Roles involved
Clients, Support staff (14 people), Processing staff (22 people), Team leads (4 people).
`);

write('START HERE.md', `
# Sample sources for the built-in workflows

Open this folder as a project, start a run of the workflow, and choose the files in the table as its sources.

| Workflow | Sources | What to expect |
|---|---|---|
| Change request triage | change-triage/Change request CR-0142.md or CR-0143.md | CR-0142 reads as **Major** (new channel, new supplier, consent). CR-0143 reads as **Minor**: approving Minor skips the architecture review and the decision record. |
| Release readiness to hypercare | release/Release checklist - Online Permit Renewal 2.4.md | Most must-haves are met, but training reached 11 of 14 staff. Try approving **Go** and **No go** and see which stages follow. |
| Architecture review to decisions | architecture/Solution design - Renewal reminders.md | The review and the security controls run side by side. Look for the shared administrator account, the unauthenticated call and the copied client data. |
| Source to target | The data sample pack in samples/data | Profile, map, write the pipeline code and check readiness. |
| Change impact to training | change-training/Change description - New renewal screens.md | Four roles are affected. The bilingual review is optional. |

Regenerate with \`node scripts/make-workflow-samples.js\`.
`);

console.log(`Workflow samples written to ${OUT}`);
