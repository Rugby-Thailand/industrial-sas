# Stage 2 Loop 4 shared findings

Frozen source: `858dd5d97b953ccdc318e4fd6fa0f8d8efc04098`. Raw findings remain unchanged; these are implementation dispositions, not revised scores.

## No-save guard language — coordinator-owned

`S2-L4-opus-60` and `61` identify `guardLabels().descriptionNoSave` in `src/components/navigation/NavigationGuardProvider.tsx`. The current copy says details were not **sent**, while both actual Stage 2 callers save a ticket/correction. The screenshots and source establish this mismatch. Sol did not flag it. Opus group 6 attests full mandatory-input access.

Minimal proposed shared patch, for coordinator consideration only:

- TH: `มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก เลือกละทิ้งเพื่อไปต่อ หรือกลับไปแก้ไขต่อ`
- EN: `You have unsaved changes. Discard them to continue, or keep editing.`

This changes only the generic description. It does not add a caller-copy API, claim that a ticket count is known to the shared provider, or alter dirty/pending registration, titles, actions or handlers. A caller-specific identity description remains a separate shared API decision. Stage 2 will include the next shared patch in fresh guard phone/desktop captures and real Keep/Discard/pending/focus/Back checks.

## Shared destructive footer order — no unilateral change

`S2-L4-opus-33` observes mobile visual Delete/Cancel order versus DOM Cancel/Delete in the existing shared DialogFooter. The initial safe-action focus is intentional evidence to consider; this finding does not itself establish an inaccessible flow. Stage 2 retains it, does not edit the shared primitive, and preserves caller Cancel/focus/next-Back coverage.

## Camera presentation compatibility notice

Loop 5 intends a backward-compatible optional presentation choice for the owned `BarcodeCameraBox`: existing callers retain the current default. Job-scan can make Start camera outline when Save is the primary action; selected-image review can make source switching outline while Read selected area remains primary. No change to decoder, stream start/stop, source-switch callbacks, routing or existing prop meaning. Any additive prop will default to current behavior and be covered by the existing DestinationScanner compatibility cases. Stage 3 source is not changed.

## Findings not treated as authorized behavior changes

`S2-L4-opus-36` automatic package/location routing conflicts with the explicit unchanged-routing requirement. `08` early location resolution/filtering changes query/acceptance timing. `03` decoder-driven move-closer/hold-still prompts require unavailable signals; no inferred processing state will be invented. `35` sameSize explanation requires verified product semantics; its rule stays unchanged. These raw findings are retained without editing scores or the frozen decisions.
