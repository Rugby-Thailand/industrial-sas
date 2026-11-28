# Packing draft merge after a concurrent batch change (UX-019)

Status: **partial**. Client only. No backend, schema or API change.

## What changed

When the live batch has a **newer** revision than the local draft,
`PackingScreen` shows an inline review (`PackingConflictReview`) instead of
only **Load latest batch**. It compares three versions:

- **baseline**: the exact saved values the draft started from, recorded with
  their revision. They come from the loaded batch or from the exact payload
  the server just accepted. Physical unit IDs are included when proven.
- **local**: the draft as its next write would send it. Simple packing fills
  each unit's fullness from the group value, the same way the payload does.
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
  current units (index creation order) must have the same count as the saved
  packages and the same stored values at every position. Both writers create
  units in package order. `repackAvailable` writes retained units first, then
  replacements, so its receipt `palletIds` follow the same order. Integration
  tests check this against the receipts.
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

### Locked created batches

When any current unit is stored, reserved, moving or supporting, Apply is
disabled. The review shows the locked count, the unsaved summary (copy or read
inline), Load latest, and a link to the product's batch management. There,
`BatchManager` repacks eligible units with `repackAvailable` and shows each
unit's lock.

## Why it is partial

- Edits are not reapplied to eligible units from this screen. I checked
  `batchManagement.repackAvailable`, which is authorized, versioned and keyed
  by unit, and found three problems with using it from this screen:
  - It changes `splitMode`, `simplePacking` and `sameSize` for the whole
    batch, so using it for a subset would mean guessing scope or sending
    batch-wide settings.
  - Its receipt does not return the new revision or the new unit IDs.
  - It reorders units, so the draft would need a new way to catch up with the
    saved result.

  That needs its own pending kind, review dialog and catch-up step. For now,
  eligible edits go through the existing BatchManager.

- Identity proof cannot tell apart two units with identical stored values. For
  those, creation order alone decides the mapping. Any mapping is harmless
  there, because the compared values are identical.
- No synthetic browser (Playwright) fixture exists for packing. Keyboard,
  focus and axe evidence come from jsdom in `PackingScreen.test.tsx`.

## Draft format migration

- The `fg-batch-packing:*` draft gains an optional `base` (with `revision`
  and optional `unitIds`) and an optional `unitId` per row.
- `base` is trusted only when it is well formed and its `revision` equals the
  draft's `revision`. A rolled-back client can carry an old `base` while its
  own save advances `revision`; that `base` is then ignored. Drafts without a
  trusted baseline load as legacy, and every difference needs a choice.
- Old pending requests are unchanged.

## Rollback

- **Safe downgrade (preferred).** Pass `eligible={false}` to
  `PackingConflictReview` in `PackingScreen`, a one-line patch. The comparison,
  the exportable summary and Load latest stay. Apply is disabled.
- **Full revert.** Revert the commits. Older code ignores `base` and `unitId`,
  so drafts written by this version still load. The old path shows only Load
  latest batch, with **no export**. Use the downgrade first if operators may
  still hold unsaved drafts against changed batches.

Neither path touches committed batches, revisions or unit assignments.
