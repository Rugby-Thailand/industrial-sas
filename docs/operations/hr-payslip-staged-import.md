# Staged payslip imports and statement lines (UX-037, UX-171)

Status: verified in convex-test integration and component tests with synthetic
data (120 employees, chunked PDFs, line items). **Not executed against a cloud
deployment, and not measured against real Convex transaction limits.**

## What changed

The original `hr/payslips:stage` wrote up to 20 rows and their PDFs in one
transaction (≤ 4 MiB encoded). `hr/payslipStaging` adds a staged path for up to
`MAX_STAGED_IMPORT_ROWS` (200) rows:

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
- `publish` does not re-read payload bytes (200 × 384 KiB would exceed the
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

## Safety checks added after review

- Current version: `begin` and `publish` read one document per employee and
  period (index `by_orgId_employeeId_from_version`, highest version first;
  staged rows are version 0) instead of `versions(...).all(101)`.
- Legacy inline bytes: a current statement still holding `sourceBase64` is
  refused with `PAYSLIP_SOURCE_MIGRATION_PENDING`. That refusal costs one
  read of up to ~512 KiB per such employee, so a large staged import over
  unmigrated history can still exceed the read budget before it refuses.
  **Precondition:** the payload migration completion rule holds (a full
  `dryRun` pass reports `inline === 0`) before any staged import.
- Manifest size: `begin` stores each declared `byteLength`
  (`sourceByteLength`); `attach` refuses any other size (`PAYSLIP_PDF_INVALID`)
  as well as any other hash.
- Site transfer: `publish` refuses a row whose employee changed code or site
  since staging (`PAYSLIP_EMPLOYEE_CHANGED`); nothing is published.
- Client: a refused command envelope (`PAYSLIP_STEP_DENIED`), a domain refusal
  or a lost answer (`PAYSLIP_STEP_UNCERTAIN`) shows an inline alert and stops
  automatic sending until Continue; a discard failure is shown next to its
  button. Applied discard steps release the tab's in-memory PDFs.

## Transaction budget (estimate, not measured)

Convex documents these limits per transaction: 16 MiB read, 16 MiB written, 32,000
documents scanned, 16,000 written, and 1 MiB per document. Per staged row,
`publish` reads the row, its employee and the current version, and looks up
one notification; it writes two row patches and one notification. With rows
of at most ~12 KiB (40 lines × ≤ 260 bytes plus metadata) that is roughly
200 × 3 × 12 KiB ≈ 7 MiB read and 200 × 2 × 12 KiB ≈ 5 MiB written, under 2,000
documents. Each `attach` step stays ≤ 4 MiB of PDF bytes. These figures are
arithmetic from the documented limits; **no run against the pinned local
Convex backend has measured them** (convex-test does not enforce them). The
200-row limit is therefore a conservative cap, not a proven maximum.

## Canary

1. Confirm the payload migration completion rule on the deployment.
2. Ship backend first (additive), then the UI, behind the existing payslip
   capability flags.
3. One organization: dry run a real-sized source (`check`), stage, upload, and
   review all rows before publishing; confirm one employee sees only their own
   statement and lines behind reverification.
4. Watch function errors for transaction-limit failures on `begin`/`publish`;
   if any occur, discard the staging and lower the batch size.
5. Rollback as above; published statements remain valid.

## Not done (open for UX-037 acceptance)

- PDFs are uploaded inline into private tenant payload documents, not to Convex
  file storage, and chunks are driven by the open tab, not server background
  jobs.
- Publication flips every row in one transaction rather than an approved
  publication pointer that employee reads consult.
- No representative budget run on the owned pinned local Convex backend with
  150 real PDFs; this repository has no harness for running functions there.
