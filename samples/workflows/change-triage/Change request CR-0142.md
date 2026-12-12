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
