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
- No ticket content is written to browser storage. The client keeps the server `version`, the draft generation and a random per-tab token in memory. After a "Discard and leave", it keeps only `{ generation, version, tabId, marker }` in `sessionStorage` (random tokens), under a key scoped to user and warehouse, until the server confirms the discard.
- Reads and writes require `masterData.storageLayout.manage` and the warehouse's tenant scope. A draft is read only by its own actor, so drafts never cross users, warehouses or tenants (org switch and logout change the tenant context).

## Concurrency and saving

- **Generation.** Every draft carries a non-reused random `generation`, minted by the tab that creates it before its first write. Versions restart at 1 after a delete or expiry, but the new draft has a new generation, so an old fence never matches it. Every write, delete, save-clear and pending departure discard must present the generation:
  - `writeJobScanDraft { generation, expectedVersion, tabId }`. A create (version 0) starts a new generation; an update must continue the stored one.
  - `discardJobScanDraftAt { generation, expectedVersion, tabId? }` and `saveJobScans { clearDraftGeneration, clearDraftVersion, clearDraftTab }` delete only within that generation. They need the exact observed version, or a revision the same tab wrote. One client's mutations apply in order, so a tab's own first write or autosave that is still in flight lands first and is still cleared. Another tab's revision is never removed.
- **Tombstones.** A fenced discard or save-clear does not delete the row. It turns it into a text-free tombstone (`retired`, no tickets or location) that remembers the last 50 retired generations, until at least one retention window after the discard (the sweep then removes it). A late or replayed initial write of a retired generation is refused, so a discarded or saved group can't be resurrected. The same applies to an expired draft's generation. The network-replay bound is therefore the retention window and the last 50 generations per actor and warehouse.
- **Compatibility (fail closed).** The generation arguments are optional only for argument compatibility. A write without one is refused (`FIELD_INVALID`); a delete or save-clear without one deletes nothing. The superseded `discardJobScanDraft` and `saveJobScans { clearDraft }` (never released) are accepted but never delete. A legacy row without a generation is unavailable: it is never offered for restore, updated or fenced-deleted, and it expires through retention. A new generation may replace it.
- An existing draft is offered (Restore / Discard) before the tab writes anything. When the tab writes first, its own write makes it the owner, so its reactive echo is never offered back and autosave continues. Writes are serialized: an edit made while a write is pending is sent next.
- A stale write (another tab advanced the draft) stops this tab's autosave with a notice; saving the tickets still works. A successful save settles the group: the next group starts fresh, with a new generation and autosave resumed.
- The save command (group, draft fence and request ID) is pinned on first dispatch and resent byte-for-byte on retry, even if this tab's draft revision advances meanwhile. A lost save response therefore replays instead of inserting duplicate rows.
- The save deletes this tab's fenced draft in the same transaction as the saved rows, so a saved group never reappears. An exact replay writes nothing. The save request, payload and late-response recovery are otherwise unchanged.
- The navigation guard's "Discard and leave" sends a fenced discard (generation, observed version and tab token), including while the tab's first write is still in flight. Until the server confirms, `sessionStorage` keeps only `{ generation, version, tabId, marker }` (random tokens, no ticket content), scoped to user and warehouse. The marker is unique per departure and is removed compare-and-remove, so a late settlement of an older departure, or a mount reconciling an older marker, never erases a newer departure's marker. On the tab's next visit, a draft with that generation is not offered while the fenced discard is retried. A refusal means another tab owns the revision, and it is then offered normally. A failed retry is offered with "the earlier discard didn't finish".

## Rollback

Disable the retention (above). The UI then neither offers nor writes drafts, and the existing save and navigation protections are unchanged. Stored drafts expire through temporary retention. `clearDraft` and the table are additive and can stay.
