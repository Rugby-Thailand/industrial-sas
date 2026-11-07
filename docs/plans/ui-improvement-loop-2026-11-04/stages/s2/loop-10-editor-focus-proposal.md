# Stage2 editor opener focus proposal

The separately authorized Loop9 footer recovery attempt2 remains failed and incomplete (five of eight cases). All four actual editor variants returned focus to `BODY` after Cancel → Discard. Keep editing restored Cancel focus; the row remained unchanged and the next native Back restored the exact origin. This is observed caller behavior, not a claim that the complete focus-event cause has been traced.

The owned `JobScanRecordRow` already has a stable `actionTrigger` and an `afterMenuClose` callback used by Delete. Its menu `onCloseAutoFocus` prevents default, focuses the stable action button, then invokes that callback. Edit instead invokes `onEdit` directly from the transient menu item. Shared `DialogContent` captures the active element on open and only restores it if it remains connected. No shared primitive change or additional prop is needed for this proposed caller correction.

Proposed exact change, after the frozen checkpoint:

```diff
                 <DropdownMenu.Item
-                  onSelect={onEdit}
+                  onSelect={() => {
+                    afterMenuClose.current = onEdit;
+                  }}
```

This uses the existing menu-close transition and callback without timers, history changes, query changes, or a new registration. Delete and Change location remain unchanged. The actual caller regression should open the menu, select Correct ticket details, assert the editor title receives focus, edit locally, Cancel → Keep with the draft and Cancel focus retained, then Cancel → Discard with the stable action button focused. Preserve next Back and pending protection. No correction submission is needed for this focus proof. Relevant existing row/editor/records tests and navigation checks precede new-source runtime evidence.

This proposal does not authorize another Loop9 baseline attempt, footer reordering, shared focus infrastructure changes, or package assignment. The original probe, claim, raw focus data, failed assertions and scores remain unchanged.
