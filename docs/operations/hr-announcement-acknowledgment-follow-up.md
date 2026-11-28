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
  reminder request, keyed by actor and request ID. A retry of the same request
  returns this result exactly, even after the 30-day idempotency ledger
  record has expired, and `hr/recovery` reports it as COMMITTED.
- `hrAnnouncementRecipients.lastReminderDate`: the organization-local date of
  that recipient's latest reminder. It limits reminders to one per recipient
  per day, together with the notification key
  `announcement-reminder:<id>:<version>:<date>`.

## Legacy notices

Notices without a counter report `UNCOUNTED`. The manage row then offers
**Count acknowledgments**, which reads that one notice's recipients (up to
500). Reminders never create counters. To create them up front, after
deploy:

```sh
npx convex run hr/announcementFollowUp:backfillCounts '{"dryRun": true}'
npx convex run hr/announcementFollowUp:backfillCounts '{}'
```

Loop on `continueCursor` until `isDone`. Each call reads at most 4 notices.
Modes: `missing` (default) only creates counters; `verify` compares existing
counters with the recipient rows and lists `mismatched` without writing;
`repair` creates missing counters and rewrites mismatched ones.

## Reminder policy

A reminder is sent only when all of these hold:

- the notice is PUBLISHED, requires acknowledgment and is the version the
  manager saw;
- the ANNOUNCEMENTS policy is active;
- the whole audience is within the 500-recipient limit (the same rule as
  counting);
- the recipient has not acknowledged, and has not been reminded today (a
  notification that already exists for today's key counts as already
  reminded, never as sent);
- the employee is ACTIVE and employed on today's local date;
- the employee's current site is inside the manager's scope.

Skipped recipients are counted (`alreadyReminded`, `notEmployed`,
`outOfScope`) and never named.

**Remind again** is disabled only by the caller's own latest run for today
under the same site scope. Another manager's run, or the caller's earlier
run under a narrower scope, never disables it. The date comes from the
shared HR business date, which refreshes at local midnight and on focus.
After a run, someone who becomes employed or moves into scope the same day
is reached by tomorrow's reminder; no new button state appears for them
today.

## Rollback and redeploy

Everything is additive. Reverting the code leaves the two tables, the
recipient field and the reminder notifications in place, unused. Reminder
notifications use the existing `ANNOUNCEMENT_PUBLISHED` event, so they stay
readable and keep linking to the notice.

While rolled back, acknowledgments are recorded without moving the
counters, and new notices get none. After redeploying this code:

1. Run `backfillCounts` with `{"mode": "repair"}` over a full pass.
2. Run a full pass with `{"mode": "verify"}`; it must report no `mismatched`,
   no `missing` and no `oversized`.

Until step 1 finishes, a stale counter can show a low acknowledged count.
Reminders are unaffected, because they read the recipient rows.
