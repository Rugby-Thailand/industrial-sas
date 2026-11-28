# Announcement acknowledgment follow-up

Managers see **Acknowledged X/Y** for each notice that requires
acknowledgment, and can **Remind again** (in-app only).

## Data

- `hrAnnouncementAcknowledgmentCounts`: one row per notice. Publication
  creates it and a recipient's first acknowledgment increments it, in the
  same transaction as the recipient row, so it always matches
  `hrAnnouncementRecipients`. The manage page reads up to 30 of these in a
  single query (`hr/announcementFollowUp:acknowledgmentCounts`), with no
  recipient scans.
- `hrAnnouncementReminderBatches`: the stored, audited result of each
  reminder request. A retry of the same request returns this result exactly.
- `hrAnnouncementRecipients.lastReminderDate`: the organization-local date of
  that recipient's latest reminder. It limits reminders to one per recipient
  per day, together with the notification key
  `announcement-reminder:<id>:<version>:<date>`.

## Legacy notices

Notices published before the counters existed report `UNCOUNTED`. The manage
row then offers **Count acknowledgments**, which reads that one notice's
recipients (up to 500). The first reminder also creates the counter. To
create all of them up front, after deploy:

```sh
npx convex run hr/announcementFollowUp:backfillCounts '{"dryRun": true}'
npx convex run hr/announcementFollowUp:backfillCounts '{}'
```

Loop on `continueCursor` until `isDone`. Each call reads at most 4 notices;
notices that already have a counter are never changed.

## Reminder policy

A reminder is sent only when all of these hold:

- the notice is PUBLISHED, requires acknowledgment and is the version the
  manager saw;
- the ANNOUNCEMENTS policy is active;
- the recipient has not acknowledged, and has not been reminded today;
- the employee is ACTIVE and employed on today's local date;
- the employee's current site is inside the manager's scope.

Skipped recipients are counted (`alreadyReminded`, `notEmployed`,
`outOfScope`) and never named.

## Rollback

Everything is additive. Reverting the code leaves the two tables, the
recipient field and the reminder notifications in place, unused. Reminder
notifications use the existing `ANNOUNCEMENT_PUBLISHED` event, so they stay
readable and keep linking to the notice.
