# CR-0142 Impact assessment: renewal reminders by text message

*Draft (AI) for review · prepared 12 Dec 2026 · Sources: Change request CR-0142.md; Requirements - Text message reminders.md (Draft for design); PID v1.2; Solution Blueprint v0.9; Data Model - Permit Renewal.xlsx; Technical Inventory.xlsx; Requirements Traceability (sample).xlsx*

**Classification: Major.** The change adds a new channel the enterprise platform does not have, a new external supplier, new consent data and a new interface. It is also outside the approved Release 1 scope.

## 1. What changes

| Today | After CR-0142 | Source |
|---|---|---|
| Renewal reminders go by email only | Reminders 60 and 14 days before expiry go by email **and** by text for clients who agreed | CR-0142 "What we want"; REQ-014 |
| No contact preference for the channel | Clients choose email, text or both | REQ-021 |
| Consent to texts is not recorded anywhere | Consent recorded with date, method and the wording agreed to | CR-0142 "What we know"; REQ-032 |
| No opt-out by text | Reply STOP ends text reminders within 24 hours (needs inbound messages) | REQ-033 |
| Email templates EN/FR | Text templates EN/FR, each in one 160-character message | REQ-034 |
| No text log | Each text logged without content, kept 2 years | REQ-035 |

**Business reason:** about 18% of reminder emails bounce or go unread (CR-0142 "Why"). **Target:** live before the January renewal peak.

## 2. What is affected

### Scope and governance
- **SMS is out of scope for Release 1.** PID v1.2 §3 lists "SMS notifications (planned for Release 2, when the enterprise notification service adds an SMS channel)". Under PID §5, a scope change needs a **Program Board decision**.
- This matches an existing open conflict: BR-007 asks for status SMS (Requirements Traceability › Business Requirements!B8), and BR-007.1 is still Draft with the open question "PID v1.2 puts SMS out of scope for Release 1. Which source is right?" (Refined Requirements!H13). CR-0142 should be decided together with it.

### Architecture and interfaces
| Item | Impact | Source |
|---|---|---|
| Enterprise notification service / Notification API v1 | No text channel. Blueprint: "Email only today. SMS channel on the platform roadmap for 2027" | Solution Blueprint › Target architecture; Technical Inventory › APIs!F3 ("Email channel only") |
| New text-message provider | New external supplier; needs security and privacy review | CR-0142 "What we know" |
| Design principle 1 "no new point solutions" and PID §4 constraint | A direct provider integration from the renewal service would break this unless it goes through (or is adopted by) the enterprise notification service | Solution Blueprint › Principles 1; PID §4 |
| Protected B data in Canadian regions | Mobile numbers and names sent to the provider; provider must host in Canada | Solution Blueprint › Principles 4; PID §4 |
| Inbound STOP replies | A new inbound interface (provider → our systems); nothing like it today | REQ-033; Technical Inventory › Integrations |
| TD-103 Notification integration | Still Draft (AI), email only; must be redesigned | Traceability › Technical Design!B5–G5 |

### Data
- **Applicant**: new consent attributes (consent given, date, method, wording version) and a channel preference. Owner: Client Services (Data Model › Entities!D2). Mobile number exists; consent does not (CR-0142).
- **Notification**: `channel` is "EMAIL (Release 1). SMS planned for Release 2" (Data Model › Attributes!E10). Needs SMS added now, plus a 2-year send log without content (REQ-035).

### Delivery items
- **US-109 Renewal reminders** has no design trace (Backlog!G16 is empty). It needs FD/TD links and new stories for consent, preferences, STOP and the text log.
- Duplicate ID **US-106** (Backlog rows 12 and 13) is used for both email and SMS submission messages. Fix it before adding more SMS stories.
- No tests trace to reminders or SMS today (Tests sheet).

### Teams
Client Services (requester, owns Applicant and Notification data), Enterprise IT (Notification API owner, Technical Inventory › APIs!B3), Licensing / case management (reminder trigger from permit expiry), Security and Privacy (supplier, consent, retention), Procurement (new supplier), Design Authority (design approval, PID §5), Program Board (scope), and translators (EN/FR 160-character texts).

## 3. Size of effort

*Assumption: rough order of magnitude for planning only. There is no estimate in the sources.*

| Work | Rough size |
|---|---|
| Scope decision, requirements approval (Program Board, Business Owner) | 1–2 weeks elapsed |
| Supplier selection, contract, security and privacy review (PIA / TRA) | 6–12 weeks elapsed, usually the critical path |
| Architecture decision: enterprise notification service vs. direct integration (new ADR, Blueprint update) | 1–3 weeks |
| Build: consent and preferences capture, data model changes, outbound send, inbound STOP, logging and retention | 3–5 sprints across 2–3 teams |
| Bilingual text content and translation | 1–2 weeks |
| SIT, UAT, accessibility of consent screens | 2–3 weeks |

**Overall: Large.** The January renewal peak is 3–7 weeks away (with the holiday break in between). Going live before it is **very unlikely** without skipping the supplier and privacy reviews, which is not acceptable.

## 4. Main risks

| # | Risk | Likelihood / Impact | Mitigation |
|---|---|---|---|
| R1 | January target missed: supplier onboarding and privacy review alone exceed the time available | H / H | Reset expectations now; consider quick wins for January (better email deliverability, bounce follow-up) |
| R2 | Building a point solution against Blueprint principle 1 and PID §4, then rework when the enterprise service adds SMS in 2027 | H / M | Design Authority decision; ask Enterprise IT whether the SMS roadmap can be brought forward |
| R3 | Texts sent without valid recorded consent (privacy and anti-spam compliance) | M / H | Consent capture and audit trail (REQ-032) live before any text is sent; no backfill of consent from existing mobile numbers |
| R4 | Protected B data leaves Canada through the provider | M / H | Canadian hosting as a mandatory supplier requirement |
| R5 | STOP not honoured within 24 hours (inbound interface fails) | M / H | Monitoring and tests on the inbound path; manual fallback process |
| R6 | French text over 160 characters (splits into two messages, cost) | M / L | Write and test both languages to the limit early |
| R7 | Scope conflict with BR-007 / BR-007.1 decided separately, giving two SMS designs | M / M | Decide CR-0142 and BR-007.1 in one Program Board decision |
| R8 | New ongoing per-message cost not budgeted | M / M | Volume estimate and cost approval with the scope decision |

## 5. Recommendation
1. Classify as **Major** and take it to the **Program Board** (PID §5) together with the BR-007.1 open question.
2. Ask the **Design Authority** for an architecture decision (new ADR) on the SMS route, and Enterprise IT for the notification service SMS roadmap date.
3. Start the supplier security and privacy review only if the Board approves.
4. Agree a realistic date; the January peak is not achievable safely.

## Needs human review
- PID v1.2 (approved) puts SMS out of scope; the CR and BR-007 ask for it. Approved PID takes precedence until the Program Board decides.
- Effort figures are assumptions, not estimates from the teams.
- The exact start of the "January renewal peak" is not in the sources.
