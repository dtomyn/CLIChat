> Based on unapproved inputs

# Design review: functional design for text message reminders (CR-0142)

*Draft (AI) for review · Round 2 · prepared 12 Dec 2026 · Reviewer: Design Authority (AI-assisted). This review does not approve the design.*

**Reviewed:** `Lifecycle/Text reminders/01-functional-design.md` (Version 2, "after design review round 1")
**Against:** `Change request CR-0142.md`; `Requirements - Text message reminders.md` (REQ-014, REQ-021, REQ-031 to REQ-035, status "Draft for design")
**Also checked:** `Knowledge/Data Model - Permit Renewal.xlsx` (Entities, Attributes), because the design cites its cells.

## Round 2 result: **Accept** (all round 1 findings addressed)

As agreed in round 1, this round checks only that DR-01 to DR-11 were addressed. All 11 are. Where the fix uses a value not taken from a source, the design marks it *Proposed* and names the owner who must confirm it. Those are listed under "Needs human review" in the design (01-functional-design.md, last section) and in Q3, Q5, Q6, Q8 and Q9. "Accept" means this review round is closed. It is **not** a Design Authority approval, and it does not settle the scope question (Q1).

| Finding | Status | Where it is addressed in Version 2 |
|---|---|---|
| DR-01 Consent overwritten, no history | Addressed | FD-208: consent is a history of *given*, *withdrawn* and *cleared* events, never overwritten. Each event holds the date and time, method, wording version, language shown and a masked number. The current status is the latest event. |
| DR-02 Consent retention not stated | Addressed (value *Proposed*) | FD-208 "Retention": each event is kept 2 years after the later of its replacement and the last text sent under it, including after an account is closed. Privacy must confirm this (Q3). |
| DR-03 Wording store and attributes missing | Addressed | FD-208: a versioned wording list (version, EN, FR, effective from, approved by), approved by Client Services with Privacy. Seven Applicant attributes are named and typed. The system of record is left open in Q6 (Entities!C2). |
| DR-04 Withdrawal in the portal undefined | Addressed | FD-203: switching to Email records *withdrawn* with method *portal*. Removing or changing the number records *cleared*. Opting in again needs a fresh *given* event. |
| DR-05 Confirmation texts and STOP replies not logged | Addressed | FD-207 logs *opt-out confirmation* texts and the consent event each text relied on. The new FD-209 inbound STOP log covers received, matched, processed and the 24-hour check, with 2-year deletion. Unknown senders are kept only as a one-way hash. |
| DR-06 French length and variable fields | Addressed (choice open, Q9) | FD-206: 70-character rule with accents, proposed maximum field lengths, a check at send time with email fallback and a "too long" log entry. The choice between GSM-7 and accented wording is Q9. See note N-1. |
| DR-07 REQ-014 vs REQ-021 | Addressed | "Interpretation to confirm (DR-07)" in Scope, plus Q8 for Client Services. |
| DR-08 Wrong data model citations | Addressed | FD-201 now cites Attributes!B4 and E4. FD-206 explains that `Notification.language` (A11/E11) is not the client's choice and adds `officialLanguage`. Q6 cites Attributes!E10, which I checked is correct. |
| DR-09 STOP 24-hour window | Addressed (platform open, Q2) | FD-205 defines the 24-hour measure (reply received to *withdrawn* recorded). STOP replies are processed before every send run, and FD-204 rule 3 blocks texts to a number with a STOP waiting to be processed. |
| DR-10 Send window and missed runs | Addressed (values *Proposed*, Q5) | FD-201: send window 9:00–20:00 (time zone to confirm), and a 3-day catch-up that skips the 60-day reminder once the 14-day one is due. |
| DR-11 Valid mobile format | Addressed (value *Proposed*) | FD-204 rule 1: a 10-digit North American number, checked when entered and stored as +1XXXXXXXXXX. |

### Notes for the owners (not new findings, no change needed to close this round)
- **N-1 (for Q9, Client Services and translators):** with the proposed field lengths (FD-206: 12 + 13 + 25 = 50 characters), only about 20 characters are left in a 70-character accented text. "Reply STOP to end texts" alone is 23 characters, and a French equivalent is longer. If Q9 chooses accented French at 70 characters, nearly every French text would fail the length check and go by email instead. The design fails safe, but French-speaking clients would in practice get no texts. GSM-7 wording at 160 characters is the workable option. Also, é, è and à are part of GSM-7. It is ê, â, î, ô, û and ç that force the 70-character limit, so FD-206's example "é" should be corrected.
- **N-2:** the design file still has an automatic approval stamp ("Approved automatically … autopilot"). Its header now says "Not approved by the Design Authority". That stamp is not a Design Authority approval.

---

# Round 1 (for reference)

## Round 1 result: **Needs changes**

Every requirement is traced to at least one FD element, and the design is clear on the reminder schedule, eligibility and the send log. But some parts are still too vague to build from. These are how consent is withdrawn other than by STOP, how consent history and consent records are kept and for how long, what is logged for STOP replies and confirmation texts, and whether a French text really fits in one message. Also, two data model citations point at the wrong attribute.

> Note: the design file has an automatic approval stamp ("Approved automatically … autopilot"), but its own header says it is a Draft (AI) based on unapproved inputs. That stamp is not a Design Authority approval.

## Coverage summary

| Requirement | Covered by | Enough detail to build? |
|---|---|---|
| REQ-014 Reminders at 60 and 14 days, email and text | FD-201, FD-202, FD-206 | Partly: conflicts with REQ-021 when the preference is Text only (DR-07); send time is undecided (DR-10) |
| REQ-021 Contact preference: email, text or both | FD-202 | Yes for the screen and rule |
| REQ-031 Text only with mobile number and consent | FD-203, FD-204 | Mostly: "valid format" is not defined (DR-11) |
| REQ-032 Record consent: when, how, wording | FD-203, FD-205 | **No**: no consent history, no wording store, no data attributes (DR-01, DR-02, DR-03) |
| REQ-033 STOP, effective within 24 hours | FD-205 | **Partly**: inbound path undecided; withdrawal in the portal not defined (DR-04, DR-09) |
| REQ-034 EN/FR, one 160-character text | FD-206 | **No**: character encoding and variable-length fields not handled; language source mis-cited (DR-06, DR-08) |
| REQ-035 Log texts without content, keep 2 years | FD-207 | **Partly**: confirmation texts, STOP events and consent records not covered (DR-05) |

## Findings

| ID | Finding | Type | Severity | Evidence | Recommendation |
|---|---|---|---|---|---|
| DR-01 | Consent is stored as single fields on the Applicant (given yes/no, date and time, method, wording version). When a client withdraws and opts in again, the earlier record is overwritten. Then the service cannot show when, how and to what wording consent was given for a text sent earlier. | Gap | High | 01-functional-design.md › FD-203, FD-205; REQ-032 | Keep consent as a history of events (given, withdrawn, cleared because the number changed). Each event needs the date and time, method, wording version, language shown and mobile number it applies to. The current state is taken from the latest event. |
| DR-02 | It is not said how long consent records are kept, or what happens to them when a client withdraws or closes their account. REQ-035 only covers the send log. | Gap | High | FD-203, FD-207; REQ-032, REQ-035 | State a retention period for consent records. It should be at least as long as the send log (2 years after the last text sent under that consent) so every logged text can be matched to its consent. Confirm it with Privacy (Q3 owner). |
| DR-03 | The consent wording is recorded only as a "version", but the design does not say where the versioned EN/FR wording is stored or who approves a new version. The new consent attributes are not named or typed, and the Data Model has no Applicant attributes at all. | Gap | Medium | FD-203; Q3, Q6; Data Model › Entities!A2 (Applicant has no rows on the Attributes sheet) | Add a versioned consent-wording reference list (version, EN text, FR text, effective from, approved by). List the new Applicant attributes with types (for example `smsConsentStatus`, `smsConsentAt`, `smsConsentMethod`, `smsConsentWordingVersion`). Name the system of record: Identity or Case management (Entities!C2). |
| DR-04 | Consent can only be withdrawn by STOP. The design does not say what happens when a client switches from Text or Both back to Email in the portal, or removes their mobile number. Is consent then withdrawn (method *portal*) or kept? | Gap | High | FD-202, FD-205; REQ-033 | Define withdrawal in the portal. Changing the preference to Email should record a *withdrawn* consent event with method *portal*. Removing the number should do the same as a changed number (FD-203). Opting in again should need fresh consent. |
| DR-05 | The log covers reminder texts only (reminder 60/14). It does not cover the STOP confirmation text, which is also a text sent (REQ-035). STOP replies are not logged, and nothing says where a "STOP from an unknown number" is logged or that this entry must not hold the mobile number, which FD-207 excludes elsewhere. | Gap | Medium | FD-205; FD-207; "Error and edge cases"; REQ-035 | Add the confirmation text to the send log (reminder type = *opt-out confirmation*). Add an inbound log for STOP events with date and time received, the applicant matched (or "unknown"), when it was processed and the 24-hour check, and a 2-year retention. Say if a masked or hashed number is kept for unknown senders. |
| DR-06 | "160 characters" is ambiguous for French. Characters such as ê, â, î, ô, û and ç are outside the standard text alphabet (GSM-7). A text containing them is limited to 70 characters per part, so it becomes 2 or 3 messages. The text also holds variable fields (permit type, expiry date, portal link), so a check at template approval alone cannot guarantee that every message fits. | Gap | High | FD-206; REQ-034 | Set the encoding rule: either GSM-7-only wording, or a 70-character limit when accents are used. Set the maximum length of each variable field (permit type label, date format per language, short portal link). Add a check at send time that skips the text and logs it if the message is too long. |
| DR-07 | REQ-014 says the reminder goes by email *and*, for consenting clients, by text. REQ-021 lets the client choose text only. The design follows REQ-021 (preference Text means no email) without saying it is resolving a conflict. | Inconsistency | Medium | Scope ("as well as, or instead of, email"); FD-202; REQ-014 vs REQ-021 | Record the interpretation and have Client Services confirm it. If email should always be sent, change FD-202. |
| DR-08 | Data model citations are wrong. FD-206 takes the client's language from `language` (Attributes!E11), but that is the **Notification**'s language (Attributes!A11), not a client preference. FD-201 cites Attributes!D4, which is the "Required" column. The expiry rule is in B4/E4. | Data model mismatch | Medium | FD-201, FD-206; Data Model › Attributes!A11, B4, D4, E11 | Name the source of the client's official language (an Applicant attribute, to be added under Q6) and fix the cell references. |
| DR-09 | Meeting "STOP within 24 hours" depends on the inbound reply path, which is undecided (Q2). The design does not say what happens between the reply and its processing. For example, can a reminder still go out during that window? | Gap | Medium | FD-205; Q2 | Require that STOP is processed before the next send run, and add a check at send time against STOP events not yet processed. Name the 24-hour measure (from reply received to consent withdrawn) so it can be tested. Keep this open until Q2 is decided. |
| DR-10 | The send day and time are open (Q5). The daily job only matches "exactly 60 or 14 days", so if a run is missed the reminder is lost. | Gap | Low | FD-201; Q5 | Define the send window (for example, not before 9:00 or after 20:00 local time). Add catch-up behaviour for a missed run (send if the date was within the last N days and not yet sent). |
| DR-11 | "A mobile number in a valid format" is not defined. | Gap | Low | FD-204 | State the format (for example, a 10-digit North American number stored as E.164) and the check done when it is entered in the portal. |

## Things that are well covered
- The reminder schedule, the rule that a reminder is never sent twice, and the suppression after submission (FD-201, Data Model › Attributes!E5).
- Consent is never inferred from an existing number, and a changed number clears consent (FD-203).
- The send log keeps out the message content and the mobile number, with automatic deletion after 2 years (FD-207).
- Email is the fallback when a text isn't allowed or fails, so no client is left without a reminder (FD-202, edge cases).
- Open questions have named owners (Q1 to Q7).

## Not decided by this review (needs human review)
- Scope: SMS is outside approved Release 1 scope (PID v1.2 §3, per the design header) until the Program Board decides (Q1).
- Platform choice for texts and inbound replies (Q2) is a Design Authority / Enterprise IT decision.
- Assumptions in the design still to be confirmed: default preference Email, the ARRÊT keyword (Q4), email fallback.

## For the next round
Round 2 checked only that DR-01 to DR-11 are addressed (see the Round 2 section at the top).
