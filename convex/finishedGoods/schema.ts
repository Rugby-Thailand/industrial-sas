import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  batchFields,
  batchFormat,
  geometricPlacementFields,
  locationOnlyPlacementFields,
  palletStatus,
} from "../lib/inventorySchemaValidators";
import { byOrg, tenantFields } from "../lib/tenantTable";
import {
  customerLinkSource,
  locationType,
  masterDataStatus,
  ticketDateStatus,
} from "../lib/validators";

export const finishedGoodsTables = {
  locations: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),

      code: v.string(),
      locationType,
      label: v.optional(v.string()),
      buildingId: v.optional(v.id("storageBuildings")),
      floorId: v.optional(v.id("storageFloors")),
      version: v.optional(v.number()),
      createdAt: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      updatedAt: v.optional(v.number()),
      updatedByUserId: v.optional(v.id("users")),
      status: masterDataStatus,
    }),
  )
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index("by_orgId_floorId", byOrg("floorId"))
    .index(
      "by_orgId_buildingId_status_locationType_code",
      byOrg("buildingId", "status", "locationType", "code"),
    )
    .index(
      "by_orgId_warehouseId_status_code",
      byOrg("warehouseId", "status", "code"),
    )
    /**
     * Active locations of one type, in code order.
     *
     * Receiving needs "the docks and staging lanes at this site" and nothing
     * else. Without the type in the prefix that question is a scan of every
     * active location filtered afterwards — and a warehouse with a thousand
     * racks would hide its own dock behind them, which reads to an operator
     * standing on that dock as "this site has no receiving location".
     */
    .index(
      "by_orgId_warehouseId_status_locationType_code",
      byOrg("warehouseId", "status", "locationType", "code"),
    )
    /**
     * Location choices of one building, in code order. Physical rows written
     * before `buildingId` was maintained sort under a missing building; the
     * picker reads that legacy range too, so an unmigrated row is never hidden
     * by a building filter (see `staging/locationBuildingBackfill`).
     */
    .index(
      "by_orgId_warehouseId_status_buildingId_code",
      byOrg("warehouseId", "status", "buildingId", "code"),
    )
    /** Locations created since the picker index's watermark (any writer). */
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  finishedGoodsUnitContributions: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      palletId: v.id("finishedGoodsPallets"),
      productId: v.id("finishedGoodsProducts"),
      count: v.number(),
      quantityMinor: v.number(),
      format: v.union(
        v.literal("PALLET"),
        v.literal("BOX"),
        v.literal("OTHER"),
        v.literal("INHERITED"),
      ),
      stored: v.number(),
      awaitingMeasurement: v.number(),
      awaitingStorage: v.number(),
      moving: v.number(),
    }),
  ).index("by_orgId_palletId", byOrg("palletId")),
  finishedGoodsSummaryReadiness: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      version: v.number(),
      ready: v.boolean(),
      cursor: v.optional(v.string()),
      generation: v.optional(v.number()),
      continuationKey: v.optional(v.string()),
      /** WAREHOUSE_TOTALS_VERSION once finishedGoodsWarehouseTotals is built. */
      totalsVersion: v.optional(v.number()),
      /** The legacy generation when totals were built (rollback guard). */
      totalsGeneration: v.optional(v.number()),
      /** When a build refused (too many products); the sweep retries daily. */
      totalsRefusedAt: v.optional(v.number()),
      /**
       * A resumable totals build. Products are counted in creation order;
       * writes apply deltas only to products already counted (lib/warehouseTotals).
       */
      totalsBuild: v.optional(
        v.object({
          runId: v.string(),
          startedAt: v.number(),
          /** Creation time of the last counted product; absent: none yet. */
          after: v.optional(v.number()),
          /** Counted products created exactly at `after`. */
          afterIds: v.array(v.id("finishedGoodsProducts")),
          /** Invalidated, or a write could not tell whether it was counted. */
          poisoned: v.optional(v.boolean()),
          /** The legacy writer generation when the build started. */
          generation: v.optional(v.number()),
        }),
      ),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** Exact catalogue totals, sharded by product (lib/warehouseTotals). */
  finishedGoodsWarehouseTotals: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      shard: v.number(),
      products: v.number(),
      awaitingMeasurement: v.number(),
      awaitingStorage: v.number(),
      stored: v.number(),
      moving: v.number(),
      units: v.array(v.object({ unit: v.string(), count: v.number() })),
    }),
  ).index("by_orgId_warehouseId_shard", byOrg("warehouseId", "shard")),
  /**
   * Sharded change counter for finished-goods writes: each write increments
   * one random shard, readers sum them. Any committed write changes the sum
   * (a late commit included), while concurrent writers rarely share a shard.
   */
  finishedGoodsChangeShards: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      shard: v.number(),
      count: v.number(),
    }),
  ).index("by_orgId_warehouseId_shard", byOrg("warehouseId", "shard")),
  finishedGoodsProductSummaries: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      productId: v.id("finishedGoodsProducts"),
      count: v.number(),
      quantityMinor: v.number(),
      formatCounts: v.object({
        PALLET: v.number(),
        BOX: v.number(),
        OTHER: v.number(),
        INHERITED: v.number(),
      }),
      stored: v.number(),
      awaitingMeasurement: v.number(),
      awaitingStorage: v.number(),
      moving: v.number(),
      version: v.number(),
    }),
  )
    .index("by_orgId_productId", byOrg("productId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  finishedGoodsBatches: defineTable(tenantFields(batchFields)).index(
    "by_orgId_warehouseId_productId_updatedAt",
    byOrg("warehouseId", "productId", "updatedAt"),
  ),
  finishedGoodsBatchRevisions: defineTable(
    tenantFields({
      ...batchFields,
      batchId: v.id("finishedGoodsBatches"),
      requestId: v.string(),
      palletIds: v.array(v.id("finishedGoodsPallets")),
    }),
  ).index("by_orgId_batchId_revision", byOrg("batchId", "revision")),
  finishedGoodsProducts: defineTable(
    tenantFields({
      archivedAt: v.optional(v.number()),
      archivedByUserId: v.optional(v.id("users")),
      warehouseId: v.id("warehouses"),
      sku: v.string(),
      name: v.string(),
      unit: v.string(),
      storageFormat: v.union(
        v.literal("PALLET"),
        v.literal("BOX"),
        v.literal("OTHER"),
      ),
      defaultQuantity: v.optional(v.number()),
      storageCondition: v.string(),
      notes: v.optional(v.string()),
      customerReference: v.optional(v.string()),
      customerId: v.optional(v.id("customers")),
      customerLinkSource: v.optional(customerLinkSource),
      /** The linked customer's own number, name and pack size for this product. */
      customerPartNo: v.optional(v.string()),
      /** `customerPartNo` as it is compared (`customerPartKey`). */
      customerPartKey: v.optional(v.string()),
      customerPartName: v.optional(v.string()),
      standardPackQty: v.optional(v.number()),
      productReference: v.optional(v.string()),
      status: v.union(
        v.literal("DRAFT"),
        v.literal("ACTIVE"),
        v.literal("ARCHIVED"),
      ),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_sku", byOrg("warehouseId", "sku"))
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    // Creation order: the resumable totals build's immutable scan position.
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    .index(
      "by_orgId_warehouseId_customerId",
      byOrg("warehouseId", "customerId"),
    )
    // One customer uses a part number once in a warehouse.
    .index(
      "by_orgId_warehouseId_customerId_customerPartKey",
      byOrg("warehouseId", "customerId", "customerPartKey"),
    )
    .index(
      "by_orgId_warehouseId_customerPartKey",
      byOrg("warehouseId", "customerPartKey"),
    ),
  finishedGoodsPallets: defineTable(
    tenantFields({
      legacyRecovery: v.optional(
        v.object({
          assignmentId: v.id("finishedGoodsScanAssignments"),
          completedAt: v.number(),
          completedByUserId: v.id("users"),
          heightMm: v.number(),
          lengthMm: v.number(),
          measuredAt: v.number(),
          measuredByUserId: v.id("users"),
          moveId: v.id("finishedGoodsMoves"),
          previous: v.object({
            heightMm: v.optional(v.number()),
            lengthMm: v.optional(v.number()),
            weightKg: v.optional(v.number()),
            widthMm: v.optional(v.number()),
          }),
          sequence: v.number(),
          sourcePlacementId: v.id("finishedGoodsPlacements"),
          weightKg: v.optional(v.number()),
          widthMm: v.number(),
        }),
      ),
      warehouseId: v.id("warehouses"),
      productId: v.id("finishedGoodsProducts"),
      code: v.string(),
      quantity: v.number(),
      packingBatchId: v.optional(v.string()),
      sameSize: v.optional(v.boolean()),
      fillPercent: v.optional(v.number()),
      preparationBatchId: v.optional(v.id("finishedGoodsBatches")),
      batchRevision: v.optional(v.number()),
      storageFormat: v.optional(batchFormat),
      retiredAt: v.optional(v.number()),
      retirementReason: v.optional(v.string()),
      /** Always written on retire; absent on pallets retired before it. */
      retirementKind: v.optional(
        v.union(
          v.literal("SHIPPED"),
          v.literal("REPACKED"),
          v.literal("CANCELLED"),
          v.literal("OTHER"),
          /** Not found at an approved count. It comes back when found. */
          v.literal("MISSING"),
          v.literal("WRITTEN_OFF"),
          v.literal("USED"),
          v.literal("SENT_BACK"),
          /** The change that made it was taken back: it never was here. */
          v.literal("UNDONE"),
        ),
      ),
      /** When `status` last changed; absent when unknown (older pallets). */
      statusChangedAt: v.optional(v.number()),
      /** First time the pallet became STORED; cleared on retire. */
      storedAt: v.optional(v.number()),
      lot: v.optional(v.string()),
      /** Its row in `stockLots`; pallets made before lots had one only have `lot`. */
      lotId: v.optional(v.id("stockLots")),
      /** The lot's best-before day (ISO), kept here for picking and the map. */
      expiresOn: v.optional(v.string()),
      /** On hold: it cannot be booked or shipped. It can still be moved. */
      holdReason: v.optional(v.string()),
      /** The planned shipment it is booked for (`stockShipmentPallets`). */
      shipmentId: v.optional(v.id("stockShipments")),
      /** On the way between two of our buildings. */
      transferId: v.optional(v.id("stockTransfers")),
      /** The building it waits in while it has no place. */
      waitingBuildingId: v.optional(v.id("storageBuildings")),
      /**
       * When the goods came into stock, if that was before the pallet was
       * made: pieces split off another pallet keep its date.
       */
      arrivedAt: v.optional(v.number()),
      /**
       * Somebody packed it here and tapped Full. It is in the warehouse from
       * then on, before it has a place. Never cleared, not even when it ends.
       */
      packedAt: v.optional(v.number()),
      /**
       * It was packed for a job (`stockPalletLines` says which one), so its
       * pieces are not split or put together with others. Never cleared.
       */
      ofJob: v.optional(v.literal(true)),
      /** Where it stood when a count did not find it. */
      missingFromLocationId: v.optional(v.id("locations")),
      lengthMm: v.optional(v.number()),
      widthMm: v.optional(v.number()),
      heightMm: v.optional(v.number()),
      weightKg: v.optional(v.number()),
      stackable: v.optional(v.boolean()),
      maxStackLevels: v.optional(v.number()),
      status: palletStatus,
      placementId: v.optional(v.id("finishedGoodsPlacements")),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index("by_orgId_productId_status", byOrg("productId", "status"))
    .index("by_orgId_packingBatchId", byOrg("packingBatchId"))
    .index(
      "by_orgId_preparationBatchId_retiredAt",
      byOrg("preparationBatchId", "retiredAt"),
    )
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    .index(
      "by_orgId_warehouseId_productId_updatedAt",
      byOrg("warehouseId", "productId", "updatedAt"),
    )
    // Live pallets by status age: retired pallets sit outside the
    // `retiredAt: undefined` prefix, so they never fill these ranges.
    .index(
      "by_orgId_warehouseId_retiredAt_status_statusChangedAt",
      byOrg("warehouseId", "retiredAt", "status", "statusChangedAt"),
    )
    // What waits for a place, by building.
    .index(
      "by_orgId_warehouseId_waiting",
      byOrg(
        "warehouseId",
        "retiredAt",
        "status",
        "transferId",
        "waitingBuildingId",
      ),
    )
    // Pallets a count did not find.
    .index(
      "by_orgId_warehouseId_retirementKind_waitingBuildingId",
      byOrg("warehouseId", "retirementKind", "waitingBuildingId"),
    ),
  finishedGoodsPlacements: defineTable(
    v.union(
      v.object(tenantFields(geometricPlacementFields)),
      v.object(tenantFields(locationOnlyPlacementFields)),
    ),
  )
    .index(
      "by_orgId_supportPalletId_status",
      byOrg("supportPalletId", "status"),
    )
    .index("by_orgId_palletId_status", byOrg("palletId", "status"))
    .index("by_orgId_zoneId_status", byOrg("zoneId", "status"))
    .index(
      "by_orgId_zoneId_supportPositionId_status_locationId",
      byOrg("zoneId", "supportPositionId", "status", "locationId"),
    )
    .index("by_orgId_buildingId_status", byOrg("buildingId", "status"))
    .index("by_orgId_assignmentId_sequence", byOrg("assignmentId", "sequence"))
    .index(
      "by_orgId_warehouseId_positionCode",
      byOrg("warehouseId", "positionCode"),
    ),
  finishedGoodsScanAssignments: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      requestId: v.string(),
      orderedUnitIds: v.array(v.id("finishedGoodsPallets")),
      placementIds: v.array(v.id("finishedGoodsPlacements")),
      sameSize: v.boolean(),
      fillPercents: v.array(v.number()),
      zoneId: v.id("storageZones"),
      locationId: v.id("locations"),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      supportPositionId: v.optional(v.id("storagePositions")),
      locationCode: v.string(),
      locationName: v.string(),
      locationVersion: v.string(),
      verificationMethod: v.union(v.literal("SCAN"), v.literal("MANUAL")),
      verifiedCode: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** Upload intents and attached R2 photos for job scans. */
  jobTicketAssets: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      createdByUserId: v.id("users"),
      state: v.union(
        v.literal("PENDING"),
        v.literal("READY"),
        v.literal("ATTACHED"),
      ),
      expiresAt: v.number(),
      r2Key: v.string(),
      /** The list thumbnail's R2 key, `<r2Key>-thumb`; its object may be missing. */
      thumbR2Key: v.optional(v.string()),
      /** Base64 ThumbHash of the photo, drawn as the placeholder while it loads. */
      thumbhash: v.optional(v.string()),
      size: v.number(),
      mimeType: v.string(),
      jobScanId: v.optional(v.id("finishedGoodsJobScans")),
    }),
  ).index("by_orgId_state_expiresAt", byOrg("state", "expiresAt")),
  finishedGoodsJobScans: defineTable(
    tenantFields({
      version: v.optional(v.number()),
      correctedAt: v.optional(v.number()),
      correctedByUserId: v.optional(v.id("users")),
      voided: v.optional(v.literal(true)),
      voidReason: v.optional(v.string()),
      voidedAt: v.optional(v.number()),
      voidedByUserId: v.optional(v.id("users")),
      /** Set while the job has left the warehouse; return to stock clears it and the shipment fields. */
      shippedAt: v.optional(v.number()),
      shippedByUserId: v.optional(v.id("users")),
      shipmentRef: v.optional(v.string()),
      /** Where it was sent; the name is the one the site had that day. */
      shipmentSiteId: v.optional(v.id("customerSites")),
      shipmentSiteName: v.optional(v.string()),
      warehouseId: v.id("warehouses"),
      factoryOrder: v.string(),
      /**
       * `factoryOrder` as numbers are compared (`numberKey` in
       * `convex/model/stock/packJobs.ts`). Missing on rows that
       * `finishedGoods/jobScanNumberKeys` has not filled in yet.
       */
      numberKey: v.optional(v.string()),
      productBarcodeText: v.string(),
      deliveryDate: v.optional(v.string()),
      partName: v.optional(v.string()),
      customer: v.optional(v.string()),
      customerId: v.optional(v.id("customers")),
      customerLinkSource: v.optional(customerLinkSource),
      /**
       * v2 review classification of an undecided ticket: `true` = named and
       * waiting in "Names to review"; `false` = nothing to review (blank or
       * voided). Missing on decided rows and on legacy rows v2 never saw.
       */
      customerReviewPending: v.optional(v.boolean()),
      manufacturingDate: v.optional(v.string()),
      /**
       * The two ticket dates read by `parseTicketDate` at save and correction;
       * `deliveryOn` / `manufacturedOn` are set only when the status is `OK`.
       * Rows saved before parsing have no status.
       */
      deliveryDateStatus: v.optional(ticketDateStatus),
      deliveryOn: v.optional(v.string()),
      manufacturingDateStatus: v.optional(ticketDateStatus),
      manufacturedOn: v.optional(v.string()),
      quantity: v.optional(v.number()),
      factoryQuantity: v.optional(v.number()),
      customerQuantity: v.optional(v.number()),
      source: v.union(
        v.literal("AI"),
        v.literal("BARCODE"),
        v.literal("MANUAL"),
      ),
      imageAssetId: v.optional(v.id("jobTicketAssets")),
      /**
       * Deprecated: legacy AI ticket text. New saves write
       * `finishedGoodsJobScanAiRaw`; `finishedGoods/jobScanAiRaw` migrates old
       * rows there so list and dashboard reads stop paying for it. Remove once
       * that migration has run everywhere.
       */
      aiRaw: v.optional(v.string()),
      aiUsageOperationId: v.optional(v.string()),
      locationText: v.string(),
      locationId: v.optional(v.id("locations")),
      buildingId: v.optional(v.id("storageBuildings")),
      floorId: v.optional(v.id("storageFloors")),
      storageFormat: v.optional(batchFormat),
      mapped: v.boolean(),
      zoneId: v.optional(v.id("storageZones")),
      supportPositionId: v.optional(v.id("storagePositions")),
      locationCode: v.optional(v.string()),
      locationName: v.optional(v.string()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_createdAt", byOrg("warehouseId", "createdAt"))
    /**
     * Records list (`convex/lib/jobScanStock.ts`): live scans omit `voided` and
     * in-stock ones omit `shippedAt`, so neither voided nor shipped rows ever
     * consume an in-stock read.
     */
    .index(
      "by_orgId_warehouseId_voided_shippedAt_createdAt",
      byOrg("warehouseId", "voided", "shippedAt", "createdAt"),
    )
    .index(
      "by_orgId_warehouseId_voided_shippedAt_mapped_createdAt",
      byOrg("warehouseId", "voided", "shippedAt", "mapped", "createdAt"),
    )
    /**
     * Inventory dashboard zone sheet (`convex/dashboard/spaceInsights.ts`):
     * one zone's jobs still in stock, oldest scan first; like the indexes
     * above, voided and shipped rows never consume the read.
     */
    .index(
      "by_orgId_zoneId_voided_shippedAt_createdAt",
      byOrg("zoneId", "voided", "shippedAt", "createdAt"),
    )
    /**
     * Inventory dashboard (`convex/dashboard/jobReads.ts`): jobs still here
     * by delivery date, so "late" and "due soon" are one range each. Jobs
     * without a readable date sort first, before every real date.
     */
    .index(
      "by_orgId_warehouseId_voided_shippedAt_deliveryOn",
      byOrg("warehouseId", "voided", "shippedAt", "deliveryOn"),
    )
    /** Is a job's sheet still here (`sheetsInStock` in `convex/lib/palletJobs.ts`)? */
    .index(
      "by_orgId_warehouseId_voided_shippedAt_numberKey",
      byOrg("warehouseId", "voided", "shippedAt", "numberKey"),
    )
    /**
     * Search reconciliation (`convex/lib/searchReadiness.ts`): scans changed
     * or created since the search watermark, whoever wrote them.
     */
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    /**
     * A customer's jobs in stock in a warehouse: `voided` and `shippedAt` are
     * fixed as missing so voided or shipped rows never consume a bounded read.
     * Legacy scans omit `voided`.
     */
    .index(
      "by_orgId_warehouseId_customerId_voided_shippedAt_createdAt",
      byOrg("warehouseId", "customerId", "voided", "shippedAt", "createdAt"),
    )
    /**
     * Customer workspace jobs filter: jobs in stock with or without a mapped
     * location. Shortened: the full field-based name exceeds Convex's 64 characters.
     */
    .index(
      "by_orgId_warehouse_customer_voided_shippedAt_mapped_createdAt",
      byOrg(
        "warehouseId",
        "customerId",
        "voided",
        "shippedAt",
        "mapped",
        "createdAt",
      ),
    )
    /**
     * One customer's jobs in stock by delivery date, so late, due soon, later
     * and undated are one range each. Shortened to Convex's 64 characters.
     */
    .index(
      "by_orgId_warehouse_customer_voided_shippedAt_deliveryOn",
      byOrg("warehouseId", "customerId", "voided", "shippedAt", "deliveryOn"),
    )
    /**
     * Legacy review stream: rows with neither a link decision nor a v2 review
     * classification. Backfill drains it; live saves never enter it.
     */
    .index(
      "by_orgId_warehouseId_linkSource_reviewPending_createdAt",
      byOrg(
        "warehouseId",
        "customerLinkSource",
        "customerReviewPending",
        "createdAt",
      ),
    )
    .index(
      "by_orgId_warehouseId_customerReviewPending_createdAt",
      byOrg("warehouseId", "customerReviewPending", "createdAt"),
    ),
  /**
   * The AI provider's raw ticket reading for one job scan, kept off the scan
   * document so bulk scan reads do not carry it. Deleted with its scan.
   */
  finishedGoodsJobScanAiRaw: defineTable(
    tenantFields({
      jobScanId: v.id("finishedGoodsJobScans"),
      aiRaw: v.string(),
    }),
  ).index("by_orgId_jobScanId", byOrg("jobScanId")),
  /**
   * Derived substring-search index for saved job scans
   * (`convex/lib/jobScanSearch.ts`). One row per scan: its newest-first key,
   * effective building and the dictionary term of every searchable field.
   * Maintained in the writing transaction; never authorizes anything.
   */
  finishedGoodsJobScanSearchRows: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      scanId: v.id("finishedGoodsJobScans"),
      createdAt: v.number(),
      scanCreationTime: v.number(),
      mapped: v.boolean(),
      shippedAt: v.optional(v.number()),
      buildingId: v.optional(v.id("storageBuildings")),
      t0: v.optional(v.id("finishedGoodsJobScanTerms")),
      t1: v.optional(v.id("finishedGoodsJobScanTerms")),
      t2: v.optional(v.id("finishedGoodsJobScanTerms")),
      t3: v.optional(v.id("finishedGoodsJobScanTerms")),
      t4: v.optional(v.id("finishedGoodsJobScanTerms")),
      t5: v.optional(v.id("finishedGoodsJobScanTerms")),
      t6: v.optional(v.id("finishedGoodsJobScanTerms")),
      /** Digest of the scan fields these rows were built from. */
      sourceHash: v.optional(v.string()),
    }),
  )
    .index("by_orgId_scanId", byOrg("scanId"))
    .index(
      "by_orgId_warehouseId_buildingId_createdAt",
      byOrg("warehouseId", "buildingId", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t0_createdAt",
      byOrg("warehouseId", "t0", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t1_createdAt",
      byOrg("warehouseId", "t1", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t2_createdAt",
      byOrg("warehouseId", "t2", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t3_createdAt",
      byOrg("warehouseId", "t3", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t4_createdAt",
      byOrg("warehouseId", "t4", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t5_createdAt",
      byOrg("warehouseId", "t5", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t6_createdAt",
      byOrg("warehouseId", "t6", "createdAt", "scanCreationTime"),
    ),
  /**
   * Distinct normalized field values ("terms") of job scans, per field, plus
   * one term per building name (field 7, key = building ID). A term is
   * `shared` once more than a few scans link it; only shared terms have
   * term-level gram postings, the others are posted per scan.
   */
  finishedGoodsJobScanTerms: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      field: v.number(),
      key: v.string(),
      text: v.string(),
      shared: v.boolean(),
    }),
  ).index(
    "by_orgId_warehouseId_field_key",
    byOrg("warehouseId", "field", "key"),
  ),
  /** Trigram postings of shared terms; gram "" holds terms too long to post. */
  finishedGoodsJobScanTermGrams: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      gram: v.string(),
      termId: v.id("finishedGoodsJobScanTerms"),
      field: v.number(),
      key: v.string(),
      text: v.string(),
    }),
  )
    .index("by_orgId_warehouseId_gram", byOrg("warehouseId", "gram"))
    .index("by_orgId_termId", byOrg("termId")),
  /**
   * Trigram postings of one scan's unshared terms in newest-first key order,
   * with the posted texts inline. Gram "" lists texts not posted gram by gram
   * (too long, or over a transaction's write budget until re-indexed).
   */
  finishedGoodsJobScanGrams: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      gram: v.string(),
      createdAt: v.number(),
      scanCreationTime: v.number(),
      scanId: v.id("finishedGoodsJobScans"),
      texts: v.array(v.string()),
    }),
  )
    .index(
      "by_orgId_warehouseId_gram_createdAt",
      byOrg("warehouseId", "gram", "createdAt", "scanCreationTime"),
    )
    .index("by_orgId_scanId_gram", byOrg("scanId", "gram")),
  /**
   * Bigram postings of each location's picker match texts, in location-code
   * order (`convex/lib/locationSearch.ts`). Gram "" holds locations whose
   * postings did not fit a transaction's write budget yet.
   */
  locationSearchGrams: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      gram: v.string(),
      code: v.string(),
      locationId: v.id("locations"),
      texts: v.array(v.string()),
    }),
  )
    .index(
      "by_orgId_warehouseId_gram_code",
      byOrg("warehouseId", "gram", "code"),
    )
    .index("by_orgId_locationId_gram", byOrg("locationId", "gram")),
  /** Per warehouse and index: ready once a backfill run covered every source row. */
  searchIndexReadiness: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      kind: v.union(v.literal("jobScans"), v.literal("locations")),
      version: v.number(),
      ready: v.boolean(),
      /** Raw writers invalidated the rows; only a restarted run may finish. */
      stale: v.optional(v.boolean()),
      /** The current backfill run; continuations of any other run are refused. */
      runId: v.optional(v.string()),
      /**
       * The warehouse's `storageCatalogueSignals.generation` this index
       * accounts for; only maintained layout writes move it along.
       */
      layoutGeneration: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId_kind", byOrg("warehouseId", "kind")),
  /**
   * Reconcile progress of one search index (lib/searchReadiness.ts). Kept
   * apart from the readiness row on purpose: readers never read it, so
   * advancing the watermark re-runs no search subscription.
   */
  searchIndexReconcile: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      kind: v.union(v.literal("jobScans"), v.literal("locations")),
      /** Rows written at or after this time may be unindexed (see reconcile). */
      watermark: v.number(),
      /** An unfinished reconcile pass over [watermark, upper). */
      reconcile: v.optional(
        v.object({
          upper: v.number(),
          phase: v.union(v.literal("updated"), v.literal("created")),
          cursor: v.union(v.string(), v.null()),
          at: v.number(),
        }),
      ),
    }),
  ).index("by_orgId_warehouseId_kind", byOrg("warehouseId", "kind")),
  finishedGoodsMoves: defineTable(
    tenantFields({
      version: v.optional(v.number()),
      kind: v.optional(v.literal("LOCATION_ONLY_RECOVERY")),
      verifiedLayoutVersion: v.optional(v.string()),
      legacySource: v.optional(
        v.object({
          assignmentId: v.id("finishedGoodsScanAssignments"),
          groupSize: v.number(),
          sequence: v.number(),
        }),
      ),
      recovery: v.optional(
        v.object({
          actorUserId: v.id("users"),
          at: v.number(),
          kind: v.union(
            v.literal("CANCEL_RESERVATION"),
            v.literal("RETURN_TO_SOURCE"),
          ),
          previousStatus: v.union(
            v.literal("RESERVED"),
            v.literal("IN_TRANSIT"),
          ),
          previousVersion: v.number(),
          reason: v.string(),
          sourceVerificationMethod: v.optional(
            v.union(v.literal("SCAN"), v.literal("MANUAL")),
          ),
        }),
      ),
      recoveryMeasurement: v.optional(
        v.object({
          heightMm: v.number(),
          lengthMm: v.number(),
          measuredAt: v.number(),
          measuredByUserId: v.id("users"),
          weightKg: v.optional(v.number()),
          widthMm: v.number(),
        }),
      ),
      warehouseId: v.id("warehouses"),
      palletId: v.id("finishedGoodsPallets"),
      sourcePlacementId: v.id("finishedGoodsPlacements"),
      targetPlacementId: v.id("finishedGoodsPlacements"),
      // Optional for rolling deployment; version is set only with both trusted
      // placement building identities. See moveBuildingMigration.
      sourceBuildingId: v.optional(v.id("storageBuildings")),
      targetBuildingId: v.optional(v.id("storageBuildings")),
      buildingIndexVersion: v.optional(v.literal(1)),
      sourceUpdatedAt: v.number(),
      palletUpdatedAt: v.number(),
      targetUpdatedAt: v.number(),
      ownerUserId: v.id("users"),
      status: v.union(
        v.literal("RESERVED"),
        v.literal("IN_TRANSIT"),
        v.literal("COMPLETED"),
        v.literal("CANCELLED"),
        v.literal("RETURNED"),
      ),
      reason: v.optional(v.string()),
      issue: v.optional(v.string()),
      verifiedAt: v.optional(v.number()),
      verifiedByUserId: v.optional(v.id("users")),
      verifiedTargetUpdatedAt: v.optional(v.number()),
      verificationMethod: v.optional(
        v.union(v.literal("SCAN"), v.literal("MANUAL")),
      ),
      pickupConfirmationMethod: v.optional(
        v.union(
          v.literal("ACKNOWLEDGEMENT"),
          v.literal("SCAN"),
          v.literal("MANUAL"),
        ),
      ),
      completionConfirmationMethod: v.optional(
        v.union(
          v.literal("ACKNOWLEDGEMENT"),
          v.literal("SCAN"),
          v.literal("MANUAL"),
        ),
      ),
      pickedUpAt: v.optional(v.number()),
      completedAt: v.optional(v.number()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_palletId", byOrg("palletId"))
    .index("by_orgId_warehouseId_status", byOrg("warehouseId", "status"))
    .index("by_orgId_palletId_status", byOrg("palletId", "status"))
    .index(
      "by_orgId_sourceBuildingId_status",
      byOrg("sourceBuildingId", "status"),
    )
    .index(
      "by_orgId_targetBuildingId_status",
      byOrg("targetBuildingId", "status"),
    )
    .index(
      "by_orgId_warehouseId_buildingIndexVersion_status",
      byOrg("warehouseId", "buildingIndexVersion", "status"),
    ),
  finishedGoodsCounters: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      palletSequence: v.number(),
      positionSequence: v.number(),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /**
   * When daily history began for an organisation: its first history write
   * after this was deployed. Events before it were never counted, so history
   * never counts or reverses them. One row per organisation.
   */
  finishedGoodsHistoryStarts: defineTable(
    tenantFields({ startedAt: v.number() }),
  ).index("by_orgId", byOrg()),
  /**
   * Daily totals per warehouse and business date (`convex/lib/dailyHistory.ts`):
   * one row without `customerId` for all customers, plus one per customer
   * with job activity that day. No row means nothing counted that day.
   */
  finishedGoodsDailyStats: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      customerId: v.optional(v.id("customers")),
      jobsIn: v.number(),
      jobsShipped: v.number(),
      shippedOnTime: v.number(),
      shippedLate: v.number(),
      daysLateSum: v.number(),
      daysInStockSum: v.number(),
      /**
       * Pallets count on the all-customers row only (pallets are not linked
       * to customers); customer rows keep 0, so a customer filter has none.
       */
      palletsIn: v.number(),
      palletsOut: v.number(),
    }),
  )
    .index(
      "by_orgId_warehouseId_customerId_businessDate",
      byOrg("warehouseId", "customerId", "businessDate"),
    )
    /** Every customer's rows over a period (`dashboard/stats:byCustomer`). */
    .index(
      "by_orgId_warehouseId_businessDate",
      byOrg("warehouseId", "businessDate"),
    ),
  /**
   * What each job on pallets counts in `finishedGoodsDailyStats`, as it was
   * counted (`palletJobCount`): one row per job that counts anything. A change
   * takes away what is written here, and a backfill that runs twice finds
   * nothing to do. Only `convex/lib/dailyHistory.ts` writes it.
   */
  finishedGoodsCountedJobs: defineTable(
    tenantFields({
      jobId: v.id("stockPackJobs"),
      warehouseId: v.id("warehouses"),
      customerId: v.id("customers"),
      /** A job in on this day. */
      inOn: v.optional(v.string()),
      /** A job shipped on this day, and the delivery date it had then. */
      shippedOn: v.optional(v.string()),
      dueOn: v.optional(v.string()),
      daysInStock: v.optional(v.number()),
      /** `finishedGoods/palletJobHistory:fill` counted it, not a change. */
      backfilled: v.optional(v.boolean()),
    }),
  ).index("by_orgId_jobId", byOrg("jobId")),
  /**
   * End-of-day stock per warehouse and business date, counted by the
   * midnight sweep (`convex/lib/dailyStock.ts`): one row without
   * `customerId` for all customers, plus one per customer with stock. No
   * all-customers row means that night was not counted.
   */
  finishedGoodsDailyStock: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      customerId: v.optional(v.id("customers")),
      /** Jobs in stock, and those at least the old-stock limit old then. */
      stockJobs: v.number(),
      oldStockJobs: v.number(),
    }),
  ).index(
    "by_orgId_warehouseId_customerId_businessDate",
    byOrg("warehouseId", "customerId", "businessDate"),
  ),
  /**
   * Each zone's floor use per business date: written when its occupancy
   * changes, and carried forward at midnight for zones that did not change.
   */
  storageZoneDailyOccupancy: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      zoneId: v.id("storageZones"),
      businessDate: v.string(),
      peakPct: v.number(),
      lastPct: v.number(),
      peakHeldCount: v.number(),
      lastHeldCount: v.number(),
    }),
  )
    .index("by_orgId_zoneId_businessDate", byOrg("zoneId", "businessDate"))
    .index(
      "by_orgId_warehouseId_businessDate",
      byOrg("warehouseId", "businessDate"),
    ),
  /**
   * Each zone's daily floor use by business month (`YYYY-MM`), written with
   * every `storageZoneDailyOccupancy` row in the same transaction
   * (`convex/lib/zoneMonthlyHistory.ts`). Slot `n` of each array is day
   * `n + 1`, null where the zone has no daily row. Full days are counted at
   * read time against the warehouse's current `zoneFullPct`
   * (`convex/model/finishedGoods/zoneMonths.ts`).
   */
  storageZoneMonthlyOccupancy: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      zoneId: v.id("storageZones"),
      month: v.string(),
      peakPcts: v.array(v.union(v.number(), v.null())),
      lastPcts: v.array(v.union(v.number(), v.null())),
    }),
  )
    // Readers take one range per active zone, so archived zones cost nothing.
    .index("by_orgId_zoneId_month", byOrg("zoneId", "month")),
};
