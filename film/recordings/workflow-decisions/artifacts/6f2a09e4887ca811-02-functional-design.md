# Online Permit Renewal — Functional Design (Release 1)

> **Status: Draft (AI) — for review by the Functional Lead** *(Ways of Working v2.1, "Artifacts and where they live")*. Not yet approved. Technical design and story writing should start only from approved FD elements.

| | |
|---|---|
| Input | *Lifecycle/Release 1/01-requirements.md* — Refined Requirements, Release 1 (approval stamp: Dana, 2026-12-12) |
| Design sources | *Solution Blueprint – Permit Renewal* v0.9 (2026-09-18, endorsed by the Design Authority) · *Data Model – Permit Renewal.xlsx* · ADR-001 (Accepted) · ADR-003 (Accepted; supersedes ADR-002) · *Interface Catalogue* v1.1 (draft) · *Ways of Working – Delivery* v2.1 |
| Read for context only | *Technical Design – Permit Renewal* v1.1 (see conflicts X-04 to X-06) · *CR-014 Confirmation page wording* (raised 2026-12-02, not approved — see X-07) |
| Prepared | 2026-12-11 |
| ID convention | `FD-###`, numbered from FD-001. Each element lists the `BR-###.#` IDs it realises in **Traces to**. |

> **Note on the input.** The requirements file has an approval stamp, but its body still says "Draft (AI)", and its own §7 asks for answers to OQ-01 and OQ-04 to OQ-08 before functional design starts. Those questions are still open. The elements they affect are marked **Needs input**, and the questions are carried forward as design questions (§5). I have not filled them with guesses.

---

## 1. Design overview

### 1.1 The applicant journey

```
Sign in ─► My permits ─► Eligibility check ─┬─► Not eligible (stop, no payment)
 FD-002     FD-003        FD-005/FD-006      │     FD-007
                                             └─► Photo upload ─► Review ─► Card payment ─► Confirmation & receipt
                                                  FD-008/009     FD-010    FD-012           FD-013
                                                                 FD-011                     │
                                                                                            ▼
                                     Case created / submitted (FD-014) ─► Straightforward: decision (DQ-08)
                                                                       └─► Failed a check: agent queue (FD-015 ► FD-016/017)
                                     Emails: submitted / approved / refused (FD-018 to FD-021)
```

### 1.2 Platforms the behaviour relies on
The design follows Blueprint principle 1 ("Reuse enterprise platforms; no new point solutions") and principle 2 ("The case management platform is the single system of record for renewal data") *(Solution Blueprint, "Principles")*. The behaviour below refers to platforms by role only. How they are built is left to technical design.

| Role in this design | Platform *(Solution Blueprint, "Target architecture")* |
|---|---|
| Where the applicant renews | Existing applicant portal |
| Sign-in | Enterprise sign-in |
| Record of permits, renewals, eligibility decisions, agent work | Case management platform |
| Eligibility rules | Case management rules engine (ADR-001) |
| Card payment | Enterprise payment gateway (hosted payment page) |
| Email | Enterprise notification service (email only in Release 1) |
| Photos and receipts | Enterprise document store |
| Photo checks | Photo validation service, called from the server side (ADR-003) |

### 1.3 Summary of design elements

| FD ID | Title | Type | Description | Business rules | Traces To | Status |
|---|---|---|---|---|---|---|
| FD-001 | Online renewal journey | Process | End-to-end steps from sign-in to confirmation, in a fixed order with eligibility before payment | Steps can't be skipped; payment can't be reached before an eligibility result and a valid photo | BR-001.1, BR-002.1, BR-004.1, BR-003.1, BR-001.11 | Draft (AI) |
| FD-002 | Sign-in and access to own permits | Process / Rule | Applicant must sign in; sees only permits linked to their identity | Unauthenticated → sign-in; return to the same point | BR-001.4 | Draft (AI) — Needs input (DQ-01) |
| FD-003 | My permits | Screen | Lists the applicant's permits and lets them start or resume a renewal | Renewals only; no permit → new-application channel | BR-001.2, BR-001.3, BR-001.4 | Draft (AI) |
| FD-004 | Renewal application lifecycle and drafts | Business rule | Statuses, draft save and resume, draft expiry | Status values from the data model; draft expires after 30 days | BR-001.1, BR-001.5 | Draft (AI) — Needs input (DQ-15, DQ-18) |
| FD-005 | Eligibility check | Process | Runs the eligibility rules and records the decision before payment | Result required before payment; decision stored on the case | BR-002.1, BR-002.5, BR-001.5 | Draft (AI) — Needs input (DQ-04) |
| FD-006 | Eligibility rules | Business rule | Expiry window and enforcement hold rules, with reason codes | ≤ 90 days after expiry; active hold blocks | BR-002.2, BR-002.3 | Draft (AI) — Needs input (DQ-02, DQ-03) |
| FD-007 | Not eligible | Screen | Tells the applicant they can't renew online, without hold details | No hold type, reason, date or issuer shown | BR-002.2, BR-002.3, BR-002.4, BR-006.2 | Draft (AI) — Needs input (DQ-05) |
| FD-008 | Photo upload | Screen | Applicant uploads a photo and gives its capture date | File size ≤ 5 MB; taken within 6 months; photo standard | BR-004.1, BR-004.2, BR-004.3, BR-006.1 | Draft (AI) — Needs input (DQ-06) |
| FD-009 | Photo validation outcomes | Business rule / Validation | What happens when the photo passes or fails | Fail → reason shown, can upload again; routing of failures pending | BR-004.2, BR-004.3, BR-004.4 | Draft (AI) — Needs input (DQ-06, DQ-07) |
| FD-010 | Review your renewal | Screen | Summary of everything submitted, plus the fee, before payment | Changes allowed until payment starts | BR-001.1, BR-003.3, BR-004.1 | Draft (AI) |
| FD-011 | Renewal fee | Business rule | Fee comes from the current fee schedule for the permit type | No fee changes in Release 1 | BR-003.3, BR-001.2 | Draft (AI) — Needs input (DQ-16) |
| FD-012 | Card payment | Process | Hand-off to the hosted payment page and handling of every outcome | Pay once per renewal; outcome recorded on the case | BR-003.1, BR-003.2, BR-003.5, BR-002.1 | Draft (AI) — Needs input (DQ-10) |
| FD-013 | Confirmation and receipt | Screen | Confirms submission and shows the receipt | Receipt reference always shown | BR-003.4, BR-001.1, BR-006.2 | Draft (AI) — Needs input (DQ-10) |
| FD-014 | Submission and case creation | Process | Creates or completes the case with the four required data items | Case holds permit, application, eligibility decision, photo | BR-001.5, BR-001.1, BR-004.1 | Draft (AI) — Needs input (DQ-08) |
| FD-015 | Exception routing to agent queue | Process | Puts renewals that failed an automated check in the agent queue | Failed check named on the work item | BR-005.1, BR-004.4 | Draft (AI) — Needs input (DQ-07) |
| FD-016 | Agent review work item | Screen (agent) | What the agent sees and does for a queued renewal | Approve or refuse; decision, agent, date recorded | BR-005.2, BR-005.1 | Draft (AI) — Needs input (DQ-11, DQ-14) |
| FD-017 | Agent decision rules and service standard | Business rule | Rules for agent decisions and queue age | Service standard target not yet set | BR-005.2, BR-005.3 | Draft (AI) — Needs input (DQ-09, DQ-11, DQ-12) |
| FD-018 | Email: renewal submitted | Notification | Email sent when a renewal is submitted | Common rules FD-021 | BR-007.1 | Draft (AI) |
| FD-019 | Email: renewal approved | Notification | Email sent when a renewal is approved | Common rules FD-021 | BR-007.2 | Draft (AI) |
| FD-020 | Email: renewal refused | Notification | Email sent when a renewal is refused | No hold details | BR-007.3, BR-002.4 | Draft (AI) — Needs input (DQ-05) |
| FD-021 | Notification rules | Business rule | Channel, language, address, recording, content limits for all emails | Email only; applicant's language | BR-007.1, BR-007.2, BR-007.3, BR-006.2, BR-002.4 | Draft (AI) — Needs input (DQ-13) |
| FD-022 | Language choice | Business rule | English/French choice, switching without losing progress | Language kept for all output | BR-006.2 | Draft (AI) |
| FD-023 | Accessible behaviour | Business rule | Accessibility behaviour shared by every applicant screen | WCAG 2.1 AA | BR-006.1 | Draft (AI) — Needs input (DQ-14) |
| FD-024 | Payment record for reconciliation | Data | Payment data kept on the case so Finance can reconcile | One successful payment ↔ one case | BR-003.5, BR-003.2 | Draft (AI) — Needs input (DQ-19) |
| FD-025 | Renewal case data | Data | Data captured per renewal, its source and classification | Protected B | BR-001.5, BR-002.5, BR-001.9 | Draft (AI) |
| FD-026 | Roles and permissions | Roles | Who can see and do what | Least access; hold details never shown to applicants | BR-001.4, BR-002.4, BR-005.2, BR-003.5, BR-001.9 | Draft (AI) — Needs input (DQ-14) |

---

## 2. Design elements in detail

### FD-001 — Online renewal journey
**Type:** Process · **Traces to:** BR-001.1, BR-002.1, BR-004.1, BR-003.1, BR-001.11 · **Status:** Draft (AI)

**Behaviour.** The applicant does the whole renewal online, in the existing applicant portal, in this order:

| Step | What happens | Element |
|---|---|---|
| 1 | Sign in | FD-002 |
| 2 | Choose the permit to renew (or resume a draft) | FD-003, FD-004 |
| 3 | Eligibility is checked automatically. If not eligible, the journey stops here | FD-005, FD-006, FD-007 |
| 4 | Upload a photo | FD-008, FD-009 |
| 5 | Review the details and the fee | FD-010, FD-011 |
| 6 | Pay by card on the hosted payment page | FD-012 |
| 7 | See the confirmation and receipt; get the "submitted" email | FD-013, FD-014, FD-018 |

**Business rules**
1. No step asks the applicant to attend an office (BR-001.1).
2. Step 6 can't be reached until step 3 has returned "eligible" (BR-002.1) and step 4 has an accepted photo (BR-004.1).
3. A progress indicator shows the current step and the steps remaining.
4. The applicant can go back to earlier steps until payment starts (step 6). After that, the details are locked (FD-010).

**Errors and edge cases**
- *A platform is unavailable* (case management, rules engine, document store or payment gateway). The applicant sees a bilingual "service temporarily unavailable" message, the draft is kept (FD-004), and they can try again later. The service never shows them a partial result.
- *The applicant leaves part-way.* The draft is kept until it expires (FD-004).

---

### FD-002 — Sign-in and access to own permits
**Type:** Process / Business rule · **Traces to:** BR-001.4 · **Status:** Draft (AI) — Needs input (DQ-01)

**Behaviour**
1. Any renewal page opened without a signed-in session sends the applicant to enterprise sign-in *(Solution Blueprint: "Applicants must be signed in to renew")*.
2. After sign-in, the applicant comes back to the page they asked for, in the language they had chosen (FD-022).
3. The applicant sees and acts only on permits linked to their own identity.

**Business rules**
- A permit number typed into an address or link that is not linked to the signed-in applicant is treated as "not found". The applicant gets the same message as for a permit that does not exist, so the service doesn't confirm whether someone else's permit exists.
- If the sign-in session ends part-way, the draft is kept (FD-004). After signing in again, the applicant returns to the last completed step.

**Open.** Not decided by the sources: the identity assurance level, and how a signed-in identity is linked to a permit holder (DQ-01 / OQ-01). Renewing on behalf of someone else is not designed (DQ-17 / OQ-02).

---

### FD-003 — My permits
**Type:** Screen · **Traces to:** BR-001.2, BR-001.3, BR-001.4 · **Status:** Draft (AI)

**Fields shown (read-only), one row per permit linked to the applicant**

| Field | Source *(Data Model.xlsx › Attributes)* |
|---|---|
| Permit number | Permit.permitNumber, format `PR-########` (row 2) |
| Permit type | Permit.permitType: STANDARD, COMMERCIAL, TEMPORARY (row 3), shown with its EN/FR label |
| Expiry date | Permit.expiryDate (row 4) |
| Renewal status | Renewal Application.status (row 5), if a renewal exists |
| Action | "Renew", "Continue renewal" (draft) or none (renewal already submitted) |

**Business rules**
1. Every permit type in the reference list can be renewed online (BR-001.2). No permit type is hidden or handled differently in Release 1.
2. Only existing permits can be renewed. If the applicant has no permits linked to them, the screen says so and links to the existing new-application channel. It does not start a renewal (BR-001.3).
3. The "Renew" action is offered on every listed permit. Eligibility is decided by FD-005/FD-006, not by hiding the button. *Assumption:* hiding it would show eligibility before the check runs and the decision is recorded.
4. If a permit already has a renewal in DRAFT, the action is "Continue renewal". If it is SUBMITTED or IN_REVIEW, there is no renewal action, and the status is shown (see DQ-15).

**Edge cases.** No permits: as in rule 2. Many permits: the list is ordered by expiry date, soonest first.

---

### FD-004 — Renewal application lifecycle and drafts
**Type:** Business rule · **Traces to:** BR-001.1, BR-001.5 · **Status:** Draft (AI) — Needs input (DQ-15, DQ-18)

**Statuses** *(Data Model.xlsx › Attributes!E5: DRAFT, SUBMITTED, IN_REVIEW, APPROVED, REFUSED)*

| Status | Enters when | Leaves when |
|---|---|---|
| DRAFT | The applicant chooses "Renew" | Payment is confirmed → SUBMITTED |
| SUBMITTED | Payment is confirmed and the case is complete (FD-014) | It is routed to agent review → IN_REVIEW, or decided (DQ-08) |
| IN_REVIEW | A renewal that failed an automated check is queued (FD-015) | An agent decides → APPROVED / REFUSED |
| APPROVED | Approval (agent, or as decided in DQ-08) | Final |
| REFUSED | Refusal by an agent | Final |

**Business rules**
1. A draft is saved after each completed step, and the applicant can resume it from My permits (FD-003).
2. A draft expires 30 days after it was created *(Data Model.xlsx › Attributes!E6, "Created + 30 days")*. My permits shows the expiry date of any open draft.
3. *Assumption (A-05):* only one renewal can be in progress for a permit at a time (DQ-15).
4. An expired draft can't be resumed. The applicant starts a new renewal, and eligibility is checked again.

**Edge cases**
- *The draft expires while the applicant is on the hosted payment page.* If payment succeeds, the renewal is still submitted. A confirmed payment always wins over draft expiry, so the applicant is never charged for a renewal that is then discarded (DQ-18).
- *There are no statuses for "expired draft" or "payment failed"* in the data model. A failed payment leaves the renewal in DRAFT. How expired drafts are recorded is open (DQ-18).

---

### FD-005 — Eligibility check
**Type:** Process · **Traces to:** BR-002.1, BR-002.5, BR-001.5 · **Status:** Draft (AI) — Needs input (DQ-04)

**Behaviour**
1. When the applicant chooses "Renew" on a permit, the service runs the eligibility check straight away. The check uses the case management rules engine *(ADR-001, Accepted 2026-09-12)*.
2. The result is one decision, Eligible or Not eligible, with a reason code (FD-006).
3. Every completed check (eligible or not) is recorded on the renewal case as an Eligibility Decision *(Data Model.xlsx › Entities!B5; BR-002.5)*.
4. Eligible → the photo step (FD-008). Not eligible → the Not eligible screen (FD-007), and the journey stops. No payment is offered.

**Business rules**
- Payment can't be reached without a recorded "Eligible" decision for this renewal (BR-002.1).
- *Rechecking:* whether eligibility is checked again just before the payment hand-off (a hold could be added in between) is **not decided** (DQ-04 / OQ-06). The design leaves a second check point before FD-012 that can be switched on once this is decided.

**Errors**
- *The rules engine can't be reached or returns no result.* No decision is recorded, and the applicant sees "We can't check your permit right now. Please try again later." They are not shown "not eligible", and they can't continue to the next step.

---

### FD-006 — Eligibility rules
**Type:** Business rule · **Traces to:** BR-002.2, BR-002.3 · **Status:** Draft (AI) — Needs input (DQ-02, DQ-03)

**Rules, applied in this order** (the first one that fails decides the reason)

| # | Rule | Result if failed | Reason code *(Data Model.xlsx › Attributes!E7)* | Source |
|---|---|---|---|---|
| E1 | There is an active enforcement hold on the permit → not eligible. A hold that is no longer active does not block renewal | Not eligible | HOLD_ACTIVE | BR-002.3 |
| E2 | The permit expired more than 90 days before the date of the check → not eligible | Not eligible | EXPIRED_90 | BR-002.2 |
| E3 | The permit is too far before its expiry date to renew (the earliest renewal date) | Not eligible | *No code exists* (X-02) | DQ-02 |
| — | All rules pass | Eligible | OK | — |

*E1 is checked first so that a held permit always gets the hold outcome, whatever its dates. This is a design choice for the Business Owner to confirm, together with DQ-05.*

**Boundary examples for E2** (from BR-002.2, counting calendar days, pending DQ-03)

| Permit expired | Result |
|---|---|
| 90 days before the check | Eligible |
| 91 days before the check | Not eligible (EXPIRED_90) |
| Not yet expired | Depends on E3 (DQ-02) |

**Parameters.** "Days after expiry" (90) and "days before expiry" (open) are kept as rule settings, not fixed in screens. The rules engine owns them (ADR-001, "Rule changes follow the case management release cycle").

**Open**
- *Earliest renewal date.* The refined requirements leave this open (OQ-05). The data model suggests "90 days before to 90 days after expiry" *(Data Model.xlsx › Attributes!E4)*. I have not adopted it (conflict X-01).
- *Day counting and what happens beyond 90 days* (DQ-03 / OQ-04).

---

### FD-007 — Not eligible
**Type:** Screen · **Traces to:** BR-002.2, BR-002.3, BR-002.4, BR-006.2 · **Status:** Draft (AI) — Needs input (DQ-05)

**Behaviour.** This screen tells the applicant their permit can't be renewed online and what they can do next. It offers no payment and no further steps.

**Content rules**
1. **For HOLD_ACTIVE:** the message contains **no** hold type, reason, date or issuing party (BR-002.4; *Data Model.xlsx › Entities!B6, "details are never shown to applicants"*). The wording must be approved by Compliance (DQ-05 / OQ-07). Placeholder: "We can't renew this permit online. Please contact us." *(placeholder, not approved wording)*.
2. **For EXPIRED_90:** *Assumption (A-03):* the message may say the permit is outside the online renewal period, because the expiry date is the applicant's own information. What applicants beyond 90 days are told to do (office, new application) is open (DQ-03 / OQ-04).
3. **Disclosure risk:** if the hold message differs from the expiry message, an applicant whose permit is within its dates can work out that a hold exists. Compliance must decide whether all "not eligible" outcomes share one message (DQ-05).
4. All text is available in English and French (BR-006.2), and the screen follows FD-023.

**Data.** Nothing is captured on this screen. The decision has already been recorded by FD-005.

---

### FD-008 — Photo upload
**Type:** Screen · **Traces to:** BR-004.1, BR-004.2, BR-004.3, BR-006.1 · **Status:** Draft (AI) — Needs input (DQ-06)

**Fields**

| Field | Required | Validation | Source |
|---|---|---|---|
| Photo file | Yes | Size ≤ 5,242,880 bytes (5 MB) | *Data Model.xlsx › Attributes!E9* |
| | | Accepted file types: per the photo standard | DQ-06 / OQ-10 |
| | | Meets the photo standard criteria that are checked automatically | BR-004.2; DQ-06 |
| Date the photo was taken | Yes | Not in the future. On or after the date 6 months before submission | BR-004.3; *Attributes!E8*. How this date is established is open (DQ-06 / OQ-11) |

**Behaviour**
1. The applicant chooses a file. A quick check in the browser (size, type) gives early feedback, for usability only *(ADR-003, Consequences)*.
2. On upload, the photo validation service checks the photo against the photo standard *(ADR-003, Accepted 2026-10-14; supersedes ADR-002)*. The applicant sees a progress indicator.
3. The applicant sees a preview of the accepted photo and can replace it until payment starts.
4. The photo is required: the applicant can't continue to Review without an accepted photo (BR-004.1), subject to DQ-07.

**Errors (each shown next to the field and in the error summary, in EN/FR)**

| Situation | Message intent |
|---|---|
| File too large | States the 5 MB limit |
| File type not accepted | Lists the accepted types |
| Photo older than 6 months | Says photos must have been taken within the last 6 months |
| Photo fails a standard criterion | Names the criterion that failed, so the applicant can fix it (BR-004.2) |
| Validation service unavailable | "We can't check your photo right now"; the draft is kept and the applicant can try again |

**Accessibility.** The file control and the date field have visible labels, and error messages are linked to their fields (FD-023).

---

### FD-009 — Photo validation outcomes
**Type:** Business rule / Validation · **Traces to:** BR-004.2, BR-004.3, BR-004.4 · **Status:** Draft (AI) — Needs input (DQ-06, DQ-07)

**Rules**
1. **Pass:** the photo is accepted and stored in the enterprise document store. The validation result and the capture date are recorded with the photo *(Data Model.xlsx › Entities!B8; ADR-003: "stored … only after they pass")*.
2. **Fail:** the applicant is told why and can upload another photo (BR-004.2). There is no limit on retries in Release 1. *Assumption:* the sources don't mention a limit.
3. **The 6-month age rule** (BR-004.3) is measured against the submission date. A photo that was valid when uploaded but is older than 6 months when payment is confirmed is rejected again before submission (edge case for long-running drafts).
4. **Routing failed photos to agent review (BR-004.4).** The requirement is itself an *assumption* awaiting confirmation (OQ-12). It also conflicts with ADR-003, which stores photos only after they pass (X-03). **Not designed until DQ-07 is decided.** The options for the decision:
   - (a) Every failure must be fixed by the applicant. BR-004.4 is withdrawn.
   - (b) Applicants can continue with a photo that failed only the criteria that can't be judged reliably by machine. The renewal goes to agent review, and ADR-003 is amended to store such photos.

---

### FD-010 — Review your renewal
**Type:** Screen · **Traces to:** BR-001.1, BR-003.3, BR-004.1 · **Status:** Draft (AI)

**Content (read-only summary)**
- Permit number, permit type and current expiry date (FD-003 fields)
- Photo preview and the date the photo was taken
- The applicant's email address for notifications (source open, DQ-13)
- Chosen language for notifications (FD-022)
- Renewal fee for this permit type (FD-011)

**Actions:** "Change" next to the photo (back to FD-008); "Continue to payment" (FD-012).

**Business rules**
1. "Continue to payment" is available only with an Eligible decision (FD-005) and an accepted photo (FD-009).
2. Once the applicant starts payment, the details are locked. If they come back without paying (cancelled or declined), the details unlock again.
3. No mailing address is collected. Mailing a paper permit (BR-008) is withdrawn (see X-05).

---

### FD-011 — Renewal fee
**Type:** Business rule · **Traces to:** BR-003.3, BR-001.2 · **Status:** Draft (AI) — Needs input (DQ-16)

**Rules**
1. The fee is the amount in the current fee schedule for the permit type (BR-003.3). Today's schedule *(Data Model.xlsx › Attributes!E3)*:

| Permit type | Fee |
|---|---|
| STANDARD | $120 |
| COMMERCIAL | $340 |
| TEMPORARY | $60 |

2. Release 1 does not change the schedule *(PID §3, Out of scope)*. The service reads the amounts from the schedule and does not hard-code them.
3. The amount on the Review screen, on the payment page and on the receipt is always the same.

**Open.** If the schedule changes while a renewal is in draft, which amount applies (DQ-16)? Do any permit types have special fee rules (OQ-03)?

---

### FD-012 — Card payment
**Type:** Process · **Traces to:** BR-003.1, BR-003.2, BR-003.5, BR-002.1 · **Status:** Draft (AI) — Needs input (DQ-10)

**Behaviour**
1. From Review, the applicant is sent to the enterprise payment gateway's hosted payment page with the fee amount and the renewal reference. The service never captures or stores card details *(BR-003.2; Solution Blueprint: "Hosted payment page; no card data in our systems")*.
2. The applicant pays by credit or debit card (BR-003.1). Which card brands are accepted is open (DQ-10 / OQ-09).
3. The gateway reports the outcome to the case through the payment webhook *(Interface Catalogue v1.1: Payment webhook, gateway → case management)*. The applicant's return to the portal shows the outcome, but the webhook result is the record of truth for the case.

**Outcomes**

| Outcome | Applicant sees | Case / status |
|---|---|---|
| Payment approved | Confirmation and receipt (FD-013) | Payment result + receipt reference recorded (FD-024); renewal submitted (FD-014) |
| Declined | "Your payment was not accepted"; can try again or use another card | Result recorded; stays DRAFT |
| Cancelled by the applicant | Back to Review, details unlocked | Stays DRAFT |
| Outcome not yet known (applicant returns before the webhook arrives, or the connection drops) | "We're confirming your payment"; the page updates when the result arrives; the applicant is told not to pay again | Stays DRAFT until the webhook arrives |

**Business rules**
1. **One successful payment per renewal.** Once a payment is approved, or while an outcome is pending, the service won't start another payment for the same renewal. This prevents double charges.
2. *Assumption (A-01):* a confirmed payment completes the submission. There is no separate "Submit" button after paying, so a renewal can't end up paid but never submitted. BR-003.1's acceptance criterion ("the renewal can be submitted") allows either; the Business Owner should confirm.
3. Eligibility re-check before hand-off: pending DQ-04.

**Open.** Refund if a paid renewal is later refused (DQ-09 / OQ-08).

---

### FD-013 — Confirmation and receipt
**Type:** Screen · **Traces to:** BR-003.4, BR-001.1, BR-006.2 · **Status:** Draft (AI) — Needs input (DQ-10)

**Content**
- A confirmation heading and a "what happens next" message
- **Receipt:** receipt reference, amount paid, date paid, permit number, permit type, renewal reference
- An option to print or save the receipt

**Business rules**
1. The receipt is shown on screen after every successful payment (BR-003.4). Whether it is also emailed, and what it must contain beyond the reference, is open (DQ-10 / OQ-09). The receipt is stored in the enterprise document store *(Solution Blueprint, "Documents: Photos and receipts")*.
2. The receipt and the page are in the applicant's chosen language (BR-006.2).
3. If the applicant comes back later, the confirmation and receipt are available from My permits.

**Wording.** CR-014 proposes new heading and "what happens next" text. It is **not approved**, so it is not built in (X-07).

---

### FD-014 — Submission and case creation
**Type:** Process · **Traces to:** BR-001.5, BR-001.1, BR-004.1 · **Status:** Draft (AI) — Needs input (DQ-08)

**Behaviour**
1. When payment is confirmed (FD-012), the renewal moves from DRAFT to SUBMITTED.
2. The case in the case management platform then holds the **permit**, the **renewal application**, the **eligibility decision** and the **photo** (BR-001.5), plus the payment result (FD-024). These are exchanged through the Case API *(Interface Catalogue v1.1: Case API, portal → case management, "idempotent writes")*.
3. The "submitted" email is sent (FD-018).
4. **Routing:**
   - The renewal failed an automated check → agent queue (FD-015).
   - The renewal passed every automated check → **not decided** in the sources. Is it approved automatically, or reviewed by an agent too (DQ-08)? The PID objective of "straightforward renewals processed in under 2 business days" *(PID §2)* is context, not a rule.

**Business rules**
- A renewal is submitted only once, even if the payment confirmation arrives more than once.
- A submission is refused if any of the four data items is missing. The applicant is not charged a second time. The case is flagged for support. *Assumption:* the sources don't cover this failure.

---

### FD-015 — Exception routing to agent queue
**Type:** Process · **Traces to:** BR-005.1, BR-004.4 · **Status:** Draft (AI) — Needs input (DQ-07)

**Behaviour**
1. A submitted renewal that failed an automated check gets an agent work item in the case management platform's review queue *(Solution Blueprint: case management is the system of record for "agent work items")*. Its status becomes IN_REVIEW.
2. The work item names the check that failed (BR-005.1).

**Which checks route to the queue (pending OQ-12)**

| Check | Routes to queue? |
|---|---|
| Eligibility (FD-006) | **No, as designed.** The applicant is stopped before payment (BR-002.1), so an ineligible renewal is never submitted. To be confirmed in OQ-12 |
| Photo (FD-009) | Only if DQ-07 option (b) is chosen |
| Payment | No. An unpaid renewal is never submitted (FD-012) |

*As designed, nothing reaches the queue until DQ-07 or DQ-08 is decided. The Business Owner needs to see this, because BR-005 is a "Must" requirement.*

---

### FD-016 — Agent review work item
**Type:** Screen (agent, in the case management platform) · **Traces to:** BR-005.2, BR-005.1 · **Status:** Draft (AI) — Needs input (DQ-11, DQ-14)

**Shown to the agent**
- Permit number, type and expiry date; renewal reference; date submitted; time in queue
- The failed check and its result (BR-005.1)
- The photo, its capture date and the validation result
- The eligibility decision and reason code
- The payment result and receipt reference
- The applicant's notification language and email address

**Actions:** **Approve** or **Refuse** (BR-005.2). Whether the agent can ask the applicant for more information or a new photo is open (DQ-11 / OQ-13).

**Recorded on each decision:** the decision, the agent who made it and the date and time (BR-005.2). The status changes to APPROVED or REFUSED, and the matching email is sent (FD-019 / FD-020).

**Open.** Whether agents can see enforcement hold details is not covered by the sources. Whether agent screens must also meet WCAG 2.1 AA and be bilingual is open (DQ-14 / OQ-15).

---

### FD-017 — Agent decision rules and service standard
**Type:** Business rule · **Traces to:** BR-005.2, BR-005.3 · **Status:** Draft (AI) — Needs input (DQ-09, DQ-11, DQ-12)

**Rules**
1. A decision is final once recorded. APPROVED and REFUSED have no further transitions *(Data Model.xlsx › Attributes!E5)*.
2. Only one agent can decide a work item. A second agent trying to decide the same item sees that it has already been decided.
3. Whether a refusal reason is required, and whether any reason is shown to the applicant, is open (DQ-11). If a reason is shown, it must never include hold details (BR-002.4).
4. **Service standard (BR-005.3).** The queue shows each item's age in business days so the standard can be monitored. The target ("in a timely manner") is not set, so no alert thresholds are designed (DQ-12 / OQ-14).
5. Refund on refusal: open (DQ-09 / OQ-08).

---

### FD-018 — Email: renewal submitted
**Type:** Notification · **Traces to:** BR-007.1 · **Status:** Draft (AI)

- **Trigger:** the renewal moves to SUBMITTED (FD-014).
- **Content:** renewal reference, permit number, date submitted, and that the applicant will be told the outcome. Includes the receipt reference only if DQ-10 decides the receipt is emailed.
- Follows FD-021.

### FD-019 — Email: renewal approved
**Type:** Notification · **Traces to:** BR-007.2 · **Status:** Draft (AI)

- **Trigger:** the renewal moves to APPROVED.
- **Content:** renewal reference, permit number, and that the renewal is approved. The new expiry date is not in the sources, so it is not included unless the Business Owner asks for it.
- Follows FD-021.

### FD-020 — Email: renewal refused
**Type:** Notification · **Traces to:** BR-007.3, BR-002.4 · **Status:** Draft (AI) — Needs input (DQ-05)

- **Trigger:** the renewal moves to REFUSED.
- **Content:** renewal reference, permit number, that the renewal was refused, and how to contact the agency. **Never** includes enforcement hold details (BR-002.4). Wording to be approved by Compliance (DQ-05). Any refund information depends on DQ-09.
- Follows FD-021.

---

### FD-021 — Notification rules
**Type:** Business rule · **Traces to:** BR-007.1, BR-007.2, BR-007.3, BR-006.2, BR-002.4 · **Status:** Draft (AI) — Needs input (DQ-13)

1. **Channel:** email only in Release 1 *(Data Model.xlsx › Attributes!E10; Solution Blueprint: "Email only today")*. SMS (BR-007.4) is deferred to Release 2 (C-01) and is not designed.
2. **Sender:** the enterprise notification service, triggered by the case management platform when the status changes *(Interface Catalogue v1.1: Notification API, case management → notification service)*.
3. **Language:** each email is sent in the applicant's chosen language, EN or FR *(Attributes!E11; BR-006.2)*.
4. **Record:** each email is recorded as a Notification with its channel and language *(Entities!B9)*.
5. **Address:** whether the email address comes from the permit record or is entered by the applicant is open (DQ-13 / OQ-16).
6. **Content limits:** no hold details, no card details, and only the personal information needed to identify the renewal.
7. **One email per status change.** The same status change never sends the email twice.
8. **Sending fails:** the status change still happens; the failed email is recorded and sent again. *Assumption:* the sources don't cover retries.
9. Whether to email the applicant when a renewal goes to agent review (IN_REVIEW) is open (DQ-13 / OQ-16). No email is designed for it.

---

### FD-022 — Language choice
**Type:** Business rule · **Traces to:** BR-006.2 · **Status:** Draft (AI)

1. Every applicant screen, message, error, receipt and email exists in English and French *(Solution Blueprint principle 5)*.
2. The applicant can switch language on any screen. The current page reloads in the other language with everything entered so far kept (BR-006.2).
3. The language in use when the renewal is submitted is saved as the notification language and used for all later emails and the receipt. *Assumption:* the requirements say "the chosen language is used for notifications" without saying when it is fixed.
4. Reference data (permit types, statuses, reason messages) is shown with its EN or FR label. Codes are never shown.

---

### FD-023 — Accessible behaviour
**Type:** Business rule (applies to all applicant screens) · **Traces to:** BR-006.1 · **Status:** Draft (AI) — Needs input (DQ-14)

All applicant screens conform to WCAG 2.1 AA (BR-006.1). The functional behaviour that follows from this:
1. Every field has a visible label. Required fields are marked in text, not by colour alone.
2. When a page has errors, an error summary appears at the top with links to each field, and focus moves to the summary.
3. Link text says where the link goes (no "click here").
4. Before a sign-in session times out, the applicant is warned and can extend it. Their work is kept either way (FD-004).
5. The photo upload and payment hand-off can be done with a keyboard only. Status changes ("checking your photo", "confirming your payment") are announced to screen readers.
6. Whether agent screens are in scope is open (DQ-14 / OQ-15).

---

### FD-024 — Payment record for reconciliation
**Type:** Data · **Traces to:** BR-003.5, BR-003.2 · **Status:** Draft (AI) — Needs input (DQ-19)

| Data item | Notes | Source |
|---|---|---|
| Payment reference | From the gateway | *Entities!B7* (Payment: "Fee payment reference and status") |
| Payment status / result | Approved, declined, etc. | *Entities!B7* |
| Receipt reference | Shown on the receipt | BR-003.4, BR-003.5 |
| Amount | From FD-011 | BR-003.3 |
| Date and time | When the gateway reported the result | — |
| Renewal reference | Links the payment to exactly one case | BR-003.5 |

**Rules.** Every payment outcome is recorded on the case. Each successful payment matches exactly one case, and no case has more than one successful payment (FD-012 rule 1). No card data is stored (BR-003.2).

**Open.** Does Finance need a reconciliation report or extract, or only the data on the case (DQ-19)? None is designed.

---

### FD-025 — Renewal case data
**Type:** Data · **Traces to:** BR-001.5, BR-002.5, BR-001.9 · **Status:** Draft (AI)

| Data | Captured in | System of record *(Data Model.xlsx › Entities, column C)* |
|---|---|---|
| Applicant (identity link, email, language) | FD-002, FD-021, FD-022 | Identity + Case management |
| Permit (number, type, expiry) | Read, not changed | Case management |
| Renewal Application (status, draft expiry) | FD-004 | Case management |
| Eligibility Decision (outcome, reason code, date checked) | FD-005 | Case management |
| Photo (file, capture date, validation result) | FD-008, FD-009 | Document store |
| Payment (FD-024) | FD-012 | Payment gateway (result copied to the case) |
| Notification (channel, language) | FD-021 | Notification service |
| Agent decision (decision, agent, date) | FD-016 | Case management |

**Rules**
1. All applicant data above is handled as **Protected B** (BR-001.9). Protected B data is shown only to roles that need it (FD-026).
2. Enforcement Hold data is **not** captured or copied into the renewal. Only the reason code HOLD_ACTIVE is recorded *(Entities!B6, owner Compliance)*.
3. "Date checked" on the eligibility decision is included as a design choice so that a re-check (DQ-04) can be audited. Whether reasons and dates must be kept is OQ-06.
4. How long data is kept is not covered by the sources (OQ-20).

---

### FD-026 — Roles and permissions
**Type:** Roles · **Traces to:** BR-001.4, BR-002.4, BR-005.2, BR-003.5, BR-001.9 · **Status:** Draft (AI) — Needs input (DQ-14)

| Capability | Applicant | Agent | Finance | Compliance |
|---|---|---|---|---|
| Start, resume and pay for own renewal | ✔ (own permits only) | — | — | — |
| See own renewal status and receipt | ✔ | — | — | — |
| See queued renewals and decide them | — | ✔ | — | — |
| See payment results and receipt references | Own only | ✔ (on the case) | ✔ (for reconciliation) | — |
| See enforcement hold details | **Never** | Open (DQ-14) | — | ✔ (in the enforcement system, outside this service) |

*The roles come from the stakeholder groups named in the requirements (Agents, Finance, Compliance; BRD §2 via 01-requirements.md). Their exact permissions are a design proposal for the Business Owner to confirm.*

---

## 3. Coverage: requirements → design

| Req ID | Realised by | Note |
|---|---|---|
| BR-001.1 | FD-001, FD-004, FD-010, FD-013, FD-014 | |
| BR-001.2 | FD-003, FD-011 | |
| BR-001.3 | FD-003 | |
| BR-001.4 | FD-002, FD-003, FD-026 | DQ-01 |
| BR-001.5 | FD-004, FD-005, FD-014, FD-025 | |
| BR-001.6 | — | Performance target. For technical design (no behaviour to design) |
| BR-001.7 | — | Availability. For technical design |
| BR-001.8 | — | Volumes. For technical design |
| BR-001.9 | FD-025, FD-026 | Security controls themselves are for technical design |
| BR-001.10 | — | Canadian data residency. For technical design |
| BR-001.11 | FD-001 | Design uses only the enterprise platforms (§1.2) |
| BR-001.12 | — | ICDs and API standards. For technical design |
| BR-002.1 | FD-001, FD-005, FD-012 | |
| BR-002.2 | FD-006, FD-007 | DQ-02, DQ-03 |
| BR-002.3 | FD-006, FD-007 | |
| BR-002.4 | FD-007, FD-020, FD-021, FD-026 | DQ-05 |
| BR-002.5 | FD-005, FD-025 | |
| BR-003.1 | FD-001, FD-012 | |
| BR-003.2 | FD-012, FD-024 | |
| BR-003.3 | FD-010, FD-011 | |
| BR-003.4 | FD-013 | DQ-10 |
| BR-003.5 | FD-012, FD-024, FD-026 | |
| BR-004.1 | FD-001, FD-008, FD-010, FD-014 | |
| BR-004.2 | FD-008, FD-009 | DQ-06 |
| BR-004.3 | FD-008, FD-009 | DQ-06 |
| BR-004.4 | FD-009, FD-015 | **Not designed. Pending DQ-07** (the requirement is an assumption) |
| BR-005.1 | FD-015, FD-016 | Nothing reaches the queue until DQ-07/DQ-08 are decided |
| BR-005.2 | FD-016, FD-017 | |
| BR-005.3 | FD-017 | Target needed (DQ-12) |
| BR-006.1 | FD-023 (and every screen) | |
| BR-006.2 | FD-007, FD-013, FD-021, FD-022 | |
| BR-007.1 | FD-018, FD-021 | |
| BR-007.2 | FD-019, FD-021 | |
| BR-007.3 | FD-020, FD-021 | |
| BR-007.4 | — | Deferred to Release 2 (C-01). Not designed |
| BR-008 | — | Withdrawn. Not designed |

**Every in-scope functional, rule and data requirement has at least one FD element.** Six NFR/constraint requirements (BR-001.6, .7, .8, .10, .12 and the security part of .9) have no behaviour to design and pass to technical design.

---

## 4. Conflicts found between design sources

| ID | Conflict | Sources | How this design handles it | Owner |
|---|---|---|---|---|
| X-01 | The data model gives the renewal window as "90 days before to 90 days after expiry", but the approved requirements leave the earliest renewal date open (OQ-05) | *Data Model.xlsx › Attributes!E4* vs 01-requirements BR-002.2 / OQ-05 | The data model value is not adopted. It is shown as a candidate answer for DQ-02 | Business Owner, Licensing |
| X-02 | Eligibility reason codes are only OK, EXPIRED_90 and HOLD_ACTIVE. There is no code for "too early to renew" | *Data Model.xlsx › Attributes!E7* | Gap noted in FD-006 rule E3 | Data owner (Licensing) |
| X-03 | ADR-003 stores photos "only after they pass", but BR-004.4 (an assumption) sends failed-photo renewals to agent review, which needs the photo stored | ADR-003 vs BR-004.4 | Not designed. Decision DQ-07 | Business Owner + Design Authority |
| X-04 | The Technical Design v1.1 says photo validation "follows ADR-002" (browser checks), but ADR-002 is superseded by ADR-003 (server-side service) | TDD v1.1 "Photo validation" vs ADR-003 | FD follows the accepted ADR-003. The TDD needs updating | Solution Architect |
| X-05 | The TDD and the draft Interface Catalogue v1.1 add an address lookup service for "the mailing address on the summary page". No requirement asks for a mailing address (mailing a paper permit, BR-008, is withdrawn) | TDD v1.1 Components; Interface Catalogue v1.1 vs BR-008 | No mailing address in FD-010. Confirm whether the address lookup should be removed | Solution Architect / Business Owner |
| X-06 | The TDD uses Permit.renewalCount and a "Renewal Fee" entity, which are not in the data model | TDD v1.1 "Data" vs Data Model.xlsx | Not used in this FD. FD-011 uses permitType → fee schedule | Solution Architect / data owner |
| X-07 | CR-014 (raised 2026-12-02, not approved) changes the confirmation wording. It also states "processing takes up to 10 business days" and "the current permit stays valid while the renewal is processed". These business statements are not in the BRD or the requirements, and no service standard is set (BR-005.3) | CR-014 vs 01-requirements | Not built in. FD-013 wording is left to the approved CR | Business Owner / Communications |

---

## 5. Design questions (decisions needed before approval)

| # | Question | Related OQ | Blocks | Owner |
|---|---|---|---|---|
| DQ-01 | What identity assurance level is needed, and how is a signed-in identity linked to a permit holder? | OQ-01 | FD-002 | Business Owner / Security |
| DQ-02 | What is the earliest date before expiry that a permit can be renewed online? (The data model suggests 90 days, X-01.) Does it need a new reason code (X-02)? | OQ-05 | FD-006, FD-007 | Business Owner |
| DQ-03 | Is the 90 days counted in calendar days, including day 90? What are applicants beyond 90 days told to do? | OQ-04 | FD-006, FD-007 | Business Owner |
| DQ-04 | Must eligibility be checked again just before payment (a hold could be added in between)? Which system holds enforcement holds? | OQ-06 | FD-005, FD-012 | Business Owner / Compliance |
| DQ-05 | The approved wording for "not eligible" and "refused" when a hold is the cause. Should all "not eligible" outcomes share one message so the existence of a hold isn't revealed? | OQ-07 | FD-007, FD-020 | Compliance |
| DQ-06 | The photo standard: version and owner, accepted file types, which criteria are checked automatically, and how the capture date is established | OQ-10, OQ-11 | FD-008, FD-009 | Business Owner, Licensing |
| DQ-07 | Can an applicant submit with a photo that failed validation, with the renewal sent to agent review (BR-004.4, X-03)? Or must every photo pass? | OQ-12 | FD-009, FD-015 | Business Owner + Design Authority |
| DQ-08 | Is a renewal that passes every automated check approved automatically, or does an agent review it too? | *New* | FD-014, FD-015, FD-019 | Business Owner |
| DQ-09 | Is the fee refunded if a paid renewal is refused? | OQ-08 | FD-012, FD-017, FD-020 | Business Owner / Finance |
| DQ-10 | Which card brands are accepted? Is the receipt emailed as well as shown, and what must it contain? | OQ-09 | FD-012, FD-013, FD-018 | Finance |
| DQ-11 | Can agents ask for more information or a new photo? Is a refusal reason required, and is it shown to the applicant? | OQ-13 | FD-016, FD-017 | Business Owner |
| DQ-12 | The service standard for queued renewals (e.g. 90% decided within N business days) | OQ-14 | FD-017 | Business Owner |
| DQ-13 | Which email address is used? Is an email sent when a renewal goes to agent review? | OQ-16 | FD-010, FD-021 | Business Owner / Client Services |
| DQ-14 | Do WCAG 2.1 AA and bilingual service apply to agent screens? Can agents see enforcement hold details? | OQ-15 | FD-016, FD-023, FD-026 | Business Owner / Compliance |
| DQ-15 | Only one renewal in progress per permit (A-05)? What does an applicant see if a renewal was already submitted? | *New* | FD-003, FD-004 | Business Owner |
| DQ-16 | If the fee schedule changes during a draft, which amount applies: the one when the draft started, or the one at payment? Do any permit types have special fee rules? | OQ-03 | FD-011 | Finance |
| DQ-17 | Can someone renew on behalf of a permit holder? | OQ-02 | FD-002 | Business Owner |
| DQ-18 | What happens to an expired draft (kept, deleted, new status)? Confirm that a confirmed payment wins over draft expiry | *New* | FD-004 | Business Owner / data owner |
| DQ-19 | Does Finance need a reconciliation report or extract, or only the payment data on the case? | *New* | FD-024 | Finance |

## 6. Assumptions made in this design

| # | Assumption | Element | Confirm with |
|---|---|---|---|
| A-01 | A confirmed payment completes the submission (no separate "Submit" after paying) | FD-012, FD-014 | Business Owner |
| A-02 | Drafts are saved after each step and can be resumed until they expire | FD-004 | Business Owner |
| A-03 | The "expired too long ago" message may say the permit is outside the online renewal period | FD-007 | Compliance (with DQ-05) |
| A-04 | The browser photo check is for usability only; the server-side check decides *(ADR-003)* | FD-008 | Design Authority |
| A-05 | One renewal in progress per permit | FD-003, FD-004 | Business Owner (DQ-15) |
| A-06 | The hold rule is checked first, so a held permit always gets the hold outcome | FD-006 | Business Owner / Compliance |
| A-07 | No limit on photo retries; failed emails are retried | FD-009, FD-021 | Business Owner |
| A-08 | The notification language is fixed at submission | FD-022 | Business Owner |
| A-09 | The roles and permissions in FD-026 come from the stakeholder groups | FD-026 | Business Owner |

## 7. Needs human review

1. **Approve or amend** FD-001 to FD-026 (Functional Lead, per Ways of Working v2.1). Nineteen elements are marked *Needs input* and can't be finalised until their DQs are answered.
2. **Most urgent decisions:** DQ-07 and DQ-08. Until they are decided, nothing reaches the agent queue, so BR-005 (a "Must") has no working path. Then DQ-04, DQ-05 and DQ-06.
3. **Input status:** the requirements file carries an approval stamp, but its body still says "Draft (AI)", and OQ-01 and OQ-04 to OQ-08 (its own precondition for functional design) are still open. Confirm that the stamp reflects formal approval by the Business Owner, Licensing.
4. **Architecture follow-ups** for the Solution Architect: the TDD still cites the superseded ADR-002 (X-04), plus the unrequested address lookup (X-05) and attributes that are not in the data model (X-06).
5. **CR-014** must be approved before its wording, and its "permit stays valid" statement, go into FD-013 (X-07).
6. Confirm assumptions A-01 to A-09.
