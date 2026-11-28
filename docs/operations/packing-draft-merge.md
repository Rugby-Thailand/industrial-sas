# Packing draft merge after a concurrent batch change (UX-019)

Status: **partial**. Client only. No backend, schema or API change.

## What changed

When a saved preparation batch has a newer revision than the operator's local
draft, `PackingScreen` no longer offers only **Load latest batch**. It shows an
inline review (`PackingConflictReview`) that compares three versions:

- **base**: the saved values the draft was started from (new `base` field in
  the local draft, refreshed after every successful save);
- **local**: the current draft;
- **saved**: the authoritative batch revision.

Values only the operator changed are kept. Values only the saved version
changed are taken. Values changed on both sides need an explicit choice
(native radios, keyboard operable). Units are matched by position when every
side has the same unit count; otherwise the unit list is one choice.

**Apply to the latest version** rebuilds only the local draft on the
authoritative revision. Nothing is written. The normal Save draft / Review and
confirm path then sends `expectedRevision` equal to that revision. The server
still checks the revision (`STALE_REVISION`), current-unit locks
(`BATCH_NOT_EDITABLE` for stored, reserved, moving or supporting units), the
locked total of a created batch (`BATCH_TOTAL_LOCKED`) and conservation
(`validatePacking`). A created batch's total is always taken from the saved
version.

While any current unit is locked, Apply is disabled. The operator can copy or
read the unsaved summary, then use **Load latest batch**.

## Why it is partial

- A repack retires every current unit of the batch and creates new ones. So the
  server cannot reapply edits to some units and leave locked units alone. When
  one unit is locked, no edit is reapplied. Applying edits to eligible units
  only would need a per-unit repack API. That is out of scope here because it
  could double-reserve units or change units that are already assigned.
- The saved batch has no stable per-unit IDs, so unit identity is the unit's
  position. When the unit count differs, the whole unit list is one choice.
- No synthetic browser (Playwright) fixture exists for packing. Keyboard and
  accessibility evidence come from jsdom with `user-event` and axe in
  `PackingScreen.test.tsx`.

## Draft format migration

- New optional `base` field in the `fg-batch-packing:*` localStorage draft.
- Legacy drafts (no `base`) still load. Every difference then needs an explicit
  choice, and nothing is silently taken from either side.
- A malformed `base` is dropped and treated as legacy. It does not block
  recovery.
- Pending lost-response retries are unchanged. They replay the same
  `requestId` payload, and a replayed result is not shown as a conflict.

## Rollback

Revert the commit. Older code spreads unknown draft keys and ignores `base`,
so drafts written by this version still load there. The old path shows only
**Load latest batch**. Committed batches, revisions and unit assignments are
not touched by this change.
