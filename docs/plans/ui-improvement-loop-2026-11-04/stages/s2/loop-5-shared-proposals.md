# Stage 2 Loop 5 shared proposals

Frozen application source: `1346b08638d61856d7afbb18fcc87c1b855045e0`. Both blind auditors have completed all groups; scores remain the frozen scoring script's responsibility. No shared application file has been edited for these proposals.

## Optional caller description in the existing guard

Kiro group6 asks for the intake draft's scope and reassurance that canceling a correction does not change the saved record. Sol group6 found no substantive defect in the same guards. Preserve both reports; the existing `bb530423` wording is present in the actual captures and is not a failed integration.

Current source has no caller-description field. `DraftRegistration` in `src/components/navigation/navigationDraft.ts` carries scope, dirty/pending, discard, optional save and saveBlockedReason. `NavigationGuardProvider.summarize` selects a sole dirty registration for saveability; its description remains global. The Stage2 callers register the real ticket/photo draft at `JobScanScreen.tsx:222` and the correction at `JobScanRecordEditor.tsx:77`.

Proposed root-owned presentation seam, if accepted:

- Add an optional plain-string `discardDescription` to `DraftRegistration`, forward it through the existing registration effect, and include it in summary equality.
- Use it only for the sole dirty registration's no-save description. Keep the existing generic description when absent, when multiple drafts are dirty, or when Save is offered. Do not change dirty/pending values, callback ownership, history, titles, action order, disabled states or completion semantics.
- Stage2 would supply localized scope from existing ticket/photo counts. Suggested intake meaning: “This draft contains {ticketCount} job tickets and {photoCount} selected photos.” Omit a zero-count clause with ICU branches. Avoid claiming that an earlier uncertain write could not have reached the server.
- Suggested correction meaning: “Discard these edits. This does not change the saved job ticket.” Thai: “ละทิ้งการแก้ไขครั้งนี้ โดยไม่เปลี่ยนข้อมูลใบ Job ที่บันทึกไว้”. Final exact copy belongs to coordinator review before caller adoption.
- Root validation should cover absent-description fallback, multiple-draft fallback, changing counts, external save, pending/failed save, foreground/underlay ownership, and existing Back/Forward protection. Stage2 would then rerun its actual intake/correction guard flows and phone/desktop TH/light EN/dark pixels on integrated source.

This is a precise proposal, not authorization for Stage2 to edit shared navigation infrastructure. Independent owned presentation work can continue.

## Footer visual and keyboard order

Both auditors identify the package scanner footer's phone visual order as the reverse of DOM order. The shared `DialogFooter` uses `flex-col-reverse`; Kiro also notes the same relationship in dirty guards and delete confirmation. The current runtime verifies closure/focus return, not the sequential Tab order within those footers. No shared primitive reorder is proposed as an established fix yet. Obtain a narrow actual Tab-sequence plus button-rectangle trace before a root decision. A caller-only alignment may be sufficient for the owned package scanner; preserve all close handlers and next-Back behavior.

## Behavior proposals retained separately

Unified package/location scan routing, changes to sameSize/fullness rules, automatic location resolution before acceptance, and new audible/haptic feedback are not implementation instructions. They remain raw audit findings with their original types and scores. No barcode recognition, D1 cross-check, AI model, resolver, validation or assignment lifecycle will change to chase those findings. Physical device behavior and real package assignment completion remain unverified; the root fixture window is still CLOSED.

## Exact caller strings for coordinator disposition

Prepared only; not added to application translations or adopted before the tested shared commit. Select the branch from the existing `tickets.length` and `photos.photos.length` used by the real dirty registration. Do not use resolved, complete, saved or server-record counts. The dirty guard does not need a zero/zero description.

| Branch                             | English                                                                                                                                                                                                | Thai                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Tickets only                       | `This draft contains {ticketCount, plural, one {# job ticket} other {# job tickets}}. Discard this draft, or keep editing.`                                                                            | `ร่างนี้มีใบ Job {ticketCount} ใบ เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ`                                |
| Photos only                        | `This draft contains {photoCount, plural, one {# selected photo} other {# selected photos}}. Discard this draft, or keep editing.`                                                                     | `ร่างนี้มีรูปที่เลือก {photoCount} รูป เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ`                           |
| Both                               | `This draft contains {ticketCount, plural, one {# job ticket} other {# job tickets}} and {photoCount, plural, one {# selected photo} other {# selected photos}}. Discard this draft, or keep editing.` | `ร่างนี้มีใบ Job {ticketCount} ใบและรูปที่เลือก {photoCount} รูป เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ` |
| Correction (root-approved wording) | `Discard the unsaved changes to this job ticket, or keep editing.`                                                                                                                                     | `เลือกละทิ้งการแก้ไขใบ Job ที่ยังไม่ได้บันทึก หรือแก้ไขต่อ`                                       |

The correction wording supersedes the earlier proposed server-state assurance above. The raw Loop5 audit and its source binding remain unchanged. No source adoption or new score is claimed.

Coordinator disposition: shared seam implemented and tested as `d73a253d`. All four exact intake/correction branches above are approved verbatim for adoption at the next application boundary. This checkpoint does not yet adopt them; it preserves the frozen Loop5 application and scores.
