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
