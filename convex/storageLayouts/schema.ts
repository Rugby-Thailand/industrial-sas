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

/** A row that stands at an angle, turned about this corner of its floor. */
const turnFields = v.object({
  degrees: v.number(),
  xMm: v.number(),
  yMm: v.number(),
});
/** Corners in millimetres. Convex has no tuples, so each one is an object. */
const ring = v.array(v.object({ x: v.number(), y: v.number() }));
const mapLabel = v.union(
  v.string(),
  v.object({ th: v.string(), en: v.string() }),
);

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
           * Version 2+: an active (RESERVED or IN_TRANSIT) move. Absent: none,
           * unless `stackUnknown` (not looked up; readers query it).
           */
          activeMove: v.optional(v.literal(true)),
          /** Not used any longer; a row loses it when it is written again. */
          stackedPalletIds: v.optional(v.array(v.id("finishedGoodsPallets"))),
          stackUnknown: v.optional(v.literal(true)),
          /**
           * Version 3+: what the storage map shows of a pallet, so it reads
           * one row per zone instead of every pallet.
           */
          lot: v.optional(v.string()),
          expiresOn: v.optional(v.string()),
          holdReason: v.optional(v.string()),
          shipmentId: v.optional(v.id("stockShipments")),
          ofJob: v.optional(v.literal(true)),
          /** It waits for a truck. */
          fetched: v.optional(v.literal(true)),
          next: v.optional(
            v.union(v.literal("PRINT"), v.literal("CUT"), v.literal("MIX")),
          ),
          since: v.optional(v.number()),
          rev: v.optional(v.number()),
          sizeMm: v.optional(
            v.object({ w: v.number(), d: v.number(), h: v.number() }),
          ),
          /** The active move, and whether somebody already picked it up. */
          moveState: v.optional(
            v.union(v.literal("PLANNED"), v.literal("MOVING")),
          ),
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
       * Not used any longer: the layout generation `storageZoneSurfaces` was
       * in step with. A backfill clears it.
       */
      layoutGeneration: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /**
   * Not used any longer: what the recommendations of the old pallet pages read
   * of a zone. Nothing writes or reads these rows; the table waits for them to
   * be deleted.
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
  /**
   * What the map draws besides places: areas, racks, signs, and the sizes that
   * still have to be checked on site. One row per building, written when a
   * layout in code is applied.
   */
  storageLayoutDrawings: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      revision: v.string(),
      areas: v.array(
        v.object({
          kind: v.union(
            v.literal("aisle"),
            v.literal("closed"),
            v.literal("platform"),
            v.literal("stairs"),
            v.literal("lift"),
            v.literal("shelf"),
            v.literal("desk"),
            v.literal("water"),
            v.literal("board"),
            v.literal("door"),
            v.literal("post"),
          ),
          label: v.optional(mapLabel),
          floor: v.number(),
          x: v.number(),
          y: v.number(),
          w: v.number(),
          d: v.number(),
          h: v.number(),
          outline: v.optional(ring),
          turn: v.optional(turnFields),
          up: v.optional(
            v.union(
              v.literal("x"),
              v.literal("-x"),
              v.literal("y"),
              v.literal("-y"),
            ),
          ),
          landing: v.optional(v.number()),
        }),
      ),
      racks: v.array(
        v.object({
          name: v.string(),
          floor: v.number(),
          x: v.number(),
          y: v.number(),
          bay: v.number(),
          d: v.number(),
          lv: v.number(),
          bays: v.number(),
          levels: v.number(),
          down: v.boolean(),
          turn: v.optional(turnFields),
        }),
      ),
      signs: v.array(
        v.object({
          floor: v.number(),
          group: v.string(),
          x: v.number(),
          y: v.number(),
        }),
      ),
      /** Metres. */
      measures: v.array(
        v.object({
          id: v.string(),
          label: mapLabel,
          value: v.number(),
          from: mapLabel,
          no: v.optional(v.number()),
        }),
      ),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_buildingId", byOrg("buildingId")),
  /** A size of a layout that somebody measured on site. Metres. */
  storageMeasurements: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      measureId: v.string(),
      value: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_buildingId_measureId", byOrg("buildingId", "measureId")),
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
      /**
       * The layout in code (`model/storageMap/layouts`) this building follows,
       * and which version of it the rows were written from.
       */
      layoutPlan: v.optional(
        v.object({
          key: v.string(),
          revision: v.string(),
          appliedAt: v.number(),
          appliedByUserId: v.id("users"),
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
      /** The name on the wall, such as F1. Absent: its number. */
      name: v.optional(v.string()),
      /** The edge of the floor when it is not the plain rectangle. */
      outline: v.optional(ring),
      /** Openings in the floor. */
      holes: v.optional(v.array(ring)),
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
  ).index("by_orgId_floorId", byOrg("floorId")),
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
      /**
       * From the layout in code. `rowName` is its row or rack, `use` what it is
       * for (absent: normal storage) and `load` the pallet the plan expects.
       */
      rowName: v.optional(v.string()),
      use: v.optional(v.union(v.literal("SHELF"), v.literal("STAGING"))),
      turn: v.optional(turnFields),
      load: v.optional(
        v.object({
          widthMm: v.number(),
          depthMm: v.number(),
          heightMm: v.number(),
          /** Pallets on top of each other. 0: as many as fit. */
          high: v.number(),
          columns: v.optional(v.number()),
          rows: v.optional(v.number()),
        }),
      ),
      /** A place in a rack: its upright, and its level from 1. */
      rackBay: v.optional(v.string()),
      rackLevel: v.optional(v.number()),
      /** Its turn in the plan, so a walk or a list follows the building. */
      planOrder: v.optional(v.number()),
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
    .index("by_orgId_buildingId_code", byOrg("buildingId", "code"))
    /** The spots of one row, for a phone that must not read the building. */
    .index("by_orgId_buildingId_rowName", byOrg("buildingId", "rowName")),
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
