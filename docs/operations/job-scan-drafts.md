# Resumable Job Scan drafts (UX-014)

This is an opt-in, server-side draft of an unsaved Job Scan group. It is **disabled** for every tenant until an approved retention is recorded. There is no default, and a review or test duration is never a production policy.

## Enabling

Enabling is an operator action, run only after the tenant approves a retention period:

```
internal.finishedGoods.jobScanDrafts.setJobScanDraftRetention({ orgId, minutes })
```

`minutes` must be within 5–10080 (7 days); anything else throws. To disable again, call it without `minutes`. Reads and writes stop at once. An expired draft is unreadable immediately (logical expiry), but the row is physically deleted only by the next daily temporary-retention sweep (`jobScanDrafts` is in its table list, using `by_orgId_expiresAt`). So a draft can remain stored, unreadable, for up to about a day after it expires.

## Data and privacy

- Table `jobScanDrafts`: one row per org, warehouse and actor (unique). It holds `version`, `draftFormat: 1`, a JSON-encoded picked location, and tickets of `{ key, source, storageFormat?, values, needsPhoto? }`.
- Text only. Values are limited to the ticket fields, each ≤ 500 characters, with ≤ 50 tickets. Photos, previews, attachment IDs, AI output, AI usage IDs and request IDs are never stored. A photo ticket restores with "Photo not kept" and an "Attach photo" control on its own row. The new photo is uploaded for that same ticket, scoped to the workflow's warehouse, with no re-read, so its typed and read fields are kept. The save re-validates the asset's tenant, warehouse and owner as usual. A photo from before the reload cannot be recovered offline, because it was never retained.
- No ticket content is written to browser storage. The client keeps the server `version` and a random per-tab token in memory. After a "Discard and leave", it keeps only `{ version }` in `sessionStorage`, under a key scoped to user and warehouse, until the server confirms the discard.
- Reads and writes require `masterData.storageLayout.manage` and the warehouse's tenant scope. A draft is read only by its own actor, so drafts never cross users, warehouses or tenants (org switch and logout change the tenant context).

## Concurrency and saving

- `writeJobScanDraft` writes the whole draft at the version the tab last read (0 = none, or expired) and records that tab's random token. A stale write from another tab is refused (`STALE_REVISION`). That tab then stops autosaving and says so; saving the tickets still works.
- An existing draft is offered (Restore / Discard) before the tab writes anything. When the tab writes first, its own write makes it the owner, so the reactive echo of that revision is never offered back and autosave continues. Writes are serialized: an edit made while a write is pending is sent next, at the version that write produced.
- Every delete is fenced. `discardJobScanDraftAt { expectedVersion, tabId? }` and `saveJobScans { clearDraftVersion, clearDraftTab }` delete only at the exact version the tab observed, or at a later revision written by the same tab (one client's mutations apply in order, so its own pending autosave can land first). A draft another tab advanced, or a version never seen, is never removed. Discarding an absent draft is a confirmed no-op. The superseded `discardJobScanDraft` and `saveJobScans { clearDraft }` (never released) are still accepted but delete nothing unfenced.
- The save deletes the fenced draft in the same transaction as the saved rows. A saved group therefore never reappears, and an exact replay writes nothing. The save request, payload and late-response recovery are otherwise unchanged.
- The navigation guard's "Discard and leave" runs a fenced discard of this tab's draft before departing. If the request is lost, the next visit of that tab retries it at the same version before offering anything. If the retry also fails, the offer says the earlier discard didn't finish and offers Discard again, instead of silently restoring the group.

## Rollback

Disable the retention (above). The UI then neither offers nor writes drafts, and the existing save and navigation protections are unchanged. Stored drafts expire through temporary retention. `clearDraft` and the table are additive and can stay.
