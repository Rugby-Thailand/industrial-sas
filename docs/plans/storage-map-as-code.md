# Storage map as code: plan and checklist

The team edits warehouse layouts in code. The app draws them in 2D and 3D and does the stock work on the map.
This page is the state of the work, so it can go on after an interruption. The full inventory (texts and rules)
is in `research-inventory.md` next to the preview; F and R numbers below come from it.

## Decisions

1. **One stock.** Pallets (`finishedGoodsPallets`), where they stand (`finishedGoodsPlacements`) and their moves
   (`finishedGoodsMoves`) stay the record. The map writes them with its own commands, by position (`slot`) instead of
   by corner. Job tickets are a separate record; a place lists its tickets apart from its pallets.
2. **A place is a `locations` row.** Its id is in the printed QR label, so the sync updates rows in place, archives
   instead of deleting, and brings an old code back instead of adding a second one.
3. **Layouts live in** `convex/model/storageMap/layouts`. Applying one writes buildings, floors, zones, positions and
   `storageLayoutDrawings`. Nothing in the app shows or edits layout code.
4. **Every place has its own pallet size and stacking**: the plan's, or what was set for it (`stockPlaceSettings`).
5. **Buildings of one warehouse.** Transfers go between buildings of the active warehouse.
6. **Receiving on the map** makes pallets. A delivery may name a purchase order; purchasing receipts do not make stock.
7. **Every change** goes through `stockCommand`: idempotent, audited, written to `stockHistory`, and undoable while
   nothing later touched the same records.
8. "F1-OUT" is a made-up code, and eleven sizes of the main hall still have to be checked on site.
9. There is one real warehouse, Top Gold Optimized (`TG-OPT`), with the buildings `F1-F2`, `FG1`, `PD` and `SB` (the racks
   behind the hall). `TG-DEMO` holds only samples.
10. The old buildings follow the code with the same ids, so labels and job tickets stay. F2, FG1, PD and SB keep their
    spots. On F1 the rows are counted in another way: the old `F1-L16` stood where row 30 is now. A ticket on F1 keeps its
    code and has to be looked at on site.

## Parts

| Part           | Files                                                                                                                           | Messages               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Shared         | `convex/model/storageMap/*`, `convex/model/stock/{board,fit}.ts`, `convex/stock/{schema,command,places,seating,board}.ts`       |                        |
| Engine         | `src/features/storageMap/engine/**`                                                                                             | none                   |
| Layouts        | `convex/storageLayouts/plans.ts`, `convex/model/storageMap/plans.ts`                                                            |                        |
| Pallets        | `convex/stock/{handling,moves,placeSettings,problems,history}.ts`, `convex/model/stock/{suggest,leave,undo}.ts`                 | `stockPallets.json`    |
| Flows          | `convex/stock/{shipments,transfers,deliveries,returns,products,lots}.ts`, `convex/model/stock/{shipping,receiving,ordering}.ts` | `stockFlows.json`      |
| Counts         | `convex/stock/{counts,settings,reports,importing,summary}.ts`, `convex/model/stock/{counting,settings,reporting,importRows}.ts` | `stockCounts.json`     |
| Frame          | `src/features/storageMap/{desk,data,parts}/**`, the route `/storage-map`                                                        | `stockMapUi.json`      |
| work           | `src/features/storageMap/work/**`                                                                                               | `stockWorkUi.json`     |
| placing        | `src/features/storageMap/placing/**`                                                                                            | `stockPlacingUi.json`  |
| trade          | `src/features/storageMap/trade/**`                                                                                              | `stockTradeUi.json`    |
| goods          | `src/features/storageMap/goods/**`                                                                                              | `stockGoodsUi.json`    |
| counting       | `src/features/storageMap/counting/**`                                                                                           | `stockCountingUi.json` |
| office         | `src/features/storageMap/office/**`                                                                                             | `stockOfficeUi.json`   |
| Editor removal | the files in section E3 to E6 of the inventory                                                                                  | `storageLayouts.json`  |

## Checklist

States: todo, backend, screen, tested, seen (checked by eye in the local app).

| No.  | Function                                          | Backend              | Part     | State                                                                                       |
| ---- | ------------------------------------------------- | -------------------- | -------- | ------------------------------------------------------------------------------------------- |
| F001 | Building tabs                                     | board.buildings      | Frame    | seen                                                                                        |
| F002 | Panel tabs                                        | none                 | Frame    | seen                                                                                        |
| F003 | Back / Close button                               | none                 | Frame    | seen                                                                                        |
| F004 | Leave with unsaved work                           | none                 | Frame    | tested                                                                                      |
| F005 | Panel keeps its place                             | none                 | Frame    | tested                                                                                      |
| F006 | "Show all" and "Show 100 more"                    | none                 | Frame    | tested                                                                                      |
| F007 | Message with Undo                                 | none                 | Frame    | tested                                                                                      |
| F008 | Hint on the map                                   | none                 | Frame    | tested                                                                                      |
| F009 | Address                                           | none                 | Frame    | seen                                                                                        |
| F010 | People switch                                     | none                 | Frame    | Preview only: not built                                                                     |
| F011 | No right                                          | none                 | Frame    | tested                                                                                      |
| F012 | Number box                                        | none                 | Frame    | tested                                                                                      |
| F013 | Stepper                                           | none                 | Frame    | tested                                                                                      |
| F014 | 3D and 2D                                         | none                 | Engine   | seen                                                                                        |
| F015 | Floors                                            | none                 | Engine   | seen                                                                                        |
| F016 | Move the map                                      | none                 | Engine   | tested                                                                                      |
| F017 | Zoom                                              | none                 | Engine   | tested                                                                                      |
| F018 | Rotate                                            | none                 | Engine   | tested                                                                                      |
| F019 | Fit                                               | none                 | Engine   | seen                                                                                        |
| F020 | Fly to a spot                                     | none                 | Engine   | seen                                                                                        |
| F021 | Hover card                                        | none                 | Engine   | seen                                                                                        |
| F022 | Select a spot                                     | none                 | Engine   | seen                                                                                        |
| F023 | Tick a pallet on the map                          | none                 | Engine   | tested                                                                                      |
| F024 | Drag a pallet to another spot                     | none                 | placing  | tested                                                                                      |
| F025 | Colour by Stock                                   | none                 | Engine   | seen                                                                                        |
| F026 | Colour by Fullness                                | none                 | Engine   | tested                                                                                      |
| F027 | Colour by Age                                     | none                 | Engine   | tested                                                                                      |
| F028 | Colour by Expiry                                  | none                 | Engine   | tested                                                                                      |
| F029 | Legend = filter                                   | none                 | Engine   | seen                                                                                        |
| F030 | Legend while choosing or counting                 | none                 | Engine   | tested                                                                                      |
| F031 | Dim and light                                     | none                 | Engine   | seen                                                                                        |
| F032 | Spot names                                        | none                 | Engine   | seen                                                                                        |
| F033 | Row names in the aisle                            | none                 | Engine   | seen                                                                                        |
| F034 | Area names and signs                              | none                 | Engine   | seen                                                                                        |
| F035 | Wall lengths, scale bar                           | none                 | Engine   | seen                                                                                        |
| F036 | Fixtures                                          | none                 | Engine   | seen                                                                                        |
| F037 | Move arrows                                       | none                 | Engine   | tested                                                                                      |
| F038 | Ghost pallets                                     | none                 | Engine   | tested                                                                                      |
| F039 | Walking route                                     | none                 | Engine   | tested                                                                                      |
| F040 | Point at a list row                               | none                 | Engine   | tested                                                                                      |
| F041 | Select several spots                              | none                 | Engine   | tested                                                                                      |
| F042 | Measure                                           | none                 | Engine   | tested                                                                                      |
| F043 | Keyboard                                          | none                 | Engine   | tested                                                                                      |
| F044 | No WebGL                                          | none                 | Engine   | seen                                                                                        |
| F045 | Slow graphics                                     | none                 | Engine   | tested                                                                                      |
| F046 | 10,000 spots                                      | none                 | Engine   | tested                                                                                      |
| F047 | Light, dark, less motion                          | none                 | Engine   | tested                                                                                      |
| F048 | Inside another page (embed)                       | none                 | Engine   | Preview only (embedding): not built                                                         |
| F049 | Search box                                        | board.*              | Frame    | seen                                                                                        |
| F050 | Results results                                   | board.*              | work     | tested                                                                                      |
| F051 | Enter                                             | board.*              | Frame    | seen                                                                                        |
| F052 | Scan a label                                      | board.*              | Frame    | tested                                                                                      |
| F053 | Search box while choosing a spot                  | board.*              | Frame    | tested                                                                                      |
| F054 | Code from another building                        | board.*              | Frame    | tested                                                                                      |
| F055 | Scan field in tasks                               | board.*              | Frame    | tested                                                                                      |
| F056 | Numbers on top                                    | board.*              | work     | tested                                                                                      |
| F057 | Kinds                                             | board.*              | work     | tested                                                                                      |
| F058 | Nothing to do                                     | board.*              | work     | tested                                                                                      |
| F059 | Shipments                                         | shipments            | work     | tested                                                                                      |
| F060 | Add what came in                                  | shipments            | work     | tested                                                                                      |
| F061 | Deliveries due                                    | deliveries           | work     | tested                                                                                      |
| F062 | On the way here                                   | transfers            | work     | tested                                                                                      |
| F063 | Need a spot                                       | moves                | work     | tested                                                                                      |
| F064 | Need a size                                       | moves                | work     | tested                                                                                      |
| F065 | Reserved, not placed yet                          | moves                | work     | tested                                                                                      |
| F066 | Kept apart                                        | deliveries           | work     | tested                                                                                      |
| F067 | Moves                                             | moves                | work     | tested                                                                                      |
| F068 | Problem with a move                               | moves                | work     | tested                                                                                      |
| F069 | Counts                                            | counts               | work     | tested                                                                                      |
| F070 | Expired                                           | lots                 | work     | tested                                                                                      |
| F071 | Reported                                          | problems             | work     | tested                                                                                      |
| F072 | Running low                                       | products             | work     | tested                                                                                      |
| F073 | Due for a count                                   | counts               | work     | tested                                                                                      |
| F074 | Expires within n days                             | lots                 | work     | tested                                                                                      |
| F075 | On hold                                           | handling             | work     | tested                                                                                      |
| F076 | Not found at the last count                       | handling             | work     | tested                                                                                      |
| F077 | Old stock                                         | board.*              | work     | tested                                                                                      |
| F078 | Foot                                              | board.*              | work     | tested                                                                                      |
| F079 | Products                                          | board.*              | work     | tested                                                                                      |
| F080 | Lots                                              | board.*              | work     | tested                                                                                      |
| F081 | Spots                                             | board.*              | work     | tested                                                                                      |
| F082 | Select all spots of the list                      | board.*              | work     | tested                                                                                      |
| F083 | Export for Excel                                  | board.*              | work     | tested                                                                                      |
| F084 | Nothing found                                     | board.*              | work     | tested                                                                                      |
| F085 | Foot                                              | board.*              | work     | tested                                                                                      |
| F086 | Spot head                                         | board.*              | work     | tested                                                                                      |
| F087 | Rack level                                        | board.*              | work     | tested                                                                                      |
| F088 | How full                                          | board.*              | work     | tested                                                                                      |
| F089 | Notes on a spot                                   | board.*              | work     | tested                                                                                      |
| F090 | Last count                                        | board.*              | work     | tested                                                                                      |
| F091 | Pallet list by product                            | board.*              | work     | tested                                                                                      |
| F092 | Picked bar                                        | board.*              | work     | tested                                                                                      |
| F093 | Ship or move the picked                           | board.*              | work     | tested                                                                                      |
| F094 | Latest changes                                    | history              | work     | tested                                                                                      |
| F095 | What fits here                                    | board.*              | work     | tested                                                                                      |
| F096 | Spot foot                                         | board.*              | work     | tested                                                                                      |
| F097 | Put pallets here flow fill                        | handling             | placing  | tested                                                                                      |
| F098 | Spot settings flow spot                           | placeSettings        | work     | tested                                                                                      |
| F099 | Open again                                        | placeSettings        | work     | tested                                                                                      |
| F100 | Pallet page                                       | board.*              | work     | tested                                                                                      |
| F101 | Notes on a pallet                                 | board.*              | work     | tested                                                                                      |
| F102 | Pallet links                                      | board.*              | work     | tested                                                                                      |
| F103 | Pallet foot                                       | board.*              | work     | tested                                                                                      |
| F104 | Pallet label and history                          | board.*              | work     | tested                                                                                      |
| F105 | Several spots many                                | board.*              | work     | tested                                                                                      |
| F106 | Settings for several spots flow bulk              | placeSettings        | work     | tested                                                                                      |
| F107 | Put away / Move flow place, flow move             | moves                | placing  | tested                                                                                      |
| F108 | Why a spot is refused                             | moves                | placing  | tested                                                                                      |
| F109 | No spot at all                                    | moves                | placing  | tested                                                                                      |
| F110 | Conditions not set                                | moves                | placing  | tested                                                                                      |
| F111 | Only some fit                                     | moves                | placing  | tested                                                                                      |
| F112 | Scan first                                        | moves                | placing  | tested                                                                                      |
| F113 | Finish now or later                               | moves                | placing  | tested                                                                                      |
| F114 | Confirm by scan flow confirm                      | moves                | placing  | tested                                                                                      |
| F115 | Picked up, Placed, Put back, Cancel move, Release | moves                | placing  | tested                                                                                      |
| F116 | A spot for every pallet flow batch                | moves                | placing  | tested                                                                                      |
| F117 | Free up space flow tidy                           | moves                | placing  | tested                                                                                      |
| F118 | Add pallets flow add                              | handling             | placing  | tested                                                                                      |
| F119 | Add size flow size                                | handling             | placing  | tested                                                                                      |
| F120 | Correct pieces or size                            | handling             | placing  | tested                                                                                      |
| F121 | Take pieces off flow take                         | handling             | placing  | tested                                                                                      |
| F122 | Put on hold flow hold                             | handling             | placing  | tested                                                                                      |
| F123 | End hold                                          | handling             | placing  | tested                                                                                      |
| F124 | Take out of stock flow gone                       | handling             | placing  | tested                                                                                      |
| F125 | Report a problem flow prob                        | problems             | work     | tested                                                                                      |
| F126 | Settle a problem flow settle                      | problems             | work     | tested                                                                                      |
| F127 | Expired lots flow dead                            | lots                 | goods    | tested                                                                                      |
| F128 | Missing pallet                                    | handling             | placing  | tested                                                                                      |
| F129 | Ship out flow ship                                | shipments            | trade    | tested                                                                                      |
| F130 | Customer, day, reference                          | shipments            | trade    | tested                                                                                      |
| F131 | Short                                             | shipments            | trade    | tested                                                                                      |
| F132 | Pick list                                         | shipments            | trade    | tested                                                                                      |
| F133 | Save or start                                     | shipments            | trade    | tested                                                                                      |
| F134 | Cancel a shipment                                 | shipments            | trade    | tested                                                                                      |
| F135 | Load flow load                                    | shipments            | trade    | tested                                                                                      |
| F136 | Waiting area                                      | shipments            | trade    | tested                                                                                      |
| F137 | Ship                                              | shipments            | trade    | tested                                                                                      |
| F138 | Papers for a shipment                             | shipments            | trade    | tested                                                                                      |
| F139 | Send to our own building                          | shipments, transfers | trade    | tested                                                                                      |
| F140 | Bring some here                                   | shipments, transfers | trade    | tested                                                                                      |
| F141 | Coming in                                         | deliveries           | trade    | tested                                                                                      |
| F142 | Requests                                          | deliveries           | trade    | tested                                                                                      |
| F143 | Going out                                         | deliveries           | trade    | tested                                                                                      |
| F144 | Expect a delivery flow expect                     | deliveries           | goods    | tested                                                                                      |
| F145 | One delivery del {id}                             | deliveries           | goods    | tested                                                                                      |
| F146 | Receive flow get                                  | deliveries           | goods    | tested                                                                                      |
| F147 | Lot and date checks                               | deliveries           | goods    | tested                                                                                      |
| F148 | Same delivery note twice                          | deliveries           | goods    | tested                                                                                      |
| F149 | Close the rest flow shut                          | deliveries           | goods    | tested                                                                                      |
| F150 | Kept apart: keep or send back flow giveback       | deliveries           | goods    | tested                                                                                      |
| F151 | Order more flow ask                               | deliveries           | goods    | tested                                                                                      |
| F152 | Ask for all                                       | deliveries           | goods    | tested                                                                                      |
| F153 | Transfer arrives flow arrive                      | transfers            | trade    | tested                                                                                      |
| F154 | One old shipment sent {id}                        | shipments            | trade    | tested                                                                                      |
| F155 | Ship the same again                               | shipments            | trade    | tested                                                                                      |
| F156 | Goods come back flow back                         | returns              | trade    | tested                                                                                      |
| F157 | Product page product {name}                       | products             | goods    | tested                                                                                      |
| F158 | Minimum stock flow least                          | products             | goods    | tested                                                                                      |
| F159 | Stock settings flow prod                          | products             | goods    | tested                                                                                      |
| F160 | Product foot                                      | products             | goods    | tested                                                                                      |
| F161 | Lot page lot {lot}                                | lots                 | goods    | tested                                                                                      |
| F162 | Correct lot flow lot                              | lots                 | goods    | tested                                                                                      |
| F163 | Counts tab counts                                 | counts               | counting | tested                                                                                      |
| F164 | Print a count sheet                               | counts               | counting | tested                                                                                      |
| F165 | Start a count flow round                          | counts               | counting | tested                                                                                      |
| F166 | Count one spot                                    | counts               | counting | tested                                                                                      |
| F167 | Count blind flow count                            | counts               | counting | tested                                                                                      |
| F168 | Mark each pallet                                  | counts               | counting | tested                                                                                      |
| F169 | Scan while counting                               | counts               | counting | tested                                                                                      |
| F170 | Stop and go on                                    | counts               | counting | tested                                                                                      |
| F171 | Result                                            | counts               | counting | tested                                                                                      |
| F172 | Review count {id}                                 | counts               | counting | tested                                                                                      |
| F173 | Approve                                           | counts               | counting | tested                                                                                      |
| F174 | Cancel a count                                    | counts               | counting | tested                                                                                      |
| F175 | History rep history                               | history              | office   | tested                                                                                      |
| F176 | Export history                                    | history              | office   | tested                                                                                      |
| F177 | One change entry {id}                             | history              | office   | tested                                                                                      |
| F178 | Undo this change                                  | history              | office   | tested                                                                                      |
| F179 | Value rep value                                   | reports              | office   | tested                                                                                      |
| F180 | Export value                                      | reports              | office   | tested                                                                                      |
| F181 | Losses rep loss                                   | reports              | office   | tested                                                                                      |
| F182 | In and out rep flow                               | reports              | office   | tested                                                                                      |
| F183 | Chart or table                                    | reports              | office   | tested                                                                                      |
| F184 | Settings settings                                 | settings             | office   | tested                                                                                      |
| F185 | Set-up check flow ready                           | settings             | office   | tested                                                                                      |
| F186 | People and roles flow roles                       | Access page          | Counts   | The app's Access page, with the seven stock rights                                          |
| F187 | Morning summary flow mail                         | summary              | office   | Page and settings tested. Nothing sends it yet: it needs a channel and a yes from the owner |
| F188 | Import from Excel flow import                     | importing            | counting | tested                                                                                      |
| F189 | Building measurements flow site                   | storageLayouts/plans | office   | tested                                                                                      |
| F190 | What fits in each place                           | placeSettings        | office   | tested                                                                                      |
| F191 | Suggested spot                                    | settings             | office   | tested                                                                                      |
| F192 | Scan labels before finishing                      | settings             | office   | tested                                                                                      |
| F193 | Not enough to ship                                | settings             | office   | tested                                                                                      |
| F194 | Coming in                                         | settings             | office   | tested                                                                                      |
| F195 | Counting rules                                    | settings             | office   | tested                                                                                      |
| F196 | Warnings                                          | settings             | office   | tested                                                                                      |
| F197 | Your view                                         | none                 | office   | seen                                                                                        |
| F198 | Start over                                        | none                 | Counts   | Preview only: not built                                                                     |
| F199 | QR label of a spot                                | board.*              | counting | tested                                                                                      |
| F200 | Floor strip                                       | board.*              | counting | tested                                                                                      |
| F201 | QR label of a pallet                              | board.*              | counting | tested                                                                                      |
| F202 | Label preview and print                           | board.*              | counting | tested                                                                                      |
| F203 | Paper: pick list                                  | shipments            | trade    | tested                                                                                      |
| F204 | Paper: delivery note                              | shipments            | trade    | tested                                                                                      |
| F205 | Paper: measurements                               | storageLayouts/plans | office   | tested                                                                                      |
| F206 | Map on top, panel below                           | none                 | Frame    | seen                                                                                        |
| F207 | Move the line                                     | none                 | Frame    | seen                                                                                        |
| F208 | Forms get more room                               | none                 | Frame    | seen                                                                                        |
| F209 | Small controls                                    | none                 | Frame    | seen                                                                                        |
| F210 | Touch                                             | none                 | Frame    | tested                                                                                      |
| F211 | Keyboard on the phone                             | none                 | Frame    | tested                                                                                      |
| F212 | Sideways                                          | none                 | Frame    | seen                                                                                        |
| F213 | Widths to test                                    | none                 | Frame    | seen                                                                                        |

## Also needed (not in the preview's own list)

- Apply a layout: see what changes, apply it in steps, refuse while a removed place still holds goods. (backend tested, page `layouts` in part office)
- Two people at once: every write names the version it was based on, and says so when it changed.
- Rights reach existing organisations by an upgrade mutation: `authorization/stockRights:grant`, run once after the deploy. (tested)
- Camera scanning in the search box and in tasks. (tested)
- Old pallets without a lot or a date: "Set lot" for one or many, `lots.give`, page `setLot`. (tested)
- Search finds the papers of goods that already left or came in: `papers.find`. (tested)
- Old addresses of the layout editor and the pallet pages lead to the map.

## Seen in the local app (2026-12-25)

The table above says "seen" only where one function was ticked off by itself. Besides that, whole pages were opened
and used in the local app with the demo stock, on the phone sizes and on the desktop, mostly in both languages:

- To do, Stock (products, lots, spots), In/out, Counts, Reports (history, value, losses, in and out), search results.
- Spot, pallet, several spots, limits, put away, move, drag a pallet, a spot for every pallet, free up space, arrived on
  a spot, a missing pallet that was found.
- Add pallets, add size, take pieces off, correct, set the lot, hold, take out of stock, report and settle a problem.
- Ship out, load, send, a sent shipment, goods that come back, deliveries, receive, kept apart, between buildings.
- Product, product settings, minimum, order more, running low, expired, lot, correct a lot.
- Start a count, count, review, import and export, labels and floor strips on screen and in the print layout.
- Settings, buildings, layouts, measures, morning summary, one change of the history with Undo.

Not seen on real devices: no real phone, no hand scanner, no label printer. Not run: Playwright.

## Timed in a production build (2026-12-25)

800 products and about 1,200 pallets on a local server, as a phone (4G, processor four times slower) and a desktop, on a
busy Mac. "Before" is commit `a1908d385`. A later visit could not be timed there, so its "before" is the new page without
what the browser remembers.

| Map complete with its stock | Before         | After          |
| --------------------------- | -------------- | -------------- |
| Phone, first visit          | 3.79 s         | 3.79 s         |
| Phone, later visit          | 3.22 s         | 2.63 s         |
| Desktop, first visit        | 1.23 s         | 1.20 to 1.32 s |
| Desktop, later visit        | 0.86 to 1.08 s | 0.77 to 1.07 s |

Another tab opens in 50 to 145 ms on the phone, and the map moves at about 110 frames a second. One change takes at most
50 pallets, so a shipment has at most 50; larger jobs are sent in parts where the page allows it.

## Less scrolling and fewer words (2026-12-25)

53 pages and 17 jobs with the same demo stock in a production build, before (`b92fc4086`) and after (`dddfe0ba0`):

| Measured                                  | Before | After |
| ----------------------------------------- | ------ | ----- |
| Phone, screens to scroll                  | 124    | 14    |
| Phone, pages that fit without scrolling   | 17     | 34    |
| Phone, list rows in view at once          | 56     | 169   |
| Small phone in Thai, screens to scroll    | 219    | 36    |
| Desktop, screens to scroll                | 34     | 2     |
| Words on all pages, in English            | 9,890  | 3,569 |
| 17 jobs, screens scrolled                 | 63     | 1.2   |
| 17 jobs, taps                             | 36     | 35    |
| 17 jobs, taps when coming from other work | 36     | 45    |

- "To do" shows one kind of work at a time and opens on the kind somebody chose last (`storage-map:todo`).
- Long lists show 15 to 60 rows first, where it was up to 100. The 37 pages whose lists were not cut went from 21 screens
  of scrolling to 4.
- A transfer is taken in and a problem is settled without a form in between or a note to type.
- Every change of the stock still needs its own button at the end, so the taps are about the same.
- On the phone the colours of the map are behind one button.
- Speed did not change: a later visit on the phone takes 2.66 s, another tab 48 to 112 ms.

## Going live, and back

After the merge deployed:

1. Give the existing roles the new stock rights. Repeat with `{"cursor":"<continueCursor>"}` until `isDone` is true:

   ```sh
   npx convex run --prod authorization/stockRights:grant '{}'
   ```

   Run it straight after the deploy and not again weeks later: a role that lost all stock rights on purpose would get
   them back. Until it ran, the map can be read and the older pages work, but nothing can be changed on the map.
   Done on 2026-12-26 for "Warehouse manager" and "Organization administrator".

2. The occupancy of the zones is rebuilt by the hourly job. To have it at once, see
   [Storage zone occupancy](../operations/storage-zone-occupancy.md).
3. An editor page that was open during the deploy has to be reloaded.
4. Let the old buildings follow the code: [Remove the old layout code](remove-old-layout-code.md), step 1. Done on
   2026-12-26.

To go back:

- Only the web pages: promote the previous Vercel deployment. The old pages work with the new functions, except the old
  layout editor.
- Everything: reverting the merge alone cannot be deployed once the new tables and fields hold data, because the old
  schema refuses them. Revert the merge and keep these files as they are here. The old code typechecks with them:
  `convex/schema.ts`, `convex/stock/schema.ts`, `convex/storageLayouts/schema.ts`, `convex/finishedGoods/schema.ts`,
  `convex/lib/coreSchema.ts`, `convex/lib/inventorySchemaValidators.ts` and `convex/lib/schemaPolicy.ts`.

## Open questions

Before it goes live:

1. The real code of the waiting area with 9 pallets. "F1-OUT" is made up.
2. Answered: one warehouse, and the main hall is `F1-F2`.
3. The eleven unconfirmed sizes, first the walking strip No. 14 (0.30 m in the survey, it looks wider); are the stairs at
   L1 to L4 inside or outside the wall; three shelves have no code.
4. Three job tickets stand on F1 (`F1-L16-2` twice, `F1-L20-2`). Somebody has to check on site which spot that is. Labels
   printed for F1 before 2026-12-26 have to be compared with the new rows.
5. Answered: the two roles of decision 1 under "Going live". The Access page changes it from here.
6. Answered: 751 places after the change, below the 1,000 the space cards of the dashboard stop at.
7. Do people rely on job tickets or on pallets as the stock from day to day, and may the older pallet pages be retired?
   What is packed, scanned or shipped there is not in the map's history and reports.

How it should work (what is built is a guess):

8. Should the morning summary be sent, and how: LINE or email, at 08:00? Nothing sends it yet.
9. Is counting without a connection needed? Is a table of products by building wanted?
10. With hidden numbers on, only people who approve may start a count that shows them. 600 places are the most in one.
11. A best-before date is filled in from how long the product usually keeps, with a hint to check the label.
12. Goods with a date leave by expiry, others by the day they came. "Ask for all" needs them in 7 days.
13. When two people change the same setting, the last one wins. Saved layout sizes have no history and no Undo.
14. Pallets lost on the way can only be written off by people who approve. A pallet found in another building during a
    count is refused until it is sent there.
15. An import takes 2,000 rows and accepts stock that has expired already.
16. Staff can still add named places that no layout has. Should people without the layout right see the list of layouts?
17. The Access page still shows three building rights that no longer do anything. Hide them?
18. Should the older "Choose storage" page stop suggesting closed spots and the waiting area?
