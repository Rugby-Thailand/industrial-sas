# Stage 2 package-assignment runtime proposal

Status: **read-only proposal; not executed or authorized to mutate yet**. Source
review: Stage 2 `7a23cef0`, backend source `43565105`. Existing package browser
evidence covers presentation, review, Back/Close and retained drafts only. Root
must supply a separate pinned OPEN snapshot/restore window before this trace.
No seed, deployment, backend lifecycle operation or existing-seed assignment is
part of the child runner.

## Minimum disposable fixture and eligibility

One **new** active product, one committed preparation batch and exactly one new
unit are sufficient. A Stage 3-style checked 1000 × 1000 × 1000 mm cube satisfies
the unit side **if newly created for this window and left AWAITING_PLACEMENT**.
`commitBatch` creates that status. Dimensions do not make this a geometric
reservation: scanning records a `LOCATION_ONLY` placement and supplies no
coordinates. A Stage 3 unit already reserved, stored, supporting another unit or
in an active move is ineligible. This proposal does not assume reuse of any
Stage 3 data, IDs, sessions, destination approval or OPEN window.

Source rules: `convex/finishedGoods/scanning.ts` (`eligible`, `resolvePackageCode`,
`resolveTarget`, `confirmScanAssignment`) and
`convex/model/finishedGoods/scanning.ts` (`scanGroupError`). Required conditions:

- Same pinned organisation and warehouse, authenticated TEST admin with
  `masterData.storageLayout.read` and `masterData.storageLayout.manage`.
- Unit is not retired; status AWAITING_MEASUREMENT or AWAITING_PLACEMENT; no held
  placement for its ID or with its ID as supporting pallet; no RESERVED/IN_TRANSIT
  move. Its owning product is ACTIVE. Use the exact new unit ID/code and fresh
  `updatedAt` version returned by the public resolver.
- One root-pinned ACTIVE zone (or position), with active location and building,
  matching floor/building/warehouse ownership. Prefer a zone without a support
  position. `resolveLocationCode` must return the exact root-approved IDs/code.
  Preserve its opaque version string byte-for-byte.
- No geometric RESERVED placement anywhere in that target zone. Product storage
  condition ANY avoids a condition mismatch. Root selects and verifies a
  disposable/empty target inside its snapshot; do not assume the Stage 3 Z1
  approval also approves this location-only write.
- Single unit, fillPercent 100, sameSize false (the existing unchecked package
  scan default), physicalConfirmed true through the actual review checkbox.
  That checkbox is exercised using synthetic TEST data; it does not establish
  that a physical warehouse placement happened. No app copy or sameSize rule is
  changed.

Root supplies the OPEN receipt with snapshot ID, exact backend identity/source,
warehouse/organisation, chosen target IDs/code, fixture run prefix, allowed public
paths/payloads, Stage 2 source/build ID, adapter hashes and expiry. Child verifies
receipt and current heavy-lock ownership before arming, and again before release.
Reject stale source, expired/closed window, unknown IDs or any non-loopback API.

## Bounded public payloads

`W`, `P`, `B`, `U`, `Z`, `A` below mean **IDs read from this run**, never invented
IDs. `RUN` is a root-approved unique prefix, proposed
`UIL2-20261106-PACKAGE-01`; refuse if its SKU/name/lot already exists. Three fresh
request IDs belong to this run. Secret authentication values stay in memory.

Root may prepare the first two commands with its existing adapters, then pass
verified readbacks to the child. The child must not create a second fixture if
root already did so.

```json
// finishedGoods/workflow:saveProduct — exactly once, no productId/update fields
{
  "warehouseId": "W", "requestId": "new-product-request-id",
  "sku": "RUN-P01", "name": "RUN product", "unit": "pieces",
  "storageCondition": "ANY", "notes": "", "customerReference": "",
  "productReference": "", "draft": false
}
// finishedGoods/batches:commitBatch — exactly once, no batchId/revision fields
{
  "warehouseId": "W", "requestId": "new-batch-request-id", "productId": "P",
  "lot": "RUN-B01", "totalQuantity": 1, "storageFormat": "PALLET",
  "splitMode": "CAPACITY", "capacity": 1, "simplePacking": false,
  "sameSize": true,
  "packages": [{"quantity": 1, "lengthMm": 1000, "widthMm": 1000,
    "heightMm": 1000, "dimensionsChecked": true}]
}
// finishedGoods/scanning:confirmScanAssignment — exact UI-emitted body, once
{
  "warehouseId": "W", "requestId": "UI-generated-UUID",
  "units": [{"unitId": "U", "version": 0, "fillPercent": 100}],
  "location": {"zoneId": "Z", "version": "opaque-resolver-string",
    "code": "root-pinned-code", "method": "MANUAL"},
  "sameSize": false, "physicalConfirmed": true
}
```

The illustrative unit version `0` is replaced by the exact numeric resolver
version; no fixed zero is submitted. The opaque location version comes from the
same fresh resolver. `supportPositionId` is omitted for the proposed zone-only
window; a different target requires root to repin the payload. No additional
keys or array entries are accepted. The batch's sameSize true is its packing
fixture property; the package scan's unchecked sameSize false is its actual
existing assignment choice, which this proposal explicitly preserves.

**Write budget:** at most three logical business mutation deliveries in the
whole window (two root fixture commands plus one browser assignment); only one
business delivery from the Stage 2 browser if root prepares the fixture. No
retries, recovery mutation, reservation, deletion, second assignment, or inverse
cleanup mutation. Any duplicate or unexpected delivery is refused and recorded;
an uncertain forwarded result stops the trace and forbids a safe-to-restore
claim. Authentication/bootstrap deliveries use the root adapter's exact bounded
allowlist and separate accounting; they are not silently counted as zero writes.

This is a public-command bound, not a claim of only three database row writes.
For one successful assignment the handler inserts one assignment and one
placement, patches the one unit, patches the assignment's placement IDs, and the
command wrapper records audit/idempotency rows. Tenant authorization and derived
summary/search maintenance may also write. Root's full snapshot/restore and
canonical verification must cover those effects, batch revision, code counters,
audit/idempotency and any scheduled work; deleting three visible rows is not a
valid cleanup. No broad fixture framework is proposed.

## Read-only prerequisites and readback

Use the existing root query/session adapters, `warehouseId: W` on every call,
and require successful tenant envelopes before examining values:

| Public query                                 | Exact additional arguments              | Required evidence                                                                                                                   |
| -------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `finishedGoods/workflow:list`                | `{}`                                    | Not used by this runner. Root proves canonical all-table prefix absence; a first-page/list response cannot establish it.            |
| `finishedGoods/workflow:getProduct`          | `{productId:P}`                         | Exact SKU (persisted uppercase), name, ACTIVE, unit pieces, ANY.                                                                    |
| `finishedGoods/batches:getBatch`             | `{batchId:B}`                           | Product P, lot RUN-B01, revision 1, CREATED, one 1000mm checked package and one unit U, editable.                                   |
| `finishedGoods/workflow:getPallet`           | `{palletId:U,includeMoveHistory:false}` | Own product/batch/dimensions/status and no held placement or active move before; exact new stored placement after.                  |
| `finishedGoods/scanning:resolvePackageCode`  | `{code:unitCode}`                       | Inner result ok; exact U/P/B, AWAITING_PLACEMENT and fresh numeric version.                                                         |
| `finishedGoods/scanning:resolveLocationCode` | `{code:targetCode}`                     | Inner result ok; pinned Z/location/building/floor/code and opaque version.                                                          |
| `finishedGoods/workflow:recommendationZone`  | `{palletId:U,zoneId:Z}`                 | Optional root read-only empty-zone confirmation; not authorization to reserve. A null/incomplete preview is not proof of emptiness. |
| `finishedGoods/scanning:getScanAssignment`   | `{assignmentId:A}`                      | Receipt described below, from actual successful response ID.                                                                        |

Root must verify the no-geometric-reservation precondition authoritatively in
its adapter/snapshot; UI label resolution alone does not prove it. Mutation
validation remains unchanged and is the last concurrency check.

Product creation returns P. Batch completion returns B, revision 1 and exactly
`palletIds:[U]`. Read generated package code rather than assuming P-00000N.
Assignment completion must return `written:true`, `replayed:false`, documentId A
inside the successful tenant envelope. Read A back: orderedUnitIds `[U]`, exactly
one placement ID, fillPercents `[100]`, sameSize false, exact Z/location/code,
verificationMethod MANUAL, matching requestId and orderedUnits sequence 1.
`getPallet(U)` must report STORED with that placement: mode LOCATION_ONLY,
assignmentId A, sequence 1, status STORED, exact location IDs, no geometric
coordinates or support pallet. Record IDs and response hashes, not credentials.
A second resolvePackageCode on the now-stored unit should return UNIT_UNAVAILABLE;
it is a query, not a second assignment.

## Browser pending/completion trace

Use the Stage 2 production app on 3172, one fresh isolated admin context and one
viewport (proposed EN/dark 390×844) for the single write. Static captures already
cover the other required viewport/language combinations. Pin actual source and
build ID before sign-in. Use existing Stage 2 selectors and root session/socket
accounting adapters, with a narrow Stage 2 assignment handler; no delegated agent.

1. Visit origin `/th/finished-goods?qa=s2-package-origin#stock`, then the generic
   task `/en/finished-goods/packages/scan?qa=s2-package-completion#group`.
   Record native history events. Add only the new package's returned code. Verify
   root's exact target using the real Verify location action. Confirm sameSize
   remains unchecked and fullness 100. Open Review and check the actual physical
   confirmation checkbox for this synthetic fixture.
2. Intercept the **actual** WebSocket Mutation envelope for
   `finishedGoods/scanning:confirmScanAssignment` before forwarding it. Check
   socket/request identity, one-element args, exact allowed keys/IDs/versions,
   UUID and one unit. Hold this one original frame; do not fabricate success or
   call a second mutation client. Reject all other business mutation paths.
3. While held, assert the modal and draft persist, Confirm stored and Back to edit
   are disabled, and native Back, header Back, modal close and Escape do not
   leave or close the pending review. Record URL including overlay, codes,
   checkbox state, disabled controls and history. A disabled close may be checked
   as disabled; an enabled close is clicked and must be protected. Never force a
   click through a disabled element. Recheck that forwarding count is zero.
4. Revalidate OPEN ownership and forward the **same frame once** to the real
   loopback backend. Correlate the real response to its socket/request ID and UI
   UUID; record exactly one settled accepted response. Wait for Packages stored,
   real receipt contents, and the review overlay's removal. The task query/hash
   must remain intact (only its owned overlay parameter is consumed).
5. Before navigating, perform all authoritative readbacks above. Assert no saved
   package editor/review remains and the persisted assignment draft is consumed.
   One native Back must restore the exact TH origin URL/query/hash, with no extra
   dead review entry. Forward may show a fresh empty task but must not resurrect
   the completed editable group or send a mutation. Refresh that task must also
   remain empty. Preserve screenshots, history and local-draft absence evidence.

Successful completion does not automatically navigate to inventory in the
current UI: it replaces fields with an in-page receipt. The existing View
inventory link remains available. The test must assert that real behavior,
then test native Back to the actual origin, rather than inventing a redirect.

## Session ownership, settlement and restore receipts

Use a newly minted 300-second TEST sign-in ticket, bind the one consumed ticket's
response session ID to the observed authenticated Clerk session, and record
redacted/hashes-only ticket ownership. Never print ticket URLs, tokens, cookies
or storageState. Public-query tokens stay in memory. Do not adopt or revoke a
session lacking proof it came from this ticket. Record owned session IDs only in
ignored local receipts according to the root adapter; publish redacted evidence.

Proposed explicit auth transport caps for root review: one server-side TEST ticket
creation; at most one empty client-bootstrap POST and one exact ticket sign-in
POST; at most 20 combined token, Convex-token and touch POSTs for the proven
session/organisation; at most one owned-session revocation and one unused-ticket
revocation. Maximum 25 auth lifecycle deliveries (separate from the three business
commands). Refuse over-budget/foreign paths or fields, including redirects; do
not broaden caps on a live failure. Exact origin and current adapter compatibility
must be pinned by root before OPEN. No production bootstrap business mutation is
silently authorized by these Clerk-only exceptions.

Track each held/forwarded/settled delivery, transport ID, public path, request UUID,
response and uncertainties. On failure before forwarding, drop the held frame,
close sockets/contexts and mark no assignment delivered. On failure after
forwarding, wait for correlated settlement and perform permitted readbacks; if
uncertain, leave `safeToRestore:false` for root recovery. Do not auto-retry.

Finally close every owned context/browser/socket, revoke only the proven owned
session and revoke the unused ticket if it was never consumed (or record its
expiry), then emit a cleanup receipt. `safeToRestore:true` requires zero pending
frames, zero uncertain deliveries, proven context/browser closure and successful
owned-session cleanup, with exact business-write counts. Root alone stops/restores
its backend and verifies canonical data, SQLite/storage, code counters,
audit/idempotency and derived/scheduled effects against its baseline. Child adds
the root CLOSED/restored receipt and a final read-only absence/readiness check to
its evidence. No cleanup success or package runtime pass is claimed until that
receipt is supplied.

## Offline runner prepared during rehearsal hold

`scripts/ui-loop/stage2/package-runtime.mjs` and its pure
`package-runtime-guards.mjs` implement the narrow readback/assignment phase.
**They have not executed.** Root performs the two fixture creation commands using
its existing adapters; the runner requires their exact settled receipt IDs and
permits only the one assignment delivery. It never calls workflow:list to prove
canonical absence. Root's signed-off OPEN document supplies that assertion and
no-geometric-reservations proof. Seven pure guard cases are prepared in
`package-runtime-guards.test.mjs`; syntax/format checked during the hold. After release, all seven pure tests and
scoped ESLint passed under the shared lock; invoking the runner without a pinned
window exited 1 before authentication. Logs and exact source hashes are in
`output/ui-loop/s2/loop-3/package-guard-checks.json`. No live package runner was executed.

The command shape is `node scripts/ui-loop/stage2/package-runtime.mjs <OPEN-json>
<exact-sha256>`, through the shared heavy wrapper. Neither argument exists for an
authorized Stage 2 run yet. The CLOSED lifecycle rehearsal is not accepted as a
package window. Existing run output cannot be overwritten or auto-retried.

The runner deliberately cannot use the current unreviewed Stage 3 sign-in helper.
It waits for a root-pinned adapter module exporting the existing `withSession`
and `createAccounting` interfaces plus this explicit contract:

- `contract.version = "industrial-ui-owned-session-v1"`;
  `privateTicketBeforeNavigation`, `boundedHandshakeRedirects`,
  `authBudgetEnforced`, `revocationReadback` all true;
  `handshakeContractSha256` equal to root's separately reviewed exact redirect
  contract hash. No generic redirect permission is proposed.
- `withSession(callback, {base, window, accounting, onMutation,
ownershipReceiptPath, authBudget})` uses the existing root transport fences and
  delivers `{page, query, fixture}` to the callback. The query adapter preserves
  successful tenant envelopes. `onMutation` receives the existing
  `{socket,message,send,isLive}` contract; correlated responses feed accounting.
- Before any ticket-bearing navigation, persist the new ticket ID and ownership
  in the supplied per-attempt private0600 receipt. Before callback, record
  `persistedBeforeNavigation`, exact `ticketSessionId`, `observedSessionId` and
  `orgId`. Never infer ownership from only the current page session. Raw secrets
  and ticket URLs do not enter the report.
- After callback or failure, close owned contexts/transports and prove the exact
  owned session revocation/readback. Record `sessionRevocationReadback`,
  `ticketRevocationReadback` (or confirmed already-consumed terminal ticket
  readback), `contextsClosed`, `browserClosed`; failure remains uncertainty.
  The runner cannot claim safeToRestore without both adapter accounting and this
  private receipt. Root independently owns quiescence and canonical restore.

Root can supply a thin aggregation adapter over its reviewed session/accounting
helpers; no new broad fixture framework or altered application behavior is
required. Interface reconciliation with the final root handshake contract is
still pending, and no compatibility claim is made now.
