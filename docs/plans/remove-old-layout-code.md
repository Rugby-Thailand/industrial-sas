# Remove the old layout code

There is one real warehouse, Top Gold Optimized (`TG-OPT`), and its layouts are code now
([Storage map as code](storage-map-as-code.md)). This page says what the old way of drawing layouts and the old pallet
pages left behind, in which order it can go, and what has to happen in production for each step.

Counted in production on 2026-12-26: the real warehouse has 130 job tickets and no pallet. The 21 pallets, 7 batches and
5 products stand in the demo warehouse `TG-DEMO`. So job tickets stay as they are, and the old pallet pages have no real
stock behind them.

| Step | What goes                                          | Lines, about | In production                    | What people notice                |
| ---- | -------------------------------------------------- | ------------ | -------------------------------- | --------------------------------- |
| 1    | Done: the old buildings follow the code            |              | Done on 2026-12-26               | The new layout everywhere         |
| 2    | Leftovers without a caller, and the demo warehouse | 1,300        | One command deletes `TG-DEMO`    | Only the real warehouse is left   |
| 3    | Old pallet pages and package scan                  | 22,700       | Nothing                          | A pallet opens on the storage map |
| 4    | Tables and fields of the old layouts               | 2,300        | One clean-up between two deploys | Nothing                           |
| 5    | Packing and batches                                | 12,300       | Nothing                          | New pallets are made on the map   |
| 6    | The old product list, once the map edits products  | 13,500       | Nothing                          | "Finished goods" leaves the menu  |

Every step is a pull request of its own (step 4 needs two) and can be deployed alone. The lines include tests.

## 1. The old buildings follow the code

Done in production on 2026-12-26: 751 places, all 130 job tickets on a place with the same code, 664 labels kept. The
second half of the command, `plans:applyAllAs`, ran out of the one second of computing time Convex allows, because
`applyNextAs` compares every plan before each step. The 18 steps were done with `plans:apply` instead, the function the
Layouts page calls. Nothing was lost: a step that runs out of time is undone.

What `storageLayouts/replaceOld:run` did, before step 2 removed it: it gave the hall its new code (`F1-F2-SB` became
`F1-F2`), turned the 64 rack spots of F2 and SB into places with the same ids, deleted the 118 blocked areas drawn at the
old coordinates, and applied every layout. Places that are not in the plan were archived, not deleted. `TG-OPT` has 751
places now: 486 in `F1-F2`, 15 in `FG1`, 198 in `PD` and 52 in `SB`.

What to check on site:

- The three tickets on F1: `F1-L16-2` (two) and `F1-L20-2`.
- Floor labels on F1 from before that day. A code that exists in both plans keeps its label, but most of them stand
  somewhere else now: 211 of 234 by more than 3 m. Print F1 again when the labels still hang in the old order.
- 194 old labels open nothing any more: 114 floor spots of F1, `SB-L2-1` to `SB-L2-31`, the 24 spots of the racks `F1-RA`
  and `F1-RB`, and 25 labels of whole racks. Nothing stood on any of them. If one of these places exists, it is a few
  lines in `layouts/mainHall.ts` and comes back with its old label.
- Heights: the plan allows more than the old one did, on PD 3.3 m instead of 0.65 m.

The way back is by hand, from the export: the old code of the hall, the changed rows under their ids, the 118 blocked
areas, then rebuild search and occupancy. Tickets on a place the switch made have to be moved first.

## 2. Leftovers without a caller, and the demo warehouse

- Gone: the one-time switch of step 1, the approved plans of FG1 and PD that only a test compared, the option to rename
  places of another building, and message keys nobody used.
- A code that another place already has still stops a layout, also when that place is archived. Production has 24
  archived rack spots of F1 like that.
- `onboarding/deleteWarehouse:run` deletes `TG-DEMO`: its 21 pallets, 7 batches, 5 products, 10 job tickets, 3 buildings
  and the rows derived from them. All of it was made as a sample. The audit log stays. Without `confirm` it only counts.
- It stops before it deletes anything when the warehouse also has people, photos, stock records of the map or costs.
  Purchase orders and customers name a warehouse in other fields: look for them in the export first. Start it right after
  the hourly jobs, which would write search and occupancy rows again; when it says that a table has new rows, run it
  again.

```sh
npx convex export --prod --path <folder>
npx convex run --prod onboarding/deleteWarehouse:run '{"warehouseId":"…","code":"TG-DEMO"}'
npx convex run --prod onboarding/deleteWarehouse:run '{"warehouseId":"…","code":"TG-DEMO","confirm":true}'
```

Afterwards the command and its test go too, with step 3.

## 3. Old pallet pages and package scan

Pages: `/finished-goods/pallets/[palletId]` with `measure`, `storage`, `move` and `stack`, and
`/finished-goods/packages/scan`. The map does all of it: `?at=pallet`, `size`, `put`, `move`, `batch`, `ship`.

- Go: `PalletScreens`, `PalletShipment`, `PalletSummary`, `PlacementEditor`, `MoveScreen`, `MoveHistory`, `StackScreen`,
  `PackageScanScreen`, `DestinationPicker`, `DestinationScanner`, `recommendations`; in `convex/finishedGoods` most of
  `workflow.ts` (all but `saveProduct` and `getProduct`), `scanning.ts`, `history.ts`, `measurement.ts`,
  `palletShipments.ts`; `convex/lib/zoneSurfaces.ts`; six integration test files.
- Stay: everything under `jobScan`, the camera and barcode parts (the map uses them too), `shared.tsx`, `scopedText.ts`.
- Redirect the old addresses to `/storage-map?at=pallet&id=…` in `storageLayoutRedirects.ts`. No printed QR code holds an
  address. Point the pallet links of `CustomerWarehouseSection` at the map.
- Lost on purpose: free placing by millimetres and by quarter turns, weight, and stacking of packages nobody measured.
- The rights "create", "update", "archive" and "activate" of building layouts have no function after this step. Roles
  hold them, so they go with the clean-up of step 4.

## 4. Tables and fields of the old layouts

After step 3 little still reads them. First deploy code that no longer reads or writes them, then run a clean-up, then
deploy the smaller schema: Convex refuses a schema that rows do not match.

| What                                                                                              | Rows in production to clean first                                                                                             |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `storageFloorReservedBlocks`, `areaColor`, `unavailable`                                          | None after step 1                                                                                                             |
| Exact spots: the table `storagePositions` and all its readers, `RACK_BIN`                         | 24 archived spots of F1 become archived places, so a layout can use their codes and labels again; then the rows of all places |
| `supportPositionId`                                                                               | 130 job tickets carry it; their `locationId` says the same                                                                    |
| Zone modes other than `SIMPLE`                                                                    | 37 archived zones                                                                                                             |
| `importNote` of zones                                                                             | 573; read them before, they hold sizes measured in October                                                                    |
| `fg1Import`, `pdImport`, `approvedSchematic`, `layoutNote`, `relatedBuildingIds`, `kind` and more | 4 buildings and their floors                                                                                                  |
| Building status `DRAFT`                                                                           | None after step 2                                                                                                             |

`jobScans.ts` still writes `supportPositionId` through `locationSearch.ts` and `jobScanLocations.ts`, so those three have
to read `storageZones` before the table can go. No label or QR value of a position differs from the one of its place
(767 compared).

Stay: places registered by name (`NAMED_STORAGE`), the drawing of a building without a layout (the local seed, and a
building that is being applied), the archived status, the sample layouts and `loadTest` (tests, the preview
and local work use them, production never gets them).

## 5. Packing and batches

`/finished-goods/products/[productId]/packing` and `/finished-goods/batches/[batchId]`, with `PackingScreen`,
`BatchManager`, `ProductBatches`, `PalletScene`, `src/components/storageScene`, `batches.ts` and `batchManagement.ts`.
First answer the questions below, for this is the only place that shows a customer's packing rules and photos.

## 6. The old product list

The map cannot make a product or change its code, name, unit or customer: `ProductSettings` links to the old page for it.
Add that to the map first, then send Home, the staff LINE answers and the customer pages there. Afterwards
`/finished-goods`, `/finished-goods/new` and `/finished-goods/products/[productId]` can go.

Stay: job scan and its records, the inventory dashboard (it is about job tickets, and LINE uses it), and the list of
storage locations, which is the only page that shows places registered by name.

## Questions

1. Answered on 2026-12-26: `TG-DEMO` may be deleted with everything in it.
2. Is it enough to see a customer's packing rules and photos while scanning job tickets? Production has none saved.
3. Is stock ever kept as loose boxes with a label each? The map only makes pallets, and all 130 job tickets are pallets.
