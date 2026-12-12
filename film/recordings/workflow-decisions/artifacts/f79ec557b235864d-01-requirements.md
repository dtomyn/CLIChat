# CR-014 — Confirmation page wording: refined requirements

> **Draft (AI) for review.** Not yet approved. Requirements are approved by the Business Owner *(PID v1.2, §5)*.

| | |
|---|---|
| Change request | CR-014, raised by Service Design, 2026-12-02, Priority Medium *(CR-014)* |
| Business requirements affected | BR-001 (online renewal: the confirmation page is the end of the journey), BR-006 (WCAG 2.1 AA and bilingual) *(BRD v1.3, §3)* |
| Existing refined requirements reused | BR-006.1 (WCAG 2.1 AA), BR-006.2 (English and French) *(Lifecycle/Release 1/01-requirements.md)* — unchanged |
| New IDs | Next free numbers: BR-001.13–BR-001.15, BR-006.3–BR-006.4. No existing IDs renumbered. |
| Sources read | CR-014 - Confirmation page wording.md; BRD v1.3 (modified 2026-11-08); PID v1.2 (approved 2026-09-01); Ways of Working - Delivery.md; Lifecycle/Release 1/01-requirements.md |

## 1. Scope of the change

**In scope** *(CR-014, "The change")*: static text on the renewal confirmation page and its help text, in English and French:
1. New page heading.
2. New "What happens next" paragraph.
3. Help link renamed from "Click here" to "Renewal help".

**Out of scope** *(CR-014, "Out of scope")*: data collected or stored, sign-in, photo upload, payments, notifications, new fields, screens or integrations.

## 2. Refined requirements

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| BR-001.13 | BR-001 | The renewal confirmation page heading shall read "Thank you. Your renewal request is complete." in English, replacing "Your submission has been received". | Functional (content) | Given an applicant has submitted a renewal, when the confirmation page is shown in English, then the page heading (H1) is exactly "Thank you. Your renewal request is complete." and the old heading no longer appears anywhere on the page. | CR-014, "The change", bullet 1 | Draft (AI) | OQ-01, OQ-02 |
| BR-001.14 | BR-001 | The confirmation page shall show a "What happens next" paragraph stating that processing takes up to 10 business days. | Functional (content) | Given the confirmation page is shown, then a section headed "What happens next" is visible below the heading and states that processing takes up to 10 business days. | CR-014, "The change", bullet 2 | Draft (AI) | OQ-03, OQ-05 |
| BR-001.15 | BR-001 | The "What happens next" paragraph shall state that the applicant's current permit stays valid while the renewal is processed. | Business rule (content) | Given the confirmation page is shown, then the "What happens next" paragraph contains the approved statement on permit validity. **Cannot be finalised until OQ-04 is answered** — the statement is not true for every applicant (see C-01). | CR-014, "The change", bullet 2 | Draft (AI) — Needs input | OQ-04 (conflict C-01) |
| BR-006.3 | BR-006 | The help link on the confirmation page shall have the link text "Renewal help" instead of "Click here", so the link purpose is clear from its text. | Non-functional (accessibility) | (1) The link text is "Renewal help" in English and the approved French equivalent. (2) No link on the confirmation page uses "click here" or "cliquez ici". (3) An accessibility check of the page finds no failure of WCAG 2.1 SC 2.4.4 *Link Purpose (In Context)*. (4) The link still opens the same help destination as before. | CR-014, "The change", bullet 3; CR-014, "Acceptance"; BRD BR-006; refines BR-006.1 | Draft (AI) | OQ-06 |
| BR-006.4 | BR-006 | All new and changed confirmation page text (heading, "What happens next" paragraph, help link text and help text) shall be available in English and French, using wording approved by Communications in both languages. | Non-functional (bilingual) | (1) Communications has approved the English and the French wording, recorded with approver name and date. (2) Given the applicant's language is French, the confirmation page shows only the approved French text. (3) Switching language on the confirmation page shows the equivalent text in the other language. (4) Facts match across languages (e.g. "10 business days" ↔ "10 jours ouvrables"). | CR-014, "The change" and "Acceptance"; BRD BR-006; refines BR-006.2 | Draft (AI) — Needs input | OQ-01, OQ-07 |

### Out-of-scope constraint (kept for traceability)

| Req ID | Parent BR | Statement | Type | Acceptance criteria | Source | Status | Open questions |
|---|---|---|---|---|---|---|---|
| — (CR-014 constraint) | — | CR-014 shall not change the data collected or stored, sign-in, photo upload, payments, notifications, fields, screens or integrations. | Constraint | Regression check: no change to data model, Case API, payment webhook, Notification API or sign-in configuration in the CR-014 release. | CR-014, "Out of scope" | Draft (AI) | — |

## 3. Conflicts

| ID | Conflict | Sources | Proposed handling | Owner |
|---|---|---|---|---|
| C-01 | The new text says "the current permit stays valid while the renewal is processed". But BR-002 allows renewal of a permit that **expired up to 90 days ago** — for those applicants the current permit is *not* valid, so the statement would be false and could mislead them into using an expired permit. | CR-014 bullet 2 vs BRD BR-002 (BR-002 / §3.2) | Not resolved here. Options for the owner: (a) show the statement only to applicants whose permit had not yet expired at submission; (b) reword for everyone; (c) confirm a legal rule that extends validity during processing. Option (a) would need conditional content, which CR-014 excludes ("static page content only"). | Business Owner / Service Design / Legal |
| C-02 | "Your renewal request is complete" may read as "your renewal is approved". Renewals can still fail automated checks and go to agent review, or be refused. | CR-014 bullet 1 vs BRD BR-005, BR-007 (approved/refused outcomes) | Ask Communications to confirm the wording makes clear the *request* is submitted, not decided. | Service Design / Communications |
| C-03 | "Up to 10 business days" sits alongside the PID objective of under 2 business days on average for straightforward renewals, and the agent-review service standard is not yet set (Release 1 OQ-14). Not a direct contradiction (maximum vs average), but the 10-day figure has no source other than CR-014. | CR-014 bullet 2 vs PID §2; Release 1 BR-005.3 | Confirm the 10-day figure is the committed service standard, including cases that go to agent review. | Business Owner |

## 4. Open questions

| ID | Question | Affects |
|---|---|---|
| OQ-01 | CR-014 asks for English **and** French text but supplies only English. Who provides the French text, and is it approved before build? | BR-001.13–.15, BR-006.4 |
| OQ-02 | Is the new heading acceptable given C-02 (complete ≠ approved)? | BR-001.13 |
| OQ-03 | What is the source of "up to 10 business days"? Does it include renewals sent to agent review? Does the clock start at submission or at successful payment? | BR-001.14 |
| OQ-04 | How should permit validity be stated for applicants whose permit has already expired (C-01)? | BR-001.15 |
| OQ-05 | Should the "What happens next" paragraph also mention the confirmation email (BR-007.1) or the receipt (BR-003.4)? CR-014 does not say; adding it would be new content beyond the CR. | BR-001.14 |
| OQ-06 | Where does "Renewal help" point, and is the destination page itself bilingual and WCAG-compliant? Does "help text" in the CR mean anything beyond the link label? | BR-006.3 |
| OQ-07 | Which other pages, if any, also use "Click here"? CR-014 covers the confirmation page only; other instances would still fail WCAG 2.4.4 (BR-006.1). | BR-006.1, BR-006.3 |
| OQ-08 | CR-014 traces only to BR-006. This refinement also traces the heading and paragraph to BR-001 (the confirmation page ends the online renewal journey). Please confirm the parent BR. | BR-001.13–.15 |

## 5. Assumptions

- **A-01:** The "confirmation page" is the page shown immediately after the applicant submits the renewal (after payment). The program documents do not describe this page. *(Assumption)*
- **A-02:** "Help text" in CR-014 refers to the help link and its label; there is no other help text to reword. *(Assumption — OQ-06)*
- **A-03:** The help link's destination does not change. *(Assumption — CR-014 only renames the link.)*
- **A-04:** The change goes through the Business Owner as a requirements change, not a Program Board scope change, since it is static content within existing scope *(PID §5)*. *(Assumption)*

## 6. Security review assessment

The program rule: a release needs a security review when it changes how **personal information, identity documents, sign-in or payments** are handled.

| Area | Changed by CR-014? | Evidence |
|---|---|---|
| Personal information | No — no data collected, stored or displayed changes | CR-014 "Out of scope" ("No change to the data collected or stored"; "no new fields") |
| Identity documents (photo) | No | CR-014 "Out of scope" ("photo upload") |
| Sign-in | No | CR-014 "Out of scope" ("sign-in") |
| Payments | No | CR-014 "Out of scope" ("payments") |

**Result: No security review needed**, provided the build stays within the stated out-of-scope constraint. If resolving C-01 introduces conditional content based on the applicant's permit expiry date, the page would start reading permit data — reassess then.

## 7. Needs human review

1. **C-01** — permit validity statement is untrue for expired-permit renewals (Business Owner / Legal).
2. **C-02** — "complete" vs "submitted" wording (Communications).
3. **OQ-01** — French wording missing from CR-014.
4. **OQ-03 / C-03** — source of the 10-business-day figure.
5. **OQ-08** — confirm BR-001 as parent for the content requirements.
6. Approval of these refined requirements by the Business Owner, and of the wording by Communications, before functional design.
