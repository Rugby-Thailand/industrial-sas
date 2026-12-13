# Module map

Where a change belongs, what each area may import, and which tests prove its rules. This page describes the code as of 2026-12-04; when a row stops being true, fix the row.

## Layers and allowed imports

| Area                                                                                                                | Owns                                                                                                                                                 | May import at runtime                                                                                                   | Enforced by                                                                     |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `convex/model/**`                                                                                                   | Pure domain rules shared by UI and backend: validation, arithmetic, parsing, decisions over supplied values ([README](../../convex/model/README.md)) | Only other `convex/model` modules. One type-only exception: `finishedGoods/scanning.ts` uses generated `Doc`/`Id` types | `tests/integration/module-boundaries.integration.test.ts`                       |
| `convex/<feature>/schema/*.ts`, `convex/aiUsage/schema.ts`                                                          | Table definitions and stored/argument validators, composed by `convex/schema.ts`                                                                     | `convex/values`, `convex/server`, `convex/lib/tenantTable`, model types                                                 | Codegen and the schema export comparison in review                              |
| `convex/<feature>/*.ts`                                                                                             | Authorized queries, commands and their transactions; registered functions are the public API (`tests/fixtures/public-contract.ts`)                   | `convex/lib`, `convex/model`, own feature modules, feature entry files and reviewed edge exceptions                     | `public-function-contract`, `public-api-registered-coverage`, `pnpm arch:score` |
| `convex/lib/**`                                                                                                     | Tenant isolation (`tenantFunctions`, `tenantDb`), authorization, idempotency, pagination                                                             | `convex/model`, other `convex/lib`; `tenantFunctions` must not reach the projection modules                             | `authorization-enforcement`, `tests/isolation/**`, `module-boundaries`          |
| `convex/lib/{inventoryWriter,finishedGoodsSummary,searchIndexWrites,zoneOccupancy,zoneSurfaces,warehouseTotals}.ts` | Inventory projections, owned by finished goods and storage layouts                                                                                   | `convex/lib`, `convex/model`                                                                                            | `inventory-writer`, `module-boundaries`, the finished-goods and storage suites  |
| `src/lib/convex/*Api.ts`                                                                                            | Typed client references (`clientRef`) per feature                                                                                                    | `convex/_generated/api`                                                                                                 | TypeScript                                                                      |
| `src/features/<feature>/**`                                                                                         | Screens, drafts, data adapters for one feature                                                                                                       | `src/components`, `src/lib`, `src/hooks`, `convex/_generated`, `convex/model`; other backend modules **type-only**      | `module-boundaries` (frontend rule), `pnpm check:graph`, `pnpm arch:score`      |
| `src/lib/browser`, `src/lib/navigationGuard.ts`, `src/hooks/useWorkflowStep.ts`, `src/components/navigation`        | History ownership and Back behavior                                                                                                                  | Leaf `appHistoryMarkers` ← `navigationGuard` ← `history` ← `appHistory`; no runtime cycle                               | `module-boundaries` (cycle rule), caller tests                                  |

## Job-scan and public registration boundaries

ESLint keeps `src/features/finishedGoods/jobScan` private, including
its types. Permitted external entry points are:

- **Route screens:** `src/app/[locale]/(desktop)/finished-goods/scan/page.tsx` may import `JobScanScreen`, and `src/app/[locale]/(desktop)/finished-goods/scan/records/page.tsx` may import `JobScanRecords`.
- **Read-only warehouse location picker:** `src/features/finishedGoods/FinishedGoodsCatalogue.tsx` and `src/features/storageLayouts/StorageLocationCatalogue.tsx` may import `WarehouseLocationLookup` (`src/features/finishedGoods/jobScan/WarehouseLocationLookup.tsx`). Both catalogues reuse the same read-only picker (`allowUnmapped={false}`, `allowRegistration={false}`) instead of duplicating warehouse location lookup UI. Reuse this entry when a workflow needs read-only warehouse location lookup, but keep the ESLint allowlist under deliberate review before adding any new caller.

Barcode consumers share `classifyTicketBarcode` directly from
`convex/model/finishedGoods/jobScans`; they do not depend on ticket drafts.

Public Convex registrations use `queryWithOrg`, `mutationWithOrg` or
`actionWithOrg`, including local factories such as `storageBuildingQuery`.
The guard audits named imports of raw constructors from `convex/server` and
`convex/_generated/server`, and confines their use to exact registration owners.
ESLint rejects namespace imports and raw constructor re-exports, including
specifiers with `/./` or `//` segments. `module-boundaries` resolves every
import path, so it also catches static, namespace and dynamic (string or
template) access outside exact owners, and re-exports from an exact owner.
Convex sources must be TypeScript (only the root `convex/_generated` is exempt), so no `.js` entry escapes these checks. Named `internal*` constructors and type-only imports remain
allowed. The sessionless ingress exceptions are:

- `convex/lib/clerkWebhook.ts#clerkWebhook`: verifies the Clerk webhook signature.
- `convex/customerLine/transportWebhook.ts#lineWebhook`: resolves the OA from its opaque route key, then verifies the raw-body signature and destination before applying events.
- `convex/staffLine/webhook.ts#staffLineWebhook`: the same checks for the Staff LINE OA (`/webhooks/staff-line/<key>`), with the `staffLine` entitlement required.

`convex/customerLine/transport.ts#connectPrimary` and `#testConnection` use the raw action context to call internal authorization and persistence across LINE API requests. Both require the active tenant actor and the LINE settings grant. The final mutation rechecks the actor and connection before recording setup. The exact registration owner test covers these actions. The authenticated internal `connectAdditional` action registers a separate account with its own webhook and credentials without changing the primary account shown in v1.

`convex/staffLine/transport.ts#connect` and `#remove` follow the same pattern for the Staff LINE OA: they require the active tenant actor, `staffLine.manage` and the `staffLine` entitlement, and the final mutation rechecks the actor before writing the global route claim.

`convex/staffLine/menus.ts` is internal only. It keeps per-user rich menus on the organization's Staff LINE bot in step with each linked member's chat topics: bindings carry the pending flag, `sync` drains them under a lease, and a nightly cron re-checks LINE's menu and alias lists. Rich menus are bot-wide and dev shares production's bot, so every LINE menu write needs the Convex variable `STAFF_LINE_MENU_WRITES=on` (see `.env.example`); without it sync logs and does nothing.

The navigation cycle check follows runtime edges through intermediate frontend
modules, starting at each of the four history-core modules. Only whole-statement `import type` / `export type` and import-type expressions
are erased edges. Inline `import { type X }` / `export { type X }` retain runtime
edges under `verbatimModuleSyntax`. In-memory fixtures prove that each boundary
rejects violations, including constructor aliases and runtime cycles.

For cross-file feature graphs, `pnpm check:graph` runs a scoped `dependency-cruiser` pilot (`dependency-cruiser.config.mjs`, exercised with positive and failing fixtures in `tests/integration/dependency-graph.integration.test.ts`). It uses `tsPreCompilationDeps: false` against `tsconfig.json` (resolving `@/` paths, ignoring erased `import type` / `export type` / `import().Type` edges, and retaining runtime and `verbatimModuleSyntax` inline-type edges) and excludes dynamic imports and test files:

- `no-purchasing-circular` forbids runtime circular dependencies within `src/features/purchasing/**`. Pure quantity parsing such as `quantityUnitsAt` lives in `convex/model/procurement/money.ts`.
- `no-new-building-floor-editor` keeps `src/app/[locale]/(desktop)/master-data/storage-layouts/new/page.tsx` from reaching `StorageFloorEditor.tsx` synchronously.
- `no-new-product-detail-imports` keeps the Finished Goods creation route from reaching `ProductScreen`, `ProductBatches` or `BatchManager` synchronously. Creation and editing share `ProductForm`.
- `no-sync-employee-editors-in-directory` keeps the employee directory and its route from reaching `EmployeeEditingContent`, `EmployeeForm` or `EmployeeProfileSections` synchronously. The directory loads editing content when the editor opens.
- `no-shell-dashboard-hr-internals` keeps `src/components/shell/**` from importing Dashboard or HR feature modules. Shared quick-menu tile metadata lives in `src/lib/quickMenuCatalog.ts`, Clerk identity scope matching (`sameClerkScope`) lives in `convex/model/home/quickMenu.ts`, and calendar and clock formatting lives in `src/lib/dateFormat.ts`.
- `no-sync-search-results-in-shell` keeps `DesktopShell.tsx`, `GlobalSearchProvider.tsx` and `SearchDialog.tsx` from reaching `SearchResults`, `results` or `useAiSearch` synchronously.
- `no-convex-feature-internals` allows a Convex feature to import or re-export another feature only through its root `index.ts`. The backend pass also checks type-only and resolvable dynamic imports. Shared modules such as `convex/lib`, `convex/model`, and the generated function references are outside this rule. The [scorecard baseline](../../scripts/ci/architecture-baseline.json) records exact legacy source and target pairs, including the staging seed dependencies.
- `no-frontend-feature-internals` allows a feature under `src/features` to import another feature only through its root `index.ts` or `index.tsx`. Move UI that two features share to `src/components`. Like the backend pass, the frontend pass checks type-only and resolvable dynamic imports and skips tests. `frontendImports` in the scorecard baseline lists the exact legacy edges, such as Customer Line and Finished Goods using `customers/CustomerPicker` and Storage Layouts using `storageKit` QR and placement badges.
- `no-shared-layers-importing-features` keeps `src/components`, `src/lib`, `src/hooks` and `src/i18n` from importing `src/features`. The same baseline lists the legacy edges from the shell navigation (`PurchasingGate`) and the storage-layout floor map and draft preview.

The pre-push hook and CI also run `pnpm check:cycles` across `src`, `convex` and `shared`.

- `no-circular` forbids runtime import cycles, including across roots. It uses the same TypeScript edge handling as `check:graph` and excludes tests, generated Convex files and declarations.

When adding a named rule, list it above in a bullet that starts with its exact rule name in backticks. `pnpm check:graph` checks this list before scanning imports. CI exercises the command and its failure cases in the existing integration shards.

Exact Convex registration-owner checks (`module-boundaries`) and ESLint import restrictions remain owned by their existing tools.

## Architecture scorecard

`pnpm arch:score` reports production JS and TS files longer than 1,000 physical lines in `src` or `convex`, feature seam bypasses, runtime import cycles, and floating promises. It skips tests, fixtures, declarations, generated files and non-code assets for the line count. Each oversized file has its own ceiling. Each seam bypass needs an exact baseline entry. Cycles have a ceiling of zero, and the [floating-promise baseline](../../scripts/ci/floating-promises-baseline.json) caps findings per file.

The scorecard also requires a caller for every public Convex query, mutation and action. Generated API references in `src`, `convex` and `scripts` and literal operator calls such as `convex run module:fn` qualify. Test and preview references do not count. The [operator list](../../scripts/ci/public-convex-operators.json) names manual operations and legacy functions awaiting review. The registered-function contract test checks the function inventory against Convex exports.

Run `pnpm arch:score --update` after a reduction to lower ceilings and prune resolved exceptions. Any ceiling increase requires a reviewed hand edit with a reason. New modules and feature work within the ceilings need no scorecard changes. `pnpm report:unused` prints Knip's files, exports and dependencies report. CI posts it in the job summary and keeps it advisory until 20 consecutive green report runs. A second, report-only production pass (`knip --production`) treats only the `!` patterns in [knip.js](../../knip.js) as shipped code, so it lists files and exports that only tests keep alive.

## Where common changes go

| Change                                   | Start here                                                                                                                                                        | Verify with                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A finished-goods command                 | `convex/finishedGoods/<task>.ts`; declare `writer: inventoryWriter`, use `command()` from `finishedGoods/commands.ts` and lookups from `finishedGoods/records.ts` | `tests/integration/finished-goods-*.integration.test.ts`, `inventory-writer`                                  |
| An HR command                            | `convex/hr/<task>.ts`; use `hrCommand()` in `convex/hr/shared.ts`                                                                                                 | `tests/integration/hr-*.integration.test.ts`, `tests/integration/hr-parity/**`                                |
| An HR table or stored validator          | `convex/hr/schema/<area>.ts`; the pure rule stays in `convex/model/hr`                                                                                            | `pnpm ci:codegen`; `convex/hr/schema/policy.ts` fails compilation when policy validators and rule types drift |
| A storage-layout command or query        | `convex/storageLayouts/{writes,zones,catalogue}.ts`; commands declare `writer: inventoryWriter`                                                                   | `tests/integration/storage-*.integration.test.ts`                                                             |
| A new route, foreground or Back behavior | [Back and navigation changes](../../AGENTS.md#back-and-navigation-changes) first                                                                                  | The caller tests it lists                                                                                     |
| A public function's arguments or result  | The function and every caller                                                                                                                                     | `convex-registrations` inventory refresh                                                                      |

## Worked feature recipe for saving a Finished Goods product

1. Define stored fields and indexes with the table owner. [`finishedGoodsProducts`](../../convex/schema.ts) uses `tenantFields` and warehouse-scoped indexes.
2. Put writes behind the feature's tenant command. [`workflow.saveProduct`](../../convex/finishedGoods/workflow.ts) uses `mutationWithOrg` for authorization and warehouse scope, registers `inventoryWriter` for projections, and calls [`command()`](../../convex/finishedGoods/commands.ts) for idempotency and auditing.
3. Expose the generated function through a typed client reference. [`fgRefs.saveProduct`](../../src/lib/convex/finishedGoodsApi.ts) wraps `api.finishedGoods.workflow.saveProduct` with `clientRef`.
4. Wire the screen to the reference. [`NewProductScreen`](../../src/features/finishedGoods/NewProductScreen.tsx) renders [`ProductForm`](../../src/features/finishedGoods/ProductForm.tsx), which calls `useMutation(fgRefs.saveProduct)` and keeps a durable request ID. `saveValues` uses the live operation owner to complete the task after the write settles.
5. Leave the task through `returnFromTask` (Cancel) and `completeTask` (after the write settles) from `@/lib/taskNavigation`.
6. Test the write and its UI separately. [Finished Goods integration](../../tests/integration/finished-goods.integration.test.ts) exercises draft replay, resumption and duplicate rejection. [ProductScreens](../../src/features/finishedGoods/ProductScreens.test.tsx) covers saving and completion. [FinishedGoodsTaskBack](../../src/features/finishedGoods/FinishedGoodsTaskBack.test.tsx) verifies Cancel restores the catalogue state.

## Command mechanics

Three helpers write a business change, an audit row and an idempotency receipt in one mutation. They share request fingerprinting (`fingerprintArguments`), the replay decision (`checkIdempotency`), the receipt digest (`resultIdentityDigest`/`verifiedResultIdentity`) and `writeIdempotencyRecord` from `convex/lib/idempotency.ts`. Their policies differ deliberately:

| Behavior                 | Finished goods `command()`                             | HR `hrCommand()`                                                                 | Master data `create/updateMasterDataRow`       |
| ------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| Request ID               | Non-blank, ≤ 200 chars                                 | `^[A-Za-z0-9_-]{8,64}$`                                                          | Not checked by the helper                      |
| Actor in fingerprint     | Only `finishedGoods.move.*` and `finishedGoods.scan.*` | Always                                                                           | No                                             |
| Changed payload, same ID | `REQUEST_ARGUMENT_CONFLICT`                            | `REQUEST_ARGUMENT_CONFLICT`                                                      | `REQUEST_ARGUMENT_CONFLICT`                    |
| Replay answer            | Stored document ID                                     | Rebuilt by the feature's `replay()` under current access; refused if unavailable | Stored ID, only if the target row still exists |
| Missing receipt digest   | Unverifiable                                           | Unverifiable                                                                     | Accepted (older receipts)                      |
| Retired request          | —                                                      | Actor-scoped fence returns `REQUEST_RETIRED`                                     | —                                              |
| Refusal                  | Returned with a DENIED audit row                       | Returned with a DENIED audit row                                                 | Returned as `Result`                           |

Client callers unwrap these outcomes in `src/lib/convex/mutationOutcome.ts`. `writeFailure()` builds one `WriteOutcomeError` for a denial or refusal: the existing copy key as `message`, plus the code, field, request ID and replay flag. `requireWritten()` throws it or returns the receipt, and `written()` returns only the document ID. The job-scan location and record editors read the refused field and `STALE_REVISION` from it.

On the client, `useAsyncOperation` gets its request ID from `useRequestIdentity`, which keeps one ID per command key. Finished-goods `useOperation().request(key, policy)` requires a typed `"durable"` or `"ephemeral"` policy at every call; other `useAsyncOperation` callers get the durable default.

- Ephemeral IDs and their cleanup never touch storage. They live for the mount, so a remount mints a new one.
- Durable IDs are also stored in `fg-requests:<scope>` before dispatch whenever storage works. A mount keeps its live ID for a key; a stored ID is used only when the mount has none, such as after a remount. A mount never overwrites an ID another tab stored for the same key.
- Success (`clearRequests()`) retires only the IDs this mount dispatched, and only while storage still holds that same ID, so another tab's pending or newer ID survives. `clearRequests(key)` retires one key the same way, as verification does.
- `useOperation` scopes storage per signed-in user with `useDraftKey` and places the actor after the scope's first segment (`fg-product:<actor>:<warehouse>:new`). That is the layout the pre-pilot screens used, so IDs pending at deploy time are still found. Old un-actored per-device keys are intentionally ignored, and no storage scope is used while the actor is unavailable.
- The document is the pre-pilot flat `{ [command key]: id }` map, so a tab still running an older bundle can read and write it during a rollout. Mint times sit under one reserved `@minted` entry that older bundles preserve and ignore. Invalid ID entries are dropped at the next write.
- Missing scope, blocked/full storage and unreadable recovery documents fall back to the live in-memory ID, so writes keep working (a deliberate product decision); remount recovery cannot be guaranteed when persistence fails. Failed removal leaves stored IDs recoverable. An unreadable document is never rewritten or removed, because its owners cannot be established.
- Stored IDs expire `REQUEST_ID_RETENTION_MS` (37 days) after their last `request()` call, and every call restamps the entry. The server keeps a receipt for `IDEMPOTENCY_RETENTION_MS` (30 days) from its commit, which follows that call; the 7-day margin covers a commit delayed by an offline tab, and keeping an ID longer is harmless. Retry buttons that resend a saved command without calling `request()` (three storage-layout dialogs) do not restamp; those commands carry an expected version. An entry an older bundle wrote counts as fresh until this bundle next writes that scope. Expired entries are ignored when read and dropped at the next write to that scope. Until then, an ID left by an abandoned mount stays stored unless the same key is dispatched again and succeeds. Keys contain the payload and, for most commands, its expected version, so a leftover ID cannot attach to a different command.

`useHrWrite` goes further: a module-level owner per command survives remounts while the promise is pending, and session storage keeps the request ID, payload and expected revision so a later mount can resend or reconcile the uncertain write instead of minting a new ID. Malformed stored recovery data is never read as a fresh command. Keep these separate unless both policies change together.

The 25 request sites in 14 finished-goods files have these policies (2026-12-12). TypeScript requires the second argument through `useOperation`; `useRequestIdentity.test.tsx` pins that required signature. Hook/operation tests cover dispatch with blocked storage, old and corrupt records, failed removal, quota, per-key clearing, actor isolation, durable remount recovery and ephemeral IDs staying out of storage. This is identity recovery for the same payload key, not persistence of a form or HR-style reconciliation.

| File (under `src/features/finishedGoods`) | Calls | Policy and reason                                                                                                                                                                                                                                                        |
| ----------------------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BatchManager.tsx`                        |     1 | Durable: physical repacking creates replacement units.                                                                                                                                                                                                                   |
| `MoveScreen.tsx`                          | 5 + 1 | Durable: start, complete, cancel, return and issue change the move/inventory workflow. Ephemeral: verify repeats a destination check without moving stock.                                                                                                               |
| `PackageScanScreen.tsx`                   |     1 | Ephemeral registry: the assignment draft is the durable owner. It stores the command and ID together before dispatch and refuses to dispatch when that write fails.                                                                                                      |
| `PalletScreens.tsx`                       | 3 + 1 | Durable: measurements, storage confirmation and reservation cancellation affect physical inventory. Ephemeral: destination verification repeats the same check.                                                                                                          |
| `PalletShipment.tsx`                      |     1 | Ephemeral: ship out is guarded by the pallet's `expectedUpdatedAt`; an identical retry replays, and after a remount the shipped pallet is retired, so a resend is refused as not found.                                                                                  |
| `PlacementEditor.tsx`                     |     2 | Durable: reserve a location or a move.                                                                                                                                                                                                                                   |
| `ProductBatches.tsx`                      |     1 | Durable: cancel an inventory unit.                                                                                                                                                                                                                                       |
| `ProductScreen.tsx`                       |     1 | Durable: product creation must recover its original ID.                                                                                                                                                                                                                  |
| `StackScreen.tsx`                         | 2 + 1 | Durable: reserve a stack or stack move. Ephemeral: set stacking limits to the same values, guarded by expected settings.                                                                                                                                                 |
| `jobScan/AddLocationForm.tsx`             |     1 | Durable: location creation must recover its original ID.                                                                                                                                                                                                                 |
| `jobScan/JobScanRecordEditor.tsx`         |     1 | Ephemeral: content update is guarded by `expectedVersion`; a repeated committed correction is unchanged or refused as stale.                                                                                                                                             |
| `jobScan/JobScanRecords.tsx`              |     1 | Ephemeral: remapping is guarded atomically by `expectedVersions`; a repeated committed assignment is refused as stale.                                                                                                                                                   |
| `jobScan/useJobScanRecordCommands.tsx`    |     1 | Ephemeral: ship out, return to stock and Undo are guarded atomically by `expectedVersions`; a repeated committed command is refused as stale or already shipped.                                                                                                         |
| `jobScan/JobScanScreen.tsx`               |     1 | Ephemeral: tickets are not persisted, so a stored ID could only replay an old receipt for a new, identical batch. Within the mount, payload-keyed IDs replay identical retries and an edited batch mints a new ID. Convex retains in-flight mutations across reconnects. |

Totals: **16 durable + 9 ephemeral = 25**. The package-assignment ephemeral registry policy does not relax its existing required command persistence. Version-fenced edits may report stale after a lost response/remount; they cannot apply the original revision twice. A tab adopts another tab's stored ID for the same key only when it has no live ID of its own; this hook does not provide atomic cross-tab command locking. HR's owner, payload/revision recovery and retirement policy remain separate.

## Projections inside tenant mutations

Finished-goods and storage-layout source rows (`PROJECTED_SOURCE_TABLES` in `convex/lib/schemaPolicy.ts`: locations, layout rows, products, batches, units, placements, moves, job scans) have derived rows maintained in the same transaction: unit contributions, product summaries, warehouse totals, zone occupancy and surfaces, daily history (`convex/lib/dailyHistory.ts`), catalogue signals, change shards and search indexes.

- The owner is `inventoryWriter` (`convex/lib/inventoryWriter.ts`). It composes `trackFinishedGoodsWrites` and then `trackSearchIndexWrites`, and flushes them in that order before the mutation returns.
- Every finished-goods and storage-layout tenant mutation declares `writer: inventoryWriter`, so its projection effects are visible in its definition.
- `mutationWithOrg` (`convex/lib/tenantFunctions.ts`) knows only the generic `TenantWriteOwner` contract. When a mutation declares no writer, its handler database refuses writes to those tables, and the whole transaction fails. HR, AI-usage and workspace mutations declare no writer and cannot reach the projection modules (`module-boundaries` test).
- Raw internal writers (staging seeds, operational migrations, backfills) bypass `mutationWithOrg`. Each is named with its reason in `module-boundaries` ("names every raw writer…"). Seeds rely on `scripts/seed-local-test.mjs` running the totals, occupancy and search backfills afterwards.

## Supported HR sizes

| Limit                                           | Value                                     | Source                                                                                                                              |
| ----------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Period length                                   | 31 business dates                         | `MAX_PERIOD_DAYS`, `convex/model/hr/period.ts`                                                                                      |
| Single-read draft preview and one-command close | 50 employees                              | `MAX_PREVIEW_EMPLOYEES`; larger rosters use the staged close ([hr-period-staged-close.md](../operations/hr-period-staged-close.md)) |
| Staged close step                               | 25 employees, ≤ 100 roster documents      | `convex/hr/periodClose.ts`                                                                                                          |
| CSV export part                                 | ≤ 2,000 rows, never splitting an employee | `hr/periods:exportCsv`                                                                                                              |
| Re-certifications kept per day                  | 50, then `CERTIFICATION_HISTORY_LIMIT`    | `MAX_CERTIFICATION_HISTORY`, `convex/hr/review.ts`; also enforced in `convex/hr/leave.ts`                                           |
| Sites per scope / employees per site list       | 50 / 99                                   | `MAX_SCOPE_SITES`, `MAX_SITE_EMPLOYEES`, `convex/hr/shared.ts`                                                                      |

These are local-fixture limits, not production measurements. Raise one only with a measured transaction budget and a failure model.
