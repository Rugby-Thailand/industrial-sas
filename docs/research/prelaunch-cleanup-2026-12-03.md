# Prelaunch cleanup priorities

Research began on `e4138661f` and the source links below use `237f19683`, which includes the subsequent warehouse-location merge. Gemini 4 Neon and GPT-6.2 Sol independently inspected the repository. The coordinator checked their findings against current callers, existing tests and targeted probes. The ranking favors work that removes repeated reads or waiting on common workflows, or gives frequently changed features a smaller, testable boundary. Effort is relative. User traffic and production latency were unavailable.

## 1. Load the selected Purchasing queue

A member with all queue grants could start seven data subscriptions and wait for all of them before any tab would render. The server already returns queue grants, and the sidebar and hub share a queue map. The first implementation uses that map before opening subscriptions. [Hub](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/purchasing/PurchasingHub.tsx#L74) · [Queue grants](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/model/procurement/queues.ts#L13)

**Acceptance.** Count active queue references on direct entry, tab change and role change. Mine and Approvals should use one each. Exceptions should use one or two according to the grants. Unresolved hidden queues must never delay the selected tab. Preserve deep links, Back, keyboard focus and per-feed authorization. **Effort.** Small.

## 2. Read shared employee and supervisor data once per query

The registry looks up a linked member twice, then fetches the branch, department, position and level for every displayed employee. HR’s name cache stores only completed lookups. Calling the actual helper concurrently for 50 labels for one supervisor started 50 directory reads. Employment history and correction histories also render names in parallel. [Employee hydration](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/hr/setup.ts#L142) · [Name lookup](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/hr/shared.ts#L1717) · [Document reader](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/lib/queryDocumentReader.ts)

**Acceptance.** Measure a populated employee page and history with repeated and distinct references. Each shared relationship or label should require one lookup per distinct key in the authorized query snapshot. Preserve inactive or former members, missing values, empty departments and changes on the next query. Use the existing tenant-scoped document reader. **Effort.** Medium.

## 3. Bound occupancy reads for the building catalogue

Each rendered building starts a separate occupancy subscription. A 20-building page can therefore start 21 list-and-occupancy subscriptions. The single-building reader can read up to 10,000 zone summaries or two placement ranges. Simply calling it 20 times inside one transaction could exceed Convex limits. [Catalogue rows](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/storageLayouts/StorageLayoutScreens.tsx#L366) · [Ready and legacy reads](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/storageLayouts/catalogue.ts#L352) · [Occupancy writer](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/lib/zoneOccupancy.ts#L371)

**Acceptance.** Count active subscriptions and backend documents on an ordinary 20-building page, then exercise a dense building and legacy readiness. Aim for a page request and one bounded occupancy request on the normal path. Keep per-building area, incomplete measurements, blocked switches, failures and version guards. Isolate dense or rebuilding buildings so a large row cannot fail the whole page. **Effort.** Medium–large.

## 4. Remove serial lookups from shell access reads

The Home quick menu asks for 14 permission codes. In a three-role fixture where the third role granted every code, the actual grant helper issued 42 exact lookups with a peak of one outstanding. The root-mounted HR access query also resolves up to 50 already-authorized sites sequentially. Both paths delay the result while independent reads await one another. [Permission resolution](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/lib/navigationGrants.ts#L26) · [Home caller](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/workspace/quickMenus.ts#L95) · [HR access](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/hr/access.ts#L41) · [Site reads](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/hr/shared.ts#L189)

**Acceptance.** Measure dependent read rounds and total reads for first-grant, last-grant and missing codes. Keep per-code short circuiting, order, duplicates, entitlement checks and isolation. For site access compare returned site IDs, ordering, completeness and actual concurrent reads. Preserve the HR-only path and verify a revoked grant on the next query. **Effort.** Small–medium.

## 5. Seek directly to the dates selected in HR Requests

The correction request list pages through the employee’s history before applying the selected dates. Both existing indexes already end in business date. Looking up an older narrow range can return a succession of empty pages before showing anything. [Registered query](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/hr/self.ts#L430) · [Date indexes](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/schema.ts#L434) · [UI filters](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/hr/RequestsScreen.tsx#L104) · [Existing fixture](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/tests/integration/hr-employee-reads.integration.test.ts#L255)

**Acceptance.** Seek inclusive bounds in the existing indexes, with and without status. Against the 61-record employee fixture verify the first page includes a matching historical request, no unrelated dates are read, and pagination remains complete with equal dates, one-sided bounds, text filters and another employee or tenant. **Effort.** Small.

## 6. Send HR translations by workflow

Every HR route currently receives the complete HR namespace. The selected provider payload serializes to 160,985 bytes in Thai and 84,684 in English, including shared namespaces. Gzip of this JSON gives 31,876 and 26,241 bytes respectively. Clock-in currently carries the translations for several administrative workflows. [Scopes](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/i18n/clientMessages.ts) · [Provider](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/i18n/RouteMessages.tsx#L30) · [Message tests](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/i18n/messages.test.ts)

**Acceptance.** Partition the provider at the actual route boundaries, preserving the shell, shared components, error messages and dynamic ICU keys. Measure serialized payload for Today, history and an administrative route in both locales. Exercise direct entry and client navigation. Distinguish payload bytes from any browser transfer measurement. **Effort.** Medium.

## 7. Load the global search implementation on demand

The desktop shell eagerly imports both the dialog and the results module. A static import trace from the search provider reached 62 project modules. Omitting those two edges removed 20 modules totalling 158,588 source bytes from that trace. Some modules can still be shared by other entry points. [Provider imports](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/components/shell/search/GlobalSearchProvider.tsx#L34) · [Search body](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/components/shell/search/SearchDialog.tsx#L179) · [Focus tests](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/components/shell/search/SearchDialogFocus.test.tsx)

**Acceptance.** Keep shortcut registration and the Back-aware disclosure owner available at startup. Delay the heavy search implementation. Prove the initial import graph excludes the heavy subtree and verify first keypress, focus, Escape, Back, navigation, and reopening while the module loads. Measure production chunk bytes if the hosted build exposes them. **Effort.** Medium.

## 8. Give the storage catalogue and editors separate route modules

Several routes import a common client module of roughly 3,800 lines. Its runtime import graph reached 187 local modules, including the floor map, geometry, camera controls, draft reducer and zone editor. Changing the catalogue currently means navigating those editor concerns in the same file. [Shared client module](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/storageLayouts/StorageLayoutScreens.tsx) · [Catalogue route](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/app/%5Blocale%5D/%28desktop%29/master-data/storage-layouts/page.tsx) · [Back contract](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/docs/contracts/back-navigation.md)

**Acceptance.** Give the catalogue and new-building entry points direct modules and split editor code at existing workflow ownership boundaries. Verify the list entry cannot reach floor-editing code synchronously. Preserve existing semantic route targets, dialogs, drafts, completion and Back behavior with caller tests and the reviewed inventory. **Effort.** Medium–large.

### Item 8 implementation evidence

The baseline at `d24be0c8c` sent both actual route entries through `StorageLayoutScreens.tsx`. The catalogue page now imports `StorageBuildingCatalogue.tsx` directly and the new-building page imports `NewStorageBuildingForm.tsx` directly. The building and review routes also have direct entry modules. The floor workspace keeps floor selection, the edit step, the versioned draft, and unavailable-area dialog ownership in `StorageFloorEditor.tsx`. The building projection and floor plan drawing have their own modules.

| Route entry under `src/app/[locale]/(desktop)/master-data/storage-layouts/` | Before files | After files | Before source bytes | After source bytes |
| --------------------------------------------------------------------------- | -----------: | ----------: | ------------------: | -----------------: |
| `page.tsx`                                                                  |          187 |         148 |           1,236,740 |            758,614 |
| `new/page.tsx`                                                              |          187 |          72 |           1,236,837 |            316,584 |

Both baseline traces reached `floorDraft.ts`, `StorageZonesPanel.tsx`, `FloorMap.tsx`, `FloorMapCameraControls.tsx`, `floorMapGeometry.ts`, and `isometricGeometry.ts` through the shared screen. Those modules and the new floor editor, floor plan, building editor and review modules are absent from both after traces. The catalogue still reaches barcode and still-photo camera code through the existing location catalogue.

The TypeScript AST trace starts at each actual page and recursively follows static relative and `@/` imports and re-exports using the project’s TypeScript module resolution. Each reachable local TypeScript implementation file, including the route, contributes its UTF-8 source size once. Type-only declarations, dynamic imports, generated Next route wrappers, and external packages are outside this measurement. These are local uncompressed source counts, with no bundler tree shaking, chunking, compression, or network measurement.

## 9. Share the retry rule for Customer and Product submissions

Customer forms freeze an unanswered payload and request ID. The product editor independently tracks a form key and freezes its command. Correct retries in both places must send the original expected version, even when a live subscription updates the record while the request is outstanding. [Customer helper](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/customers/customerAccess.tsx#L53) · [Customer form](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/customers/CustomerForm.tsx#L234) · [Product editor](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/features/finishedGoods/ProductScreen.tsx#L351)

**Acceptance.** Give both callers one typed in-memory rule for freezing and clearing a command. Keep the product’s durable request-ID policy and the customer form’s in-memory policy with their callers. Cover lost responses, retry after a subscription update, changed input, rejection, success and member or record changes. Verify no customer draft fields enter persistent storage. **Effort.** Medium.

## 10. Declare the public HR self-service read contracts

The eight registered self-service reads for Home, Today, holidays, requests, request detail, history, day detail and profile accept any payload at the runtime return boundary. Clients already infer portions of the shape from the handlers. A shared validator would make intended variants explicit to future feature changes and catch extra fields at the public boundary. [Self-service handlers](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/hr/self.ts) · [Authorization envelope](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/convex/lib/tenantFunctions.ts#L998) · [Typed client adapter](https://github.com/Rugby-Thailand/industrial-sas/blob/237f19683/src/lib/convex/clientRef.ts)

**Acceptance.** Provide exact return validators for all eight reads, including each legitimate refusal and legacy optional field. Reuse existing domain validators and derive types for consumers where useful. Exercise registered endpoints with realistic success and failure cases, and prove malformed or surplus public output fails validation. Keep existing public names and result shapes. **Effort.** Medium–large.

## Measurement and selection notes

The permission and member-name probes exercised the actual helpers with asynchronous lookup fixtures. The client-module trace used Bun’s transpiler to remove type-only imports, then followed static imports of local project files. Source size and serialized message size measure different things. Network transfer and device latency need separate observations.

The work proceeds one merge at a time. Each implementer records a baseline and result, the other model audits that change, and CI checks its candidate commit. Broader candidates included rewriting all public validators, retiring unpaged APIs, replacing barcode decoders and changing CI scheduling. Those candidates require consumer or device evidence beyond the costs established here. The chosen date-query change follows the documented Convex index range behavior. [Convex indexes](https://docs.convex.dev/database/reading-data/indexes/)
