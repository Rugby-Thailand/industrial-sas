# Payslip statement lines on the 20-row import (UX-171)

Status: verified in convex-test integration, model and component tests with
synthetic data. Not executed against a cloud deployment.

## What changed

- `hr/payslips:stage` accepts an optional `lineItemsCsv`
  (`employee_code,kind,label,amount`, kind `earning` or `deduction`). Labels and
  amounts are the organization's own; nothing is computed or named by the app.
- Reconciliation is the only rule: an employee's earnings sum exactly to gross
  and deductions to deductions in integer satang, or staging is refused
  (`PAYSLIP_LINE_ITEMS_INVALID`) before any write. Rows without lines keep
  totals only. Lines of explicitly excluded rows are ignored.
- Stored sizes are bounded in UTF-8 bytes, not JavaScript characters (Thai is 3
  bytes a character): labels ≤ 80 characters and ≤ 240 bytes, the line-items CSV
  ≤ 256 KiB, and name + payroll CSV + line-items CSV + exclusions ≤ 768 KiB,
  below the 1 MiB document limit. The browser and `stage` apply the same
  `importSourceBudget` (`PAYSLIP_SOURCE_TOO_LARGE`). The largest source this
  path accepts fits that budget (asserted in `convex/model/hr/payslip.test.ts`).
- The import keeps the source and its SHA-256 (`lineItemsCsv`,
  `lineItemsHash`); `publish` re-verifies the hash, re-parses the source and
  refuses rows whose stored lines differ (`PAYSLIP_SOURCE_INTEGRITY_FAILED`).
- Lines are returned only by the audited, reverification-gated
  `payslips:detail` reveal for the owning employee. `list`, `metadata` and
  every subscription never include them. The employee sees them as accessible
  tables under the amounts, cleared with them on hide or expiry; the PDF stays
  the official copy. HR admins see a per-row line count in import review.

## Compatibility (additive)

- Schema: optional `hrPayslipImports.lineItemsCsv`, `lineItemsHash` and
  `hrPayslipRows.lineItems`. Existing documents validate unchanged; no backfill.
- API: `stage` gains an optional argument; `detail` adds `lineItems` (empty for
  older rows); `imports` adds `lineItemCount` per row. Old clients keep working;
  the public contract snapshot records additions only.

## Rollback

1. Revert the UI to stop offering the line-items file; staging without it is
   the previous behavior.
2. If the backend is reverted, already published rows stay valid statements;
   an older `detail` simply does not return their `lineItems`.
3. A staged, unpublished import with lines published by an older backend would
   skip the line check; publish or restage such imports before rolling back.
4. Drop the optional fields only after no document uses them.
