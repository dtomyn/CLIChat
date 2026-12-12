# Online Permit Renewal: Security and Privacy Review (Release 1)

> **Status: Draft (AI), for review by the Security Assessor and the Solution Architect (Design Authority).** Not yet approved. It does not mark any control as implemented and does not replace the formal SA&A.

| | |
|---|---|
| Input reviewed | *Lifecycle/Release 1/01-requirements.md*: refined requirements, 2026-12-11 (stamped "Approved by Dana on 2026-12-12", but its status line still says Draft (AI). See §8) |
| Sources used | *PID v1.2* (approved 2026-09-01) · *BRD v1.3* (2026-10-28) · *Solution Blueprint v0.9* (endorsed) · *Technical Design v1.1* (approved 2026-10-20) · *Data Model - Permit Renewal.xlsx* · *ADR-002* (superseded) · *ADR-003* (accepted) · *ICD - Case API* (draft 0.2) · *permit-renewal-api.yaml* · *API Standards v2.0* · *Technical Inventory.xlsx* · *Reusable assets.xlsx* |
| Control catalogue | **There is no program control catalogue or SCTM in your project folder.** The controls in §5 are design security requirements in plain words. They still need to be mapped to the program's own catalogue (see §8). |
| Prepared | 2026-12-11 |

How to read this: facts come from the cited source. Anything marked **Assumption** or **Recommendation** is the reviewer's own judgement and is not in the sources.

---

## 1. Summary

- Release 1 handles **Protected B personal information**: identity, permit, photo, eligibility outcome, enforcement-hold status, payment result and email address *(BR-001.9; BRD §5; PID §4)*. The security review trigger in §6 of the requirements applies, and this review agrees with it.
- The requirements cover classification, Canadian residency, enterprise sign-in, the hosted payment gateway and non-disclosure of holds. **They do not cover** audit logging, retention and disposal, protection of uploaded files, authorization of agents, webhook authenticity, privacy notice at collection, or protection of data at rest. These are listed as needed controls in §5.
- **Five design issues to fix before functional design:**
  1. **The approved Technical Design still points to the superseded ADR-002** (browser-only photo checks, which can be bypassed) instead of ADR-003 *(Technical Design, "Photo validation"; ADR-002 "Consequences"; ADR-003)*.
  2. **The Technical Design adds a mailing-address lookup ("Build")**, but no Release 1 requirement collects an address. BR-008 (paper permit by mail) was withdrawn, and an enterprise address lookup API already exists *(Technical Design, "Components"; BRD §6; Reusable assets.xlsx › A2)*. This means extra personal information with no stated purpose.
  3. **Object-level access is not designed into the API.** `POST /v1/renewals` takes a `permitNumber` from the browser, and `GET /v1/renewals/{renewalId}` uses a predictable ID (`RN` + 7 digits). No 403 response is defined. BR-001.4 needs each person to see only their own permits *(permit-renewal-api.yaml › RenewalRequest, RenewalId)*.
  4. **The eligibility response returns `reasonCode: ACTIVE_HOLD` to the portal.** Combined with issue 3, anyone signed in could probe other people's permit numbers to find out whether a hold exists. BR-002.4 and Compliance's "hold details never disclosed" apply *(BRD §2; permit-renewal-api.yaml › EligibilityDecision)*.
  5. **Identity assurance and the identity-to-permit link are undefined** (OQ-01). Every other access control depends on this answer.

---

## 2. Personal information involved

| # | Data | Where it comes from / is stored | Classification | Requirement / source | Privacy notes |
|---|---|---|---|---|---|
| PI-01 | Applicant identity (sign-in identity, name, link to permits) | Enterprise sign-in + case management *(Data Model › Entities!A2–C2)* | Protected B | BR-001.4, BR-001.9 | The way identity links to a permit is not defined (OQ-01) |
| PI-02 | Permit: number, type, expiry date, renewal count | Case management *(Data Model › Entities!C3; Technical Design "Data")* | Protected B | BR-001.5, BR-002.2 | `renewalCount` is used by the Technical Design but no requirement needs it. Confirm it is necessary (data minimisation) |
| PI-03 | **Applicant photo** and capture date (an identity image) | Photo validation service, then the enterprise document store *(ADR-003; Data Model › Entities!A8)* | Protected B | BR-004.1–.3 | Most sensitive item. If the capture date is read from file metadata (OQ-11), files may also carry device and location data. See SR-13 |
| PI-04 | Eligibility decision and reason code | Case management *(Data Model › Entities!A5)* | Protected B | BR-002.5 | Reveals that a hold exists. Must not leak beyond what Compliance approves (OQ-07) |
| PI-05 | **Enforcement hold** (type, reason, date, issuing party) | Enforcement system, owned by Compliance *(Data Model › Entities!A6)* | Protected (Data Model: "details are never shown to applicants") | BR-002.3, BR-002.4 | Must never reach the applicant portal, emails or error messages |
| PI-06 | Payment result and receipt reference | Payment gateway → case management via webhook *(BRD §5)* | Protected B | BR-003.4, BR-003.5 | Card data stays at the hosted page: "no card data in our systems" *(Solution Blueprint, "Target architecture")* |
| PI-07 | Receipt | Enterprise document store *(Solution Blueprint, "Target architecture")* | Protected B | BR-003.4 | Content not defined (OQ-09). Must not include full card number |
| PI-08 | Email address and preferred language | Permit record or entered by the applicant (OQ-16); notification service | Protected B | BR-007.1–.3, BR-006.2 | If entered by the applicant, a typo sends status to a stranger |
| PI-09 | Agent decision, agent identity and date | Case management | Protected B (case data); also an employee record | BR-005.2 | Audit record, so it must be tamper-evident |
| PI-10 | Mailing address | Address lookup service *(Technical Design, "Components")* | Protected B | **No requirement** | Remove or justify (Design issue 2) |
| PI-11 | Draft renewals | Case management; `draftExpiresOn` = created + 30 days *(Data Model › Attributes!E6)* | Protected B | — | What happens to expired drafts is not defined (OQ-20) |

**Retention:** none of the sources sets retention for renewals, photos, receipts or notifications (OQ-20). The enterprise document store supports "retention rules" *(Reusable assets.xlsx › E5)*, but no rule has been chosen.

---

## 3. Data flows and trust boundaries

| Flow | From → To | Data | Protection stated in sources | Gap |
|---|---|---|---|---|
| F1 | Applicant browser → enterprise sign-in → portal | Identity | Enterprise sign-in *(BR-001.4)* | Assurance level, session timeout, MFA: not stated (OQ-01) |
| F2 | Portal → Case API → case management / rules engine | Permit, renewal, eligibility, photo | Bearer token from enterprise sign-in; TLS 1.2+ *(ICD §7; API Standards)* | ICD §4 integration pattern and §6 error handling are TBD; no per-object authorization |
| F3 | Portal → photo validation service → document store | Photo | Server-side validation; stored only after it passes *(ADR-003)* | Malware scanning, metadata stripping and size and type limits in the API are not stated |
| F4 | Browser → hosted payment page (gateway) | Card data | Hosted page; no card data in our systems *(Solution Blueprint)* | — |
| F5 | Gateway → case management (payment webhook) | Payment result, receipt reference | "Redirect + webhook" *(Technical Inventory › Integrations!D2)* | How the webhook is authenticated (signature, mTLS) is not stated; no ICD yet *(BR-001.12)* |
| F6 | Case management → notification service → applicant email | Status, language, channel | REST *(Technical Inventory › Integrations!D3)* | Email content limits not stated; no ICD yet |
| F7 | Case management ↔ enforcement system | Hold status | — | Interface not in BRD §5 or the Technical Inventory (OQ-06) |
| F8 | Agents → case management | All case data | — | Agent roles and access not stated |

All stores and processors must be in Canadian data centres *(BR-001.10; Solution Blueprint principle 4)*. Hosting regions are **not confirmed** for the new photo validation service, the address lookup service, or the enterprise gateway, notification service and document store.

---

## 4. Threats

Ratings are the reviewer's judgement (**Assumption**), based on impact to Protected B data and how easy the attack looks from the current design.

| ID | Threat | Category | Affected | Rating | Mitigated by (§5) |
|---|---|---|---|---|---|
| T-01 | Someone signs in and claims or renews another person's permit, because the identity-to-permit link is weak or undefined | Spoofing | BR-001.4, OQ-01, OQ-02 | **High** | SR-01, SR-02 |
| T-02 | A signed-in user changes `permitNumber` or `renewalId` to read another applicant's renewal or start a renewal on someone else's permit (insecure direct object reference). IDs are predictable (`RN` + 7 digits) | Information disclosure / elevation | Case API | **High** | SR-03, SR-04 |
| T-03 | **Hold probing:** a user runs the eligibility check on other people's permit numbers and learns from `ACTIVE_HOLD` who is under enforcement | Information disclosure | BR-002.4, EligibilityDecision | **High** | SR-03, SR-05, SR-06 |
| T-04 | Hold details leak through on-screen messages, refusal emails, error `detail` text or logs | Information disclosure | BR-002.4, BR-007.3, Problem schema | Medium | SR-05, SR-15 |
| T-05 | Photo checks bypassed by a modified browser (the approved TD still follows ADR-002) | Tampering | BR-004.2, BR-004.3 | **High** until the TD is corrected | SR-11 |
| T-06 | Malicious or oversized file uploaded as a "photo" (malware, parser exploit, storage exhaustion). The API has no size, type or 400 response | Tampering / denial of service | BR-004.1, `/photo` | Medium | SR-12 |
| T-07 | Photo metadata exposes the applicant's location or device | Information disclosure | BR-004.3, OQ-11 | Medium | SR-13 |
| T-08 | Forged or replayed payment webhook marks an unpaid renewal as paid, or records a payment twice | Spoofing / tampering | BR-003.5 | **High** | SR-08, SR-09 |
| T-09 | The fee amount is changed in the browser before redirect to the gateway | Tampering | BR-003.3 | Medium | SR-10 |
| T-10 | A hold is added between the eligibility check and payment or submission, and the renewal goes through anyway (time of check vs. time of use) | Tampering / business-rule bypass | BR-002.3, OQ-06 | Medium | SR-07 |
| T-11 | Status emails go to the wrong person (wrong address), or emails carry more personal information than needed | Information disclosure | BR-007, OQ-16 | Medium | SR-16 |
| T-12 | An agent views or decides cases they shouldn't, or a decision is changed later without trace | Elevation / repudiation | BR-005.2 | Medium | SR-17, SR-18 |
| T-13 | Applicant or agent denies an action and there is no trustworthy record | Repudiation | All | Medium | SR-18 |
| T-14 | Automated abuse: bulk eligibility checks, upload floods or bulk start-renewal calls | Denial of service / enumeration | Case API | Medium | SR-06 |
| T-15 | Protected B data is stored or processed outside Canada by a new component or an enterprise platform | Compliance | BR-001.10 | Medium | SR-20 |
| T-16 | Personal information is kept longer than needed: drafts, rejected photos, receipts | Privacy | OQ-20 | Medium | SR-19 |
| T-17 | Personal information is collected without a stated purpose (mailing address, `renewalCount`) | Privacy | Technical Design | Medium | SR-21 |
| T-18 | Session hijack or session left open on a shared or public computer | Spoofing | BR-001.4 | Low–Medium | SR-02 |

---

## 5. Controls the design must include

**Design status** shows what the program documents say today:
- *Covered*: a source describes it (cited).
- *Partial*: a source mentions it, but it is incomplete.
- *Needs input*: no source covers it; a question is listed.
- *Conflict*: sources disagree.

None of these is "Implemented".

### Identity and access

| ID | Control the design must include | Threats | Basis | Design status |
|---|---|---|---|---|
| SR-01 | Define the identity assurance level for applicants and how a signed-in identity is **verified and linked** to a permit before the first renewal (for example a one-time check against permit data). Decide whether representatives may act, and how they are authorised (OQ-02). | T-01 | PID §1 ("keeping … identity controls"); BR-001.4 | **Needs input:** what assurance level, and how is identity bound to a permit? |
| SR-02 | All renewal pages and Case API calls require enterprise sign-in; tokens are checked on every call; sessions expire after inactivity. | T-01, T-18 | BR-001.4; ICD §7 ("Bearer token from the enterprise sign-in"); Solution Blueprint ("Applicants must be signed in") | **Partial:** sign-in and bearer token are covered; session timeout and MFA need input |
| SR-03 | **Object-level authorisation** on every Case API operation. The server confirms the permit and renewal belong to the signed-in identity, and the permit comes from the identity's own permit list, not a free-text number. If not, it responds as "not found". | T-02, T-03 | BR-001.4 acceptance criteria ("only see permits linked to their own identity") | **Needs input:** not in the ICD or the OpenAPI spec |
| SR-04 | Renewal identifiers must not be guessable, or must always be protected by SR-03. | T-02 | permit-renewal-api.yaml › RenewalId (`^RN[0-9]{7}$`) | **Needs input** |
| SR-17 | Role-based access for agents in case management: who can see queues, view hold details and approve or refuse. Least privilege. | T-12 | BR-005.1, BR-005.2; Data Model › Entities!B6 | **Needs input:** agent roles are not described |

### Enforcement holds (Compliance)

| ID | Control | Threats | Basis | Design status |
|---|---|---|---|---|
| SR-05 | Hold details (type, reason, date, issuing party) never leave case management or the enforcement system. Applicant screens, emails, receipts, API responses and error `detail` text use only the Compliance-approved wording. Decide whether the API response to the portal should say "not eligible" without naming the reason. | T-03, T-04 | BR-002.4, BR-007.3; BRD §2; Data Model › Entities!B6 | **Partial:** the rule is set; the wording (OQ-07) and API reason code exposure need input |
| SR-06 | Rate limiting and abuse detection on eligibility checks, start-renewal and photo upload, per identity and per source. | T-03, T-14 | **Recommendation** (not in sources) | **Needs input** |
| SR-07 | Recheck eligibility (including holds) at submission, or after payment and before approval. | T-10 | BR-002.3; OQ-06 | **Needs input** (OQ-06) |

### Payments

| ID | Control | Threats | Basis | Design status |
|---|---|---|---|---|
| SR-08 | Use the hosted payment page only; no card data is captured, logged or stored by the portal, case management or receipts. | — (scope reduction) | BR-003.2; Solution Blueprint ("Hosted payment page; no card data in our systems") | **Covered** (design intent) |
| SR-09 | **Authenticate the payment webhook** (for example signature or mutual TLS), reject replays, and process it idempotently so one payment matches one case. | T-08 | BR-003.5; Solution Blueprint principle 3 ("API-based and idempotent"); API Standards (idempotent writes) | **Partial:** idempotency is a principle; webhook authentication needs input (no Payment webhook ICD yet) |
| SR-10 | Set the fee amount server-side from the fee schedule for the permit type; check the paid amount on the webhook against the expected fee. | T-09 | BR-003.3; Data Model › Attributes!E3 | **Needs input** |

### Photo upload

| ID | Control | Threats | Basis | Design status |
|---|---|---|---|---|
| SR-11 | **Validate photos server-side** with the photo validation service and the photo standard checker library. Browser checks are for usability only. Store photos only after they pass. | T-05 | ADR-003 (accepted) | **Conflict:** Technical Design v1.1 "Photo validation" still says ADR-002 (browser). The Technical Design must be updated |
| SR-12 | Limit and check uploads: allowed image types, by content and not only by file name; maximum 5,242,880 bytes; reject anything else with a 400. Scan for malware before storing. | T-06 | Data Model › Attributes!E9 (size); malware scanning is a **Recommendation** | **Partial:** size is in the data model; the API has no 400 or size limit; scanning needs input |
| SR-13 | Remove embedded metadata (location, device) from stored photos, after reading the capture date if that is the chosen method (OQ-11). | T-07 | **Recommendation** | **Needs input** (OQ-11) |

### Data protection, logging and privacy

| ID | Control | Threats | Basis | Design status |
|---|---|---|---|---|
| SR-14 | Protected B handling on every store and interface: TLS 1.2+ in transit; **encryption at rest** in case management, the document store and the photo validation service. | All | BR-001.9; ICD §7; API Standards ("TLS 1.2 or higher") | **Partial:** transit is covered; at rest needs input |
| SR-15 | Errors and logs carry no Protected B content or hold details. Use the `Problem` model with a correlation ID; `detail` text is generic for applicants. | T-04 | API Standards (error model, X-Correlation-ID) | **Partial:** error model is set; content rules need input (ICD §6 "TBD") |
| SR-16 | Email notifications contain the minimum: status and reference, no hold details, no photo or payment details. Send them to a verified address, in the chosen language. | T-11 | BR-007.1–.3, BR-002.4, BR-006.2; OQ-16 | **Needs input** (address source, OQ-16; content) |
| SR-18 | **Audit trail** of sign-in, eligibility checks, photo uploads, payment results, submissions, and agent views and decisions, with identity, time and correlation ID. Tamper-evident and monitored for misuse. | T-12, T-13 | BR-005.2 (agent and date recorded); API Standards (X-Correlation-ID). Wider audit is a **Recommendation** | **Needs input:** no audit or monitoring requirement exists |
| SR-19 | Set retention and disposal for renewals, expired drafts (`draftExpiresOn`), rejected and accepted photos, receipts and notifications, using the document store's retention rules. | T-16 | Reusable assets.xlsx › E5; Data Model › Attributes!E6 | **Needs input** (OQ-20) |
| SR-20 | Confirm that every component storing or processing applicant data runs in Canada, including the new photo validation and address lookup services and each enterprise platform. | T-15 | BR-001.10; Solution Blueprint principle 4 | **Needs input:** not confirmed per component |
| SR-21 | Data minimisation: collect only what a requirement needs. Remove or justify the mailing address lookup and `renewalCount`. | T-17 | Technical Design "Components" and "Data"; BRD §6 (BR-008 withdrawn) | **Conflict:** Technical Design vs. requirements |
| SR-22 | Privacy notice at collection (what is collected, why, how long it is kept, who sees it) in English and French. Complete a privacy impact assessment or the agency's equivalent for the new collection of photos and online payments. | All | **Recommendation** (sources are silent); BR-006.2 for bilingual | **Needs input** |
| SR-23 | Approved ICDs for the Case API, Payment webhook and Notification API, each with a completed security section, before build. | T-02, T-08 | BR-001.12; BRD §5 | **Partial:** Case API ICD is a draft with §4 and §6 TBD; the other two ICDs don't exist |

---

## 6. Issues found in the current design artefacts

| # | Finding | Evidence | Action |
|---|---|---|---|
| D-01 | The approved Technical Design follows a **superseded** ADR for photo validation | Technical Design v1.1, "Photo validation" → ADR-002 (status: superseded by ADR-003) | Solution Architect updates the Technical Design to ADR-003 |
| D-02 | Address lookup service is built without a requirement, and duplicates an enterprise asset | Technical Design, "Components"; Reusable assets.xlsx › A2; PID §4 ("no new point solutions") | Remove, or raise a requirement and reuse the enterprise API |
| D-03 | No object-level authorisation, no 403, and predictable IDs | permit-renewal-api.yaml › RenewalId, RenewalRequest | Add SR-03 and SR-04 to the ICD and the spec |
| D-04 | Eligibility response exposes `ACTIVE_HOLD` to the portal | permit-renewal-api.yaml › EligibilityDecision | Compliance decides with OQ-07 |
| D-05 | Photo upload has no 400 response, no size limit and no content-type limit | permit-renewal-api.yaml › `/v1/renewals/{renewalId}/photo` | Add them (SR-12). The API standards require 400 on every operation |
| D-06 | Reason codes disagree: `HOLD_ACTIVE` / `EXPIRED_90` (data model) vs. `ACTIVE_HOLD` / `EXPIRED_OVER_90_DAYS` (API) | Data Model › Attributes!E7; permit-renewal-api.yaml | Align, so hold handling is tested against a single code |
| D-07 | Data model renewal window is "90 days before to 90 days after expiry". The requirements leave early renewal open (OQ-05) | Data Model › Attributes!E4; BR-002.2 | Business Owner confirms (affects eligibility rules) |
| D-08 | The enforcement hold interface (F7) is not in BRD §5, the Technical Inventory or any ICD | BRD §5; Technical Inventory › Integrations | Add the interface and its ICD (OQ-06) |

---

## 7. Security questions to add to the open questions

These add to OQ-01, OQ-02, OQ-06, OQ-07, OQ-11, OQ-16 and OQ-20 in the requirements, which are all security relevant.

| # | Question | Owner (suggested) | Controls |
|---|---|---|---|
| SQ-01 | Which identity assurance level is needed, and how is a signed-in identity first linked to a permit? | Business Owner + Identity | SR-01 |
| SQ-02 | Session timeout and MFA expectations for applicants and agents? | Security | SR-02 |
| SQ-03 | May the portal be told *why* a permit is not eligible, or only "not eligible"? | Compliance | SR-05 |
| SQ-04 | How does the payment gateway authenticate its webhook calls? | Finance / Integration | SR-09 |
| SQ-05 | Is malware scanning available on the enterprise document store, or must the photo validation service do it? | Enterprise IT | SR-12 |
| SQ-06 | Which agent roles exist, and which of them may see hold details? | Licensing + Compliance | SR-17 |
| SQ-07 | What must be audited, how long is it kept, and who monitors it? | Security | SR-18 |
| SQ-08 | Are the enterprise payment, notification and document store platforms, and the new services, hosted only in Canada? | Enterprise IT | SR-20 |
| SQ-09 | Is a privacy impact assessment (or equivalent) required, and who owns the privacy notice? | Privacy office | SR-22 |
| SQ-10 | Is a mailing address needed in Release 1 at all? | Business Owner | SR-21 |

---

## 8. Needs human review

1. **Control mapping:** there is no control catalogue or SCTM in your project folder. Add the program's catalogue so SR-01 to SR-23 can be mapped to catalogue controls and proposed as SCTM rows. Control text will only be quoted from that catalogue.
2. **Requirements status mismatch:** *01-requirements.md* carries an approval stamp (Dana, 2026-12-12), but its status line still says "Draft (AI) … Not yet approved", and the Ways of Working say Business Owner approval is required. Confirm which is correct.
3. **Design Authority:** correct the Technical Design (D-01, D-02) before functional design starts.
4. **Compliance:** decide SR-05 and D-04 (what the portal and applicant may learn about a hold).
5. All threat ratings and every item marked **Recommendation** are reviewer judgement, not program sources. The Security Assessor should confirm or amend them.

*Sources: PID v1.2 §1–§4; BRD v1.3 §2–§6; Lifecycle/Release 1/01-requirements.md §2, §5, §6; Solution Blueprint v0.9 "Target architecture", "Principles"; Technical Design v1.1 "Components", "Photo validation", "Data"; Data Model - Permit Renewal.xlsx › Entities, Attributes; ADR-002; ADR-003; ICD - Case API (draft 0.2) §4, §6, §7; permit-renewal-api.yaml; API Standards v2.0; Technical Inventory.xlsx › Integrations, Dependencies; Reusable assets.xlsx.*
