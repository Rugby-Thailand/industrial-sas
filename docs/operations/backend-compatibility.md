# Backend compatibility during a frontend rollout

The production workflow installs the Convex backend before promoting the frontend. Tabs with an older frontend can remain open after either step. Public validator compatibility is checked by `tests/integration/public-function-contract.integration.test.ts`; passing that check does not prove that a runtime behavior change is compatible.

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

## Reviewer notices (UX-032)

Reviewer work (`LEAVE_SUBMITTED`, `CORRECTION_SUBMITTED`) lives in `hrReviewNotices`, bound to the reviewer's user. Every read (`hr/notifications:reviewList`), mark (`reviewMarkOne`) and badge count (`unreadSummary.counts` for those events and the new `reviewTotal`) re-checks the reviewer's current access with the same rules as the review queues: team review, the employee's site, the reporting line for supervisors, and never the employee's current or former account. Revoked roles or sites, a changed supervisor or a relinked employee record therefore hide the notice without deleting it; restoring access shows it again. Decisions, withdrawals and HR adjustments resolve every copy.

An earlier local build stored these events in `hrNotifications` against the reviewer's employee row. That schema variant (the two event literals, `subjectEmployeeId`, `businessDate`, `resolvedAt` and `by_orgId_resourceId_event`) stays deployed: such rows are never created now, are filtered out of `list` and of the employee's own badge counts, and are still resolved when their request is decided. Do not purge them as a rollback step.

Compatibility:

- `unreadSummary.total` keeps its original meaning (the employee's own notices), so an older client's Notifications badge matches the list it can show. Current clients add `reviewTotal` (absent on older servers, treated as 0).
- An older frontend never shows reviewer notices: its `list` call no longer returns them. Rolling a frontend back therefore only hides the To review view; reviewers still have the live queues.
- A replayed `reviewMarkOne` re-checks the reviewer's live access and answers `NOT_FOUND` once it is gone. The employee's own `markOne` and `markAll` never touch legacy reviewer rows. `list` and `reviewList` report `hiddenOnPage`, so a page whose rows were all withheld is not shown as an empty list; a badge read that reached its cap stays "at least" after filtering.
- When nobody closer can review, HR administrators are found through bounded indexed reads (each at most 200 rows in keyset batches): every holder of an administering role, kept when org-wide or scoped to the site; and, when that read is not exhaustive, the site's scoped members holding such a role plus active org-wide members holding one (the additive `memberships.by_orgId_status_scopeMode` index). Grants scoped to other sites therefore never use up the org-wide lookup. Every submission's audit row records `reviewersNotified`; when nobody was found and the bounds stopped the search before every path was read, it adds `reviewerSearchComplete: false` (the request still waits in the live queues).
- Resolution reads a request's unsettled notices only, through `hrReviewNotices.by_orgId_resourceId_event_resolvedAt` (which replaces the unreleased `by_orgId_resourceId_event` on that table; its prefix serves the same reads), up to 500 per transition in batches. Reads never depend on that write finishing: a notice counts as unread, and shows in the unread view, only while its request still awaits a decision at the version in the notice's key, so a request decided with a larger backlog (or replayed) is settled for every reader at once. Nothing is deleted. Legacy `hrNotifications` copies are settled newest first.
- The employee's own unread count (`list.unreadCount`), the Home badge (`unreadSummary.total`) and `markAll` all read the same own-event index (`by_orgId_employeeId_unread_event_createdAt`), so legacy reviewer rows stored against the employee never fill a bound: `list` counts up to 500 own notices and says "at least" beyond.
- To stop creating reviewer notices without touching data (for example during an incident), set `HR_REVIEW_NOTICES_DISABLED=true` on the deployment. Existing notices keep resolving and stay live-checked. Remove the variable to resume.
- Retirement, if ever needed: stop creation as above, wait until no client calls `reviewList` for seven days, then remove the frontend view. Keep the table and the `hrNotifications` variants; schema removal needs its own expand/migrate/contract plan.

## Leave review queue filters (UX-141/142)

`hr/leave:queuePage` gains optional `warehouseId`, `type` and `search` and now orders by leave start. Its paging cursor is bound to those criteria, so a cursor an older tab minted under the previous (criteria-free, submission-ordered) queue answers `reset`, and the client starts again at page 1 rather than paging a different order. A site filter whose grant was revoked answers `SITE_UNAVAILABLE`; without a filter the revoked site's requests simply stop appearing. `hr/leave:reviewContext` is new and read-only. Current clients keep Approve/Return/Confirm/Keep unavailable until a request's context has loaded, and while it is refused; an older tab without it keeps its earlier behavior until reloaded.

## Approvals inbox (UX-028)

`/hr/approvals` and `hr/review:approvalsPage` are new. The page chains the existing leave queue and day review queue (`leaveQueueScan`, `reviewQueueScan`) with a cursor that names its source; a cursor from another type selection or a malformed one answers `reset`. `/hr/review` and `/hr/leave/review` and their records keep working as deep-link targets, search results and Home tiles; the sidebar folds them into the single Approvals row.

`workspace/quickMenus:current` gains an optional `catalog`. Keys added after a client's catalog (`QUICK_MENU_KEY_SINCE`: `hr.approvals` since 2) are left out of `availableKeys` and `pinnedKeys` for that client, so an older Home that cannot draw the Approvals tile never receives it. Stored pins are kept; an older client that saves its menu simply does not include the new tile. `hr/review:summary` adds `leavePending` and `cancellations` beside the existing `leave` total.

For Today (UX-134) it also adds `leaveComplete` and per-range correction counts read through the additive `hrCorrectionRequests.by_orgId_status_businessDate` index: `window` with `correctionsInWindow`/`correctionsInWindowComplete` (the Approvals default 14 days ending today), `earlierCorrections` (`from`, `to`, `count`, `complete`: the adjacent 31 days before, the most one queue range reads) and `olderCorrections` (`null`, or the 31-day range from the earliest older correction the reviewer may decide, `known: true`; or the adjacent older range with `known: false` when a bound stopped the search — never a number). Each Today link opens exactly its range, and the ranges never overlap. A correction is counted only when the unfiltered queue would list its day for this reviewer, through the same `queueEligibility` test the queue applies (an administrator's active sites or a supervisor's reports, employment in the range and on the day, live review access), and only while its day still holds it as the pending request. A count read up to its bound is worded "at least N"; a zero that could not be confirmed is shown as a "Check …" link to the same range, never "Nothing waiting". The legacy `corrections` total and `complete` keep their meaning for older clients. The Approvals type chips no longer show counts: the live totals are not scoped to that list's site, search or days.
