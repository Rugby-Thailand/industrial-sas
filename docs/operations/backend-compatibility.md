# Backend compatibility during a frontend rollout

The production workflow installs the Convex backend before promoting the frontend. Tabs with an older frontend can remain open after either step. Public validator compatibility is checked by `tests/integration/public-function-contract.integration.test.ts`; passing that check does not prove that a runtime behavior change is compatible.

## Home quick menus

Deploy the preference table, the employee unread-event index and the four Home functions on Convex before promoting the frontend. Verify the index is ready, then launch the installed app at `/th/dashboard`, save a different pin order and check it after reload. Mark an employee notification read in another tab and verify the matching tile and inbox count update together.

Rolling back only the frontend restores the old 404 at the installed start URL. Keep the Home APIs, index and user preferences available during recovery. Retain backend compatibility for at least 30 days after promotion. Before retiring an endpoint, verify seven consecutive days without calls from older clients. Preserve saved preferences across frontend rollback and redeployment.

The browser opts into Purchasing shortcuts with `includePurchasing: true` on `workspace/quickMenus:current` and `workspace/quickMenus:save`. Tabs that omit the field receive the original shortcut catalog. Their saves update the shortcuts they can see while retaining stored Purchasing pins. The same version and receipt checks apply in both cases.

## Storage actions release: optimistic concurrency

This release adds optional version arguments to existing write validators so old requests remain decodable, but edits without an observed version deliberately fail closed. They must not silently overwrite another user's changes.

- `finishedGoods/workflow:saveProduct`: creating a product needs no version. Editing an existing product requires `expectedUpdatedAt` equal to the saved product's current value. Missing or stale values return `VERSION_CONFLICT`. Successful edits advance the token even when the clock has not advanced.
- `finishedGoods/workflow:saveStackingLimits`: saves require the observed `expectedStackable` and `expectedMaxStackLevels` settings. An omitted maximum means no maximum was saved; an unset legacy stackable value reads as false. The validator arguments remain optional so old requests decode, but a missing or changed baseline returns `STACK_SETTINGS_STALE`. The current frontend retains dirty drafts and offers **Load current limits** before another save. Old tabs must keep a copy of unsent values and reload the frontend before saving; a frontend rollback temporarily makes unversioned stacking edits unavailable.
- Storage zone and position edits use the current record revision. Missing or stale edit revisions return `VERSION_CONFLICT`. Existing records without a stored revision get the server's legacy revision, which is included in reads. Schema fields remain optional; a destructive data migration is unnecessary.
- Saved job-ticket corrections are a new API. They always require the observed `expectedVersion` and return `STALE_REVISION` when the ticket changed. Corrections update metadata and its audit history, not inventory quantities or placement.
- Bulk job-ticket remapping accepts an optional complete `expectedVersions` list. The new frontend always sends it and checks every selected record before any write. The previous frontend's existing remap contract is retained during rollout.

A mutation's successful request identity is checked before live-version and occupancy checks. Retrying the same successful command returns its recorded result; reusing its identity with a different payload is refused. Failed requests retain their editable draft and can be reviewed or retried.

## HR staged period close and payslip payloads

- `hr/periodClose:begin|advance|publish|cancel`, `hr/periods:draftEmployeesPage` and `hr/periods:versionRowsPage` are new. `hr/periods:exportCsv` gains an optional `cursor`; an old tab that ignores `continueCursor` downloads only the first part of a version above 2,000 rows, so reload before exporting large versions. `hr/periods:close` was a deprecated shim and is removed by the prelaunch structural release below; current callers use `hr/periodClose:begin` (see [hr-period-staged-close.md](hr-period-staged-close.md)).
- The preview's `LIMIT` view is gone; large drafts answer `PAGED` and in-progress closes answer `CLOSING`. Old tabs render neither and must reload.
- Payslip bytes move to `hrPayslipPayloads`; legacy rows answer `PAYSLIP_SOURCE_MIGRATION_PENDING` until the [payload migration](hr-payslip-payload-migration.md) has run.

## User-visible migration and rollback

An already open old tab can read existing data and create products, but its unversioned product or layout edit is refused. The user needs to load the new frontend, restore or retain their draft, inspect the current saved values, and retry with a current token. The new product editor explicitly handles persisted drafts that predate version tokens and offers a comparison before merging changed fields or loading the saved product. Do not imply that refreshing an in-memory-only legacy layout draft preserves it; keep a copy of those entered values before reloading.

Promote the matching frontend promptly after the backend. If promotion fails, keep safe refusal in place rather than bypassing concurrency checks. A frontend rollback to code that omits edit versions temporarily makes those edits unavailable; reads remain available. Roll forward the matching frontend to recover editing. Do not remove schema fields or public functions as an incidental rollback.

## Purchasing supplier dispatch (slice 4)

Additive only. Deploy the `procurementDispatches` table and its indexes with the functions before promoting the frontend.

- `procurement/dispatch:release|retry|reconcile|acknowledge|listExceptions` are new and gated by `procurement.order.release` and the `procurement` entitlement. Release records a queued send; only provider acceptance or manual-send evidence issues a revision.
- `procurement/orders:get` and `orders:listQueue` add an optional `delivery` summary and `deliveries` history; `get` adds an optional `issued.method`. `procurement/policy:saveSupplier` accepts an optional `contactEmailVerified`, and `policy:overview` adds an optional `contactEmailVerified`. `orders:getForRelease` lets a releaser open an order with an assigned or recoverable dispatch under the module entitlement. An old tab ignores the new fields and keeps working.
- `procurement/orders:saveRevision` now refuses `DISPATCH_UNRESOLVED` while a send is queued, in flight or uncertain, and `orders:cancelDraft` refuses `DISPATCH_IN_PROGRESS` during a live provider attempt. An old tab shows these as an unknown refusal and keeps the draft; reload to see the send.
- `orders:recordManualSend` keeps its arguments and result. It records or settles the revision's send so manual evidence and provider acceptance share one finalization step. The command refuses manual-send evidence while a provider send is queued, in flight, or uncertain.

A purchasing policy administrator can confirm the supplier’s exact email via `procurement/policy:saveSupplier`. Read the current supplier with `policy:overview` and submit its version, existing details, explicit contact email, and `contactEmailVerified: true`. Changing the address invalidates its verification. Purchasing settings (slice 5) offer the same operation.

The dispatch keeps its original verified recipient and delivery key through retries. A missing provider status leaves the send uncertain. Only an authoritative rejection of the completed attempt, or a definitive failure from the original worker, can make that send retryable again. If the assigned owner loses purchasing release access, the next eligible releaser to recover the dispatch takes ownership. The original releaser remains the owner of its release request ID.

No provider is configured: the production transport refuses every send as `PROVIDER_NOT_CONFIGURED` without a network call, so a release ends as a failed send whose next step is a manual send. Enabling delivery requires a provider that deduplicates by revision key, a verified sender, and evidence from a provider test destination. Rolling back the frontend hides Send to supplier; queued or uncertain sends stay visible to their owner after roll-forward.

## Purchasing automatic release (slice 5)

Additive only. Deploy the `procurementReleaseRules`, `procurementDispatchPauses`, `procurementReleaseLedgers` and `procurementReleaseDecisions` tables, the new order and receiving event indexes `by_orgId_supplierId_receivingStatus_updatedAt` and `by_orgId_orderId_kind`, and the optional `procurementSuppliers.dispatchOptIn` and `procurementDispatches.automatic` fields with the functions before promoting the frontend. Run `procurement/provision:enableForOrganization` again for each pilot organization so a seeded administrator gains `procurement.release.manage`.

- `procurement/releaseRules:overview|decisions|publishRule|setPause` are new, gated by `procurement.release.manage` and the `procurement` entitlement. Publishing an enabled version or resuming dispatch also needs the organization's policy owner or `procurement.policy.manage`; an enabled version requires a WOULD_RELEASE decision for the same scope and settings.
- `procurement/requests:access` can now also return `procurement.policy.manage` and `procurement.release.manage`, so settings-only members enter Purchasing. An old tab ignores codes it does not know.
- `procurement/policy:saveSupplier` accepts an optional `dispatchOptIn` (omitted keeps it), and `policy:overview` adds an optional `dispatchOptIn`. Both settings overview queries accept an optional `supplierNamePrefix`. `procurement/orders:get` and `orders:getForRelease` add an optional `automaticRelease` decision. An old tab ignores the new fields; an old supplier editor never sends `dispatchOptIn`, so it keeps the opt-in.
- `procurement/dispatch:release` and `dispatch:retry` now refuse `DISPATCH_PAUSED` while the organization or the order's supplier is paused, and the worker fails a queued send as `DISPATCH_PAUSED` (nothing reached the provider; the owner retries after resume). An old tab shows the refusal as unknown and keeps the order unchanged.
- `procurement/orders:authorize` keeps its arguments and result. While there is an active organization release rule, it schedules `procurement/autoRelease:evaluate` with the rule versions and any pause at authorization. The worker rechecks the authorizer's release grant.

Automatic release stays OFF until an organization publishes a rule. Enable it in this order: publish the organization rule and the first supplier's rule as dry runs, review the recorded decisions and failed-send recovery with the policy owner, then publish enabled versions. Pause the organization in settings to stop new claims and new automatic queuing at once; sends already claimed still settle and reconcile. Rolling back the frontend hides the settings page and decision display; rules, pauses and the decision log stay in force, so pause before a rollback if the team will not be able to see automatic sends.

## Purchasing warehouse destinations and receipt references (pre-release)

Purchasing has not been deployed, so these changes replace validators and fields in place instead of expanding them. The snapshot refresh recorded them with `ACCEPT_BREAKING_PUBLIC_CONTRACT` because no `procurement/*` function is in the released snapshot. If Purchasing ships before this change, it needs an expand/migrate/contract plan instead.

- A request's destination is a warehouse: `procurement/requests:createDraft` and `updateDraft` require `destinationWarehouseId`, `procurementRequests`, `procurementRequestRevisions`, `procurementDemandLines` and `procurementOrders` store it with the warehouse's name, and request details and the buyer's demand return both. The new `procurement/requests:destinations` lists the active warehouses the requester's scope reaches. `procurement/orders:createDraft` no longer takes a typed `destination`; the order takes its requests' one warehouse and refuses `DESTINATION_MISMATCH` for mixed warehouses. An inactive or out-of-scope warehouse is refused as `DESTINATION_UNAVAILABLE`.
- Warehouse-scoped members reach only their warehouses' requests, demand, orders, receipts, review exceptions, sends and Finance records. Others read as missing (`null` or `NOT_FOUND`) and are left out of lists. New indexes: `procurementDemandLines.by_orgId_destinationWarehouseId_state_approvedAt`, `procurementOrders.by_orgId_destinationWarehouseId_status_updatedAt` and `by_orgId_destinationWarehouseId_receivingStatus_updatedAt`. The dispatch worker refuses a claim as `RELEASER_UNAUTHORIZED` once the owner's scope no longer reaches the order.
- `procurement/receipts:record` requires `deliveryReference` and accepts an optional `separateDelivery`. A reference the order already recorded, compared without case or spacing differences, is refused as `DUPLICATE_DELIVERY` unless `separateDelivery` is true. Receipt events return `deliveryReference` (index `procurementReceivingEvents.by_orgId_orderId_deliveryKey`). A `separateDelivery` confirmation also needs the new optional `expectedVersion`, the receiving version the receiver reviewed (`FIELD_INVALID` on `expectedVersion` without it), and a stale one is refused as `STALE_REVISION`, so a second identical confirmation under a fresh request ID cannot book the delivery twice. An ordinary receipt still omits the version, so an unanswered one replays after a reload.
- A buyer may resolve an open review exception whose owner is no longer an active member with `procurement.sourcing.manage`, taking it over. `receipts:listExceptions` lists those exceptions too (index `procurementReceivingExceptions.by_orgId_state_createdAt`), receiving details mark them `takeoverAvailable` for such a buyer, and the resolution audit records `ownerUserId`.
- `procurement/orders:authorize` checks the preparer of the revision being authorized and refuses `REVISION_LIMIT` when the pending change has more revisions than one complete read. The approval envelope also compares the rounded amounts the orders state, so a split order can move to `REAPPROVAL_REQUIRED` where the exact comparison alone fitted.
- `procurement/receipts:correct`, `receipts:cancelOutstanding` and `receipts:resolveException` require `expectedVersion`, the receiving balance version the command was opened with, and refuse a stale one as `STALE_REVISION` after the exact-replay check. Receiving details (`receipts:get`, `finance:get` and the `receiving` part of `orders:get`) return that `version` (the optional `procurementOrders.receivingVersion`, bumped whenever receiving progress is recomputed), so a renewed request ID cannot repeat a cancellation or correction made since. `receipts:record` checks the version only with `separateDelivery`; its delivery reference stays the business uniqueness check.
- `procurement/requests:createDraft` keeps its arguments and result. The request it creates now stores the create's `creationRequestId` and argument fingerprint (`creationRequestHash`, both optional; new index `procurementRequests.by_orgId_creationRequestId`), as orders and receipt events already do. A create resent after its 30-day idempotency receipt expires replays to that request instead of adding a second draft; other details or another member under the same request ID refuse `REQUEST_ARGUMENT_CONFLICT`. Requests created before this change have no creation identity and rely on the receipt alone. Every Purchasing command a browser offers to resend after a reload is protected this way or by its expected version (`updateDraft`, `submit`, receiving commands), so a resend past its receipt is replayed or refused, never applied twice.
- A replayed command, from a live receipt or from durable business state, answers its result only while the actor still reaches it: a request, order, receipt event, review exception or send at a destination in the actor's current scope, and for a requester their own request. Otherwise it refuses as a fresh attempt would: `NOT_FOUND` (field `sources.0` for `orders:createDraft`) or `DESTINATION_UNAVAILABLE` for `requests:createDraft`. An approval decision replays, whatever the approver's scope, only while `approvals:getAssigned` would still show the request to them: its current revision is routed to them directly or through a delegation that is active now. A revoked delegation's replay refuses as `NOT_FOUND`.
- The approval envelope splits a shared order line's rounded amount over the net (post-cancellation) units of every source on the line, not only the request being checked, so a cancellation on one request moves the rounding to the others where it now falls.
- `procurementReceivingExceptions`, `procurementDispatches` and `procurementReleaseDecisions` store the order's `destinationWarehouseId` (new indexes `by_orgId_destinationWarehouseId_state_createdAt`, `by_orgId_destinationWarehouseId_attention_updatedAt` and `by_orgId_destinationWarehouseId_evaluatedAt`). `receipts:listExceptions` and `dispatch:listExceptions` read each scoped warehouse's range and page past rows the viewer may not take over, up to 300 rows per range, before applying the list bound. Pages advance by the sort time and the `_creationTime` tie-breaker, so rows sharing one timestamp never stall a scan. A scoped viewer's own exceptions, sends and requests (`requests:listMine`) are read per warehouse through the new indexes `procurementReceivingExceptions.by_orgId_ownerUserId_destinationWarehouseId_state_createdAt`, `procurementDispatches.by_orgId_ownerUserId_destinationWarehouseId_attention_updatedAt` and `procurementRequests.by_orgId_requesterUserId_destinationWarehouseId_updatedAt`, so records at warehouses they lost never crowd them out. A send whose owner's scope no longer reaches the order's destination is recoverable by a releaser who reaches it, matching the worker's `RELEASER_UNAUTHORIZED` refusal and the receiving-exception takeover. `releaseRules:decisions` lists only decisions on orders the release manager's scope reaches, and every decision (there and on `orders:get`) leaves out repeat-order basis orders outside the viewer's scope.
- `procurement/policy:approverOptions` is new, gated by `procurement.policy.manage`: the active members who hold `procurement.approval.decide`, by name, for the Approval rules section in Purchasing settings. That section maintains rules and the policy owner through the existing `policy:saveRule` and `policy:setPolicyOwner`; `saveRule` can refuse `ACTIVE_RULE_LIMIT`. It finds members through the grant's role indexes (at most 500 role grants read), never a whole-organization read, answers up to 100 by name, and accepts an optional `search` that narrows them by name; `isDone` is false when more match, and the settings editors then offer the search.
- A submitted route (`procurementRequests.route` and `procurementRequestRevisions.route`) stores the optional `ruleConditions`: the matched rule's version, priority, department, category, currency and spend bounds at submission. Rules are still edited in place; the frozen conditions explain the original routing.
- `procurement.order.release` opens the Purchasing sidebar entry, as it already opened the hub. The sidebar, the hub gate and `procurement/requests:access` share one entry-grant list.

### Purchasing queue rollout

The buyer queue starts with orderable demand and actionable orders. Its separate
continuations and filters are optional. Receiving and Finance accept an optional
cursor and can return an empty page with a continuation. Follow it to reach
the remaining scoped records. For each organization, run the internal
`procurement/receipts:backfillLegacyReceivingStatus` mutation with its `orgId`
until `isDone` is true. It derives receiving progress from current allocations,
exceptions and pending amendments. Each completed batch leaves the legacy
index, so interrupted batches can be retried.

Buyers with sourcing permission can withdraw an open quantity on an approved
request at a destination in their scope. The confirmation records the reviewed
balance, units, actor and reason. Existing allocations remain on their orders.

## Reviewing the function snapshot

After reviewing every changed validator and its runtime behavior, refresh the snapshot with:

```sh
UPDATE_PUBLIC_CONTRACT=1 pnpm exec vitest run --project integration tests/integration/public-function-contract.integration.test.ts
```

A removed function, narrowed argument, newly required argument, or incompatible result shape needs an explicit expand/migrate/contract plan before accepting a breaking snapshot. Do not set `ACCEPT_BREAKING_PUBLIC_CONTRACT` just to make the test pass. Keep old callers supported until their migration is complete, or document a deliberate fail-closed runtime policy and the recovery path as above.

## Contract release: uncalled compatibility queries (2026-11-09)

The current frontend, scripts and documented operations no longer call these public queries. Each one only served tabs loaded before the replacement shipped, and each read a whole warehouse or duplicated a current query:

| Removed function                           | Last frontend caller removed                                                                  | Current replacement                                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `finishedGoods/jobScans:searchLocations`   | #55, 2026-10-10                                                                               | `finishedGoods/jobScanLocations:*` paged location readers |
| `finishedGoods/workflow:stackOptions`      | #86, 2026-10-13 (dead ref remained)                                                           | `finishedGoods/workflow:stackChoices` and `stackPreview`  |
| `hr/access:current`                        | #89, 2026-10-13                                                                               | `hr/access:display`; the client derives the business date |
| `storageLayouts/locationCatalogue:list`    | never queried; dead ref removed in #133                                                       | `storageLayouts/locationCatalogue:page`                   |
| `storageLayouts/catalogue:getStorageFloor` | never called by any frontend, script or operator doc on `main` (added 2026-08-21)             | `storageLayouts/catalogue:getStorageBuildingLayout`       |
| `finishedGoods/workflow:list`              | never subscribed on `main`; `fgRefs.list` (since 983fb5a6, 2026-09-19) was only a type source | `finishedGoods/catalogue:page`, `catalogue:summary`       |

The caller inventory (rerun 2026-11-09 after review, including `git log -S`/`-G` over `src/` and `scripts/` history) searched `src/`, `scripts/`, `convex/`, tests and docs for generated `api.*` references and literal `module:function` names. A tab that still runs a frontend from before those releases receives a missing-function error for that read and must reload. No document, schema field, write or audit record changes. The snapshot was refreshed with `ACCEPT_BREAKING_PUBLIC_CONTRACT="backend-compatibility.md#contract-release-uncalled-compatibility-queries-2026-11-09"`.

`hr/periods:close` had its final frontend caller removed on 2026-11-02 and is retired by the prelaunch structural contract release below.

## HR foundation employee and logo protocols

`hr/setup:saveEmployee` accepts optional `replaceOrgFields: true`. The group is exactly
`branchId`, `departmentId`, `positionId`, `levelId`, `employmentType`, and
`probationEndDate`. With the marker, supplied values replace that group and omitted
members are cleared. Without it, each supplied member updates independently and each
omitted member retains its saved value. A create has nothing to retain. Both modes
validate the effective values before persistence: tenant references, newly selected
inactive masters, dates, and ACTIVE assignment requirements still apply. Current
inactive references may be retained, including by legacy omission. An unrelated old-tab
name edit therefore neither loses assignments nor demands that the old tab supply new
fields. This marker does not change replacement semantics for the pre-existing employee
fields. Employee `expectedVersion` and request-id replay checks remain in force.
The pre-existing provisional exception for already ACTIVE, unassigned legacy employees
is unchanged; this protocol correction does not approve that product policy.

`hr/org:getCompanyLogo` keeps its `null` absent result and image fields, and adds
`revision: { id, version }` for a present logo. `id` is the `hrCompanyLogos` row ID;
`version` is its positive integer write revision. `hr/org:saveCompanyLogo` accepts
optional `expectedRevision: null | { id, version }`. New clients always send it:
`null` means observed absent; a present token must match both identity and revision.
Both replacement and removal compare before changing the logo or profile `hasLogo`.
Row identity prevents delete/recreate ABA even though a recreated row starts at version 1.
A stale, missing-present, or mismatched token returns `LOGO_STALE`; an invalid numeric
revision returns `LOGO_REVISION_INVALID`. Registered validators reject wrong token shapes.
Exactly one upload pair or remove form is still required (including the P3 partial-upload
refusals). These remain separate profile and logo commands; logo writes never advance
profile version or stamps. Refusals may add a denied audit event, but do not change logo
or profile metadata. Successful replays are resolved before checking the current revision
and neither resurrect deleted images nor remove later replacements.

Legacy logo commands without a token decode, but can only create while currently absent
or remove an already absent logo. They cannot overwrite or delete any existing logo.
Old tabs must retain a copy of their chosen file, load the current frontend, inspect the
current logo, then explicitly choose the upload/removal again. A frontend rollback keeps
these safe refusals. The current UI pins the intent revision before file reading and
through uncertain retries; query refresh and remount cannot silently rebase a pending
command. A stale upload retains its selected bytes in the mounted editor and requires
**Apply selected file to current logo** after reviewing the current preview. A full reload
does not persist the selected image bytes; an uncertain request can be reconciled through
the existing request recovery flow. Profile text drafts remain independent.

## Prelaunch structural contract release (2026-11-10)

Breaking interfaces and data resets are allowed by the current prelaunch scope;
backward compatibility and preservation of unused seed data are not product
requirements. No reset is needed or performed by this slice. The obsolete
`hr/periods:close` shim joins the six proved-uncalled reads removed in this
release. Current one-click and staged callers use `hr/periodClose:begin`; its
review fingerprint, stale check and replay semantics remain tested.

The October deployed-field snapshot and its exact-validator freeze test are
retired. Current schema contracts, tenant/index rules, registered function
validators, seed tests and codegen freshness remain mandatory. A future schema
change can use an explicit fresh-environment/reset cutover instead of retaining
obsolete fields merely to satisfy that snapshot. Meaningful immutable HR
history remains a current domain requirement. Existing migrations/fallbacks
with uncertain live dependencies are not silently executed or deleted.

## Reviewed job ticket deletion

The delete mutation accepts the previous IDs-only request shape so a tab can replay an already committed deletion after losing its response. A fresh IDs-only request receives `STALE_REVISION` and preserves every selected ticket. During a mixed deployment, refresh the frontend and review the current selection before confirming again. A frontend rollback requires restoring a version-aware frontend to initiate new deletions. Rows created before ticket versioning use initial version 1.
