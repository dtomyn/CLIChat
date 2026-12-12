# Online Permit Renewal — Refined Requirements (Release 1)

> **Status: Draft (AI) — for review by the Business Owner, Licensing.** Not yet approved. Downstream functional design should not start until these are approved.

| | |
|---|---|
| Sources | *BRD - Online Permit Renewal v1.3* (2026-10-28, owner: Business Owner, Licensing) · *PID - Online Permit Renewal v1.2* (approved 2026-09-01 by the Program Board) |
| Precedence applied | Approved PID (scope) > BRD > working notes. See conflicts in §4. |
| Prepared | 2026-12-11 |
| ID convention | `BR-###.#` under the original BRD ID. Original BR IDs and meaning kept. BR-008 kept as *Withdrawn*. |

## 1. Summary

| Parent BR | Priority (BRD) | Release 1 scope (PID §3) | Refined reqs | Notes |
|---|---|---|---|---|
| BR-001 Online renewal | Must | In scope | 5 | Sign-in/identity is only in the PID constraints (OQ-01) |
| BR-002 Eligibility before payment | Must | In scope | 5 | Boundary rules need confirming (OQ-04, OQ-05) |
| BR-003 Card payment + receipt | Must | In scope | 5 | Refund on refusal not covered (OQ-08) |
| BR-004 Photo upload | Must | In scope | 4 | Photo standard not in the sources (OQ-10) |
| BR-005 Agent review of exceptions | Must | In scope | 3 | "Timely manner" untestable (OQ-12) |
| BR-006 Accessibility and bilingual | Must | In scope (constraint) | 2 | |
| BR-007 Status notifications | Should | **Email in scope; SMS out of scope** | 3 (+1 deferred) | Conflict C-01 |
| BR-008 Paper permit by mail | Could | — | 0 | **Withdrawn** 2026-10-15 (decision SC-14) |
| NFRs (BRD §4, §5; PID §4) | — | Constraints | 7 | Linked to parent BRs below |

## 2. Refined requirements

Types: **F** = functional, **NFR** = non-functional, **D** = data, **BRule** = business rule.

### BR-001 — Applicants can renew an existing permit online without visiting an office

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-001.1 | BR-001 | An applicant shall be able to start, complete and submit a renewal of an existing permit entirely online, without an office visit. | F | Given an applicant with an existing permit that passes eligibility, when they complete all steps online, then the renewal is submitted with no step requiring attendance at an office. | BRD §3, BR-001; PID §3 In scope | Draft (AI) | OQ-02 |
| BR-001.2 | BR-001 | Online renewal shall be available for all permit types. | BRule | For each permit type in the permit type reference list, a test applicant can submit a renewal online. | PID §3 In scope ("all permit types") | Draft (AI) | OQ-03 (BRD silent on permit types) |
| BR-001.3 | BR-001 | The online service shall support renewal of existing permits only; applications for new permits shall not be accepted. | BRule | Given a person with no existing permit, when they try to renew, then the service does not let them submit and directs them to the existing new-application channel. | PID §3 Out of scope | Draft (AI) | — |
| BR-001.4 | BR-001 | An applicant shall sign in through the enterprise sign-in platform before accessing or renewing a permit. | F | Given an unauthenticated user, when they try to open a renewal, then they are sent to enterprise sign-in; after signing in they only see permits linked to their own identity. | PID §4 ("Reuse enterprise platforms (sign-in …)"); **BRD silent** | Draft (AI) | OQ-01 |
| BR-001.5 | BR-001 | Each submitted renewal shall be created as a case in the case management platform, carrying the permit, renewal application, eligibility decision and photo. | D | Given a submitted renewal, then a case exists in the case management platform containing these four data items, exchanged through the Case API. | BRD §5 (Case API row) | Draft (AI) | — |

### BR-002 — Eligibility checked before payment

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-002.1 | BR-002 | The system shall run the automated eligibility check before the applicant is asked to pay. | F | Given an applicant starting a renewal, then the payment step cannot be reached until the eligibility check has returned a result. | BRD BR-002; PID §3 In scope | Draft (AI) | — |
| BR-002.2 | BR-002 | A permit shall be eligible for online renewal only if it expired no more than 90 days before the date of the check. | BRule | Expired 90 days ago → eligible. Expired 91 days ago → not eligible. Not yet expired → per OQ-05. | BRD BR-002 | Draft (AI) | OQ-04, OQ-05 |
| BR-002.3 | BR-002 | A permit with an active enforcement hold shall not be eligible for online renewal. | BRule | Given a permit with an active enforcement hold, when the check runs, then the result is "not eligible" and payment is not offered. Given a hold that is no longer active, the hold does not block renewal. | BRD BR-002 | Draft (AI) | OQ-06 |
| BR-002.4 | BR-002 | When a permit is not eligible because of an enforcement hold, the applicant shall not be shown any details of the hold. | BRule | Given an ineligible result due to a hold, then the message shown to the applicant contains no hold type, reason, date or issuing party. | BRD §2 (Compliance: "hold details never disclosed") | Draft (AI) | OQ-07 (what the applicant *is* told) |
| BR-002.5 | BR-002 | The eligibility decision shall be recorded on the renewal case. | D | Given any completed eligibility check, then the decision (eligible / not eligible) is stored with the case and sent through the Case API. | BRD §5 (Case API: "eligibility decision"); PID §2 (accuracy objective) | Draft (AI) | OQ-06 (retain reasons and date checked?) |

### BR-003 — Online card payment and receipt

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-003.1 | BR-003 | An eligible applicant shall pay the renewal fee online by credit or debit card. | F | Given an eligible applicant, when they pay with a valid credit or debit card, then the payment is accepted and the renewal can be submitted. | BRD BR-003 | Draft (AI) | OQ-09 (which card brands) |
| BR-003.2 | BR-003 | Card payment shall be processed through the enterprise payment gateway. | NFR (constraint) | Payment is taken only through the enterprise payment gateway; the service does not capture or store full card details itself. | PID §3 In scope; PID §4 (reuse enterprise platforms) | Draft (AI) | — |
| BR-003.3 | BR-003 | The fee charged shall be the fee in the current fee schedule for the permit type; Release 1 shall not change the fee schedule. | BRule | For each permit type, the amount charged equals the current fee schedule amount. | PID §3 Out of scope ("Changes to the fee schedule") | Draft (AI) | OQ-03 |
| BR-003.4 | BR-003 | After a successful payment, the applicant shall receive a receipt. | F | Given a successful payment, then a receipt with the receipt reference is shown to the applicant (and per OQ-09, sent by email). | BRD BR-003 | Draft (AI) | OQ-09 (receipt channel and content) |
| BR-003.5 | BR-003 | The payment result and receipt reference shall be recorded on the renewal case so that Finance can reconcile card payments. | D | Given any payment outcome, then the case receives the payment result and receipt reference through the payment webhook; every successful payment can be matched to one case. | BRD §5 (Payment webhook); BRD §2 (Finance) | Draft (AI) | OQ-08 |

### BR-004 — Photo upload

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-004.1 | BR-004 | The applicant shall upload a photo as part of the renewal. | F | A renewal cannot be submitted without an uploaded photo. | BRD BR-004; PID §3 In scope | Draft (AI) | — |
| BR-004.2 | BR-004 | The uploaded photo shall be validated against the photo standard. | BRule | Given a photo that does not meet the photo standard, then the applicant is told why and can upload another; a compliant photo is accepted. | BRD BR-004; PID §3 ("Photo upload and validation") | Draft (AI) | OQ-10, OQ-11 |
| BR-004.3 | BR-004 | The photo shall have been taken within the 6 months before submission. | BRule | Photo taken 6 months ago or less → accepted; older → rejected. | BRD BR-004 (changed from 12 to 6 months in v1.3, 2026-10-28) | Draft (AI) | OQ-11 (how the date is established) |
| BR-004.4 | BR-004 | A renewal whose photo fails automated validation shall be routed to agent review rather than refused automatically. | BRule | **Assumption** — see OQ-12. | Inferred from BRD BR-005 ("renewals that fail automated checks") | Draft (AI) — Assumption | OQ-12 |

### BR-005 — Agent review of renewals that fail automated checks

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-005.1 | BR-005 | A renewal that fails any automated check shall be placed in an agent review queue in the case management platform. | F | Given a renewal that fails an automated check, then a case appears in the agent queue in the case management platform with the failed check identified. | BRD BR-005; BRD §2 (Agents: "clear queue for exceptions"); PID §3 | Draft (AI) | OQ-12 |
| BR-005.2 | BR-005 | An agent shall be able to approve or refuse a queued renewal, and the decision shall be recorded on the case. | F | Given a queued case, when an agent approves or refuses it, then the case status changes and the decision, agent and date are recorded. | BRD BR-005, BR-007 (approved/refused outcomes) | Draft (AI) | OQ-13 |
| BR-005.3 | BR-005 | Queued renewals shall be reviewed within a defined service standard. | NFR | **Cannot be tested until the target is set** ("in a timely manner"). Proposed form: X% of queued cases decided within N business days. | BRD BR-005; PID §2 (straightforward renewals < 2 business days) | Draft (AI) — Needs input | OQ-14 |

### BR-006 — Accessibility and bilingual service

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-006.1 | BR-006 | The online service shall conform to WCAG 2.1 level AA. | NFR | An accessibility audit of every applicant-facing page finds no WCAG 2.1 A or AA failures. | BRD BR-006, §4.1; PID §4 | Draft (AI) | OQ-15 (agent screens in scope?) |
| BR-006.2 | BR-006 | All applicant-facing content, messages, receipts and notifications shall be fully available in English and French, and the applicant can choose either. | NFR | Every page, error message, receipt and notification exists in both languages; switching language keeps the applicant's progress; the chosen language is used for notifications. | BRD BR-006; PID §4; BRD §5 (Notification API: "language") | Draft (AI) | — |

### BR-007 — Status notifications

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-007.1 | BR-007 | The applicant shall receive an email notification when their renewal is submitted. | F | Given a submitted renewal, then an email is sent to the applicant's email address through the enterprise notification service. | BRD BR-007; PID §3 (email in scope) | Draft (AI) | OQ-16 |
| BR-007.2 | BR-007 | The applicant shall receive an email notification when their renewal is approved. | F | Given an approved renewal, then an approval email is sent. | BRD BR-007 | Draft (AI) | OQ-16 |
| BR-007.3 | BR-007 | The applicant shall receive an email notification when their renewal is refused. | F | Given a refused renewal, then a refusal email is sent; if refused due to an enforcement hold, it contains no hold details (BR-002.4). | BRD BR-007; BRD §2 | Draft (AI) | OQ-07, OQ-16 |
| BR-007.4 | BR-007 | The applicant shall receive the same status notifications by SMS. | F | — | BRD BR-007 | **Deferred to Release 2** | Conflict C-01 |

### BR-008 — Paper permit by mail

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| — | BR-008 | No refined requirements. | — | — | BRD BR-008; BRD §6 (withdrawn 2026-10-15, decision SC-14) | **Withdrawn** | — |

### Non-functional and data requirements (BRD §4–§5, PID §4)

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-001.6 | BR-001 | Applicant-facing pages shall load in under 3 seconds for 95% of requests. | NFR | Under a load of the peak volume (BR-001.8), the 95th-percentile page load time is < 3 s. | BRD §4 | Draft (AI) | OQ-17 |
| BR-001.7 | BR-001 | The online service shall be available 99.5% of the time outside maintenance windows. | NFR | Measured monthly, availability excluding agreed maintenance windows ≥ 99.5%. | BRD §4 | Draft (AI) | OQ-18 |
| BR-001.8 | BR-001 | The service and its interfaces shall handle about 180,000 renewals a year, with a peak of 1,500 renewals a day in March and April. | NFR | Load test at 1,500 renewals/day (peak-hour profile per OQ-17) meets BR-001.6. | BRD §1, §5 | Draft (AI) | OQ-17 |
| BR-001.9 | BR-001 | Applicant data (including photos and payment results) shall be handled as Protected B. | D / NFR | Data classification on all stores and interfaces is Protected B; security controls for Protected B are in place. | BRD §5; PID §4 | Draft (AI) | — |
| BR-001.10 | BR-001 | Applicant data shall be stored and processed only in Canadian data centres. | NFR (constraint) | Every component and enterprise platform that stores or processes applicant data is hosted in Canada. | PID §4 | Draft (AI) | — |
| BR-001.11 | BR-001 | The service shall reuse the enterprise sign-in, payment, notification and case management platforms; no new point solutions. | NFR (constraint) | Design shows no new product for these four capabilities. | PID §4 | Draft (AI) | — |
| BR-001.12 | BR-001 | Each interface (Case API, Payment webhook, Notification API) shall have an approved ICD before build, and new APIs shall follow the program API standards. | NFR (constraint) | An approved ICD exists for each interface before build starts. | BRD §5 | Draft (AI) | — |

> Note: the BRD gives no BR ID for its NFRs, so they are placed under BR-001 (the overall service) to keep IDs stable. The Business Owner may prefer a new parent BR (e.g. BR-009) — see OQ-19.

## 3. Business objectives (for context — not requirements)

The PID objectives are outcome measures, not system requirements; they are kept here for traceability only *(PID §2)*: 70% of renewals online within 12 months; straightforward renewals processed in under 2 business days on average; no reduction in eligibility-decision accuracy.

## 4. Conflicts between sources

| ID | Conflict | Sources | Resolution applied | Owner |
|---|---|---|---|---|
| C-01 | BR-007 requires email **and SMS**; PID puts SMS out of scope for Release 1 (planned for Release 2). | BRD BR-007 vs PID §3 Out of scope | PID (approved scope) wins: email only in Release 1; BR-007.4 deferred. BRD should be updated to show the release split. | Business Owner / Program Board |
| C-02 | BRD v1.3 changes (BR-008 withdrawn, BR-004 photo age 12→6 months) are logged but v1.3 is not recorded as approved; v1.2 is the approved baseline. | BRD §6 | v1.3 used as the latest intent; needs approval confirmation. | Business Owner |
| C-03 | BR-004 photo age change (12→6 months) is attributed to an "updated photo standard", but the standard itself is not among the sources. | BRD §6 | Used 6 months as stated. | Business Owner |

## 5. Open questions for the requirement owner

| # | Question | Affects |
|---|---|---|
| OQ-01 | The BRD does not mention sign-in or identity verification; the PID only says to reuse enterprise sign-in and to "keep identity controls". What identity assurance level is needed, and how is a signed-in person linked to their permit? | BR-001.4 |
| OQ-02 | Can someone renew on behalf of a permit holder (representative, employer)? No actor other than the applicant is named. | BR-001.1 |
| OQ-03 | Which permit types exist, and do any have different rules, fees or photo needs? The BRD is silent; the PID says "all permit types". | BR-001.2, BR-003.3 |
| OQ-04 | Is the 90-day limit counted in calendar days, inclusive of day 90? What happens to applicants beyond 90 days — refused, or referred to an office? | BR-002.2 |
| OQ-05 | How early before expiry can a permit be renewed online? Sources are silent. | BR-002.2 |
| OQ-06 | Which source system holds enforcement holds, and must eligibility be rechecked at submission (a hold could be added between check and payment)? | BR-002.3, BR-002.5 |
| OQ-07 | What exactly is the applicant told when a hold blocks renewal (wording approved by Compliance)? | BR-002.4, BR-007.3 |
| OQ-08 | If a paid renewal is later refused by an agent, is the fee refunded? Sources are silent. | BR-003, BR-005.2 |
| OQ-09 | Accepted card brands? Is the receipt shown on screen, emailed, or both, and what must it contain? | BR-003.1, BR-003.4 |
| OQ-10 | Where is the photo standard (version, owner)? Which criteria are checked automatically vs. by an agent? | BR-004.2 |
| OQ-11 | How is "taken within the last 6 months" established (applicant declaration, file metadata, other)? | BR-004.3 |
| OQ-12 | Which checks are "automated checks" for BR-005 — eligibility, photo, payment? Does an eligibility failure go to an agent, or is the applicant simply stopped before payment (BR-002)? | BR-004.4, BR-005.1 |
| OQ-13 | Can an agent request more information or a new photo from the applicant, or only approve/refuse? | BR-005.2 |
| OQ-14 | Define "in a timely manner" (e.g. 90% of queued cases decided within N business days). | BR-005.3 |
| OQ-15 | Does WCAG 2.1 AA and bilingual service also apply to agent-facing screens in the case management platform? | BR-006 |
| OQ-16 | Which email address is used (from the permit record or entered by the applicant)? Should a notification be sent when a case goes to agent review? | BR-007.1–.3 |
| OQ-17 | Peak-hour profile for the 1,500/day peak, and does the 3-second target apply to photo upload and payment redirects? | BR-001.6, BR-001.8 |
| OQ-18 | What are the agreed maintenance windows? | BR-001.7 |
| OQ-19 | Should the NFRs get their own parent BR ID rather than sitting under BR-001? | §2 NFRs |
| OQ-20 | Retention period for renewal data and photos? Sources are silent. | BR-001.9 |
| OQ-21 | The BRD stakeholder table says "fast, simple renewal" — is there a measurable target (e.g. time to complete, completion rate)? Not turned into a requirement. | BR-001 |

## 6. Security review assessment

Release 1 changes how the agency handles:

- **Personal information** — applicant data classified Protected B, Canadian residency (BR-001.9, BR-001.10).
- **Identity documents** — permit photos used for identification (BR-004).
- **Sign-in** — new use of enterprise sign-in for applicants (BR-001.4).
- **Payments** — online card payments through the enterprise gateway, payment webhook (BR-003).

All four triggers apply, so **a security review is needed** for this release.

## 7. Needs human review

1. Approve or amend all requirements (Business Owner, Licensing — PID §5).
2. Confirm the SMS split (C-01) and that BRD v1.3 is approved (C-02).
3. Assumption BR-004.4 (photo failures go to agent review) — confirm or withdraw.
4. Provide targets for BR-005.3 ("timely") and answers to OQ-01, OQ-04–OQ-08 before functional design starts.
5. Confirm placement of NFRs under BR-001 (OQ-19).
