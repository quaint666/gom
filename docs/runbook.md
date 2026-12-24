# Runbook: reports, illegal material, authority requests, breaches, data requests

For the person who runs a Gom. Not legal advice: the law where you and your members live decides what you must do and by when.

## Reports

Gom does not notify you of a report. Look at Settings, "Báo cáo", at least once a day: Vietnamese rules for services give 24
hours to take down unlawful content, and whether they reach a private family chat is for a lawyer.

1. Read the note and the copied messages. The copy holds what the reporter saw: up to 6 messages, no files.
2. Act: remove the message, lock the account, talk to the people, or nothing.
3. Close the report. That deletes it. A report left open goes after `Reports__KeepDays` days (180).

What was removed, by whom and when is in the `moderation_actions` table (no words), kept as long as reports.

## Illegal material

- Sexual material involving a child: do not copy, forward or download it. Remove the message (it deletes the files), lock the
  account, write down the time, the account and the chat, and report it to the police. Elsewhere, to the national hotline or
  police; in the US a provider with actual knowledge reports to NCMEC.
- A threat to someone's life: call the police first.
- Anything else unlawful: remove it, and note what you did and when.
- Removed words and files are gone from the live database. Backups keep them until they are replaced; if the police ask you to
  preserve something, stop the backup rotation and take a copy before removing, if a lawyer says so.

## A request from an authority

1. Ask for it in writing, with the agency, the officer and the legal basis. Check by a number you find yourself, not the one given.
2. Give only what is asked and what the law requires. Gom keeps no IP addresses.
3. Keep a note: what was asked, when, what you gave. Do not tell the person concerned if the law forbids it.
4. In doubt, ask a lawyer before handing anything over.

## A breach (someone got at data they should not have)

Within 72 hours of knowing:

1. Stop it: take the server off the network or stop the app, change the secrets (database password, `TwoStep__EncryptionKey`
   with the old one as `TwoStep__PreviousEncryptionKey`, push and TURN keys), and sign everyone out if sessions may be exposed
   (`UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL`).
2. Work out what was reached, whose, since when. Keep the logs.
3. Notify the authority the law names (in Vietnam, under Law 91/2025 on personal data protection, the Ministry of Public
   Security's data protection unit; confirm the form and the address with a lawyer) within 72 hours, and tell the members what
   happened and what to do, for example to change their password.
4. Write down what happened and what was changed.

## A person asks for their data, or to have it erased

Done by hand. Requests come through the form on the privacy page or in a chat with you.

1. Make sure it is them: answer through their signed-in account.
2. A copy (within 10 days where Vietnamese law applies): their account row (name, about, dates, terms acceptance), friends,
   groups, the messages and files they sent, their sessions' device labels. Query by their user id; leave other people's words
   and names out. Send it over a channel only they can read.
3. Erasure (within 20 days where it applies): they can delete the account themselves (`/delete-account`). If they also want
   what they said removed, delete or blank their messages and files by hand, on a backup-tested copy of the statement first.
4. Note the date of the request and of the answer.
