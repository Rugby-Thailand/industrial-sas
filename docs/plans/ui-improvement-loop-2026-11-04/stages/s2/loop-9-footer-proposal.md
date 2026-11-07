# Stage2 Loop9 editor and package-review footer proposal

Status: source/pixel proposal only. Frozen source `73cd3bde19156324786e16e73c307e1d8f5fa087` remains unchanged. This does not extend the prior delete/scanner footer approval or authorize a package assignment.

Sol group5 independently reports two mobile visual/accessible-order mismatches. `JobScanRecordEditor.tsx:199` has DOM Cancel then Save correction; current phone PNGs show Save above Cancel. `PackageScanScreen.tsx:883` has DOM Back to edit then Confirm stored; current phone PNGs show Confirm above Back. Both use the shared primitive's mobile `flex-col-reverse`. These are static source/pixel/ARIA observations, not executed keyboard failures. Existing scanner, guard and delete runtime traces do not cover these two footer blocks.

Exact EN phone originals: `scan-record-editor__en-mobile-dark.png` SHA256 `6a5c7a6cf7a49a66a7cb037bafec89973123b45d73c7d43da6f67ef6c0486b16`; `package-scan-review__en-mobile-dark.png` SHA256 `7e028b1d75b24cb9f6ea6373cd047bf6a25e3b9d04df92d292af63429e2bd7f1`. The editor has TH/EN phone/desktop captures; package review currently has TH/EN phone captures. These existing variants remain in the frozen Loop9 index; the proposed probe adds real desktop review geometry. Group5 raw findings and scores remain untouched.

Proposed patch, not applied:

```diff
--- a/src/features/finishedGoods/jobScan/JobScanRecordEditor.tsx
+++ b/src/features/finishedGoods/jobScan/JobScanRecordEditor.tsx
@@
-              <DialogFooter className="shrink-0 border-t border-border bg-popover pt-4">
+              <DialogFooter className="shrink-0 flex-col border-t border-border bg-popover pt-4">
--- a/src/features/finishedGoods/PackageScanScreen.tsx
+++ b/src/features/finishedGoods/PackageScanScreen.tsx
@@
-          <DialogFooter>
+          <DialogFooter className="flex-col">
```

The second hunk targets only the package review block containing Back to edit and Confirm stored, not the already aligned scanner footer. Both changes retain DOM/Tab order, labels, variants, handlers, desktop `sm:flex-row`, disabled/pending/uncertain predicates and operation completion ownership. No shared primitive or remap footer change is proposed.

Before adoption, collect actual current-source caller evidence in a bounded ordinary browser phase after the frozen audit batches: TH/light and EN/dark at 390 and1440 for both callers. Record DOM labels, disabled flags, every button rectangle, actual Tab and Shift+Tab focus sequence, and full PNGs before evaluating order. Keep any mismatch as a failed assertion, without a tolerance or reordered expectation. Explicitly focus the first enabled footer control to establish the starting point; do not claim that this proves initial focus or overall accessibility.

For the editor, use an existing record, change a field locally to enable Save, never submit, exercise Cancel→Keep, then Cancel→Discard, focus return and next exact-origin Back. Preserve its dirty draft and use the existing literal caller regression for pending-write protection; no business correction is needed for order proof. For package review, resolve the same existing disposable presentation package/location used by the current harness, open review, check the local physical-placement checkbox solely to make Confirm keyboard-focusable, never activate Confirm, then Back to edit/close, retained unit/location/fullness, and next exact-origin Back. Record that local checkbox interaction is not proof physical placement occurred. No group creation, assignment, live delete, seed or backend lifecycle action is part of this probe.

Use existing stage authentication/session ownership and cleanup machinery with its current budgets, sanitized receipts and honest remote-readback limits; do not create a broader fixture/auth framework or retry on failure. New diagnostic output must live outside the frozen audit input paths and preserve all original Loop9 reports. If approved after baseline evidence, repeat the same caller rectangles/Tab/closure checks on the next source, with relevant existing tests and normal navigation/lint checks before fresh build/capture/audits.
