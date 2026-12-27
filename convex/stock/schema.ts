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

import { byOrg, tenantFields } from "../lib/tenantTable";
import type { FlowRule } from "../model/stock/flow";

const warehouse = { warehouseId: v.id("warehouses") };
const building = { ...warehouse, buildingId: v.id("storageBuildings") };
const stamps = {
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};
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
});
export const historyKind = v.union(
  v.literal("RECEIVED"),
  v.literal("PUT_AWAY"),
  v.literal("MOVED"),
  v.literal("SHIPPED"),
  v.literal("SENT_TO_BUILDING"),
  v.literal("CAME_FROM_BUILDING"),
  v.literal("CUSTOMER_RETURN"),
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
/** What was ordered, and what it became as "this was the last pallet". */
const endedJobFields = v.object({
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
export const historyText = v.object({
  key: v.string(),
  values: v.record(v.string(), v.union(v.string(), v.number())),
});

const step = v.optional(
  v.union(v.literal("off"), v.literal("skip"), v.literal("must")),
);
const flow = v.object({
  next: step,
  store: step,
  deep: step,
  label: step,
  count: step,
  height: step,
  plan: step,
  order: step,
  fetch: step,
  scan: step,
  arrive: step,
} satisfies Record<FlowRule, typeof step>);

/** What another system said of a job; a field it did not name is left out. */
const importedFields = {
  number: v.optional(v.string()),
  customerId: v.optional(v.id("customers")),
  productId: v.optional(v.id("finishedGoodsProducts")),
  productText: v.optional(v.string()),
  ordered: v.optional(v.number()),
  orderedFirst: v.optional(v.number()),
  perPallet: v.optional(v.number()),
  deliveryOn: v.optional(v.string()),
};
const imported = v.object({
  ...importedFields,
  importId: v.id("stockJobImports"),
});
/** A row of an import that was not saved, and why. */
export const skippedRow = v.object({
  ref: v.number(),
  number: v.string(),
  code: v.string(),
  values: v.optional(v.record(v.string(), v.union(v.string(), v.number()))),
});

export const stockTables = {
  /** One import of jobs from another system, so it can be taken back. */
  stockJobImports: defineTable(
    tenantFields({
      ...warehouse,
      /** What the sender calls it. */
      label: v.optional(v.string()),
      ...stamps,
      added: v.number(),
      changed: v.number(),
      same: v.number(),
      /** The first of them; `skippedCount` counts all. */
      skipped: v.array(skippedRow),
      skippedCount: v.number(),
      takenBackAt: v.optional(v.number()),
      /** Jobs that stayed because pallets were packed for them. */
      kept: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId_createdAt", byOrg("warehouseId", "createdAt")),
  /** What an import did to one job. */
  stockJobImportChanges: defineTable(
    tenantFields({
      ...warehouse,
      importId: v.id("stockJobImports"),
      jobId: v.id("stockPackJobs"),
      /** Taken back, or left as it is. */
      done: v.boolean(),
      created: v.boolean(),
      /** The last "pallet 3" then: more since means packed since. */
      lastNo: v.number(),
      /** The fields of the job that the import set, before and after. */
      before: v.object(importedFields),
      after: v.object(importedFields),
      importedBefore: v.optional(imported),
      importKeyBefore: v.optional(v.string()),
    }),
  )
    .index("by_orgId_importId_done", byOrg("importId", "done"))
    .index("by_orgId_importId_jobId", byOrg("importId", "jobId")),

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
      /** The steps of the floor that were chosen, see `model/stock/flow.ts`. */
      flow: v.optional(flow),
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
        /** A truck that is being filled now, without a plan. */
        v.literal("LOADING"),
        v.literal("SENT"),
        v.literal("CANCELLED"),
      ),
      /**
       * Filled without a plan: it asks for nothing (`lines` is empty), and who
       * it goes to is on its pallets. It stays set after the truck left.
       */
      unplanned: v.optional(v.literal(true)),
      to: v.optional(shipmentParty),
      leavesOn: v.string(),
      /** Delivery note or job number. */
      reference: v.optional(v.string()),
      lines: v.array(shipmentLine),
      ...stamps,
    }),
  )
    .index(
      "by_orgId_buildingId_status_leavesOn",
      byOrg("buildingId", "status", "leavesOn"),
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
    }),
  )
    .index("by_orgId_buildingId_sentAt", byOrg("buildingId", "sentAt"))
    .index("by_orgId_shipmentId", byOrg("shipmentId")),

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
      /** ISO day it leaves, the same name as on the tickets. */
      deliveryOn: v.string(),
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
      ),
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
      firstPackedAt: v.optional(v.number()),
      /** The last time some of it left. An undone truck only clears it when nothing is out. */
      lastLeftAt: v.optional(v.number()),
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
      /** Pieces that left from this pallet. */
      left: v.number(),
      /** The pallet is in stock. */
      here: v.boolean(),
    }),
  )
    .index("by_orgId_palletId", byOrg("palletId"))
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
      /** The job that was done with it, as it was before. */
      endedJob: v.optional(endedJobFields),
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
      /** Losses keep their reason. */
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
