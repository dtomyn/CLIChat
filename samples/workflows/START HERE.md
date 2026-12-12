# Sample sources for the built-in workflows

Open this folder as a project, start a run of the workflow, and choose the files in the table as its sources.

| Workflow | Sources | What to expect |
|---|---|---|
| Change request triage | change-triage/Change request CR-0142.md or CR-0143.md | CR-0142 reads as **Major** (new channel, new supplier, consent). CR-0143 reads as **Minor**: approving Minor skips the architecture review and the decision record. |
| Release readiness to hypercare | release/Release checklist - Online Permit Renewal 2.4.md | Most must-haves are met, but training reached 11 of 14 staff. Try approving **Go** and **No go** and see which stages follow. |
| Architecture review to decisions | architecture/Solution design - Renewal reminders.md | The review and the security controls run side by side. Look for the shared administrator account, the unauthenticated call and the copied client data. |
| Source to target | The data sample pack in samples/data | Profile, map, write the pipeline code and check readiness. |
| Change impact to training | change-training/Change description - New renewal screens.md | Four roles are affected. The bilingual review is optional. |

Regenerate with `node scripts/make-workflow-samples.js`.
