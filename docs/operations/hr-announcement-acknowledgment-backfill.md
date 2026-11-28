# Announcement acknowledgment backfill

`hrAnnouncementRecipients.acknowledgmentDue` drives the employee
**Needs acknowledgment** view (`hr/announcements:self` with
`acknowledgmentDueOnly`). Publication, acknowledgment and archive keep it
current. Recipient rows published before the field existed have no value and
do not appear in that view until this internal mutation fills them. They
still appear under **All**.

Order: deploy the schema and functions first, then run the backfill. The new
index builds on deploy; the field is optional, so existing rows stay valid.

```sh
# Dry run until `isDone`, passing back `continueCursor` each time.
npx convex run hr/announcementAcknowledgmentBackfill:backfill '{"dryRun": true}'
# Then the same loop without dryRun.
npx convex run hr/announcementAcknowledgmentBackfill:backfill '{}'
```

- Each call reads at most 4 announcements and their recipients, up to 500
  each (the publication audience limit).
- Only rows whose field is missing are written, so a rerun does nothing.
- Done when a full dry-run pass reports `missing: 0` and an empty `oversized`.

Rollback: the field and index are additive. Reverting the code leaves the
values unused. To remove them, deploy code that no longer reads the index,
then drop the index and field in a later schema change.
