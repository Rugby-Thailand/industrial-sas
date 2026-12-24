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
9. The main hall has 32 rows and the old F1 plan 31. Stock is never copied between them by code.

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

| No.  | Function                                          | Backend              | Part     | State                                              |
| ---- | ------------------------------------------------- | -------------------- | -------- | -------------------------------------------------- |
| F001 | Building tabs                                     | board.buildings      | Frame    | seen                                               |
| F002 | Panel tabs                                        | none                 | Frame    | seen                                               |
| F003 | Back / Close button                               | none                 | Frame    | seen                                               |
| F004 | Leave with unsaved work                           | none                 | Frame    | screen                                             |
| F005 | Panel keeps its place                             | none                 | Frame    | screen                                             |
| F006 | "Show all" and "Show 100 more"                    | none                 | Frame    | screen                                             |
| F007 | Message with Undo                                 | none                 | Frame    | screen                                             |
| F008 | Hint on the map                                   | none                 | Frame    | screen                                             |
| F009 | Address                                           | none                 | Frame    | seen                                               |
| F010 | People switch                                     | none                 | Frame    | Preview only: not built                            |
| F011 | No right                                          | none                 | Frame    | screen                                             |
| F012 | Number box                                        | none                 | Frame    | tested                                             |
| F013 | Stepper                                           | none                 | Frame    | screen                                             |
| F014 | 3D and 2D                                         | none                 | Engine   | seen                                               |
| F015 | Floors                                            | none                 | Engine   | seen                                               |
| F016 | Move the map                                      | none                 | Engine   | tested                                             |
| F017 | Zoom                                              | none                 | Engine   | tested                                             |
| F018 | Rotate                                            | none                 | Engine   | tested                                             |
| F019 | Fit                                               | none                 | Engine   | seen                                               |
| F020 | Fly to a spot                                     | none                 | Engine   | seen                                               |
| F021 | Hover card                                        | none                 | Engine   | seen                                               |
| F022 | Select a spot                                     | none                 | Engine   | seen                                               |
| F023 | Tick a pallet on the map                          | none                 | Engine   | tested                                             |
| F024 | Drag a pallet to another spot                     | none                 | placing  | tested on the map, page todo                       |
| F025 | Colour by Stock                                   | none                 | Engine   | seen                                               |
| F026 | Colour by Fullness                                | none                 | Engine   | tested                                             |
| F027 | Colour by Age                                     | none                 | Engine   | tested                                             |
| F028 | Colour by Expiry                                  | none                 | Engine   | tested                                             |
| F029 | Legend = filter                                   | none                 | Engine   | seen                                               |
| F030 | Legend while choosing or counting                 | none                 | Engine   | tested                                             |
| F031 | Dim and light                                     | none                 | Engine   | seen                                               |
| F032 | Spot names                                        | none                 | Engine   | seen                                               |
| F033 | Row names in the aisle                            | none                 | Engine   | seen                                               |
| F034 | Area names and signs                              | none                 | Engine   | seen                                               |
| F035 | Wall lengths, scale bar                           | none                 | Engine   | seen                                               |
| F036 | Fixtures                                          | none                 | Engine   | seen                                               |
| F037 | Move arrows                                       | none                 | Engine   | tested                                             |
| F038 | Ghost pallets                                     | none                 | Engine   | tested                                             |
| F039 | Walking route                                     | none                 | Engine   | tested                                             |
| F040 | Point at a list row                               | none                 | Engine   | tested                                             |
| F041 | Select several spots                              | none                 | Engine   | tested                                             |
| F042 | Measure                                           | none                 | Engine   | tested                                             |
| F043 | Keyboard                                          | none                 | Engine   | tested                                             |
| F044 | No WebGL                                          | none                 | Engine   | seen                                               |
| F045 | Slow graphics                                     | none                 | Engine   | tested                                             |
| F046 | 10,000 spots                                      | none                 | Engine   | tested                                             |
| F047 | Light, dark, less motion                          | none                 | Engine   | tested                                             |
| F048 | Inside another page (embed)                       | none                 | Engine   | Preview only (embedding): not built                |
| F049 | Search box                                        | board.*              | Frame    | seen                                               |
| F050 | Results results                                   | board.*              | work     | todo                                               |
| F051 | Enter                                             | board.*              | Frame    | seen                                               |
| F052 | Scan a label                                      | board.*              | Frame    | tested                                             |
| F053 | Search box while choosing a spot                  | board.*              | Frame    | screen                                             |
| F054 | Code from another building                        | board.*              | Frame    | screen                                             |
| F055 | Scan field in tasks                               | board.*              | Frame    | screen                                             |
| F056 | Numbers on top                                    | board.*              | work     | backend                                            |
| F057 | Kinds                                             | board.*              | work     | backend                                            |
| F058 | Nothing to do                                     | board.*              | work     | backend                                            |
| F059 | Shipments                                         | shipments            | work     | todo                                               |
| F060 | Add what came in                                  | shipments            | work     | todo                                               |
| F061 | Deliveries due                                    | deliveries           | work     | todo                                               |
| F062 | On the way here                                   | transfers            | work     | todo                                               |
| F063 | Need a spot                                       | moves                | work     | backend                                            |
| F064 | Need a size                                       | moves                | work     | backend                                            |
| F065 | Reserved, not placed yet                          | moves                | work     | backend                                            |
| F066 | Kept apart                                        | deliveries           | work     | todo                                               |
| F067 | Moves                                             | moves                | work     | backend                                            |
| F068 | Problem with a move                               | moves                | work     | backend                                            |
| F069 | Counts                                            | counts               | work     | todo                                               |
| F070 | Expired                                           | lots                 | work     | todo                                               |
| F071 | Reported                                          | problems             | work     | backend                                            |
| F072 | Running low                                       | products             | work     | todo                                               |
| F073 | Due for a count                                   | counts               | work     | todo                                               |
| F074 | Expires within n days                             | lots                 | work     | todo                                               |
| F075 | On hold                                           | handling             | work     | backend                                            |
| F076 | Not found at the last count                       | handling             | work     | backend                                            |
| F077 | Old stock                                         | board.*              | work     | backend                                            |
| F078 | Foot                                              | board.*              | work     | backend                                            |
| F079 | Products                                          | board.*              | work     | backend                                            |
| F080 | Lots                                              | board.*              | work     | backend                                            |
| F081 | Spots                                             | board.*              | work     | backend                                            |
| F082 | Select all spots of the list                      | board.*              | work     | backend                                            |
| F083 | Export for Excel                                  | board.*              | work     | backend                                            |
| F084 | Nothing found                                     | board.*              | work     | backend                                            |
| F085 | Foot                                              | board.*              | work     | backend                                            |
| F086 | Spot head                                         | board.*              | work     | backend                                            |
| F087 | Rack level                                        | board.*              | work     | backend                                            |
| F088 | How full                                          | board.*              | work     | backend                                            |
| F089 | Notes on a spot                                   | board.*              | work     | backend                                            |
| F090 | Last count                                        | board.*              | work     | backend                                            |
| F091 | Pallet list by product                            | board.*              | work     | backend                                            |
| F092 | Picked bar                                        | board.*              | work     | backend                                            |
| F093 | Ship or move the picked                           | board.*              | work     | backend                                            |
| F094 | Latest changes                                    | history              | work     | backend                                            |
| F095 | What fits here                                    | board.*              | work     | backend                                            |
| F096 | Spot foot                                         | board.*              | work     | backend                                            |
| F097 | Put pallets here flow fill                        | handling             | placing  | backend                                            |
| F098 | Spot settings flow spot                           | placeSettings        | work     | backend                                            |
| F099 | Open again                                        | placeSettings        | work     | backend                                            |
| F100 | Pallet page                                       | board.*              | work     | backend                                            |
| F101 | Notes on a pallet                                 | board.*              | work     | backend                                            |
| F102 | Pallet links                                      | board.*              | work     | backend                                            |
| F103 | Pallet foot                                       | board.*              | work     | backend                                            |
| F104 | Pallet label and history                          | board.*              | work     | backend                                            |
| F105 | Several spots many                                | board.*              | work     | backend                                            |
| F106 | Settings for several spots flow bulk              | placeSettings        | work     | backend                                            |
| F107 | Put away / Move flow place, flow move             | moves                | placing  | backend                                            |
| F108 | Why a spot is refused                             | moves                | placing  | backend                                            |
| F109 | No spot at all                                    | moves                | placing  | backend                                            |
| F110 | Conditions not set                                | moves                | placing  | backend                                            |
| F111 | Only some fit                                     | moves                | placing  | backend                                            |
| F112 | Scan first                                        | moves                | placing  | backend                                            |
| F113 | Finish now or later                               | moves                | placing  | backend                                            |
| F114 | Confirm by scan flow confirm                      | moves                | placing  | backend                                            |
| F115 | Picked up, Placed, Put back, Cancel move, Release | moves                | placing  | backend                                            |
| F116 | A spot for every pallet flow batch                | moves                | placing  | backend                                            |
| F117 | Free up space flow tidy                           | moves                | placing  | backend                                            |
| F118 | Add pallets flow add                              | handling             | placing  | backend                                            |
| F119 | Add size flow size                                | handling             | placing  | backend                                            |
| F120 | Correct pieces or size                            | handling             | placing  | backend                                            |
| F121 | Take pieces off flow take                         | handling             | placing  | backend                                            |
| F122 | Put on hold flow hold                             | handling             | placing  | backend                                            |
| F123 | End hold                                          | handling             | placing  | backend                                            |
| F124 | Take out of stock flow gone                       | handling             | placing  | backend                                            |
| F125 | Report a problem flow prob                        | problems             | work     | backend                                            |
| F126 | Settle a problem flow settle                      | problems             | work     | backend                                            |
| F127 | Expired lots flow dead                            | lots                 | goods    | todo                                               |
| F128 | Missing pallet                                    | handling             | placing  | backend                                            |
| F129 | Ship out flow ship                                | shipments            | trade    | todo                                               |
| F130 | Customer, day, reference                          | shipments            | trade    | todo                                               |
| F131 | Short                                             | shipments            | trade    | todo                                               |
| F132 | Pick list                                         | shipments            | trade    | todo                                               |
| F133 | Save or start                                     | shipments            | trade    | todo                                               |
| F134 | Cancel a shipment                                 | shipments            | trade    | todo                                               |
| F135 | Load flow load                                    | shipments            | trade    | todo                                               |
| F136 | Waiting area                                      | shipments            | trade    | todo                                               |
| F137 | Ship                                              | shipments            | trade    | todo                                               |
| F138 | Papers for a shipment                             | shipments            | trade    | todo                                               |
| F139 | Send to our own building                          | shipments, transfers | trade    | todo                                               |
| F140 | Bring some here                                   | shipments, transfers | trade    | todo                                               |
| F141 | Coming in                                         | deliveries           | trade    | todo                                               |
| F142 | Requests                                          | deliveries           | trade    | todo                                               |
| F143 | Going out                                         | deliveries           | trade    | todo                                               |
| F144 | Expect a delivery flow expect                     | deliveries           | goods    | todo                                               |
| F145 | One delivery del {id}                             | deliveries           | goods    | todo                                               |
| F146 | Receive flow get                                  | deliveries           | goods    | todo                                               |
| F147 | Lot and date checks                               | deliveries           | goods    | todo                                               |
| F148 | Same delivery note twice                          | deliveries           | goods    | todo                                               |
| F149 | Close the rest flow shut                          | deliveries           | goods    | todo                                               |
| F150 | Kept apart: keep or send back flow giveback       | deliveries           | goods    | todo                                               |
| F151 | Order more flow ask                               | deliveries           | goods    | todo                                               |
| F152 | Ask for all                                       | deliveries           | goods    | todo                                               |
| F153 | Transfer arrives flow arrive                      | transfers            | trade    | todo                                               |
| F154 | One old shipment sent {id}                        | shipments            | trade    | todo                                               |
| F155 | Ship the same again                               | shipments            | trade    | todo                                               |
| F156 | Goods come back flow back                         | returns              | trade    | todo                                               |
| F157 | Product page product {name}                       | products             | goods    | todo                                               |
| F158 | Minimum stock flow least                          | products             | goods    | todo                                               |
| F159 | Stock settings flow prod                          | products             | goods    | todo                                               |
| F160 | Product foot                                      | products             | goods    | todo                                               |
| F161 | Lot page lot {lot}                                | lots                 | goods    | todo                                               |
| F162 | Correct lot flow lot                              | lots                 | goods    | todo                                               |
| F163 | Counts tab counts                                 | counts               | counting | todo                                               |
| F164 | Print a count sheet                               | counts               | counting | todo                                               |
| F165 | Start a count flow round                          | counts               | counting | todo                                               |
| F166 | Count one spot                                    | counts               | counting | todo                                               |
| F167 | Count blind flow count                            | counts               | counting | todo                                               |
| F168 | Mark each pallet                                  | counts               | counting | todo                                               |
| F169 | Scan while counting                               | counts               | counting | todo                                               |
| F170 | Stop and go on                                    | counts               | counting | todo                                               |
| F171 | Result                                            | counts               | counting | todo                                               |
| F172 | Review count {id}                                 | counts               | counting | todo                                               |
| F173 | Approve                                           | counts               | counting | todo                                               |
| F174 | Cancel a count                                    | counts               | counting | todo                                               |
| F175 | History rep history                               | history              | office   | backend                                            |
| F176 | Export history                                    | history              | office   | backend                                            |
| F177 | One change entry {id}                             | history              | office   | backend                                            |
| F178 | Undo this change                                  | history              | office   | backend                                            |
| F179 | Value rep value                                   | reports              | office   | todo                                               |
| F180 | Export value                                      | reports              | office   | todo                                               |
| F181 | Losses rep loss                                   | reports              | office   | todo                                               |
| F182 | In and out rep flow                               | reports              | office   | todo                                               |
| F183 | Chart or table                                    | reports              | office   | todo                                               |
| F184 | Settings settings                                 | settings             | office   | todo                                               |
| F185 | Set-up check flow ready                           | settings             | office   | todo                                               |
| F186 | People and roles flow roles                       | Access page          | Counts   | The app's Access page, with the seven stock rights |
| F187 | Morning summary flow mail                         | summary              | office   | todo                                               |
| F188 | Import from Excel flow import                     | importing            | counting | todo                                               |
| F189 | Building measurements flow site                   | storageLayouts/plans | office   | todo                                               |
| F190 | What fits in each place                           | placeSettings        | office   | todo                                               |
| F191 | Suggested spot                                    | settings             | office   | todo                                               |
| F192 | Scan labels before finishing                      | settings             | office   | todo                                               |
| F193 | Not enough to ship                                | settings             | office   | todo                                               |
| F194 | Coming in                                         | settings             | office   | todo                                               |
| F195 | Counting rules                                    | settings             | office   | todo                                               |
| F196 | Warnings                                          | settings             | office   | todo                                               |
| F197 | Your view                                         | none                 | office   | seen                                               |
| F198 | Start over                                        | none                 | Counts   | Preview only: not built                            |
| F199 | QR label of a spot                                | board.*              | counting | todo                                               |
| F200 | Floor strip                                       | board.*              | counting | todo                                               |
| F201 | QR label of a pallet                              | board.*              | counting | todo                                               |
| F202 | Label preview and print                           | board.*              | counting | todo                                               |
| F203 | Paper: pick list                                  | shipments            | trade    | todo                                               |
| F204 | Paper: delivery note                              | shipments            | trade    | todo                                               |
| F205 | Paper: measurements                               | storageLayouts/plans | office   | todo                                               |
| F206 | Map on top, panel below                           | none                 | Frame    | seen                                               |
| F207 | Move the line                                     | none                 | Frame    | seen                                               |
| F208 | Forms get more room                               | none                 | Frame    | screen                                             |
| F209 | Small controls                                    | none                 | Frame    | seen                                               |
| F210 | Touch                                             | none                 | Frame    | tested                                             |
| F211 | Keyboard on the phone                             | none                 | Frame    | tested                                             |
| F212 | Sideways                                          | none                 | Frame    | seen                                               |
| F213 | Widths to test                                    | none                 | Frame    | todo                                               |

## Also needed (not in the preview's own list)

- Apply a layout: see what changes, apply it in steps, refuse while a removed place still holds goods. (backend tested, page `layouts` in part office)
- Two people at once: every write names the version it was based on, and says so when it changed.
- Rights reach existing organisations by an upgrade mutation: `authorization/stockRights:grant`, run once after the deploy. (tested)
- Camera scanning in the search box and in tasks. (tested)
- Old addresses of the layout editor and the pallet pages lead to the map.
