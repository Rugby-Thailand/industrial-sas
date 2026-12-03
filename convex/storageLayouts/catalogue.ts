import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import { createQueryDocumentReader } from "../lib/queryDocumentReader";
import {
  type HeldPlacement,
  type OccupancyPallet,
  type ZoneOccupancySummary,
  zoneOccupancyEntries,
  zoneOccupancyReady,
} from "../lib/zoneOccupancy";
import { storageCatalogueGeneration } from "../lib/finishedGoodsSummary";
import { isGeometricPlacement } from "../model/finishedGoods/scanning";
import {
  paginatedScan,
  remainingScanCapacity,
} from "../lib/cataloguePagination";
import { storageFootprintUsage } from "../model/storageLayout/areaUsage";
import { getDocumentSize, v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { storageLayoutStatus } from "../lib/validators";
import {
  BUILDING_OCCUPANCY_BATCH_SIZE,
  STORAGE_LAYOUT_LIMITS,
} from "../model/storageLayout/storageLayout";
import { effectiveStorageAreaMode } from "../model/storageLayout/storagePosition";
import {
  STORAGE_ZONE_LIMITS,
  storageRecordRevision,
} from "../model/storageLayout/storageZone";
import { occupiedFootprintAreaSqMm } from "../model/storageLayout/occupancy";
import {
  readBuildingMoveOccupancy,
  readMoveOccupancy,
  type MoveOccupancy,
} from "./moveOccupancy";

type BuildingDocument = Doc<"storageBuildings">;
type FloorDocument = Doc<"storageFloors">;
type BlockDocument = Doc<"storageFloorReservedBlocks">;
type ZoneDocument = Doc<"storageZones">;
type PositionDocument = Doc<"storagePositions">;
type PlacementDocument = Doc<"finishedGoodsPlacements">;

// Presence checks intentionally use first(): every held or stored pallet blocks
// structural changes, regardless of how many other pallets exist in the scope.
export async function hasOccupiedStorage(
  ctx: TenantFunctionContext,
  scope: { readonly buildingId: string } | { readonly zoneId: string },
): Promise<boolean> {
  const field = "zoneId" in scope ? "zoneId" : "buildingId";
  const id = "zoneId" in scope ? scope.zoneId : scope.buildingId;
  for (const status of ["RESERVED", "STORED"] as const) {
    const found = await ctx.tenantDb
      .byIndex<PlacementDocument>(
        "finishedGoodsPlacements",
        `by_orgId_${field}_status`,
        [
          { field, value: id },
          { field: "status", value: status },
        ],
      )
      .first();
    if (found !== null) return true;
  }
  return false;
}

async function readZonePlacements(
  ctx: TenantFunctionContext,
  zone: ZoneDocument,
  readPlacement: PlacementReader,
) {
  const rows = (
    await Promise.all(
      ["RESERVED", "STORED"].map(
        async (status) =>
          await ctx.tenantDb
            .byIndex<PlacementDocument>(
              "finishedGoodsPlacements",
              "by_orgId_zoneId_status",
              [
                { field: "zoneId", value: zone._id },
                { field: "status", value: status },
              ],
            )
            .all(10_000),
      ),
    )
  ).flat();
  return Promise.all(rows.map(readPlacement));
}

// These caches live only for one authorized query execution. Shared products
// and the two holds of an active move are each fetched once, including nulls.
function createPlacementReader(
  ctx: TenantFunctionContext,
  moves: ReadonlyMap<string, MoveOccupancy>,
  /** Pallet facts from derived zone occupancy, served without a pallet read. */
  knownPallets: ReadonlyMap<string, OccupancyPallet> = new Map(),
) {
  const fetchPallet = createQueryDocumentReader(
    ctx.tenantDb,
    "finishedGoodsPallets",
  );
  const readPallet = (id: string): Promise<OccupancyPallet | null> => {
    const known = knownPallets.get(id);
    return known ? Promise.resolve(known) : fetchPallet(id);
  };
  const readProduct = createQueryDocumentReader(
    ctx.tenantDb,
    "finishedGoodsProducts",
  );
  // Reads only HeldPlacement fields, so derived entries and documents agree.
  return async (placement: HeldPlacement) => {
    const pallet = await readPallet(placement.palletId);
    const product = pallet ? await readProduct(pallet.productId) : null;
    if (!isGeometricPlacement(placement))
      return {
        mode: "LOCATION_ONLY" as const,
        placementId: placement._id,
        handlingUnitId: placement.palletId,
        lpn: pallet?.code ?? placement.positionCode,
        assignmentId: placement.assignmentId,
        sequence: placement.sequence,
        positionCode: placement.positionCode,
        positionId: placement.supportPositionId,
        productName: product?.name,
        quantity: pallet?.quantity,
        status: placement.status,
      };
    return {
      mode: "GEOMETRIC" as const,
      ...(product
        ? {
            productName: product.name,
            productSku: product.sku,
            unit: product.unit,
          }
        : {}),
      ...(pallet ? { quantity: pallet.quantity } : {}),
      placementId: placement._id,
      handlingUnitId: placement.palletId,
      lpn: pallet?.code ?? placement.positionCode,
      levelIndex: 1,
      xMm: placement.xMm,
      yMm: placement.yMm,
      zMm: placement.zMm,
      widthMm: placement.widthMm,
      depthMm: placement.depthMm,
      heightMm: placement.heightMm,
      status:
        placement.status === "RESERVED"
          ? ("RESERVED" as const)
          : ("STORED" as const),
      orientation:
        placement.rotation === 90 ? ("ROTATED" as const) : ("DEFAULT" as const),
      placedAt: placement.updatedAt,
      ...(placement.supportPositionId
        ? { positionId: placement.supportPositionId }
        : {}),
      positionCode: placement.positionCode,
      ...moves.get(placement._id),
    };
  };
}

type PlacementReader = ReturnType<typeof createPlacementReader>;

function summarizePlacements(
  allPlacements: Awaited<ReturnType<PlacementReader>>[],
) {
  const placements = allPlacements.filter((p) => p.mode === "GEOMETRIC");
  const locationOnlyPlacements = allPlacements.filter(
    (p) => p.mode === "LOCATION_ONLY",
  );
  return {
    placements,
    locationOnlyPlacements,
    unmeasuredPalletCount: locationOnlyPlacements.length,
    measuredAreaPartial: locationOnlyPlacements.length > 0,
    palletCount: new Set(allPlacements.map((p) => p.handlingUnitId)).size,
    occupiedFootprintAreaSqMm: occupiedFootprintAreaSqMm(placements),
  };
}

const buildingArgs = {
  warehouseId: v.id("warehouses"),
  buildingId: v.id("storageBuildings"),
};

async function readFloor(
  ctx: TenantFunctionContext,
  floor: FloorDocument,
  knownMoves?: ReadonlyMap<string, MoveOccupancy>,
  includeInventory = true,
  knownReader?: PlacementReader,
) {
  const moves =
    knownMoves ??
    (includeInventory
      ? await readMoveOccupancy(ctx, floor.warehouseId)
      : new Map<string, MoveOccupancy>());
  const readPlacement = knownReader ?? createPlacementReader(ctx, moves);
  const blocks = await ctx.tenantDb
    .byIndex<BlockDocument>("storageFloorReservedBlocks", "by_orgId_floorId", [
      { field: "floorId", value: floor._id },
    ])
    .all(STORAGE_LAYOUT_LIMITS.maximumReservedBlocksPerFloor);
  const zones = await ctx.tenantDb
    .byIndex<ZoneDocument>("storageZones", "by_orgId_floorId_status_code", [
      { field: "floorId", value: floor._id },
      { field: "status", value: "ACTIVE" },
    ])
    .all(STORAGE_ZONE_LIMITS.maximumZonesPerFloor);
  const storageZones = await Promise.all(
    zones.map(async (zone) => {
      const inventory = summarizePlacements(
        includeInventory
          ? await readZonePlacements(ctx, zone, readPlacement)
          : [],
      );
      const { placements } = inventory;
      const storedPositions = await ctx.tenantDb
        .byIndex<PositionDocument>(
          "storagePositions",
          "by_orgId_zoneId_status_code",
          [
            { field: "zoneId", value: zone._id },
            { field: "status", value: "ACTIVE" },
          ],
        )
        .all(100);
      const positions =
        storedPositions.length === 0 &&
        effectiveStorageAreaMode(zone.mode) === "SIMPLE"
          ? [
              {
                locationId: zone.locationId,
                code: zone.code,
                label: zone.label,
                qrValue: zone.qrValue,
                kind: "DEFAULT" as const,
                isDefault: true,
                xMm: zone.xMm,
                yMm: zone.yMm,
                widthMm: zone.widthMm,
                depthMm: zone.depthMm,
              },
            ]
          : storedPositions;
      const resolvedPositions = await Promise.all(
        positions.map(async (position) => {
          const positionId = "_id" in position ? position._id : undefined;
          const fixture =
            "fixtureCode" in position ? position.fixtureCode : undefined;
          const bay = "bayIndex" in position ? position.bayIndex : undefined;
          const level =
            "levelIndex" in position ? position.levelIndex : undefined;
          const slot = "slotIndex" in position ? position.slotIndex : undefined;
          const breadcrumb =
            position.kind === "RACK_SLOT"
              ? `Floor ${floor.floorNumber} › ${zone.label} › ${fixture ?? "Rack"} › Bay ${String(bay ?? 0).padStart(2, "0")} › Level ${String(level ?? 0).padStart(2, "0")}${(slot ?? 1) > 1 ? ` › Slot ${String(slot).padStart(2, "0")}` : ""}`
              : `Floor ${floor.floorNumber} › ${zone.label}${position.isDefault ? "" : ` › ${position.label}`}`;
          return {
            ...(positionId === undefined ? {} : { positionId }),
            ...("updatedAt" in position
              ? { revision: storageRecordRevision(position) }
              : {}),
            locationId: position.locationId,
            code: position.code,
            label: position.label,
            qrValue: position.qrValue,
            kind: position.kind,
            isDefault: position.isDefault,
            ...(position.xMm === undefined ? {} : { xMm: position.xMm }),
            ...(position.yMm === undefined ? {} : { yMm: position.yMm }),
            ...(position.widthMm === undefined
              ? {}
              : { widthMm: position.widthMm }),
            ...(position.depthMm === undefined
              ? {}
              : { depthMm: position.depthMm }),
            ...(fixture === undefined ? {} : { fixtureCode: fixture }),
            ...(bay === undefined ? {} : { bayIndex: bay }),
            ...(level === undefined ? {} : { levelIndex: level }),
            ...(slot === undefined ? {} : { slotIndex: slot }),
            ...("elevationMm" in position && position.elevationMm !== undefined
              ? { elevationMm: position.elevationMm }
              : {}),
            breadcrumb,
            placements: placements.filter(
              (placement) =>
                placement.positionId === positionId ||
                (position.isDefault && placement.positionId === undefined),
            ),
          };
        }),
      );
      return {
        zoneId: zone._id,
        locationId: zone.locationId,
        code: zone.code,
        label: zone.label,
        qrValue: zone.qrValue,
        revision: storageRecordRevision(zone),
        mode: effectiveStorageAreaMode(zone.mode),
        ...(zone.storageCondition === undefined
          ? {}
          : { storageCondition: zone.storageCondition }),
        ...(zone.baseElevationMm === undefined
          ? {}
          : { baseElevationMm: zone.baseElevationMm }),
        xMm: zone.xMm,
        yMm: zone.yMm,
        widthMm: zone.widthMm,
        depthMm: zone.depthMm,
        maxStackHeightMm: zone.maxStackHeightMm,
        positions: resolvedPositions,
        ...inventory,
      };
    }),
  );
  return {
    floorId: floor._id,
    floorNumber: floor.floorNumber,
    ...(floor.widthMm === undefined ? {} : { widthMm: floor.widthMm }),
    ...(floor.depthMm === undefined ? {} : { depthMm: floor.depthMm }),
    ...(floor.heightMm === undefined ? {} : { heightMm: floor.heightMm }),
    ...(floor.offsetXMm === undefined ? {} : { offsetXMm: floor.offsetXMm }),
    ...(floor.offsetYMm === undefined ? {} : { offsetYMm: floor.offsetYMm }),
    grossAreaSqMm: floor.grossAreaSqMm,
    reservedAreaSqMm: floor.reservedAreaSqMm,
    usableAreaSqMm: floor.usableAreaSqMm,
    version: floor.version,
    storageZones,
    reservedBlocks: blocks.map((block) => ({
      blockId: block._id,
      label: block.label,
      ...(block.areaKind === undefined ? {} : { areaKind: block.areaKind }),
      ...(block.displayHeightMm === undefined
        ? {}
        : { displayHeightMm: block.displayHeightMm }),
      ...(block.color === undefined ? {} : { color: block.color }),
      xMm: block.xMm,
      yMm: block.yMm,
      widthMm: block.widthMm,
      depthMm: block.depthMm,
    })),
  };
}

function summarizeBuildingOccupancy(
  row: BuildingDocument,
  zones: readonly ZoneOccupancySummary[],
) {
  // Footprint unions are per zone, so they add.
  const sum = (
    field:
      | "held"
      | "unmeasured"
      | "storedFootprintAreaSqMm"
      | "heldFootprintAreaSqMm",
  ) => zones.reduce((total, zone) => total + zone[field], 0);
  const unmeasuredPalletCount = sum("unmeasured");
  return {
    buildingId: row._id,
    status: row.status,
    version: row.version,
    grossAreaSqMm: row.grossAreaSqMm,
    usableAreaSqMm: row.usableAreaSqMm,
    blocked: row.status === "ACTIVE" && sum("held") > 0,
    unmeasuredPalletCount,
    measuredAreaPartial: unmeasuredPalletCount > 0,
    storedFootprintAreaSqMm: sum("storedFootprintAreaSqMm"),
    heldFootprintAreaSqMm: sum("heldFootprintAreaSqMm"),
  };
}

function buildingOccupancyZones(
  ctx: TenantFunctionContext,
  buildingId: string,
) {
  return ctx.tenantDb.byIndex<ZoneOccupancySummary>(
    "storageZoneOccupancy",
    "by_orgId_buildingId",
    [{ field: "buildingId", value: buildingId }],
  );
}

async function buildingWithOccupancy(
  ctx: TenantFunctionContext,
  row: BuildingDocument,
) {
  if (await zoneOccupancyReady(ctx.tenantDb, row.warehouseId, "building")) {
    const zones = await buildingOccupancyZones(ctx, row._id).all(10_000);
    return { ...row, ...summarizeBuildingOccupancy(row, zones) };
  }
  const placements = (
    await Promise.all(
      (["STORED", "RESERVED"] as const).map((status) =>
        ctx.tenantDb
          .byIndex<PlacementDocument>(
            "finishedGoodsPlacements",
            "by_orgId_buildingId_status",
            [
              { field: "buildingId", value: row._id },
              { field: "status", value: status },
            ],
          )
          .all(10_000),
      ),
    )
  ).flat();
  const zones = new Map<string, PlacementDocument[]>();
  for (const placement of placements) {
    const group = zones.get(placement.zoneId) ?? [];
    group.push(placement);
    zones.set(placement.zoneId, group);
  }
  return {
    ...row,
    buildingId: row._id,
    blocked: row.status === "ACTIVE" && placements.length > 0,
    unmeasuredPalletCount: placements.filter((p) => !isGeometricPlacement(p))
      .length,
    measuredAreaPartial: placements.some((p) => !isGeometricPlacement(p)),
    ...storageFootprintUsage(
      [...zones.values()].map((placements) => ({
        placements: placements.filter(isGeometricPlacement),
      })),
    ),
  };
}

export const listStorageBuildings = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    status: v.optional(storageLayoutStatus),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageBuildings" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const rows = await ctx.tenantDb
      .byIndex<BuildingDocument>(
        "storageBuildings",
        args.status === undefined
          ? "by_orgId_warehouseId_code"
          : "by_orgId_warehouseId_status_code",
        args.status === undefined
          ? [{ field: "warehouseId", value: args.warehouseId }]
          : [
              { field: "warehouseId", value: args.warehouseId },
              { field: "status", value: args.status },
            ],
      )
      .all(100);
    return await Promise.all(
      rows.map((row) => buildingWithOccupancy(ctx, row)),
    );
  },
});

export const listStorageBuildingsPage = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    status: v.optional(storageLayoutStatus),
    search: v.optional(v.string()),
    pageSize: v.number(),
    cursor: v.optional(v.string()),
    scanCursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageBuildings" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const { cursor, scanCursor, pageSize, ...criteria } = args;
    const needle = (args.search ?? "").trim().toLocaleLowerCase();
    const result = await paginatedScan(ctx, {
      generation: await storageCatalogueGeneration(
        ctx.tenantDb,
        args.warehouseId,
      ),
      scope: { entity: "buildings-v2", ...criteria },
      pageSize,
      ...(cursor ? { cursor } : {}),
      ...(scanCursor ? { scanCursor } : {}),
      read: (rawCursor, endCursor?: string) =>
        ctx.tenantDb
          .byIndex<BuildingDocument>(
            "storageBuildings",
            args.status
              ? "by_orgId_warehouseId_status_code"
              : "by_orgId_warehouseId_code",
            [
              { field: "warehouseId", value: args.warehouseId },
              ...(args.status ? [{ field: "status", value: args.status }] : []),
            ],
          )
          .page({
            limit: remainingScanCapacity(scanCursor, pageSize),
            ...(rawCursor ? { cursor: rawCursor } : {}),
            ...(endCursor ? { endCursor } : {}),
          }),
      get: (id) => ctx.tenantDb.get<BuildingDocument>("storageBuildings", id),
      hydrate: async (row) => row,
      matches: (row) =>
        row.warehouseId === args.warehouseId &&
        (!args.status || row.status === args.status) &&
        (!needle ||
          row.code.toLocaleLowerCase().includes(needle) ||
          row.name.toLocaleLowerCase().includes(needle)),
    });
    return {
      ...result,
      page: result.page.map((row) => ({ ...row, buildingId: row._id })),
    };
  },
});

export const buildingOccupancy = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const building = await ctx.tenantDb.get<BuildingDocument>(
      "storageBuildings",
      args.buildingId,
    );
    return building?.warehouseId === args.warehouseId
      ? buildingWithOccupancy(ctx, building)
      : null;
  },
});

const MAX_BATCH_ZONES_PER_BUILDING = TENANT_INDEX_MAX_PAGE_SIZE - 1;
const BATCH_BUILDING_BYTES = 4 * 1024 * 1024;
const PARALLEL_BUILDING_READS = 4;

export const buildingOccupancyBatch = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    buildings: v.array(
      v.object({ buildingId: v.id("storageBuildings"), code: v.string() }),
    ),
  },
  returns: v.array(
    v.object({
      buildingId: v.id("storageBuildings"),
      status: storageLayoutStatus,
      version: v.number(),
      grossAreaSqMm: v.number(),
      usableAreaSqMm: v.number(),
      blocked: v.boolean(),
      unmeasuredPalletCount: v.number(),
      measuredAreaPartial: v.boolean(),
      storedFootprintAreaSqMm: v.number(),
      heldFootprintAreaSqMm: v.number(),
    }),
  ),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageBuildings" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, { warehouseId, buildings }) => {
    if (buildings.length > BUILDING_OCCUPANCY_BATCH_SIZE) return [];
    if (!(await zoneOccupancyReady(ctx.tenantDb, warehouseId, "building")))
      return [];

    // Omitted rows use the exact single-building query. A code lookup scopes
    // the read before fetching a document, so even untrusted IDs cannot spend
    // the budget on foreign warehouse/tenant documents.
    type OccupiedBuilding = ReturnType<typeof summarizeBuildingOccupancy>;
    const result: OccupiedBuilding[] = [];
    let buildingBytes = 0;
    // Convex allows 16 MiB / 32,000 scanned documents / 4,096 index ranges.
    // At most four 1 MiB docs can cross the 4 MiB threshold. Each compact
    // summary has a fixed scalar schema (<512 bytes), up to 20 × 100 reads.
    // This leaves over 6 MiB for authorization, readiness and index overhead.
    for (
      let offset = 0;
      offset < buildings.length && buildingBytes < BATCH_BUILDING_BYTES;
      offset += PARALLEL_BUILDING_READS
    ) {
      const rows = await Promise.all(
        buildings
          .slice(offset, offset + PARALLEL_BUILDING_READS)
          .map(async (input) => {
            const row = await ctx.tenantDb
              .byIndex<BuildingDocument>(
                "storageBuildings",
                "by_orgId_warehouseId_code",
                [
                  { field: "warehouseId", value: warehouseId },
                  { field: "code", value: input.code },
                ],
              )
              .first();
            if (row) buildingBytes += getDocumentSize(row);
            if (!row || row._id !== input.buildingId) return null;

            const zones = await buildingOccupancyZones(ctx, row._id).take(
              MAX_BATCH_ZONES_PER_BUILDING + 1,
            );
            if (
              zones.length > MAX_BATCH_ZONES_PER_BUILDING ||
              zones.some((zone) => zone.warehouseId !== warehouseId)
            )
              return null;
            return summarizeBuildingOccupancy(row, zones);
          }),
      );
      for (const row of rows) {
        if (row) result.push(row);
      }
    }
    return result;
  },
});

function storageBuildingQuery(includeInventory: boolean) {
  return queryWithOrg({
    // Route text must reach the tenant accessor, which normalizes malformed
    // and foreign-table IDs to the same not-found result as absent buildings.
    args: { ...buildingArgs, buildingId: v.string() },
    returns: v.any(),
    permissionCode: "masterData.storageLayout.read",
    target: { table: "storageBuildings", id: ({ buildingId }) => buildingId },
    warehouseId: ({ warehouseId }) => warehouseId,
    handler: async (ctx, args) => {
      const building = await ctx.tenantDb.get<BuildingDocument>(
        "storageBuildings",
        args.buildingId,
      );
      if (building === null || building.warehouseId !== args.warehouseId) {
        return { found: false as const };
      }
      const floors = await ctx.tenantDb
        .byIndex<FloorDocument>(
          "storageFloors",
          "by_orgId_buildingId_floorNumber",
          [{ field: "buildingId", value: args.buildingId }],
        )
        .all(50);
      const moves = includeInventory
        ? await readMoveOccupancy(ctx, args.warehouseId)
        : new Map<string, MoveOccupancy>();
      const readPlacement = createPlacementReader(ctx, moves);
      return {
        found: true as const,
        building: { ...building, buildingId: building._id },
        floors: await Promise.all(
          floors.map((floor) =>
            readFloor(ctx, floor, moves, includeInventory, readPlacement),
          ),
        ),
      };
    },
  });
}

/** Legacy full response retained for deployed clients during rollout. */
export const getStorageBuilding = storageBuildingQuery(true);
/** Geometry stays cached when pallets, products or moves change. */
export const getStorageBuildingLayout = storageBuildingQuery(false);

/**
 * The building's held placements from derived zone occupancy, in the
 * by_orgId_buildingId_status order (RESERVED, then STORED; each by creation),
 * or null when any zone must be read directly.
 */
async function derivedBuildingPlacements(
  ctx: TenantFunctionContext,
  building: BuildingDocument,
) {
  if (
    !(await zoneOccupancyReady(ctx.tenantDb, building.warehouseId, "building"))
  )
    return null;
  const zones = await ctx.tenantDb
    .byIndex<ZoneOccupancySummary>(
      "storageZoneOccupancy",
      "by_orgId_buildingId",
      [{ field: "buildingId", value: building._id }],
    )
    .all(10_000);
  // Overflowed zones are read directly; every other zone from its entries.
  const entries = await Promise.all(
    zones
      .filter((zone) => zone.held > 0)
      .map(async (zone) => {
        const derived = zone.complete
          ? await zoneOccupancyEntries(ctx.tenantDb, zone.zoneId)
          : null;
        if (derived) return derived;
        const held = await Promise.all(
          (["RESERVED", "STORED"] as const).map((status) =>
            ctx.tenantDb
              .byIndex<PlacementDocument>(
                "finishedGoodsPlacements",
                "by_orgId_zoneId_status",
                [
                  { field: "zoneId", value: zone.zoneId },
                  { field: "status", value: status },
                ],
              )
              .all(10_000),
          ),
        );
        return {
          placements: held.flat() as HeldPlacement[],
          pallets: new Map<string, OccupancyPallet>(),
        };
      }),
  );
  const pallets = new Map<string, OccupancyPallet>();
  for (const entry of entries)
    for (const [id, pallet] of entry.pallets) pallets.set(id, pallet);
  const rows = entries
    .flatMap((entry) => entry.placements)
    .sort(
      (a, b) =>
        (a.status === b.status ? 0 : a.status === "RESERVED" ? -1 : 1) ||
        a._creationTime - b._creationTime,
    );
  return { rows, pallets };
}

export const getStorageBuildingInventory = queryWithOrg({
  args: { ...buildingArgs, buildingId: v.string() },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageBuildings", id: ({ buildingId }) => buildingId },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const building = await ctx.tenantDb.get<BuildingDocument>(
      "storageBuildings",
      args.buildingId,
    );
    if (building === null || building.warehouseId !== args.warehouseId)
      return { found: false as const };
    const derived = await derivedBuildingPlacements(ctx, building);
    const rows =
      derived?.rows ??
      (
        await Promise.all(
          (["RESERVED", "STORED"] as const).map((status) =>
            ctx.tenantDb
              .byIndex<PlacementDocument>(
                "finishedGoodsPlacements",
                "by_orgId_buildingId_status",
                [
                  { field: "buildingId", value: args.buildingId },
                  { field: "status", value: status },
                ],
              )
              .all(10_000),
          ),
        )
      ).flat();
    const moves = await readBuildingMoveOccupancy(
      ctx,
      args.warehouseId,
      args.buildingId,
      rows.map((row) => row.palletId),
    );
    const readPlacement = createPlacementReader(ctx, moves, derived?.pallets);
    // Bound independent hydration to avoid thousands of concurrent database
    // requests. Keep placement and zone insertion order identical to the reads.
    const hydrated = new Array<Awaited<ReturnType<PlacementReader>>>(
      rows.length,
    );
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(8, rows.length) }, async () => {
        while (next < rows.length) {
          const index = next++;
          hydrated[index] = await readPlacement(rows[index]!);
        }
      }),
    );
    const zones = new Map<string, typeof hydrated>();
    rows.forEach((row, index) => {
      const group = zones.get(row.zoneId) ?? [];
      group.push(hydrated[index]!);
      zones.set(row.zoneId, group);
    });
    return {
      found: true as const,
      zones: [...zones].map(([zoneId, placements]) => ({
        zoneId,
        ...summarizePlacements(placements),
      })),
    };
  },
});

export const getStorageBuildingReview = getStorageBuilding;

export const getStorageLocationMap = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    locationId: v.id("locations"),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageZones" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const zone = await ctx.tenantDb
      .byIndex<ZoneDocument>("storageZones", "by_orgId_locationId", [
        { field: "locationId", value: args.locationId },
      ])
      .unique();
    if (zone === null || zone.status !== "ACTIVE") {
      return { found: false as const };
    }

    const [building, floor] = await Promise.all([
      ctx.tenantDb.get<BuildingDocument>("storageBuildings", zone.buildingId),
      ctx.tenantDb.get<FloorDocument>("storageFloors", zone.floorId),
    ]);
    if (
      building === null ||
      building.warehouseId !== args.warehouseId ||
      floor === null ||
      floor.buildingId !== building._id
    ) {
      return { found: false as const };
    }

    const resolvedFloor = await readFloor(ctx, floor);
    const resolvedZone = resolvedFloor.storageZones.find(
      (candidate) => candidate.zoneId === zone._id,
    );
    if (!resolvedZone)
      throw new Error("Active storage zone could not be resolved");
    return {
      found: true as const,
      building: { ...building, buildingId: building._id },
      floor: resolvedFloor,
      zone: resolvedZone,
    };
  },
});

/** Indexed presence checks are shared with the transactional status write. */
export const buildingStatusControl = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const building = await ctx.tenantDb.get<BuildingDocument>(
      "storageBuildings",
      args.buildingId,
    );
    if (!building || building.warehouseId !== args.warehouseId) return null;
    return {
      status: building.status,
      version: building.version,
      blocked:
        building.status === "ACTIVE" &&
        (await hasOccupiedStorage(ctx, { buildingId: building._id })),
    };
  },
});
