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

| Part           | Files                                                                                                                           | Messages                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Shared         | `convex/model/storageMap/*`, `convex/model/stock/{board,fit}.ts`, `convex/stock/{schema,command,places,seating,board}.ts`       |                                       |
| Engine         | `src/features/storageMap/engine/**`                                                                                             | none                                  |
| Layouts        | `convex/storageLayouts/plans.ts`, `convex/model/storageMap/plans.ts`                                                            |                                       |
| Pallets        | `convex/stock/{handling,moves,placeSettings,problems,history}.ts`, `convex/model/stock/{suggest,leave,undo}.ts`                 | `stockPallets.json`                   |
| Flows          | `convex/stock/{shipments,transfers,deliveries,returns,products,lots}.ts`, `convex/model/stock/{shipping,receiving,ordering}.ts` | `stockFlows.json`                     |
| Counts         | `convex/stock/{counts,settings,reports,importing,summary}.ts`, `convex/model/stock/{counting,settings,reporting,importRows}.ts` | `stockCounts.json`                    |
| Frame          | `src/features/storageMap/**` except `engine`, the route `/storage-map`                                                          | `stockMapUi.json`, `stockWorkUi.json` |
| Flow screens   | `src/features/storageMap/trade/**`                                                                                              | `stockTradeUi.json`                   |
| Office screens | `src/features/storageMap/office/**`                                                                                             | `stockOfficeUi.json`                  |
| Editor removal | the files in section E3 to E6 of the inventory                                                                                  | `storageLayouts.json`                 |

## Checklist

States: todo, backend, screen, tested, seen (checked by eye in the local app).

| No.  | Function                                          | Backend              | Part    | State                                              |
| ---- | ------------------------------------------------- | -------------------- | ------- | -------------------------------------------------- |
| F001 | Building tabs                                     | board.buildings      | Frame   | todo                                               |
| F002 | Panel tabs                                        | none                 | Frame   | todo                                               |
| F003 | Back / Close button                               | none                 | Frame   | todo                                               |
| F004 | Leave with unsaved work                           | none                 | Frame   | todo                                               |
| F005 | Panel keeps its place                             | none                 | Frame   | todo                                               |
| F006 | "Show all" and "Show 100 more"                    | none                 | Frame   | todo                                               |
| F007 | Message with Undo                                 | none                 | Frame   | todo                                               |
| F008 | Hint on the map                                   | none                 | Frame   | todo                                               |
| F009 | Address                                           | none                 | Frame   | todo                                               |
| F010 | People switch                                     | none                 | Frame   | Preview only: not built                            |
| F011 | No right                                          | none                 | Frame   | todo                                               |
| F012 | Number box                                        | none                 | Frame   | todo                                               |
| F013 | Stepper                                           | none                 | Frame   | todo                                               |
| F014 | 3D and 2D                                         | none                 | Engine  | todo                                               |
| F015 | Floors                                            | none                 | Engine  | todo                                               |
| F016 | Move the map                                      | none                 | Engine  | todo                                               |
| F017 | Zoom                                              | none                 | Engine  | todo                                               |
| F018 | Rotate                                            | none                 | Engine  | todo                                               |
| F019 | Fit                                               | none                 | Engine  | todo                                               |
| F020 | Fly to a spot                                     | none                 | Engine  | todo                                               |
| F021 | Hover card                                        | none                 | Engine  | todo                                               |
| F022 | Select a spot                                     | none                 | Engine  | todo                                               |
| F023 | Tick a pallet on the map                          | none                 | Engine  | todo                                               |
| F024 | Drag a pallet to another spot                     | none                 | Engine  | todo                                               |
| F025 | Colour by Stock                                   | none                 | Engine  | todo                                               |
| F026 | Colour by Fullness                                | none                 | Engine  | todo                                               |
| F027 | Colour by Age                                     | none                 | Engine  | todo                                               |
| F028 | Colour by Expiry                                  | none                 | Engine  | todo                                               |
| F029 | Legend = filter                                   | none                 | Engine  | todo                                               |
| F030 | Legend while choosing or counting                 | none                 | Engine  | todo                                               |
| F031 | Dim and light                                     | none                 | Engine  | todo                                               |
| F032 | Spot names                                        | none                 | Engine  | todo                                               |
| F033 | Row names in the aisle                            | none                 | Engine  | todo                                               |
| F034 | Area names and signs                              | none                 | Engine  | todo                                               |
| F035 | Wall lengths, scale bar                           | none                 | Engine  | todo                                               |
| F036 | Fixtures                                          | none                 | Engine  | todo                                               |
| F037 | Move arrows                                       | none                 | Engine  | todo                                               |
| F038 | Ghost pallets                                     | none                 | Engine  | todo                                               |
| F039 | Walking route                                     | none                 | Engine  | todo                                               |
| F040 | Point at a list row                               | none                 | Engine  | todo                                               |
| F041 | Select several spots                              | none                 | Engine  | todo                                               |
| F042 | Measure                                           | none                 | Engine  | todo                                               |
| F043 | Keyboard                                          | none                 | Engine  | todo                                               |
| F044 | No WebGL                                          | none                 | Engine  | todo                                               |
| F045 | Slow graphics                                     | none                 | Engine  | todo                                               |
| F046 | 10,000 spots                                      | none                 | Engine  | todo                                               |
| F047 | Light, dark, less motion                          | none                 | Engine  | todo                                               |
| F048 | Inside another page (embed)                       | none                 | Engine  | Preview only (embedding): not built                |
| F049 | Search box                                        | board.*              | Frame   | todo                                               |
| F050 | Results results                                   | board.*              | Frame   | todo                                               |
| F051 | Enter                                             | board.*              | Frame   | todo                                               |
| F052 | Scan a label                                      | board.*              | Frame   | todo                                               |
| F053 | Search box while choosing a spot                  | board.*              | Frame   | todo                                               |
| F054 | Code from another building                        | board.*              | Frame   | todo                                               |
| F055 | Scan field in tasks                               | board.*              | Frame   | todo                                               |
| F056 | Numbers on top                                    | board.*              | Pallets | todo                                               |
| F057 | Kinds                                             | board.*              | Pallets | todo                                               |
| F058 | Nothing to do                                     | board.*              | Pallets | todo                                               |
| F059 | Shipments                                         | shipments            | Pallets | todo                                               |
| F060 | Add what came in                                  | shipments            | Pallets | todo                                               |
| F061 | Deliveries due                                    | deliveries           | Pallets | todo                                               |
| F062 | On the way here                                   | transfers            | Pallets | todo                                               |
| F063 | Need a spot                                       | moves                | Pallets | todo                                               |
| F064 | Need a size                                       | moves                | Pallets | todo                                               |
| F065 | Reserved, not placed yet                          | moves                | Pallets | todo                                               |
| F066 | Kept apart                                        | deliveries           | Pallets | todo                                               |
| F067 | Moves                                             | moves                | Pallets | todo                                               |
| F068 | Problem with a move                               | moves                | Pallets | todo                                               |
| F069 | Counts                                            | counts               | Pallets | todo                                               |
| F070 | Expired                                           | lots                 | Pallets | todo                                               |
| F071 | Reported                                          | problems             | Pallets | todo                                               |
| F072 | Running low                                       | products             | Pallets | todo                                               |
| F073 | Due for a count                                   | counts               | Pallets | todo                                               |
| F074 | Expires within n days                             | lots                 | Pallets | todo                                               |
| F075 | On hold                                           | handling             | Pallets | todo                                               |
| F076 | Not found at the last count                       | handling             | Pallets | todo                                               |
| F077 | Old stock                                         | board.*              | Pallets | todo                                               |
| F078 | Foot                                              | board.*              | Pallets | todo                                               |
| F079 | Products                                          | board.*              | Pallets | todo                                               |
| F080 | Lots                                              | board.*              | Pallets | todo                                               |
| F081 | Spots                                             | board.*              | Pallets | todo                                               |
| F082 | Select all spots of the list                      | board.*              | Pallets | todo                                               |
| F083 | Export for Excel                                  | board.*              | Pallets | todo                                               |
| F084 | Nothing found                                     | board.*              | Pallets | todo                                               |
| F085 | Foot                                              | board.*              | Pallets | todo                                               |
| F086 | Spot head                                         | board.*              | Pallets | todo                                               |
| F087 | Rack level                                        | board.*              | Pallets | todo                                               |
| F088 | How full                                          | board.*              | Pallets | todo                                               |
| F089 | Notes on a spot                                   | board.*              | Pallets | todo                                               |
| F090 | Last count                                        | board.*              | Pallets | todo                                               |
| F091 | Pallet list by product                            | board.*              | Pallets | todo                                               |
| F092 | Picked bar                                        | board.*              | Pallets | todo                                               |
| F093 | Ship or move the picked                           | board.*              | Pallets | todo                                               |
| F094 | Latest changes                                    | history              | Pallets | todo                                               |
| F095 | What fits here                                    | board.*              | Pallets | todo                                               |
| F096 | Spot foot                                         | board.*              | Pallets | todo                                               |
| F097 | Put pallets here flow fill                        | handling             | Pallets | todo                                               |
| F098 | Spot settings flow spot                           | placeSettings        | Pallets | todo                                               |
| F099 | Open again                                        | placeSettings        | Pallets | todo                                               |
| F100 | Pallet page                                       | board.*              | Pallets | todo                                               |
| F101 | Notes on a pallet                                 | board.*              | Pallets | todo                                               |
| F102 | Pallet links                                      | board.*              | Pallets | todo                                               |
| F103 | Pallet foot                                       | board.*              | Pallets | todo                                               |
| F104 | Pallet label and history                          | board.*              | Pallets | todo                                               |
| F105 | Several spots many                                | board.*              | Pallets | todo                                               |
| F106 | Settings for several spots flow bulk              | placeSettings        | Pallets | todo                                               |
| F107 | Put away / Move flow place, flow move             | moves                | Pallets | todo                                               |
| F108 | Why a spot is refused                             | moves                | Pallets | todo                                               |
| F109 | No spot at all                                    | moves                | Pallets | todo                                               |
| F110 | Conditions not set                                | moves                | Pallets | todo                                               |
| F111 | Only some fit                                     | moves                | Pallets | todo                                               |
| F112 | Scan first                                        | moves                | Pallets | todo                                               |
| F113 | Finish now or later                               | moves                | Pallets | todo                                               |
| F114 | Confirm by scan flow confirm                      | moves                | Pallets | todo                                               |
| F115 | Picked up, Placed, Put back, Cancel move, Release | moves                | Pallets | todo                                               |
| F116 | A spot for every pallet flow batch                | moves                | Pallets | todo                                               |
| F117 | Free up space flow tidy                           | moves                | Pallets | todo                                               |
| F118 | Add pallets flow add                              | handling             | Pallets | todo                                               |
| F119 | Add size flow size                                | handling             | Pallets | todo                                               |
| F120 | Correct pieces or size                            | handling             | Pallets | todo                                               |
| F121 | Take pieces off flow take                         | handling             | Pallets | todo                                               |
| F122 | Put on hold flow hold                             | handling             | Pallets | todo                                               |
| F123 | End hold                                          | handling             | Pallets | todo                                               |
| F124 | Take out of stock flow gone                       | handling             | Pallets | todo                                               |
| F125 | Report a problem flow prob                        | problems             | Pallets | todo                                               |
| F126 | Settle a problem flow settle                      | problems             | Pallets | todo                                               |
| F127 | Expired lots flow dead                            | lots                 | Pallets | todo                                               |
| F128 | Missing pallet                                    | handling             | Pallets | todo                                               |
| F129 | Ship out flow ship                                | shipments            | Flows   | todo                                               |
| F130 | Customer, day, reference                          | shipments            | Flows   | todo                                               |
| F131 | Short                                             | shipments            | Flows   | todo                                               |
| F132 | Pick list                                         | shipments            | Flows   | todo                                               |
| F133 | Save or start                                     | shipments            | Flows   | todo                                               |
| F134 | Cancel a shipment                                 | shipments            | Flows   | todo                                               |
| F135 | Load flow load                                    | shipments            | Flows   | todo                                               |
| F136 | Waiting area                                      | shipments            | Flows   | todo                                               |
| F137 | Ship                                              | shipments            | Flows   | todo                                               |
| F138 | Papers for a shipment                             | shipments            | Flows   | todo                                               |
| F139 | Send to our own building                          | shipments, transfers | Flows   | todo                                               |
| F140 | Bring some here                                   | shipments, transfers | Flows   | todo                                               |
| F141 | Coming in                                         | deliveries           | Flows   | todo                                               |
| F142 | Requests                                          | deliveries           | Flows   | todo                                               |
| F143 | Going out                                         | deliveries           | Flows   | todo                                               |
| F144 | Expect a delivery flow expect                     | deliveries           | Flows   | todo                                               |
| F145 | One delivery del {id}                             | deliveries           | Flows   | todo                                               |
| F146 | Receive flow get                                  | deliveries           | Flows   | todo                                               |
| F147 | Lot and date checks                               | deliveries           | Flows   | todo                                               |
| F148 | Same delivery note twice                          | deliveries           | Flows   | todo                                               |
| F149 | Close the rest flow shut                          | deliveries           | Flows   | todo                                               |
| F150 | Kept apart: keep or send back flow giveback       | deliveries           | Flows   | todo                                               |
| F151 | Order more flow ask                               | deliveries           | Flows   | todo                                               |
| F152 | Ask for all                                       | deliveries           | Flows   | todo                                               |
| F153 | Transfer arrives flow arrive                      | transfers            | Flows   | todo                                               |
| F154 | One old shipment sent {id}                        | shipments            | Flows   | todo                                               |
| F155 | Ship the same again                               | shipments            | Flows   | todo                                               |
| F156 | Goods come back flow back                         | returns              | Flows   | todo                                               |
| F157 | Product page product {name}                       | products             | Flows   | todo                                               |
| F158 | Minimum stock flow least                          | products             | Flows   | todo                                               |
| F159 | Stock settings flow prod                          | products             | Flows   | todo                                               |
| F160 | Product foot                                      | products             | Flows   | todo                                               |
| F161 | Lot page lot {lot}                                | lots                 | Flows   | todo                                               |
| F162 | Correct lot flow lot                              | lots                 | Flows   | todo                                               |
| F163 | Counts tab counts                                 | counts               | Counts  | todo                                               |
| F164 | Print a count sheet                               | counts               | Counts  | todo                                               |
| F165 | Start a count flow round                          | counts               | Counts  | todo                                               |
| F166 | Count one spot                                    | counts               | Counts  | todo                                               |
| F167 | Count blind flow count                            | counts               | Counts  | todo                                               |
| F168 | Mark each pallet                                  | counts               | Counts  | todo                                               |
| F169 | Scan while counting                               | counts               | Counts  | todo                                               |
| F170 | Stop and go on                                    | counts               | Counts  | todo                                               |
| F171 | Result                                            | counts               | Counts  | todo                                               |
| F172 | Review count {id}                                 | counts               | Counts  | todo                                               |
| F173 | Approve                                           | counts               | Counts  | todo                                               |
| F174 | Cancel a count                                    | counts               | Counts  | todo                                               |
| F175 | History rep history                               | history              | Pallets | todo                                               |
| F176 | Export history                                    | history              | Pallets | todo                                               |
| F177 | One change entry {id}                             | history              | Pallets | todo                                               |
| F178 | Undo this change                                  | history              | Pallets | todo                                               |
| F179 | Value rep value                                   | reports              | Counts  | todo                                               |
| F180 | Export value                                      | reports              | Counts  | todo                                               |
| F181 | Losses rep loss                                   | reports              | Counts  | todo                                               |
| F182 | In and out rep flow                               | reports              | Counts  | todo                                               |
| F183 | Chart or table                                    | reports              | Counts  | todo                                               |
| F184 | Settings settings                                 | settings             | Counts  | todo                                               |
| F185 | Set-up check flow ready                           | settings             | Counts  | todo                                               |
| F186 | People and roles flow roles                       | Access page          | Counts  | The app's Access page, with the seven stock rights |
| F187 | Morning summary flow mail                         | summary              | Counts  | todo                                               |
| F188 | Import from Excel flow import                     | importing            | Counts  | todo                                               |
| F189 | Building measurements flow site                   | storageLayouts/plans | Layouts | todo                                               |
| F190 | What fits in each place                           | placeSettings        | Counts  | todo                                               |
| F191 | Suggested spot                                    | settings             | Counts  | todo                                               |
| F192 | Scan labels before finishing                      | settings             | Counts  | todo                                               |
| F193 | Not enough to ship                                | settings             | Counts  | todo                                               |
| F194 | Coming in                                         | settings             | Counts  | todo                                               |
| F195 | Counting rules                                    | settings             | Counts  | todo                                               |
| F196 | Warnings                                          | settings             | Counts  | todo                                               |
| F197 | Your view                                         | none                 | Counts  | todo                                               |
| F198 | Start over                                        | none                 | Counts  | Preview only: not built                            |
| F199 | QR label of a spot                                | board.*              | Counts  | todo                                               |
| F200 | Floor strip                                       | board.*              | Counts  | todo                                               |
| F201 | QR label of a pallet                              | board.*              | Counts  | todo                                               |
| F202 | Label preview and print                           | board.*              | Counts  | todo                                               |
| F203 | Paper: pick list                                  | shipments            | Counts  | todo                                               |
| F204 | Paper: delivery note                              | shipments            | Counts  | todo                                               |
| F205 | Paper: measurements                               | storageLayouts/plans | Counts  | todo                                               |
| F206 | Map on top, panel below                           | none                 | Frame   | todo                                               |
| F207 | Move the line                                     | none                 | Frame   | todo                                               |
| F208 | Forms get more room                               | none                 | Frame   | todo                                               |
| F209 | Small controls                                    | none                 | Frame   | todo                                               |
| F210 | Touch                                             | none                 | Frame   | todo                                               |
| F211 | Keyboard on the phone                             | none                 | Frame   | todo                                               |
| F212 | Sideways                                          | none                 | Frame   | todo                                               |
| F213 | Widths to test                                    | none                 | Frame   | todo                                               |

## Also needed (not in the preview's own list)

- Apply a layout: see what changes, apply it in steps, refuse while a removed place still holds goods.
- Two people at once: every write names the version it was based on, and says so when it changed.
- Rights reach existing organisations by an upgrade mutation.
- Camera scanning in the search box and in tasks.
- Old addresses of the layout editor and the pallet pages lead to the map.
