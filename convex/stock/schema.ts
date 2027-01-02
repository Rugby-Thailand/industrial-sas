/**
 * Stock work on the storage map: what is planned, expected, counted, kept
 * apart and changed. The pallets themselves, where they stand and their moves
 * stay in the finished-goods tables, so there is one record of the stock.
 *
 * Numbers people read (S-000101) come from `stockCounters`. Every change goes
 * through `stockCommand`, which writes `stockHistory` and what undoing needs.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { jobPieces } from "../lib/inventorySchemaValidators";
import { byOrg, tenantFields } from "../lib/tenantTable";
import { imported, jobImportTables } from "./jobsImportSchema";
import { stamps, warehouse } from "./schemaFields";
import {
  areas,
  flow,
  languages,
  pole,
  signs,
  sticker,
  trucks,
  truckSize,
} from "./settingsSchema";

const building = { ...warehouse, buildingId: v.id("storageBuildings") };
/** One product of a shipment: whole pallets, or a number of pieces. */
export const shipmentLine = v.object({
  productId: v.id("finishedGoodsProducts"),
  unit: v.union(v.literal("PALLETS"), v.literal("PIECES")),
  quantity: v.number(),
});
/** Where a shipment goes. None: not decided yet. */
export const shipmentParty = v.union(
  v.object({
    kind: v.literal("CUSTOMER"),
    customerId: v.optional(v.id("customers")),
    siteId: v.optional(v.id("customerSites")),
    /** The name that day, or a name typed by hand. */
    name: v.string(),
  }),
  v.object({
    kind: v.literal("BUILDING"),
    buildingId: v.id("storageBuildings"),
    name: v.string(),
  }),
);
/** A pallet as it left, so that part of it can come back later. */
const dispatchedPallet = v.object({
  palletId: v.id("finishedGoodsPallets"),
  code: v.string(),
  productId: v.id("finishedGoodsProducts"),
  /** Its lot then: what stayed behind may get another one. */
  lot: v.optional(v.string()),
  lotId: v.optional(v.id("stockLots")),
  expiresOn: v.optional(v.string()),
  pieces: v.number(),
  /** Pieces that came back since. */
  returned: v.number(),
  /** What went of each job, when several jobs share the pallet. */
  jobs: v.optional(jobPieces),
  /** What the customer did not get, once somebody said what arrived. */
  short: v.optional(
    v.object({
      pieces: v.number(),
      /** Of which jobs. Missing: the pallet left without a job. */
      jobs: v.optional(jobPieces),
      /**
       * It came back on the truck, as this pallet: the same one when all of it
       * did. Missing: nobody knows where the pieces are.
       */
      back: v.optional(
        v.object({
          palletId: v.id("finishedGoodsPallets"),
          reason: v.string(),
        }),
      ),
    }),
  ),
});
const deliveryLine = v.object({
  productId: v.id("finishedGoodsProducts"),
  quantity: v.number(),
  received: v.number(),
  refused: v.number(),
});
const receiptLine = v.object({
  productId: v.id("finishedGoodsProducts"),
  lot: v.string(),
  pieces: v.number(),
  pallets: v.number(),
  /** Above what was ordered: kept apart. */
  extra: v.number(),
  refused: v.number(),
  refusedReason: v.optional(v.string()),
});
const supplierFields = {
  /** The supplier's name that day. */
  supplierName: v.string(),
  supplierId: v.optional(v.id("procurementSuppliers")),
};
const historyLine = v.object({
  productId: v.id("finishedGoodsProducts"),
  lot: v.optional(v.string()),
  /** Change in the number of pallets and pieces. */
  pallets: v.number(),
  pieces: v.number(),
  /** Baht at the lot's cost that day. Only for people who may see costs. */
  value: v.optional(v.number()),
  /** Of these pieces, when the change has several reasons. */
  reason: v.optional(v.string()),
});
export const historyKind = v.union(
  v.literal("RECEIVED"),
  v.literal("PUT_AWAY"),
  v.literal("MOVED"),
  v.literal("SHIPPED"),
  v.literal("SENT_TO_BUILDING"),
  v.literal("CAME_FROM_BUILDING"),
  v.literal("CUSTOMER_RETURN"),
  /** Somebody said what the customer got. */
  v.literal("ARRIVED"),
  v.literal("SUPPLIER_RETURN"),
  v.literal("USED"),
  v.literal("WRITTEN_OFF"),
  v.literal("FOUND"),
  v.literal("COUNTED"),
  v.literal("HOLD"),
  v.literal("CORRECTED"),
  v.literal("PLANNED"),
  v.literal("SETTINGS"),
);
/** What a change made of the order of a job, and what it was before. */
const orderChange = v.object({
  jobId: v.id("stockPackJobs"),
  ordered: v.number(),
  orderedFirst: v.optional(v.number()),
  became: v.number(),
});
/** One record as it was, and a check that nothing changed it since. */
const undoRecordFields = v.object({
  table: v.string(),
  id: v.string(),
  was: v.union(v.literal("CREATED"), v.literal("CHANGED")),
  /** The changed fields as they were, as JSON. */
  before: v.string(),
  digest: v.string(),
});
/**
 * A message and what to fill in. `pallets.placed` is `events.placed` of the
 * namespace `StockPallets`; `flows` and `counts` work the same way.
 */
const historyText = v.object({
  key: v.string(),
  values: v.record(v.string(), v.union(v.string(), v.number())),
});

/** A customer a truck visits, with its jobs: see `model/stock/truckPlan.ts`. */
const plannedStop = v.object({
  customerId: v.id("customers"),
  jobs: v.array(
    v.object({
      jobId: v.id("stockPackJobs"),
      /** Only so many of its pallets. Missing: all that are left of it. */
      pallets: v.optional(v.number()),
      /** The day the job left on when it was planned. */
      day: v.string(),
      /** It left the plan by itself, and comes back if that is undone. */
      off: v.optional(
        v.object({
          why: v.union(
            v.literal("DAY"),
            v.literal("DONE"),
            v.literal("CANCELLED"),
            v.literal("CUSTOMER"),
          ),
          at: v.number(),
          seen: v.optional(v.literal(true)),
        }),
      ),
    }),
  ),
});

export const stockTables = {
  ...jobImportTables,

  /** Last number given out, one row per warehouse and kind of document. */
  stockCounters: defineTable(
    tenantFields({ ...warehouse, kind: v.string(), last: v.number() }),
  ).index("by_orgId_warehouseId_kind", byOrg("warehouseId", "kind")),

  /**
   * How a warehouse works. A warehouse without a row uses the defaults in
   * `model/stock/settings.ts`. "Full" and "old" stay with the dashboard.
   */
  stockSettings: defineTable(
    tenantFields({
      ...warehouse,
      suggest: v.union(
        v.literal("SAME"),
        v.literal("FILL"),
        v.literal("EMPTY"),
      ),
      scanLabels: v.boolean(),
      countEveryDays: v.number(),
      expirySoonDays: v.number(),
      shortShipments: v.union(v.literal("KEEP"), v.literal("BLOCK")),
      secondApprover: v.boolean(),
      blindCounts: v.boolean(),
      overReceivePercent: v.number(),
      /** So many pallets the waiting area takes, where the step is on. */
      waitPlaces: v.optional(v.number()),
      /** The steps of the floor that were chosen, see `model/stock/flow.ts`. */
      flow: v.optional(flow),
      /** The machine signs a business has, see `model/stock/nextSigns.ts`. */
      signs: v.optional(signs),
      /** Languages of the floor beside Thai and English. Missing is off. */
      languages: v.optional(languages),
      /** Where the colours of the pole end, see `model/stock/areas.ts`. */
      pole: v.optional(pole),
      /** Rows that are for one customer, one height, or both. */
      areas: v.optional(areas),
      /** The packing bays by name, see `model/stock/prints.ts`. */
      bays: v.optional(v.array(v.object({ id: v.string(), name: v.string() }))),
      /** What was chosen for the sticker; a missing switch keeps its default. */
      sticker: v.optional(sticker),
      /** What was chosen about trucks, see `model/stock/trucks.ts`. */
      trucks: v.optional(trucks),
      /** False: no new paper sheets. Missing is on. */
      sheets: v.optional(v.boolean()),
      ...stamps,
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),

  /** What was set for one place. A missing field keeps the plan's value. */
  stockPlaceSettings: defineTable(
    tenantFields({
      ...building,
      locationId: v.id("locations"),
      /** The place takes nothing new until this is cleared. */
      closedReason: v.optional(v.string()),
      palletWidthMm: v.optional(v.number()),
      palletDepthMm: v.optional(v.number()),
      palletHeightMm: v.optional(v.number()),
      /** Pallets on top of each other, or boards of a shelf. */
      stackHigh: v.optional(v.number()),
      /** Upper case, in place of the plan's. "ANY": good for everything. */
      condition: v.optional(v.string()),
      countedAt: v.optional(v.number()),
      countedByUserId: v.optional(v.id("users")),
      ...stamps,
    }),
  )
    .index("by_orgId_locationId", byOrg("locationId"))
    .index("by_orgId_buildingId", byOrg("buildingId")),

  /** What the map has to know about a product besides its own page. */
  stockProducts: defineTable(
    tenantFields({
      ...warehouse,
      productId: v.id("finishedGoodsProducts"),
      piecesPerPallet: v.optional(v.number()),
      palletWidthMm: v.optional(v.number()),
      palletDepthMm: v.optional(v.number()),
      palletHeightMm: v.optional(v.number()),
      /** Present: its lots have a best-before date, this many days on. */
      shelfLifeDays: v.optional(v.number()),
      supplierName: v.optional(v.string()),
      supplierId: v.optional(v.id("procurementSuppliers")),
      /** Baht for one piece, up to four decimals. Needs the cost right. */
      unitCost: v.optional(v.number()),
      ...stamps,
    }),
  )
    .index("by_orgId_productId", byOrg("productId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),

  /** The least stock of a product to keep in one building. */
  stockMinimums: defineTable(
    tenantFields({
      ...building,
      productId: v.id("finishedGoodsProducts"),
      least: v.number(),
      orderUpTo: v.optional(v.number()),
      ...stamps,
    }),
  ).index("by_orgId_buildingId_productId", byOrg("buildingId", "productId")),

  /** A lot belongs to one product and is the same in every building. */
  stockLots: defineTable(
    tenantFields({
      ...warehouse,
      productId: v.id("finishedGoodsProducts"),
      code: v.string(),
      /** `code` in upper case, as it is compared. */
      codeKey: v.string(),
      /** ISO days. */
      receivedOn: v.string(),
      expiresOn: v.optional(v.string()),
      unitCost: v.optional(v.number()),
      supplierName: v.optional(v.string()),
      supplierId: v.optional(v.id("procurementSuppliers")),
      supplierLot: v.optional(v.string()),
      ...stamps,
    }),
  )
    .index("by_orgId_warehouseId_codeKey", byOrg("warehouseId", "codeKey"))
    .index("by_orgId_productId_receivedOn", byOrg("productId", "receivedOn")),

  stockShipments: defineTable(
    tenantFields({
      ...building,
      number: v.string(),
      status: v.union(
        v.literal("PLANNED"),
        /** A truck that is being filled now, with stops or without a plan. */
        v.literal("LOADING"),
        v.literal("SENT"),
        v.literal("CANCELLED"),
      ),
      /**
       * Filled without a plan: it asks for nothing (`lines` is empty), and who
       * it goes to is on its pallets. It stays set after the truck left.
       */
      unplanned: v.optional(v.literal(true)),
      /**
       * A truck that the office planned: its customers in the order it visits
       * them. It asks for no `lines` and books nothing until its pallets go on.
       */
      stops: v.optional(v.array(plannedStop)),
      /** It has `stops`, for the index: every list shows only one kind. */
      hasStops: v.optional(v.literal(true)),
      /** "Truck 2" of its day. */
      no: v.optional(v.number()),
      /** The truck it was planned for, with the size it had then. */
      truck: v.optional(truckSize),
      to: v.optional(shipmentParty),
      leavesOn: v.string(),
      /** Delivery note or job number. */
      reference: v.optional(v.string()),
      /**
       * A delivery of a customer's order that comes from stock. It never takes
       * a pallet that was packed for a job.
       */
      orderId: v.optional(v.id("salesOrders")),
      lines: v.array(shipmentLine),
      ...stamps,
    }),
  )
    .index(
      "by_orgId_buildingId_status_leavesOn",
      byOrg("buildingId", "status", "leavesOn"),
    )
    // Without `hasStops` it lists only what is planned on the storage map.
    .index(
      "by_orgId_buildingId_hasStops_status_leavesOn",
      byOrg("buildingId", "hasStops", "status", "leavesOn"),
    )
    .index(
      "by_orgId_warehouseId_hasStops_status_leavesOn",
      byOrg("warehouseId", "hasStops", "status", "leavesOn"),
    )
    // Nothing reads it but the check that a number is there once.
    .index("by_orgId_warehouseId_number", byOrg("warehouseId", "number")),
  /** A pallet booked for a planned shipment, until it leaves or is let go. */
  stockShipmentPallets: defineTable(
    tenantFields({
      ...building,
      shipmentId: v.id("stockShipments"),
      palletId: v.id("finishedGoodsPallets"),
      /** Only this many pieces leave; the rest stays. */
      pieces: v.optional(v.number()),
      /** Of this job they are, when several jobs share the pallet. */
      jobId: v.optional(v.id("stockPackJobs")),
      /** Picked by a person, so it does not count for a line. */
      byHand: v.boolean(),
      /** Without a plan this says that it is on the truck, and only this. */
      active: v.boolean(),
      loadedAt: v.optional(v.number()),
      loadedByUserId: v.optional(v.id("users")),
      /** Its sticker was read when it went on the truck, not only tapped. */
      scannedAt: v.optional(v.number()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_shipmentId_active", byOrg("shipmentId", "active"))
    .index("by_orgId_palletId_active", byOrg("palletId", "active"))
    .index("by_orgId_buildingId_active", byOrg("buildingId", "active")),
  /**
   * The answer to "Did these leave today?", once for each building and day.
   * It stands while none of its entries in the book was undone.
   */
  stockDayChecks: defineTable(
    tenantFields({
      ...building,
      day: v.string(),
      answeredAt: v.number(),
      answeredByUserId: v.id("users"),
      /** So many pallets were said to have left. 0: nothing left. */
      pallets: v.number(),
      /** One for each truck that left with the answer. */
      historyIds: v.array(v.id("stockHistory")),
      /** Trucks the answer itself made, for pallets nobody had loaded. */
      madeIds: v.array(v.id("stockShipments")),
    }),
  ).index("by_orgId_buildingId_day", byOrg("buildingId", "day")),

  /**
   * A code at the door. It opens one truck for the phone of its driver, and
   * holds the only thing that phone can write: which pallets were loaded. A
   * code that is over is deleted, so no undo brings it back. The code itself is
   * nowhere: `stockDriverRoutes` finds this row by its hash.
   */
  stockDriverCodes: defineTable(
    tenantFields({
      ...building,
      /** The planned truck it opens. Missing: the next one of the building. */
      shipmentId: v.optional(v.id("stockShipments")),
      /** The day of that truck then. On another day the code is over. */
      leavesOn: v.optional(v.string()),
      /** The only day it is good for. */
      day: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      /** Goes up with every change of the note. */
      rev: v.number(),
      note: v.optional(
        v.object({
          palletIds: v.array(v.id("finishedGoodsPallets")),
          /** The same pallets as the phone named them. */
          numbers: v.array(v.string()),
        }),
      ),
      /**
       * When the note last changed, also when it was taken back. Trucks that
       * left before that were of other drivers.
       */
      saidAt: v.optional(v.number()),
      /** How often the phone asked to write in this stretch of time. */
      wrote: v.optional(
        v.object({ windowStart: v.number(), count: v.number() }),
      ),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),

  /**
   * A sticker that waits to be printed by the station of a bay. Deleted a day
   * later by `operations/temporaryRetention`.
   */
  stockPrints: defineTable(
    tenantFields({
      ...warehouse,
      /** The bay whose station prints it. */
      bay: v.string(),
      palletIds: v.array(v.id("finishedGoodsPallets")),
      /** The first of them, to find what became of a pallet's sticker. */
      palletId: v.id("finishedGoodsPallets"),
      askedByUserId: v.id("users"),
      createdAt: v.number(),
      expiresAt: v.number(),
      done: v.boolean(),
      doneAt: v.optional(v.number()),
      /** Since when the one open page that prints it has had it. */
      claimedAt: v.optional(v.number()),
    }),
  )
    .index("by_orgId_warehouseId_bay_done", byOrg("warehouseId", "bay", "done"))
    .index("by_orgId_warehouseId_palletId", byOrg("warehouseId", "palletId"))
    .index("by_orgId_expiresAt", byOrg("expiresAt")),

  /** What really left, once per loading. */
  stockDispatches: defineTable(
    tenantFields({
      ...building,
      shipmentId: v.id("stockShipments"),
      number: v.string(),
      to: v.optional(shipmentParty),
      reference: v.optional(v.string()),
      sentAt: v.number(),
      sentByUserId: v.id("users"),
      pallets: v.array(dispatchedPallet),
      /** Set when it went to one of our own buildings. */
      transferId: v.optional(v.id("stockTransfers")),
      /** Undone: the pallets are back in stock. */
      undoneAt: v.optional(v.number()),
      /**
       * Who drives it, with the name of then, the number that company gave it,
       * and when it should be there. Only of what goes to a customer.
       */
      carrier: v.optional(v.object({ id: v.string(), name: v.string() })),
      trackingNumber: v.optional(v.string()),
      expectedAt: v.optional(v.number()),
      /**
       * Somebody saw that it was delivered. What the customer got of it is
       * only known once there is an `arrival`.
       */
      deliveredAt: v.optional(v.number()),
      deliveredByUserId: v.optional(v.id("users")),
      /**
       * Nobody said yet what arrived, and it must be said or can be, as the
       * rule and the customer were when it left.
       */
      awaits: v.optional(v.union(v.literal("skip"), v.literal("must"))),
      /** Somebody said what arrived: all of it, but for `short`. */
      arrival: v.optional(
        v.object({ at: v.number(), byUserId: v.id("users") }),
      ),
    }),
  )
    .index("by_orgId_buildingId_sentAt", byOrg("buildingId", "sentAt"))
    .index("by_orgId_shipmentId", byOrg("shipmentId"))
    .index(
      "by_orgId_warehouseId_awaits_sentAt",
      byOrg("warehouseId", "awaits", "sentAt"),
    )
    .index(
      "by_orgId_warehouseId_awaits_deliveredAt_expectedAt",
      byOrg("warehouseId", "awaits", "deliveredAt", "expectedAt"),
    ),

  /**
   * A job that is packed on pallets, not on paper sheets. What is packed and
   * what left is a sum over its pallets, so the lists need not read them.
   */
  stockPackJobs: defineTable(
    tenantFields({
      ...warehouse,
      /** As it was typed. */
      number: v.string(),
      /**
       * The number as it is compared (`numberKey`). A cancelled job has none:
       * its number is free again.
       */
      numberKey: v.optional(v.string()),
      customerId: v.id("customers"),
      /**
       * Missing while a job from a photo waits for the office to choose it;
       * no pallet is packed without one.
       */
      productId: v.optional(v.id("finishedGoodsProducts")),
      /** The product as the photographed sheet names it. */
      productText: v.optional(v.string()),
      /** The photo of its old sheet. It is evidence, not a saved ticket. */
      photoAssetId: v.optional(v.id("jobTicketAssets")),
      /** Pieces. */
      ordered: v.number(),
      /** What was ordered first, when the job was closed with fewer. */
      orderedFirst: v.optional(v.number()),
      perPallet: v.number(),
      /**
       * ISO day it leaves, the same name as on the tickets. Missing: the
       * customer has not said when they need it, so it is kept for them. It
       * sorts before every day: read by day with `palletJobsByDay`.
       */
      deliveryOn: v.optional(v.string()),
      madeOn: v.optional(v.string()),
      productBarcode: v.optional(v.string()),
      /** What the last import said, to tell a change made by hand. */
      imported: v.optional(imported),
      /** `numberKey` as the imports say it; it stays when the job is cancelled. */
      importKey: v.optional(v.string()),
      source: v.union(
        v.literal("MANUAL"),
        v.literal("PHOTO"),
        v.literal("SHEET"),
        v.literal("IMPORT"),
        v.literal("ORDER"),
      ),
      /** The customer's order that made it (`salesOrderJobs` is the way back). */
      orderId: v.optional(v.id("salesOrders")),
      status: v.union(v.literal("OPEN"), v.literal("CLOSED")),
      closedAt: v.optional(v.number()),
      closedBecause: v.optional(
        v.union(v.literal("ALL_LEFT"), v.literal("CANCELLED")),
      ),
      /** The last "pallet 3" of this job. No number is given twice. */
      lastNo: v.number(),
      /** Pieces and pallets that are packed and here, and that left. */
      here: v.number(),
      left: v.number(),
      palletsHere: v.number(),
      palletsLeft: v.number(),
      /** Pieces that left and did not arrive. They are not in `left`. */
      missing: v.optional(v.number()),
      /** When the first was packed of the pallets that are here or left. */
      firstPackedAt: v.optional(v.number()),
      /** When the last left of what is still out: not of an undone truck. */
      lastLeftAt: v.optional(v.number()),
      /**
       * What it counts in the daily history (`JobCount`). Only
       * `convex/lib/dailyHistory.ts` writes it, together with what changes.
       */
      counted: v.optional(
        v.object({
          customerId: v.id("customers"),
          inOn: v.optional(v.string()),
          shippedOn: v.optional(v.string()),
          daysInStock: v.optional(v.number()),
          judged: v.optional(
            v.array(
              v.object({
                /** Missing: the job had no day when it left. */
                dueOn: v.optional(v.string()),
                leftAt: v.number(),
              }),
            ),
          ),
          /**
           * `finishedGoods/palletJobHistory:fill` counted it, and no change
           * has counted it anew since.
           */
          backfilled: v.optional(v.boolean()),
        }),
      ),
      ...stamps,
    }),
  )
    .index("by_orgId_warehouseId_importKey", byOrg("warehouseId", "importKey"))
    .index("by_orgId_warehouseId_numberKey", byOrg("warehouseId", "numberKey"))
    .index(
      "by_orgId_warehouseId_status_deliveryOn",
      byOrg("warehouseId", "status", "deliveryOn"),
    )
    .index(
      "by_orgId_warehouseId_customerId_status_deliveryOn",
      byOrg("warehouseId", "customerId", "status", "deliveryOn"),
    )
    /** The newest of a customer (`newestPalletJobs`). */
    .index(
      "by_orgId_warehouseId_customerId_status_createdAt",
      byOrg("warehouseId", "customerId", "status", "createdAt"),
    )
    /** What is in stock, the longest here first (`startedPalletJobs`). */
    .index(
      "by_orgId_warehouseId_status_firstPackedAt",
      byOrg("warehouseId", "status", "firstPackedAt"),
    )
    .index(
      "by_orgId_warehouseId_customerId_status_firstPackedAt",
      byOrg("warehouseId", "customerId", "status", "firstPackedAt"),
    )
    /** What left for a customer, the newest first (`leftPalletJobs`). */
    .index(
      "by_orgId_warehouseId_customerId_status_lastLeftAt",
      byOrg("warehouseId", "customerId", "status", "lastLeftAt"),
    )
    /** The jobs of a product that customers' orders made (`orderedPalletJobs`). */
    .index(
      "by_orgId_warehouseId_productId_status_orderId",
      byOrg("warehouseId", "productId", "status", "orderId"),
    ),

  /**
   * What a pallet holds of a job. Only `followJobs` writes the pieces, after
   * every change of the pallet, so they are never typed. A pallet without a
   * row has no job.
   */
  stockPalletLines: defineTable(
    tenantFields({
      ...warehouse,
      palletId: v.id("finishedGoodsPallets"),
      jobId: v.id("stockPackJobs"),
      /** "Pallet 3" of the job. It stays taken when the pallet is undone. */
      no: v.number(),
      /** Pieces of the job on the pallet now. */
      pieces: v.number(),
      /** Pieces that left from this pallet, and arrived as far as known. */
      left: v.number(),
      /** Those that did not arrive. They are not in `left`. */
      missing: v.optional(v.number()),
      /**
       * When the last of those left, and when the first of these pieces were
       * packed while any of them count. Lines from before `jobTimes` do not
       * have them.
       */
      leftAt: v.optional(v.number()),
      packedAt: v.optional(v.number()),
      /** Other jobs have pieces on the pallet too, or left with it. */
      shares: v.optional(v.literal(true)),
      /** The pallet is in stock. */
      here: v.boolean(),
    }),
  )
    .index("by_orgId_palletId", byOrg("palletId"))
    .index("by_orgId_jobId_leftAt_left", byOrg("jobId", "leftAt", "left"))
    .index(
      "by_orgId_jobId_packedAt_here_left",
      byOrg("jobId", "packedAt", "here", "left"),
    )
    .index("by_orgId_jobId_shares", byOrg("jobId", "shares"))
    .index("by_orgId_jobId_no", byOrg("jobId", "no"))
    .index("by_orgId_jobId_here_no", byOrg("jobId", "here", "no")),

  /** Pallets on the way between two of our buildings. */
  stockTransfers: defineTable(
    tenantFields({
      ...warehouse,
      number: v.string(),
      fromBuildingId: v.id("storageBuildings"),
      toBuildingId: v.id("storageBuildings"),
      status: v.union(
        v.literal("ON_THE_WAY"),
        v.literal("ARRIVED"),
        v.literal("CANCELLED"),
      ),
      reference: v.optional(v.string()),
      /** Still on the way. */
      palletIds: v.array(v.id("finishedGoodsPallets")),
      sentAt: v.number(),
      sentByUserId: v.id("users"),
      arrivedAt: v.optional(v.number()),
      ...stamps,
    }),
  )
    .index(
      "by_orgId_toBuildingId_status_sentAt",
      byOrg("toBuildingId", "status", "sentAt"),
    )
    .index(
      "by_orgId_fromBuildingId_status_sentAt",
      byOrg("fromBuildingId", "status", "sentAt"),
    ),

  /** Goods we asked for or expect. A request becomes a delivery once ordered. */
  stockDeliveries: defineTable(
    tenantFields({
      ...building,
      number: v.string(),
      status: v.union(
        v.literal("REQUESTED"),
        v.literal("EXPECTED"),
        v.literal("DONE"),
        v.literal("CANCELLED"),
      ),
      ...supplierFields,
      /** ISO day. */
      expectedOn: v.string(),
      /** Order or job number. */
      reference: v.optional(v.string()),
      purchaseOrderId: v.optional(v.id("procurementOrders")),
      note: v.optional(v.string()),
      lines: v.array(deliveryLine),
      /** Why the rest is not coming. */
      closedReason: v.optional(v.string()),
      ...stamps,
    }),
  ).index(
    "by_orgId_buildingId_status_expectedOn",
    byOrg("buildingId", "status", "expectedOn"),
  ),
  stockReceipts: defineTable(
    tenantFields({
      ...building,
      deliveryId: v.id("stockDeliveries"),
      receivedAt: v.number(),
      receivedByUserId: v.id("users"),
      ...supplierFields,
      deliveryNote: v.optional(v.string()),
      /** Supplier and delivery note as compared, to notice a second entry. */
      noteKey: v.optional(v.string()),
      lines: v.array(receiptLine),
      undoneAt: v.optional(v.number()),
    }),
  )
    .index("by_orgId_deliveryId", byOrg("deliveryId"))
    .index("by_orgId_buildingId_receivedAt", byOrg("buildingId", "receivedAt"))
    .index("by_orgId_warehouseId_noteKey", byOrg("warehouseId", "noteKey")),
  /** Came in, but is not stock until somebody decides. */
  stockKeptApart: defineTable(
    tenantFields({
      ...building,
      number: v.string(),
      status: v.union(
        v.literal("WAITING"),
        v.literal("KEPT"),
        v.literal("SENT_BACK"),
        v.literal("CANCELLED"),
      ),
      productId: v.id("finishedGoodsProducts"),
      pieces: v.number(),
      lot: v.string(),
      ...supplierFields,
      reason: v.string(),
      deliveryId: v.optional(v.id("stockDeliveries")),
      returnReference: v.optional(v.string()),
      ...stamps,
    }),
  ).index("by_orgId_buildingId_status", byOrg("buildingId", "status")),

  stockCounts: defineTable(
    tenantFields({
      ...building,
      number: v.string(),
      status: v.union(
        v.literal("OPEN"),
        v.literal("REVIEW"),
        v.literal("DONE"),
        v.literal("CANCELLED"),
      ),
      scope: v.object({
        kind: v.union(
          v.literal("DUE"),
          v.literal("AREA"),
          v.literal("PRODUCT"),
          v.literal("BUILDING"),
          v.literal("PICKED"),
          v.literal("PLACE"),
        ),
        /** The area, the product or the place. */
        name: v.optional(v.string()),
      }),
      /** The number in the system stays hidden while counting. */
      blind: v.boolean(),
      /** Nothing moves in or out of a place until it is counted. */
      still: v.boolean(),
      places: v.number(),
      counted: v.number(),
      endedAt: v.optional(v.number()),
      endedByUserId: v.optional(v.id("users")),
      approvedByUserId: v.optional(v.id("users")),
      missing: v.optional(v.number()),
      found: v.optional(v.number()),
      ...stamps,
    }),
  ).index(
    "by_orgId_buildingId_status_createdAt",
    byOrg("buildingId", "status", "createdAt"),
  ),
  stockCountLines: defineTable(
    tenantFields({
      ...building,
      countId: v.id("stockCounts"),
      locationId: v.id("locations"),
      /** Its turn on the walk. */
      order: v.number(),
      status: v.union(
        v.literal("WAITING"),
        v.literal("COUNTED"),
        /** Counted, and has to be counted again. */
        v.literal("AGAIN"),
      ),
      /** The count is still open or waits for approval. */
      active: v.boolean(),
      /** Nothing may move in or out. */
      still: v.boolean(),
      expected: v.array(v.id("finishedGoodsPallets")),
      missing: v.array(v.id("finishedGoodsPallets")),
      found: v.array(v.id("finishedGoodsPallets")),
      /** The number somebody typed before marking the pallets. */
      firstNumber: v.optional(v.number()),
      reason: v.optional(v.string()),
      countedAt: v.optional(v.number()),
      countedByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_countId_order", byOrg("countId", "order"))
    .index("by_orgId_locationId_active", byOrg("locationId", "active"))
    .index("by_orgId_buildingId_active", byOrg("buildingId", "active")),

  stockProblems: defineTable(
    tenantFields({
      ...building,
      number: v.string(),
      status: v.union(
        v.literal("OPEN"),
        v.literal("SETTLED"),
        v.literal("CANCELLED"),
      ),
      palletId: v.optional(v.id("finishedGoodsPallets")),
      locationId: v.optional(v.id("locations")),
      /** One of `PROBLEM_REASONS`. */
      reason: v.string(),
      text: v.optional(v.string()),
      settledNote: v.optional(v.string()),
      settledAt: v.optional(v.number()),
      settledByUserId: v.optional(v.id("users")),
      ...stamps,
    }),
  ).index("by_orgId_buildingId_status", byOrg("buildingId", "status")),

  /** Every change of the stock and its plans, newest last. */
  stockHistory: defineTable(
    tenantFields({
      ...building,
      kind: historyKind,
      text: historyText,
      reason: v.optional(v.string()),
      /** Customer, supplier, team or building. */
      party: v.optional(v.string()),
      at: v.number(),
      byUserId: v.id("users"),
      lines: v.array(historyLine),
      /** The first pallets and places it touched, for the entry's page. */
      palletIds: v.array(v.id("finishedGoodsPallets")),
      locationIds: v.array(v.id("locations")),
      /** Absent: too much was changed to undo it here. */
      undoId: v.optional(v.id("stockHistoryUndo")),
      /** The job that was done with it: "this was the last pallet". */
      endedJob: v.optional(orderChange),
      /** Jobs that were done with fewer, until their pieces came off again. */
      openedJobs: v.optional(v.array(orderChange)),
      /**
       * The job that was made of its old paper sheets with this. Sheets in
       * more than one building have an entry in the book of each, and Undo of
       * one takes all of them back.
       */
      fromSheets: v.optional(v.id("stockPackJobs")),
      /** A change of a customer's order did it: nobody undoes it here. */
      byOrder: v.optional(v.literal(true)),
      undoneAt: v.optional(v.number()),
      undoneByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_buildingId_at", byOrg("buildingId", "at"))
    .index("by_orgId_buildingId_kind_at", byOrg("buildingId", "kind", "at"))
    .index(
      "by_orgId_buildingId_byUserId_at",
      byOrg("buildingId", "byUserId", "at"),
    ),
  /** The records a change touched (`model/stock/undo.ts`). */
  stockHistoryUndo: defineTable(
    tenantFields({ ...warehouse, records: v.array(undoRecordFields) }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** What each change touched: a place, a pallet, a lot or a product. */
  stockHistorySubjects: defineTable(
    tenantFields({
      ...warehouse,
      historyId: v.id("stockHistory"),
      subject: v.string(),
      at: v.number(),
    }),
  )
    .index("by_orgId_subject_at", byOrg("subject", "at"))
    .index("by_orgId_historyId", byOrg("historyId")),
  /**
   * Pieces per business day, building, product and kind of change, so reports
   * read days instead of every change. Undoing a change takes it off again.
   */
  stockDailyFlow: defineTable(
    tenantFields({
      ...building,
      day: v.string(),
      productId: v.id("finishedGoodsProducts"),
      kind: historyKind,
      /** Losses keep their reason. `ON_PALLET`: made of old sheets. */
      reason: v.string(),
      pallets: v.number(),
      pieces: v.number(),
      /** Baht at the lot's cost when it happened. */
      value: v.number(),
    }),
  )
    .index("by_orgId_buildingId_day", byOrg("buildingId", "day"))
    .index("by_orgId_buildingId_kind_day", byOrg("buildingId", "kind", "day"))
    .index(
      "by_orgId_buildingId_productId_day_kind_reason",
      byOrg("buildingId", "productId", "day", "kind", "reason"),
    ),

  /** Who gets the morning summary, and how. */
  stockSummarySubscriptions: defineTable(
    tenantFields({
      ...building,
      userId: v.id("users"),
      /** Local time, HH:MM. */
      time: v.string(),
      line: v.boolean(),
      email: v.boolean(),
      lastSentOn: v.optional(v.string()),
      ...stamps,
    }),
  )
    .index("by_orgId_buildingId_userId", byOrg("buildingId", "userId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
};

/**
 * A driver has no login, so nothing says whose code it is. This finds the code
 * by its hash, and nothing else. Deleted at the end of the day.
 */
export const stockGlobalTables = {
  stockDriverRoutes: defineTable({
    codeHash: v.string(),
    ownerOrganizationId: v.id("organizations"),
    codeId: v.id("stockDriverCodes"),
  }).index("by_codeHash", ["codeHash"]),
};
