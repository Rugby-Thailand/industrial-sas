# Resumable Job Scan drafts (UX-014)

This is an opt-in, server-side draft of an unsaved Job Scan group. It is **disabled** for every tenant until an approved retention is recorded. There is no default, and a review or test duration is never a production policy.

## Enabling

Enabling is an operator action, run only after the tenant approves a retention period:

```
internal.finishedGoods.jobScanDrafts.setJobScanDraftRetention({ orgId, minutes })
```

`minutes` must be within 5–10080 (7 days); anything else throws. To disable again, call it without `minutes`. Reads and writes stop at once, and stored drafts expire through the daily temporary-retention sweep (`jobScanDrafts` is in its table list, using `by_orgId_expiresAt`).

## Data and privacy

- Table `jobScanDrafts`: one row per org, warehouse and actor (unique). It holds `version`, `draftFormat: 1`, a JSON-encoded picked location, and tickets of `{ key, source, storageFormat?, values, needsPhoto? }`.
- Text only. Values are limited to the ticket fields, each ≤ 500 characters, with ≤ 50 tickets. Photos, previews, attachment IDs, AI output, AI usage IDs and request IDs are never stored. A photo ticket restores with "Photo not kept", so the operator chooses the photo again.
- Nothing about the draft is written to browser storage. The client keeps only the server `version` in memory.
- Reads and writes require `masterData.storageLayout.manage` and the warehouse's tenant scope. A draft is read only by its own actor, so drafts never cross users, warehouses or tenants (org switch and logout change the tenant context).

## Concurrency and saving

- `writeJobScanDraft` writes the whole draft at the version the tab last read (0 = none, or expired). A stale write from another tab is refused (`STALE_REVISION`). That tab then stops autosaving and says so; saving the tickets still works.
- An existing draft is offered (Restore / Discard) before the tab writes anything, so a new group never silently overwrites it.
- `saveJobScans { clearDraft: true }` deletes the actor's draft in the same transaction as the saved rows. A saved group therefore never reappears, and an exact replay of that save writes nothing. The save request, payload and late-response recovery are otherwise unchanged. Without drafts enabled, `clearDraft` is not sent.

## Rollback

Disable the retention (above). The UI then neither offers nor writes drafts, and the existing save and navigation protections are unchanged. Stored drafts expire through temporary retention. `clearDraft` and the table are additive and can stay.
