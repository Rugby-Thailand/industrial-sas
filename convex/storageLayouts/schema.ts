import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  batchFormat,
  geometricPlacementFields,
  heldEntry,
  locationOnlyPlacementFields,
  palletStatus,
  placementCopy,
} from "../lib/inventorySchemaValidators";
import { byOrg, tenantFields } from "../lib/tenantTable";
import { masterDataStatus, storageLayoutStatus } from "../lib/validators";

export const storageLayoutTables = {
  storageCatalogueSignals: defineTable(
    tenantFields({ warehouseId: v.id("warehouses"), generation: v.number() }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /**
   * Derived per-zone summary of held (RESERVED/STORED) placements, maintained
   * in the same transaction by tracked finished-goods writes. Readers use it
   * only when the warehouse's readiness row is ready.
   */
  storageZoneOccupancy: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      zoneId: v.id("storageZones"),
      version: v.number(),
      /** False when the zone exceeds the entry cap: read its placements directly. */
      complete: v.boolean(),
      held: v.number(),
      unmeasured: v.number(),
      /** A held placement names a building other than its zone's. */
      buildingMismatch: v.boolean(),
      storedFootprintAreaSqMm: v.number(),
      heldFootprintAreaSqMm: v.number(),
    }),
  )
    .index("by_orgId_zoneId", byOrg("zoneId"))
    .index("by_orgId_buildingId", byOrg("buildingId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    // Exact, self-healing building readiness: is any zone overflowed or mixed?
    .index("by_orgId_warehouseId_complete", byOrg("warehouseId", "complete"))
    .index(
      "by_orgId_warehouseId_buildingMismatch",
      byOrg("warehouseId", "buildingMismatch"),
    ),
  /** Held placements of one zone in by_orgId_zoneId_status order, plus pallet facts. */
  storageZoneOccupancyEntries: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      /** The zone's building (version 2+). */
      buildingId: v.optional(v.id("storageBuildings")),
      zoneId: v.id("storageZones"),
      version: v.number(),
      /** False above the entry cap: placements are omitted, read them directly. */
      complete: v.boolean(),
      /**
       * Version 2+: reader projections (heldEntry). Version 1 rows hold whole
       * document copies; they stay valid until rebuilt, and no reader uses them.
       */
      placements: v.array(
        v.union(
          heldEntry,
          placementCopy(geometricPlacementFields),
          placementCopy(locationOnlyPlacementFields),
        ),
      ),
      pallets: v.array(
        v.object({
          _id: v.id("finishedGoodsPallets"),
          /** Version 2+: absent when it is the row's warehouse. */
          warehouseId: v.optional(v.id("warehouses")),
          productId: v.id("finishedGoodsProducts"),
          code: v.string(),
          quantity: v.number(),
          status: palletStatus,
          placementId: v.optional(v.id("finishedGoodsPlacements")),
          retiredAt: v.optional(v.number()),
          storageFormat: v.optional(batchFormat),
          stackable: v.optional(v.boolean()),
          maxStackLevels: v.optional(v.number()),
          /**
           * Version 2+ stack facts: an active (RESERVED or IN_TRANSIT) move,
           * and the pallets its held placements carry. Absent: none, unless
           * `stackUnknown` (not computed; readers query them).
           */
          activeMove: v.optional(v.literal(true)),
          stackedPalletIds: v.optional(v.array(v.id("finishedGoodsPallets"))),
          stackUnknown: v.optional(v.literal(true)),
        }),
      ),
    }),
  )
    .index("by_orgId_zoneId", byOrg("zoneId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** Ready once every zone of the warehouse has been backfilled. */
  storageZoneOccupancyReadiness: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      version: v.number(),
      ready: v.boolean(),
      /**
       * A held placement names a building other than its zone's. Building
       * readers select by placement building, so they cannot use zone rows
       * until a restarted backfill finds no such placement.
       */
      blocked: v.optional(v.boolean()),
      /**
       * Raw writers invalidated rows while a backfill was running; only a
       * restarted backfill may make the warehouse ready again.
       */
      stale: v.optional(v.boolean()),
      /** Some zone exceeded the entry cap: building-scoped readers fall back. */
      overflow: v.optional(v.boolean()),
      /**
       * The finished-goods legacy generation when the backfill finished. Code
       * that predates these rows still bumps it on every write, so a change
       * means writes were not maintained (e.g. rollback then roll-forward).
       */
      summaryGeneration: v.optional(v.number()),
      /** The current backfill run; continuations of any other run are refused. */
      runId: v.optional(v.string()),
      /**
       * The storage layout generation (storageCatalogueSignals) zone surfaces
       * are in step with. Maintaining writes advance both; code that does not
       * maintain surfaces moves only the signal, so readers stop trusting them.
       */
      layoutGeneration: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /**
   * Derived per-zone layout for recommendations (convex/lib/zoneSurfaces.ts):
   * the zone's fields, whether it and its location are usable, and its ACTIVE
   * positions with whether each position's location is usable. Maintained by
   * tracked layout writes; read only while recommendationReadiness allows.
   */
  storageZoneSurfaces: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      zoneId: v.id("storageZones"),
      version: v.number(),
      /** The occupancy backfill run current when the row was written. */
      runId: v.string(),
      /** The zone's building is ACTIVE and in the zone's warehouse. */
      buildingActive: v.boolean(),
      /** The zone is ACTIVE and its location is ACTIVE in its warehouse. */
      eligible: v.boolean(),
      /** Trimmed upper-case storage condition ("" when none). */
      conditionKey: v.string(),
      code: v.string(),
      zone: v.object({
        _creationTime: v.number(),
        locationId: v.id("locations"),
        label: v.string(),
        qrValue: v.string(),
        status: masterDataStatus,
        mode: v.optional(
          v.union(
            v.literal("SIMPLE"),
            v.literal("FLOOR_POSITIONS"),
            v.literal("RACK"),
            v.literal("PLATFORM"),
          ),
        ),
        storageCondition: v.optional(v.string()),
        baseElevationMm: v.optional(v.number()),
        xMm: v.number(),
        yMm: v.number(),
        widthMm: v.number(),
        depthMm: v.number(),
        maxStackHeightMm: v.number(),
      }),
      /** False above the position cap: positions are omitted, read them directly. */
      complete: v.boolean(),
      /** ACTIVE positions in by_orgId_zoneId_status_code order. */
      positions: v.array(
        v.object({
          _id: v.id("storagePositions"),
          code: v.string(),
          label: v.string(),
          xMm: v.optional(v.number()),
          yMm: v.optional(v.number()),
          widthMm: v.optional(v.number()),
          depthMm: v.optional(v.number()),
          elevationMm: v.optional(v.number()),
          /** The position's location is ACTIVE in the zone's warehouse. */
          usable: v.boolean(),
        }),
      ),
    }),
  )
    .index("by_orgId_zoneId", byOrg("zoneId"))
    .index(
      "by_orgId_warehouseId_buildingActive_eligible_conditionKey",
      byOrg("warehouseId", "buildingActive", "eligible", "conditionKey"),
    ),
  storageBuildings: defineTable(
    tenantFields({
      envelopeHeightMm: v.optional(v.number()),
      kind: v.optional(v.union(v.literal("BUILDING"), v.literal("AREA"))),
      layoutNote: v.optional(v.string()),
      relatedBuildingIds: v.optional(v.array(v.id("storageBuildings"))),
      fg1Import: v.optional(
        v.object({
          revision: v.string(),
          beforeDigest: v.string(),
          importedAt: v.number(),
          coordinateBasis: v.literal("APPROVED_LAYOUT_ENVELOPE"),
          rightAisleWidthEstimated: v.boolean(),
          obstaclePositionEstimated: v.boolean(),
        }),
      ),
      pdImport: v.optional(
        v.object({
          revision: v.string(),
          beforeDigest: v.string(),
          importedAt: v.number(),
        }),
      ),
      warehouseId: v.id("warehouses"),
      code: v.string(),
      name: v.string(),
      approvedSchematic: v.optional(
        v.object({
          revision: v.string(),
          sourcePages: v.array(v.number()),
          blueBayCodes: v.array(v.string()),
          floor1ZoneCount: v.number(),
          floor2ZoneCount: v.number(),
          approvedAt: v.number(),
        }),
      ),
      widthMm: v.number(),
      depthMm: v.number(),
      defaultFloorHeightMm: v.number(),
      floorCount: v.number(),
      totalHeightMm: v.number(),
      grossAreaSqMm: v.number(),
      reservedAreaSqMm: v.number(),
      usableAreaSqMm: v.number(),
      status: storageLayoutStatus,
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
      activatedAt: v.optional(v.number()),
      activatedByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index(
      "by_orgId_warehouseId_status_code",
      byOrg("warehouseId", "status", "code"),
    )
    /** Buildings created since the job-scan search watermark (any writer). */
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  storageFloors: defineTable(
    tenantFields({
      baseElevationMm: v.optional(v.number()),
      maxHandlingUnitHeightMm: v.optional(v.number()),
      mezzanineClearanceMm: v.optional(v.number()),
      buildingId: v.id("storageBuildings"),
      warehouseId: v.id("warehouses"),
      floorNumber: v.number(),
      widthMm: v.optional(v.number()),
      depthMm: v.optional(v.number()),
      heightMm: v.optional(v.number()),
      offsetXMm: v.optional(v.number()),
      offsetYMm: v.optional(v.number()),
      grossAreaSqMm: v.number(),
      reservedAreaSqMm: v.number(),
      usableAreaSqMm: v.number(),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index(
      "by_orgId_buildingId_floorNumber",
      byOrg("buildingId", "floorNumber"),
    )
    .index(
      "by_orgId_warehouseId_buildingId_floorNumber",
      byOrg("warehouseId", "buildingId", "floorNumber"),
    ),
  storageFloorReservedBlocks: defineTable(
    tenantFields({
      areaKind: v.optional(
        v.union(
          v.literal("AISLE"),
          v.literal("PLATFORM"),
          v.literal("STAIRS"),
          v.literal("NO_STORAGE"),
        ),
      ),
      displayHeightMm: v.optional(v.number()),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      warehouseId: v.id("warehouses"),
      label: v.string(),
      color: v.optional(v.string()),
      xMm: v.number(),
      yMm: v.number(),
      widthMm: v.number(),
      depthMm: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_floorId", byOrg("floorId"))
    .index("by_orgId_buildingId_floorId", byOrg("buildingId", "floorId")),
  storageZones: defineTable(
    tenantFields({
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      warehouseId: v.id("warehouses"),
      locationId: v.id("locations"),
      code: v.string(),
      label: v.string(),
      qrValue: v.string(),
      /** Preserve notes already present on imported production locations. */
      importNote: v.optional(v.string()),
      /**
       * Optional for online migration: a missing value is the original SIMPLE
       * one-area/one-position behaviour.
       */
      mode: v.optional(
        v.union(
          v.literal("SIMPLE"),
          v.literal("FLOOR_POSITIONS"),
          v.literal("RACK"),
          v.literal("PLATFORM"),
        ),
      ),
      /** Optional for online migration; a missing value is version 0. */
      version: v.optional(v.number()),
      baseElevationMm: v.optional(v.number()),
      xMm: v.number(),
      yMm: v.number(),
      widthMm: v.number(),
      depthMm: v.number(),
      maxStackHeightMm: v.number(),
      storageCondition: v.optional(v.string()),
      status: masterDataStatus,
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_floorId_status_code", byOrg("floorId", "status", "code"))
    .index("by_orgId_locationId", byOrg("locationId"))
    .index("by_orgId_qrValue", byOrg("qrValue"))
    .index("by_orgId_warehouseId_qrValue", byOrg("warehouseId", "qrValue"))
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    /** A building's areas in code order, so a building filter is index-backed. */
    .index("by_orgId_buildingId_code", byOrg("buildingId", "code")),
  storagePositions: defineTable(
    tenantFields({
      version: v.optional(v.number()),
      usableHeightMm: v.optional(v.number()),
      heightSource: v.optional(
        v.union(
          v.literal("MEASURED"),
          v.literal("ASSUMED"),
          v.literal("UNKNOWN"),
        ),
      ),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      zoneId: v.id("storageZones"),
      warehouseId: v.id("warehouses"),
      locationId: v.id("locations"),
      code: v.string(),
      label: v.string(),
      qrValue: v.string(),
      kind: v.union(
        v.literal("DEFAULT"),
        v.literal("FLOOR"),
        v.literal("RACK_SLOT"),
        v.literal("PLATFORM"),
      ),
      isDefault: v.boolean(),
      xMm: v.optional(v.number()),
      yMm: v.optional(v.number()),
      widthMm: v.optional(v.number()),
      depthMm: v.optional(v.number()),
      fixtureCode: v.optional(v.string()),
      bayIndex: v.optional(v.number()),
      levelIndex: v.optional(v.number()),
      slotIndex: v.optional(v.number()),
      /** Derived from rack level or the platform base, never free-form floor Z. */
      elevationMm: v.optional(v.number()),
      status: masterDataStatus,
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_zoneId_status_code", byOrg("zoneId", "status", "code"))
    .index("by_orgId_locationId", byOrg("locationId"))
    .index("by_orgId_qrValue", byOrg("qrValue"))
    .index("by_orgId_warehouseId_qrValue", byOrg("warehouseId", "qrValue"))
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index(
      "by_orgId_zoneId_fixtureCode_bayIndex_levelIndex_slotIndex",
      byOrg("zoneId", "fixtureCode", "bayIndex", "levelIndex", "slotIndex"),
    ),
};
