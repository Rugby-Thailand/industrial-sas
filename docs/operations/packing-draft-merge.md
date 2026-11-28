# Packing draft merge after a concurrent batch change (UX-019)

Status: **done**, within the limits listed below. Client only: no backend,
schema or API change. It reuses the existing `repackAvailable`.

## What changed

When the live batch has a **newer** revision than the local draft,
`PackingScreen` shows an inline review (`PackingConflictReview`) instead of
only **Load latest batch**. It compares three versions:

- **baseline**: the exact saved values the draft started from, recorded with
  their revision. They come from the loaded batch or from the exact payload
  the server just accepted. Physical unit IDs are included when proven.
- **local**: the draft as its next write would send it. Simple packing fills
  each unit's fullness from the group value, the same way the payload does.
  The exception is a saved unit chosen in the review that has no fullness. It
  keeps that absence (`noFill` on the row), so the local group value is not
  sent for it. Typing a fullness for that row clears the marker. When the
  whole saved sequence is chosen, the group value is recomputed from the saved
  units: their shared fullness, or the normal default of 100.
- **saved**: the authoritative revision.

Values only the operator changed are kept. Values only the saved version
changed are taken. Values changed on both sides need an explicit choice
(native radios, keyboard operable). After Apply or Load latest, focus moves to
the result status.

Apply rebuilds only the local draft on the authoritative revision. Nothing is
written. The normal Save draft / Review and confirm path then sends that
revision. The server still checks the revision, unit locks, the locked total
of a created batch, and conservation.

### Unit identity

Positions are never treated as identity.

- A draft batch has no physical units. Any change to its unit list is one
  whole-sequence choice.
- A created batch maps a package to a unit ID only with proof. The live
  current units must have the same count as the saved packages and the same
  stored values at every position.
- The provenance invariant this relies on is writer order. The current-unit
  index reads in creation order. `commitBatch` creates units in package
  order. `repackAvailable` keeps retained units in that order and appends
  replacements, and its receipt `palletIds` follow the same order.
  Integration tests check this against the receipts. Any new writer that
  creates or reorders current units must keep this invariant, or this proof
  becomes unsound.
- Units are compared one by one only when the baseline, local draft and saved
  version all carry IDs for the same set of units. They are matched by ID, in
  saved order. If a unit was replaced or reordered, or identity is unknown,
  the whole sequence is one choice. A kept local row drops a unit ID that the
  saved version no longer has.
- Sequence choices list every unit in full: quantity, dimensions, weight,
  fullness, confirmation, and the unit code when proven.

### Staleness

- The live revision is newer than the draft: review.
- The live revision is behind the draft, for example the draft's own save
  succeeded but the query has not caught up: wait, with no edit and no write.
  The draft is never applied backward.
- A pending request is always retried exactly, with the same `requestId`. Its
  result wins over transient staleness.

### Locked created batches: save available units

When any current unit is stored, reserved, moving or supporting, the full
repack (and the merge's Apply) is disabled. The screen then shows which
edited units can still be saved on their own (`reapplyPlan`), and saves them
through the existing `batchManagement.repackAvailable`. No new API was added.

A unit edit is offered only when all of these hold:

- the unit's ID is proven on the baseline, the draft and the saved version;
- no units were added or removed in the draft;
- every batch-wide value (total, format, lot, simple packing, same size)
  equals the saved one;
- the saved version has not changed that unit since the baseline. A unit the
  saved version no longer has blocks the plan only if this draft edited it.
  An unedited unit another session replaced is ignored and never remapped;
- the unit is currently eligible (`getBatch` `units[].editable`);
- the eligible units' new quantities add up to their current ones, and they
  pass `validatePacking` in the batch's own packing mode.

The plan may target a live revision newer than the draft's baseline (for
example after another session repacked an unedited unit). The pending write
then records that newer `expectedRevision`, and the draft keeps its own
baseline revision. Stored recovery accepts a pending `expectedRevision` that
is at or above the draft's revision, so a refresh still retries exactly.

Edited units that are locked are listed, with their reason, and one link to
the batch-management page in the validated warehouse scope
(`productPath(product, scopedWarehouseId)`). A unit correction link is not
used: that route requires an editable unit, so a locked unit would open as
unavailable. Anything else that cannot be saved alone is listed with its
reason. The unsaved summary is exportable throughout.

The write sends exactly `batchId`, `expectedRevision`, `unitIds` and
`packages` (`repackPayload`). It never sends `simplePacking` or `sameSize`, so
the server keeps the batch's own values. Before confirmation, the review
dialog states the API's fixed normalizations:

- only the listed units are replaced, each by a new unit and label;
- all other units, locked ones included, are unchanged;
- the batch split method becomes Manual, and its quantity per unit or unit
  count is cleared;
- the new units are listed after the units that stay.

The exact payload is stored in the draft (`repackPending`) before sending, so
a lost response retries with the same `requestId`, and the server replays the
same immutable receipt. A definite refusal (for example `STALE_REVISION` or
`BATCH_NOT_EDITABLE`) releases the retry and keeps every draft edit. A
successful save records the receipt and the next revision (`reapplied`). It
then waits until the live batch reaches that revision. While that revision
is current, it lists the new labels (`replacementLabels`). The labels link to
the unit page only in the active warehouse, because that page reads only the
active scope. Cross-warehouse, the codes are plain text with a scoped link to
batch management. **Continue** rebuilds on the saved batch and carries the
locked units' edits over by unit ID.

If the live batch is already past the receipt revision, its labels may be
retired, so no labels are shown and the screen guides to a review. On
**Continue** the kept edits are recorded against the revision they were made
at (receipt − 1), with no baseline. The live batch is then newer, so the
changed-batch review must resolve every difference explicitly before any
ordinary write. This holds across refresh, whether the batch is now editable
or still locked, and an older client also sees the draft as stale.

## Remaining limits

- Adding or removing units, changing quantity between a locked and an
  available unit, and batch-wide changes are not saved separately here. They
  stay in the draft and are exported, and the operator can use batch
  management.
- The value check cannot tell apart two units with identical stored values.
  For those, only the writer-order invariant above decides which ID belongs to
  which package. Identical values do not make an arbitrary mapping safe: an
  edit made to one of those units (for example its dimensions) belongs to one
  physical unit, and a wrong mapping would move it to the other. If the
  invariant were broken, identity would have to come from the revision
  receipt (`palletIds`), which `getBatch` does not return today.
- `repackAvailable` (backend, shared with batch measurement) rebuilds each
  retained unit's package in the receipt with `dimensionsChecked` set from
  whether all three dimensions exist, not from the earlier confirmation. The
  physical unit documents are unchanged. After a partial repack, a retained
  unit can therefore look "Checked" in the saved batch, and the review shows
  that as a saved change. This screen does not change that reconstruction or
  hide it. Its own partial save sends only its own packages, with the
  operator's confirmation. Like any load of such a batch (before this change
  too), a later full repack started from the saved rows carries that saved
  value forward unless the operator unchecks it. Fixing the reconstruction is a backend change, to
  coordinate with the batch-measurement owner.

## Draft format migration

- The `fg-batch-packing:*` draft gains an optional `base` (with `revision`
  and optional `unitIds`), optional `unitId` and `noFill` per row, and
  optional `repackPending` and `reapplied` fields.
- A saved simple-packing unit without fullness loads with `noFill`, so a cold
  Load latest keeps the omission. New units still take the group value. Undo
  is cleared whenever the draft's revision changes.
- `base` is trusted only when it is well formed and its `revision` equals the
  draft's `revision`. A rolled-back client can carry an old `base` while its
  own save advances `revision`; that `base` is then ignored. Drafts without a
  trusted baseline load as legacy, and every difference needs a choice.
- Old pending requests are unchanged.

## Rollback

- **Safe downgrade (preferred).** In `PackingScreen`, pass `eligible={false}`
  to `PackingConflictReview` and `ready={false}` to `PackingEligibleReapply`,
  a two-line patch. The comparisons, locked-unit links, exportable summaries,
  retries of already pending requests, and Load latest stay. Apply and the
  partial save are disabled.
- **Full revert.** Revert the commits. Older code ignores `base`, `unitId`,
  `noFill`, `repackPending` and `reapplied`. It will not retry a lost partial
  repack. Its draft is then on an older revision, so it shows Load latest, and
  the server's revision check refuses any old write. Drafts written by this
  version still load there. The old path shows only Load
  latest batch, with **no export**. Use the downgrade first if operators may
  still hold unsaved drafts against changed batches.

Neither path touches committed batches, revisions or unit assignments.
