# UX037 phase C — private payslip PDF storage (feasibility + design)

Status: **feasibility verified on an owned loopback backend only.** No
production code, schema, route or config is changed by this document. The
150-statement import is out of scope.

Evidence: `LOOPBACK_HARNESS_OPT_IN=1 node scripts/performance/convex-private-upload-probe.mjs`
([output](probe-evidence.json)). It runs the pinned backend
`precompiled-2026-10-06-a3538c6` through the ownership-guarded loopback
harness. It uses synthetic identities and synthetic 256 KiB PDF-shaped bytes,
with fixture functions and tables that exist only in the private project copy.
All 25 checks passed. Metrics come from the backend's own per-execution
records. Platform behaviour that fails a requirement is listed under
"findings", not hidden as a passing check.

## Question

Can Convex's first-party file storage (`_storage`) hold payslip PDFs with
these controls?

- No naked storage URL is ever returned.
- Uploads go direct and are confined.
- The claim enforces ownership, hash and size against forged or reused IDs.
- Every raw-PDF read is server-only, bound to tenant and actor, and re-verified.

Or should the repository keep storing bytes in database documents
(`hrPayslipPayloads.sourceBase64`, chunked when large)?

## Verified platform facts (pinned backend)

| Fact                                                              | Observed                                                                          | Consequence                                                                                                  |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `generateUploadUrl()` → `<deployment>/api/storage/upload?token=…` | Owned origin; one 142-character `token` parameter                                 | No storage ID or credential in the URL                                                                       |
| Same upload URL POSTed twice                                      | **Accepted twice** (two blobs)                                                    | **Not one-use.** The URL is a bearer capability until expiry. The claim consumes the intent; sweep the rest. |
| Tampered token                                                    | Refused                                                                           | Tokens are integrity-protected                                                                               |
| Upload URL constrains size/type                                   | **No** (300 KiB `text/plain` accepted)                                            | Enforce exact size + SHA-256 at claim                                                                        |
| `_storage.sha256` format                                          | base64 (not hex)                                                                  | Compare against `base64(hex→bytes)`                                                                          |
| `ctx.storage.getUrl(id)`                                          | **Readable with no credential at all**; 404 after delete                          | Must never reach a client, log or audit row                                                                  |
| `ctx.storage.get` (bytes)                                         | Action-only (`StorageActionWriter`); mutations and queries cannot read blob bytes | The raw read is an action that re-authorizes via `runQuery`                                                  |
| Expiry of an upload URL                                           | **Not measured** (lifetime outside a bounded run)                                 | Treat as reusable for its whole lifetime                                                                     |
| Per-transaction CPU                                               | **Unavailable** (no field in execution records)                                   | Only wall time and process-wide CPU are reported                                                             |

## Verified controls (fixture design → check)

1. **Intent before URL.** `beginUpload(sha256, size)` records
   `{orgId, userId, sha256, size, expiresAt}` and only then returns
   `generateUploadUrl()`.
2. **Claim (`attach`)** binds a storage ID to the intent's own actor and tenant.
   It refuses each of these:
   - another actor's intent → `INTENT_NOT_FOUND`
   - a consumed intent → `INTENT_CONSUMED`
   - a storage ID already claimed, by the same or another tenant → `STORAGE_ALREADY_CLAIMED` (unique lookup `by_storageId`)
   - a blob created before the intent → `STORAGE_PREDATES_INTENT`
   - a size mismatch → `SIZE_MISMATCH`
   - a same-size blob with another hash → `HASH_MISMATCH`
   - a syntactically forged ID, which argument validation rejects
3. **Server-only read.** An action calls an internal query to authorize the
   actor, tenant and owner. It reads the blob and re-verifies byte length,
   SHA-256 and `%PDF-` magic, then returns bytes only (`{ok, bytes}`, no URL).
   A same-tenant non-owner, another tenant and an unauthenticated caller all
   get the same `NOT_FOUND`. A diverged recorded hash returns
   `INTEGRITY_FAILED`.
4. **Cleanup.**
   - Owner delete removes the blob and its record; the old naked URL then returns 404 and a read returns `NOT_FOUND`.
   - The unclaimed sweep removed exactly the 3 unclaimed blobs: the reused-URL upload, the size-mismatched upload and the hash-mismatched upload (also used for the predating check).
   - Final inventory: 0 blobs, 0 documents, 0 chunks.

## Measured sample (one sequential run, 256 KiB synthetic PDF)

| Call                         | Backend wall ms | DB read B | DB write B | Storage read B | Return B |
| ---------------------------- | --------------: | --------: | ---------: | -------------: | -------: |
| beginUpload (mutation)       |            36.2 |       936 |        269 |              0 |      262 |
| HTTP upload (not a function) |     13 (client) |         — |          — |              — |        — |
| attach (mutation)            |            14.0 |     1,474 |        679 |              0 |       91 |
| readDocument (action)        |            31.5 |         0 |          0 |        262,144 |  349,561 |
| storeChunked (mutation)      |             9.9 |       936 |    349,788 |              0 |       11 |
| readChunked (query)          |            53.3 |   350,691 |          0 |              0 |       27 |
| deleteDocument (mutation)    |             7.8 |     1,496 |          0 |              0 |       11 |

Times are single samples; the per-row request IDs, CPU deltas and sources are
in the evidence JSON. Do not extrapolate them to load.

Two points matter more than the timings:

- In the database alternative, every byte (+33% base64) counts against
  transaction read/write limits.
- With file storage, mutations touch about 1 KB and the bytes count only as
  storage I/O in the reading action. The action's JSON return still carries
  base64 (+33%) to its server caller.

## Comparison

|                    | Convex file storage (proposed)                                                        | In-database bytes (today, chunked if needed)                                           |
| ------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Import size bound  | Per-file HTTP upload; claim mutation ~1 KB                                            | Stage mutation carries all base64 (today 4 MiB/import); 1 MiB/document forces chunking |
| Read cost          | Storage I/O in one action                                                             | Base64 rows inside a transaction (16 MiB read limit)                                   |
| Privacy surface    | `getUrl` is public-by-URL, so it is forbidden; reads only via action                  | No URL surface                                                                         |
| Upload confinement | URL reusable and unbounded until expiry, so claim checks + sweep are needed           | Server validates bytes in the mutation                                                 |
| Backup/restore     | **Unverified here**: snapshot export must include file storage; verify before cutover | Covered by table snapshots (documented)                                                |
| Integrity          | Platform SHA-256 at upload + re-hash on read                                          | Re-hash on read (existing `verifiedPayload`)                                           |

**Recommendation:** Convex file storage is safe to adopt **only** with all four
controls above, a guard that forbids `getUrl`, and verified backup coverage. If
backup coverage cannot be verified, keep in-database payloads and add chunking
only when a single PDF exceeds the document limit.

## Executable design (not implemented here)

- **Schema (expand):**
  - Add `hrPayslipUploadIntents`, a tenant table with the probe intent's fields plus `importId` and an index on `expiresAt`.
  - Add `storageId: v.optional(v.id("_storage"))` to `hrPayslipPayloads`, with a `by_storageId` index.
  - Make `sourceBase64` optional.
- **Tenant storage port:** `tenantFunctions` hides `ctx.storage` today. Add one
  narrow port with exactly four operations, keeping the rest of `ctx.storage`
  unreachable from handlers:
  - `issueUploadUrl` (mutation)
  - `blobFacts` (system get)
  - `deleteBlob` (mutation)
  - `readVerifiedBytes` (action only)
- **Stage:** upload in 3 steps, then publish:
  1. A per-file `beginUpload` (ADMIN permission, ORG_WIDE scope, a hash the policy requires).
  2. A direct upload.
  3. A `claimUpload` that applies the probe's checks plus `importId`/`employeeId` binding.

  `publish` re-hashes its own batch through the read port.

- **Read:**
  - The existing ticketed `document` flow keeps ticket, session, policy, reverification and audit in the mutation.
  - The mutation records the delivery and returns only a short-lived delivery ID.
  - A server action, called by the Next server route, re-authorizes that ID through `runQuery` and streams the bytes.
  - No storage URL is ever produced.
- **Sweep:** a cron deletes blobs that are unclaimed or attached to expired
  intents and are older than the intent lifetime. Claimed blobs are never
  touched.
- **Static guard:** a lint/CI check fails on any `storage.getUrl` call under
  `convex/`.

## Migration and rollback

1. **Expand:** deploy the schema and port. Reads prefer `storageId` and fall
   back to `sourceBase64`. No new configuration: the existing
   `HR_PAYSLIP_PRIVATE_STORAGE_ENABLED` gate still governs the whole feature.
2. **Backfill:** an internal action works in pages of 8 rows:
   1. Read the payload.
   2. `ctx.storage.store()` the decoded bytes.
   3. Run a mutation that compares the platform SHA-256 and size with `sourceHash`/`byteLength` and only then sets `storageId`.

   Re-runs are idempotent (skip rows with `storageId`). Mismatches are
   reported, never repaired. Orphans from interrupted pages fall to the sweep.

3. **Completion rule:**
   - A full verification pass reports `missingStorage: 0` and no integrity failures.
   - Backup/restore of file storage has been exercised on a disposable deployment.
4. **Contract:** stop writing `sourceBase64` and clear it in pages. Later,
   remove the field.

**Rollback:**

- Before contract: deploy the previous backend. It reads `sourceBase64`, which is still intact. Claimed blobs become unreferenced, and the sweep removes them after rollback is final.
- After contract: roll forward only.

## Not done / open

- Upload URL lifetime.
- Backup and restore coverage of file storage.
- HTTP-action streaming (no Clerk JWT in the loopback harness, so it was not exercised).
- Behaviour under concurrent claims: correlate by request ID before any load claim.
