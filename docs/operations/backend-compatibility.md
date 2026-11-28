# Backend compatibility during a frontend rollout

The production workflow installs the Convex backend before promoting the frontend. Tabs with an older frontend can remain open after either step. Public validator compatibility is checked by `tests/integration/public-function-contract.integration.test.ts`; passing that check does not prove that a runtime behavior change is compatible.

## AI usage and leave review reads

AI usage access, reports, and dimension lookups accept an optional `expectedClerkScope` containing the Clerk organization and user IDs the frontend last observed. The backend compares both with the authenticated session before reading report data. A scope mismatch stops the read. `aiUsage/reports:summary` also accepts a retry key so an explicit retry can issue a fresh read. Old tabs may omit both arguments and keep their existing authorization checks.

`hr/leave:preview` accepts an optional `reviewAttempt`. The current client sends a new value for every review so a repeated draft takes a fresh read. The server continues to validate submissions against the existing preview hash. The attempt value has no role in that hash and is never stored.

Deploy the backend first, then the frontend. If the frontend rolls back, leave the additive validators deployed so tabs already running the new frontend can finish their work. Neither change requires backfilling tenant data.

## AI usage saved report views

`aiUsage/views:create` and `aiUsage/views:get` and the `aiUsageReportViews` table (indexes `by_orgId_viewKey`, `by_orgId_createdByUserId`) are new and additive. No existing table, validator or function changes, and no backfill is needed. Both functions use the existing `aiUsage.read` gate and the optional `expectedClerkScope` precondition; a view key resolves only through the organization-scoped index. `create` also takes `expectedTimezone`, optional in the validator so the published contract only grows, but required at runtime: a missing or different value returns `VIEW_TIMEZONE_CHANGED` and stores nothing.

Deploy the backend first, then the frontend. A frontend running before this release ignores the unknown `view` query parameter and opens the standard report. If the frontend rolls back, keep the table and both functions deployed: saved links then open the standard report until the frontend returns, and no stored view is lost. Do not drop the table as an incidental rollback; retiring views needs its own expand/migrate/contract plan and a check for remaining links.

`aiUsage/reports:operations` (the CSV page reader) gains an optional `expectedTimezone`. The current client sends the timezone its export froze; a different organization timezone answers `{ error: "TIMEZONE_CHANGED" }` for that page instead of reinterpreting the dates. Older clients omit it and keep their existing behavior.

## AI usage exact breakdown (day revisions)

`aiUsageDayRevisions` (16 shards per organization and UTC day, index `by_orgId_utcDay_shard`) and the read-only queries `aiUsage/reports:breakdownPage` and `aiUsage/reports:breakdownRevisions` are additive. The ingest projection (`applySummaryDelta`) and an applied `aiUsage/rebuild:day` now also advance the day's revision in the same transaction; no metric, cost or existing row changes. A missing revision row means revision 0, so no backfill is needed: the first write after deployment creates it, which a reader then detects as a change.

Deploy the backend first, then the frontend; an older frontend never calls the new queries. Every AI usage write now also advances one revision shard chosen by its summary key; concurrent writes conflict on it only when their keys share a shard (writes to one key already conflict on its summary row) and Convex retries them. No concurrent load test was run; watch AI usage mutation retries after the rollout. No production performance has been measured. To roll back, roll back the frontend first and keep the backend: a backend whose writes no longer advance revisions would let a newer frontend validate a read that a write changed. Keep the table; it holds no tenant content beyond day numbers and counters.

## AI usage grouped runs (server-side grouping)

`aiUsageGroupedRuns` and `aiUsage/groupedRuns:start`, `:step` and `:page` are additive and unreleased; see [the plan](../plans/ai-usage-server-grouping-2026-11-28.md). A run belongs to the member who started it in that organization and uses the existing `aiUsage.read` gate and Clerk scope precondition; anyone else gets `NOT_FOUND`. Runs expire 15 minutes after they start, each member keeps at most three live runs (a new one evicts the oldest), and a start deletes up to 20 of the member's expired runs. Each step reads at most 100 detail rows and rewrites its run document, which holds at most 500 groups. Deploy the backend before any frontend that uses runs; rolling back the frontend leaves each member's last runs until they expire and are removed by a later start. Do not drop the table as an incidental rollback.

## Home quick menus

Deploy the preference table, the employee unread-event index and the four Home functions on Convex before promoting the frontend. Verify the index is ready, then launch the installed app at `/th/dashboard`, save a different pin order and check it after reload. Mark an employee notification read in another tab and verify the matching tile and inbox count update together.

Rolling back only the frontend restores the old 404 at the installed start URL. Keep the Home APIs, index and user preferences available during recovery. Retain backend compatibility for at least 30 days after promotion. Before retiring an endpoint, verify seven consecutive days without calls from older clients. Preserve saved preferences across frontend rollback and redeployment.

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
