# Job scan archive (UX-016)

Saved job scan records can now be archived and restored. Purging stays a separate, permanent action.

## Data model

Archiving uses the existing `finishedGoodsJobScans` tombstone fields. They were already in the schema, and nothing wrote them before this change:

| Field            | Meaning                             |
| ---------------- | ----------------------------------- |
| `voided: true`   | Archived. Live rows omit the field. |
| `voidReason`     | Optional reason (≤ 200 characters)  |
| `voidedAt`       | Archive time                        |
| `voidedByUserId` | Archiving actor                     |

Live rows must omit `voided`, not set it to `false`. The customer indexes `by_orgId_*_customerId_voided_*` fix `voided` as missing. Restore clears all four fields with `patch(..., undefined)`.

Each archive or restore keeps the row ID, bumps `version` and recomputes `customerReviewPending` with `customerReviewState`. An archived named ticket therefore leaves "Names to review", and restoring it brings it back. Photos (`jobTicketAssets` stay `ATTACHED`) and AI usage links stay in place, so restore is lossless.

## Readers

- `listJobScans` excludes archived rows from live views, the search-index path, bounded scans and receipts (`receiptId`). `archived: true` lists only archived rows, in every status.
- Customer activity, workspace jobs and the review queue already read voided-aware indexes or `isReviewPendingScan`.
- `updateJobScan` and customer linking already refuse voided rows. `assignJobScanLocation` now refuses them (`ALREADY_ARCHIVED`) before any write.
- `deleteJobScans` is the legacy, unversioned purge kept for older clients. It still deletes live or archived rows. The ledger now calls `purgeArchivedJobScans` instead (see Commands).
- Archived rows hold private evidence (photo, AI text, reason, actor), so reads are manager-only (`masterData.storageLayout.manage`). Without it, `listJobScans { archived: true }` returns an empty page with `archivedAccess: "DENIED"` before reading any row. `listJobScanCorrections` returns `null` for an archived record. Managers see the archive time, reason and the archiving member's display name, resolved only within the organization.

## Commands

- `archiveJobScans { warehouseId, requestId, ids, expectedVersions, reason? }`
- `restoreJobScans { warehouseId, requestId, ids, expectedVersions }`
- `purgeArchivedJobScans { warehouseId, requestId, ids, expectedVersions }`: permanently removes only rows that are still archived at the reviewed version. If any row was restored or changed in another session, the whole purge is refused (`STALE_REVISION` / `NOT_ARCHIVED`) and nothing is removed.

Every archive, restore and purge, and the legacy delete, audits all affected IDs as a JSON `ids` change, so a bulk action can be traced and recovered.

The ledger pins an attempted archive or purge. Its durable request identity is scoped per user (the operation scope) and warehouse, and keyed by a SHA-256 of the exact command: kind, reviewed IDs and versions, and trimmed reason. Stored keys hold only that digest, never the reason, IDs or job data. If the response is lost after the rows have already left the live list, the confirmation stays open, and confirming again resends the same command. That replays the stored result, and the Undo notice keeps working.

Both are idempotent through `command()` (receipt and audit `finishedGoods.jobScan.archive` / `.restore`). Both require the exact reviewed selection at the versions the operator saw. A mapped row is restored only while its location still resolves (`LOCATION_UNAVAILABLE` otherwise), so a row is never silently unmapped. Job number duplicates are allowed for saves, so restore does not check them.

## Migration

No backfill is needed. Existing rows have no `voided`, so they stay live. The new endpoints and the optional `archived`/`receiptId` list arguments are additive (public contract snapshot refreshed). Older clients keep calling `deleteJobScans` and the unchanged live list.

Deploy the backend first (standard order, see `backend-compatibility.md`), then the frontend that shows Archive, Undo and Archived records.

## Rollback

1. Frontend only: revert the ledger UI commit so Delete goes back to calling `deleteJobScans`. Archived rows stay hidden from live views because the reader exclusion is in the backend.
2. To make archived rows visible again without the UI, restore them with `restoreJobScans`, or patch the four `void*` fields to `undefined` in a reviewed one-off mutation. The audit events (`finishedGoods.jobScan.archive`) list the affected IDs.
3. Do not remove the reader exclusion while archived rows exist. Restore or purge them first.

- Until the result is confirmed, the device keeps a count-only pending marker (`{ kind, count, at }`, 24 h, scoped per user and warehouse). After a lost response and remount, when the rows have already left the live list, the ledger shows that an archive or delete may have completed, with Check archived records and Dismiss. A confirmed result clears the marker. A refused attempt keeps it until it is dismissed or expires.
- **Legacy `deleteJobScans` (decision pending).** It is still public and unversioned, and it can purge live rows. Released clients call it from the original ledger, so restricting it now would break old tabs during the deploy window. Recommended expand/migrate/contract: after every client uses `archiveJobScans` / `purgeArchivedJobScans`, change `deleteJobScans` to refuse live rows and require exact versions, or remove it. This is not changed here.

## Not covered yet

- Retention-based purge of archived rows (with photo expiry) is a separate scheduled job. It needs the tenant retention policy first.
- If the archiving member has no membership in the organization (for example, removed with no tombstone), the archived view shows no actor name. The user ID stays in the row and in the audit event.
- Legacy compatibility: rows archived before this change don't exist (nothing wrote `voided` before UX-016). Older clients that call `deleteJobScans` keep working.

# Job ticket ↔ finished-goods link (UX-040)

`finishedGoodsJobScans` gains optional `linkedProductId`, `linkedBatchId`, `linkedAt` and `linkedByUserId`, plus the index `by_orgId_warehouseId_linkedBatchId` for the reverse batch → ticket lookup. No backfill: older and unlinked tickets keep reading normally, with no `link` in the list view.

- `jobScanLinkCandidates` (manage) only suggests targets. These are active, unarchived products in the same warehouse whose SKU equals the ticket's product barcode (trimmed, upper-cased, as `findSku` does), plus up to 10 recent batches each. A lot equal to the Job No. is flagged, and batches already linked to another ticket are marked.
- `linkJobScan` writes a link only for an explicit, confirmed choice at the reviewed ticket version. The product must be an authoritative candidate: active and unarchived in the same warehouse, with a SKU equal to the ticket's product barcode. The batch must be in the same warehouse and belong to that product. The ticket must be live and not already linked, and the batch must not be linked to another ticket. It is idempotent per request and audited. `unlinkJobScan` removes the link at the reviewed version.
- The link is stored on the ticket only. Batch documents are not changed, because packing writes rebuild them and would drop a field they don't know. The reverse lookup uses the new index.
- The Link Dialog pins the reviewed choice to the ticket revision and to the chosen product/batch material fields (SKU, name, lot, status, quantity) and revisions (`updatedAt`). A live refresh that changes any of them, or drops or reassigns the candidate, retires the choice ("Choose the target again"). The retirement is latched: a candidate that disappears and later returns unchanged does not revive it. The operator must choose again, and the choice is re-checked immediately before commit.
- At the backend boundary, `linkJobScan` requires `expectedProductUpdatedAt` and `expectedProductName`, and for a batch `expectedBatchUpdatedAt`, `expectedBatchRevision`, lot, status and total quantity, to equal the current values. Comparing the material values and the batch revision directly also refuses a same-millisecond write that leaves `updatedAt` unchanged. A link without them, or after a same-ID product or batch changed, is refused (`STALE_REVISION`); this fails closed for older callers.
- In list views a link reads as `available: false` when its product is no longer active (draft, archived, or another warehouse) or its batch has left this warehouse or moved to another product. The stored link stays for reconciliation.
- Creating a batch prefilled from a ticket is not included. That flow belongs to the packing views.

Rollback: hide the "Link to product or batch" menu item. Confirmed links stay on the tickets and in the audit log for reconciliation.
