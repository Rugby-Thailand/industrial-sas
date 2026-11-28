# Staged payslip imports and statement lines (UX-037, UX-171)

Status: verified in convex-test integration and component tests with synthetic
data (120 employees, chunked PDFs, line items). **Not executed against a cloud
deployment, and not measured against real Convex transaction limits.**

## What changed

The original `hr/payslips:stage` wrote up to 20 rows and their PDFs in one
transaction (≤ 4 MiB encoded). `hr/payslipStaging` adds a staged path for up to
`MAX_STAGED_IMPORT_ROWS` (500) rows:

| Command    | Kind     | Bound                                                       |
| ---------- | -------- | ----------------------------------------------------------- |
| `check`    | query    | Read-only dry run: no write, audit or idempotency record    |
| `begin`    | mutation | Import + every row as metadata, bound to each PDF's SHA-256 |
| `attach`   | mutation | ≤ 8 PDFs and ≤ 4 MiB encoded per step, step-numbered        |
| `progress` | query    | Step, attached count and the rows still missing a PDF       |
| `rows`     | query    | 50 admin review rows per page                               |
| `publish`  | mutation | One transaction over row metadata only (no payload bytes)   |
| `discard`  | mutation | ≤ 8 unpublished rows (and payloads) deleted per step        |

- Duplicate delivery: an exact `requestId` replays its answer; a new request
  for an old step is refused with `PAYSLIP_IMPORT_STEP_STALE`; a PDF already
  attached is skipped, not copied. Resuming after a lost answer or a reload
  sends only the missing rows, re-hashed in the browser and on the server.
- Visibility: staged rows have no `publishedAt`, so employees see nothing until
  the single publish flips the whole set. Versioning, replacement confirmation
  and stale-predecessor refusal match the original publish.
- `publish` does not re-read payload bytes (500 × 384 KiB would exceed the
  transaction budget). `attach` links a payload only after hashing its bytes in
  the same transaction, payloads are immutable, and `payslips:document` still
  re-hashes on download.
- Statement lines: an optional line-items CSV
  (`employee_code,kind,label,amount`, kind `earning`/`deduction`). Labels and
  amounts are the organization's own. The only rule is reconciliation: an
  employee's earnings sum exactly to gross and deductions to deductions, in
  satang, otherwise the whole source is refused. Lines are stored on the row
  and returned only by the audited, reverification-gated `payslips:detail`
  reveal, never by `list`, `metadata` or a subscription. The PDF stays the
  official copy.
- In-app notifications are written on publish exactly as before. Nothing is
  sent outside the app.

## Compatibility (additive)

- Schema: optional `hrPayslipImports.build`, `lineItemsCsv`, `lineItemsHash`;
  optional `hrPayslipRows.lineItems`; index
  `hrPayslipRows.by_orgId_importId_employeeCode`. Existing documents validate
  unchanged; no backfill.
- `payslips:stage`/`publish` are unchanged for old clients. The original
  `publish` refuses a staged import (`PAYSLIP_IMPORT_STAGED_FLOW`).
- `payslips:detail` adds `lineItems` (empty for older rows); `imports` adds
  `rowsTruncated`, `build`, `hasLineItems`, and per-row `lineItemCount` and
  `hasDocument`. It now lists the first 25 rows of each batch (the original
  path never exceeds 20).
- The public function contract snapshot records additions only.

## Rollback

1. Ship a frontend that hides the staged form (or revert the UI commit); the
   original 20-row path still works.
2. Let authorized HR staff `discard` any unpublished staged imports. Published
   rows, versions and history are never touched by discard.
3. Published staged rows are ordinary published statements and stay valid
   after a backend rollback. Their optional `lineItems` are simply not
   returned by an older `detail`.
4. Only drop the new optional fields and index after no document uses them.

## Limits

- 100 documented exclusions, 40 lines per employee, labels of at most 80
  characters **and** 240 UTF-8 bytes, without commas or quotes.
- Retained sources are bounded in stored UTF-8 bytes, not JavaScript
  characters (Thai text is 3 bytes a character), by one shared
  `stagedSourceBudget` the browser, the dry run and `begin` all apply: payroll
  CSV ≤ 150 KiB, line-items CSV ≤ 512 KiB, and source name + both CSVs +
  exclusions ≤ 768 KiB, below Convex's 1 MiB document limit. A source over
  budget is refused with `PAYSLIP_SOURCE_TOO_LARGE` before any write. For
  example 120 employees × 40 lines × 80 Thai characters (≈ 1.2 MiB) is
  refused; split such an import into smaller batches.
- PDFs live in the browser tab between `begin` and the last `attach`; after a
  reload the same files must be chosen again to resume.
- PDFs stay private tenant payload documents rather than Convex file storage,
  keeping the existing no-public-URL design.
