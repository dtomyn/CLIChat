# CR-0142 Architecture review: renewal reminders by text message

*Draft (AI) for review by the Design Authority · prepared 12 Dec 2026 · This review is evidence for a decision. It does not approve the design.*

*Sources: 01-impact-assessment.md (approved by Dana, 12 Dec 2026, classified Major); Change request CR-0142.md; Requirements - Text message reminders.md (Draft for design); Knowledge/Solution Blueprint - Permit Renewal.md (v0.9, endorsed by the Design Authority); Knowledge/Technical Design - Permit Renewal.md (v1.1, approved 2026-10-20); Knowledge/PID - Online Permit Renewal v1.2.docx (approved 2026-09-01); Knowledge/API Standards.md (v2.0, approved); Knowledge/HIP Patterns.md; Knowledge/Data Model - Permit Renewal.xlsx; Architecture/Design/Interface Catalogue v1.0.md (approved 2026-10-12) and v1.1.md (draft, not reviewed); Architecture/ADRs (ADR-001 to ADR-003); Architecture/Technical Inventory.xlsx; Architecture/Reusable assets.xlsx; Requirements Traceability (sample).xlsx*

## Summary

CR-0142 does not fit the current architecture without a decision first. The approved designs assume **email only**. The enterprise notification service, which the program must reuse, gets a text channel in **2027**. Nothing in the designs covers consent data, an inbound STOP interface, or an outside text supplier. There is **no ADR** about notification channels. The Design Authority needs to decide how texts are sent (a new ADR) before any design work starts. The Program Board needs to decide whether SMS comes into scope at all (PID §5).

**18 findings:** 8 High, 6 Medium, 4 Low. Three of them were already in the baseline before CR-0142, but they should be fixed in the same design revision.

## 1. How the consistency check was run

`check_consistency` compared the Blueprint, Technical Design v1.1, Interface Catalogue v1.1, ICD - Case API (draft), CR-0142 and the text-reminder requirements, along with the ADR folder and the data model. It reported 24 pattern-based findings. I checked them against the text:

| Check result | What the text shows | Used? |
|---|---|---|
| CR-0142 and the requirements name none of the platforms (portal, case management, notification service…) | Expected. These are business documents. CR-0142 calls the service the **"Notification Gateway"**, a name no design document uses (see AR-11). | AR-11 |
| "Notification API", "Case API", "Payment webhook" missing from the Blueprint and the TD | The Blueprint and the TD name the *platforms*. The Interface Catalogue names the *interfaces*. They are different levels of the same thing, not a conflict. | Explained, not logged |
| ICD headings ("Parties", "Protocol", "Security"…) reported as APIs | False alarm: these are section headings of the ICD template. | Dropped |
| "Address lookup service" only in the TD, "Enterprise sign-in" / "Case management rules engine" missing from the catalogue | Confirmed only for address lookup, and it is a baseline issue (see AR-18). The others don't need a catalogue entry. | AR-18 |
| TD v1.1 › Photo validation (line 21) cites **ADR-002**, superseded by ADR-003 | Confirmed. ADR-003 (Accepted, 2026-10-14) replaces it. | AR-16 |
| TD v1.1 › Data uses entity **Renewal Fee** and field **Permit.renewalCount**, which the data model doesn't have | Confirmed. | AR-17 |
| Standards versions | No conflict. Everything cites WCAG 2.1 AA. | — |

`index_adrs`: 3 ADRs (ADR-001 and ADR-003 Accepted, ADR-002 Superseded). **None is about notifications or channels.**

## 2. Design areas affected

| # | Design area | Current design | What CR-0142 needs | Evidence |
|---|---|---|---|---|
| D1 | **Notification channel / platform** | Enterprise notification service, "Email only today. SMS channel on the platform roadmap for 2027". TD: "Email notifications — Reuse" | Text channel now | Blueprint › Target architecture (Notifications); TD › Components; Technical Inventory › APIs!F3; Reusable assets!E4 |
| D2 | **Design principles and constraints** | P1 reuse, no point solutions; P4 Protected B in Canada; P5 bilingual and accessible | A new outside supplier unless the enterprise service provides SMS | Blueprint › Principles 1, 4, 5; PID §4 |
| D3 | **Decision records** | No ADR on notifications | New ADR on the SMS route | ADR index (ADR-001 to 003) |
| D4 | **Integrations and interfaces** | Notification API, case management → notification service, REST | Outbound text, and a new **inbound** STOP interface from the supplier | Interface Catalogue v1.0; Technical Inventory › Integrations!A3–D3; HIP Patterns; API Standards |
| D5 | **Reminder scheduling** | Not designed. US-109 has no design trace | 60- and 14-day reminders worked out from permit expiry | Traceability › Backlog!G16; Data Model › Attributes!E4 |
| D6 | **Data model** | Applicant has no attributes modelled. Notification.channel = EMAIL | Consent (date, method, wording version), channel preference, text send log kept 2 years | Data Model › Entities!A2–D2, Attributes!E10; REQ-021, REQ-032, REQ-035 |
| D7 | **Security, privacy, residency** | All data on Canadian platforms | Mobile numbers and names go to a new supplier | Blueprint › Principles 4; API Standards › Other guidance; CR-0142 "What we know" |
| D8 | **Bilingual content and accessibility** | EN/FR email templates; WCAG 2.1 AA screens | EN/FR texts of 160 characters or fewer; new consent and preference screens | REQ-034; Blueprint › Principles 5; BR-006.1/.2 |
| D9 | **Functional and technical designs in the trace** | FD-015 / TD-103 Draft (AI), email only; BR-007.1 Draft (SMS status messages) | One SMS design for both reminders and status messages | Traceability › Functional Design!A7–G7, Technical Design!A5–G5, Refined Requirements!H13 |

## 3. Findings and deviation log

| ID | Finding | Type | Severity | Evidence | Recommendation | Owner (named in a document) |
|---|---|---|---|---|---|---|
| AR-01 | Sending texts through a supplier connected straight to the renewal service would be a new point solution. That breaks the reuse principle and the PID constraint. | Deviation from standard | High | Blueprint › Principles 1; PID v1.2 §4 ("Reuse enterprise platforms (… notifications …) — no new point solutions"); Reusable assets!A4–F4 | Send texts only through the enterprise notification service. Any interim direct route needs an explicit Design Authority waiver with an exit plan to the enterprise channel. | Design Authority (PID §5) |
| AR-02 | The enterprise notification service has no text channel until 2027. CR-0142 has no supported platform to run on. | Gap | High | Blueprint › Target architecture ("Email only today. SMS … 2027"); Technical Inventory › APIs!F3 ("Email channel only"); Reusable assets!E4 | Get a firm date from Enterprise IT for the SMS channel, and ask whether the program can be an early adopter. | Enterprise IT (Technical Inventory › APIs!B3) |
| AR-03 | No ADR covers notification channels or SMS. | Gap | High | ADR index: ADR-001 (eligibility), ADR-002/003 (photo validation) | Draft **ADR-004** (status Proposed) with these options: wait for the enterprise SMS channel; bring the enterprise channel forward; interim direct supplier under a waiver. The Design Authority decides. | Design Authority (PID §5) |
| AR-04 | SMS is out of Release 1 scope. The same question is already open on BR-007.1. | Deviation from standard (scope) | High | PID v1.2 §3 Out of scope; PID §5; Traceability › Refined Requirements!F13 (Draft), !H13 | Decide CR-0142 and BR-007.1 together at the Program Board. No design work until then. | Program Board (PID §5) |
| AR-05 | Mobile numbers and names (Protected B) would go to a new outside supplier. The designs say nothing about where the supplier is hosted or how it is assessed. | Gap | High | Blueprint › Principles 4; PID §4; API Standards › Other guidance (Canadian regions, TLS 1.2+); CR-0142 "What we know" | Make Canadian hosting and TLS 1.2+ mandatory supplier requirements. Run a TRA and a PIA before any data is shared. | Not named |
| AR-06 | The data model has no consent or channel-preference attributes, and no Applicant attributes at all. CR-0142 says a mobile number field exists, but it isn't modelled. Applicant has two systems of record (Identity and Case management), so it's unclear where consent would live. | Data model mismatch | High | Data Model › Entities!C2 ("Identity + Case management"), !D2; Attributes sheet (no Applicant rows); REQ-021, REQ-031, REQ-032; Blueprint › Principles 2 | Add Applicant.mobileNumber, textConsent (given, date, method, wording version) and channelPreference, and name one system of record for consent. | Client Services (Data Model › Entities!D2) |
| AR-07 | Notification.channel allows only EMAIL. The 2-year text log without content (REQ-035) isn't modelled, and the system of record for Notification is the enterprise service, which may not keep 2 years. | Data model mismatch | Medium | Data Model › Attributes!E10; Entities!C9, !D9; REQ-035 | Add SMS to the channel code list. Define a send-log entity with no message body, plus its retention rule, and confirm which system keeps it. | Client Services (Data Model › Entities!D9) |
| AR-08 | STOP replies need a new **inbound** interface from the supplier. No catalogue, inventory entry, ICD or OpenAPI spec covers it, and the 24-hour stop isn't designed. | Gap | High | REQ-033; Interface Catalogue v1.0 and v1.1 (no inbound interface); Technical Inventory › Integrations; API Standards ("APIs … go through the HIP"; OpenAPI 3.0 before build) | Add the interface to the catalogue. Write an ICD (pattern, security, SLA) and an OpenAPI spec that meets API Standards v2.0. Monitor the 24-hour stop. | Not named (API Standards owner: Integration Architect) |
| AR-09 | The Notification API is listed as **REST** (synchronous), but HIP Patterns says notifications use **ARO P5** (asynchronous events). Adding a second channel and batch reminders makes this mismatch matter. | Inconsistency | Medium | Interface Catalogue v1.0 (Notification API, Pattern "REST"); Technical Inventory › Integrations!D3; HIP Patterns › Choosing ("Fire and forget… (notifications) → ARO P5") | Confirm the pattern for notifications. P5 suits reminder fan-out to email and text. Record the choice in ADR-004 and the ICD. | Not named (HIP Patterns: Integration Architecture) |
| AR-10 | No design covers reminders. CR-0142 says email reminders are sent today, but no FD or TD describes them. US-109 has no design trace, and the only designed reminder-like message is the draft-expiry warning in FD-011. | Gap / Inconsistency | Medium | CR-0142 "What we want"; Traceability › Backlog!G16 (empty); Functional Design (no reminder FD); FD-011 business rules; Data Model › Attributes!E4 (expiryDate in Case management) | Confirm whether email reminders exist today and where. Design the trigger (which system schedules it, and whether reminders stop once a renewal is submitted) as a new FD/TD, API-based with no file drops (Blueprint › Principles 3). | Not named |
| AR-11 | CR-0142 names a **"Notification Gateway"**. Every design document calls it the "Enterprise notification service" / "Notification API". It's probably the same system, but the documents don't say so. | Inconsistency | Low | CR-0142 "What we know"; Blueprint › Target architecture; Interface Catalogue v1.0 | Confirm with Client Services and use the design name in the CR. | Not named |
| AR-12 | FD-015 and TD-103 (Draft (AI)) already mention SMS for status messages, but TD-103 is email only. CR-0142 adds a second SMS use. Two separate SMS designs are likely. | Gap | Medium | Traceability › Functional Design!F7–G7, Technical Design!C5, !G5; BR-007.1 | Write one notification TD covering both reminders and status messages, after ADR-004. | Not named |
| AR-13 | 160 characters in French may not fit. *Assumption (SMS standard, not program documents):* French letters such as ê, ç and ô fall outside the standard text alphabet. One such character switches the message to Unicode, where the limit drops to 70 characters. | Gap | Medium | REQ-034; Blueprint › Principles 5; Data Model › Attributes!E11 (EN, FR) | Write and test FR/EN templates at the limit early. Agree with the business whether 70 characters or a two-part message is acceptable. | Not named |
| AR-14 | New consent and preference screens aren't designed. They must be bilingual and WCAG 2.1 AA from day one, and the consent wording must be versioned in both languages. | Gap | Medium | Blueprint › Principles 5; PID §4; BR-006.1, BR-006.2; REQ-032 | Add FDs for consent capture and preference management, with accessibility tests. | Not named |
| AR-15 | ID **US-106** is used for two stories (email and SMS on submission). Adding SMS stories on top makes this worse. | Inconsistency | Low | Traceability › Backlog!A12, !A13 | Renumber before adding CR-0142 stories. | Not named |
| AR-16 | *Baseline.* Approved TD v1.1 › Photo validation still follows the **superseded ADR-002** (in-browser checks). ADR-003 (server-side service) replaced it, and TD-103/105 already say server-side. | Superseded decision | Medium | TD v1.1 › Photo validation (line 21); ADR-002 Superseded by ADR-003; Traceability › Technical Design!C7 | Fix it in the same TD revision that adds the notification changes. | Solution Architect (TD owner) |
| AR-17 | *Baseline.* TD v1.1 › Data uses entity "Renewal Fee" and field "Permit.renewalCount", which the data model doesn't have. | Data model mismatch | Low | TD v1.1 › Data; Data Model › Entities, Attributes | Add them to the data model or remove them from the TD. | Solution Architect (TD owner) |
| AR-18 | *Baseline.* TD builds an "Address lookup service", but an Enterprise address lookup API exists in the reusable-asset register (principle 1). Interface Catalogue v1.1, which adds it, is unreviewed. | Deviation from standard | Low | TD v1.1 › Components; Reusable assets!A2; Blueprint › Principles 1; Interface Catalogue v1.1 ("Not yet reviewed") | Separate from CR-0142. Review it before CR-0142 interfaces are added to the catalogue, so they build on a reviewed version. | Not named |

## 4. Architecture risks

| # | Risk | Likelihood / Impact | Linked findings | Mitigation |
|---|---|---|---|---|
| AR-R1 | An interim direct text supplier becomes permanent, leaving two notification paths and rework when the enterprise SMS channel arrives in 2027 | H / M | AR-01, AR-02, AR-03 | ADR-004 with an exit plan; keep channel logic behind the Notification API |
| AR-R2 | Protected B data leaves Canada, or the supplier fails the TRA/PIA late | M / H | AR-05 | Residency and security as pass/fail supplier criteria; start the review only after Board approval |
| AR-R3 | Texts sent without recorded consent, or consent kept in two systems that disagree | M / H | AR-06, AR-14 | One system of record for consent; no backfill from existing mobile numbers; no sends until consent capture is live |
| AR-R4 | STOP isn't honoured within 24 hours because the inbound path fails without anyone noticing | M / H | AR-08, AR-09 | Dead-letter queue and alerting (ARO P5); daily reconciliation with the supplier's opt-out list |
| AR-R5 | Two SMS designs (reminders and BR-007 status messages) built separately | M / M | AR-04, AR-12 | One Board decision and one notification TD |
| AR-R6 | French templates go over the limit, doubling message cost or cutting content | M / L | AR-13 | Early template tests in both languages |
| AR-R7 | Reminders go to clients who have already renewed, or are missed, because the trigger isn't designed | M / M | AR-10 | FD/TD for the trigger with suppression rules and tests |
| AR-R8 | The January target pushes the team to skip the ADR and the privacy review | H / H | AR-01–AR-05 | Treat the Design Authority and Board decisions as gates; offer email deliverability fixes for January (from the impact assessment) |

## 5. Questions to settle before work starts

**Scope and governance**
1. Will the Program Board bring SMS into Release 1, or into an earlier Release 2? Will it decide CR-0142 and BR-007.1 together? *(PID §3, §5; Refined Requirements!H13)*
2. Is the January date fixed, or can it move to match the enterprise SMS channel?

**Platform and decision (for ADR-004)**
3. When will the enterprise notification service add SMS, and can the program be an early adopter? *(Enterprise IT, APIs!B3)*
4. If there is an interim route, will the Design Authority grant a waiver from principle 1, and what is the exit plan?
5. Is the "Notification Gateway" in CR-0142 the enterprise notification service? *(AR-11)*
6. Which HIP pattern applies to notifications, P4 or P5, given that the catalogue says REST? *(AR-09)*

**Interfaces**
7. How do STOP replies reach us: through the HIP API gateway, handled by the enterprise service, or by the supplier? Which system updates consent, and how is the 24-hour limit measured? Is a French keyword (for example "ARRÊT") also needed? *(Assumption: French keyword need not in the sources)*
8. Do email reminders exist today, and which system sends them? *(AR-10)*
9. Which system schedules reminders, and do they stop once a renewal is submitted or the permit is outside the renewal window?

**Data and privacy**
10. Which system is the system of record for consent and channel preference: Identity or Case management? *(Entities!C2; Principle 2)*
11. Where is the 2-year send log kept, and who owns its retention? *(REQ-035; Entities!C9)*
12. Which law and policy set the consent rules (what wording, how it is proven, which method counts)? Does the Privacy office need a PIA before design? *(Not covered by the program documents I can see.)*
13. Does the supplier have to host in Canada, and can it pass a TRA by the target date? *(Principle 4)*

**Content and accessibility**
14. Is a French text limited to 70 characters acceptable, or may a reminder be sent in two parts? *(AR-13)*
15. Who writes and approves the consent wording in both languages, and how are versions tracked?

## 6. Recommended next steps (for the Design Authority to decide)
1. Program Board decision on scope (Q1–Q2), before any design work.
2. Draft ADR-004 "SMS channel for applicant notifications" (Proposed), using the answers to Q3–Q6.
3. After ADR-004: update the Blueprint (Notifications row), revise TD-103/FD-015 into one notification design, add reminder, consent and preference FDs, update the data model, Interface Catalogue and Technical Inventory, and write the STOP ICD and OpenAPI spec.
4. Fix the baseline items AR-16 to AR-18 in the same revision.

The findings log and the remediation backlog (Azure DevOps import layout) are saved next to this file:
- `02-architecture-review - findings log.xlsx`
- `02-architecture-review - remediation backlog (ADO import).xlsx`

## Needs human review
- **Approved PID v1.2 puts SMS out of scope.** CR-0142 and BR-007 ask for it. The PID takes precedence until the Program Board decides.
- AR-13 (the 70-character Unicode limit) and the French STOP keyword in Q7 come from general SMS knowledge, not from program documents.
- AR-10: CR-0142 says email reminders exist today, but none of the designs show them. Which is right needs confirming.
- The Blueprint is v0.9 and *endorsed*, not approved. TD v1.1 is approved but has the baseline issues AR-16 and AR-17.
