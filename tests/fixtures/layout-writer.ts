import { v } from "convex/values";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { TenantOwnedDocument } from "../../convex/lib/tenantDb";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../../convex/lib/tenantFunctions";
import { makeStorageZoneQrValue } from "../../convex/model/storageLayout/storageZone";
import type { ConvexTenantWorld } from "./convex-tenant-world";

/**
 * Writes buildings, areas and exact spots for tests that need stock to stand
 * somewhere. The app itself writes layouts only by applying the ones in code
 * (`storageLayouts/plans`); these commands go through the same inventory
 * writer, so the search index and the counts follow as they do there. They
 * trust their input: a test asks only for layouts that fit.
 */
const written = v.object({
  written: v.literal(true),
  documentId: v.string(),
  code: v.optional(v.string()),
  qrValue: v.optional(v.string()),
  positionIds: v.optional(v.array(v.string())),
});
const command = {
  writer: inventoryWriter,
  returns: written,
  permissionCode: "masterData.storageLayout.manage",
  warehouseId: (args: { readonly warehouseId: Id<"warehouses"> }) =>
    args.warehouseId,
} as const;

const mode = v.optional(
  v.union(
    v.literal("SIMPLE"),
    v.literal("FLOOR_POSITIONS"),
    v.literal("RACK"),
    v.literal("PLATFORM"),
  ),
);
const box = {
  xMm: v.number(),
  yMm: v.number(),
  widthMm: v.number(),
  depthMm: v.number(),
};
const two = (value: number) => String(value).padStart(2, "0");

const stamp = (ctx: TenantFunctionContext) => ({
  createdAt: Date.now(),
  createdByUserId: ctx.tenant.actor._id,
  updatedAt: Date.now(),
  updatedByUserId: ctx.tenant.actor._id,
});

async function mustGet<Row extends TenantOwnedDocument>(
  ctx: TenantFunctionContext,
  table: Parameters<typeof ctx.tenantDb.get>[0],
  id: string,
): Promise<Row> {
  const row = await ctx.tenantDb.get<Row>(table, id);
  if (row === null) throw new Error(`No ${table} row ${id} in this layout`);
  return row;
}

export const createStorageBuilding = mutationWithOrg({
  ...command,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    code: v.string(),
    name: v.string(),
    widthMm: v.number(),
    depthMm: v.number(),
    defaultFloorHeightMm: v.number(),
    floorCount: v.number(),
  },
  target: { table: "storageBuildings" },
  handler: async (ctx, { requestId: _requestId, ...building }) => {
    const area = building.widthMm * building.depthMm;
    const documentId = await ctx.tenantDb.insert("storageBuildings", {
      ...building,
      totalHeightMm: building.defaultFloorHeightMm * building.floorCount,
      grossAreaSqMm: area * building.floorCount,
      reservedAreaSqMm: 0,
      usableAreaSqMm: area * building.floorCount,
      status: "DRAFT",
      version: 1,
      ...stamp(ctx),
    });
    for (let floorNumber = 1; floorNumber <= building.floorCount; floorNumber++)
      await ctx.tenantDb.insert("storageFloors", {
        buildingId: documentId,
        warehouseId: building.warehouseId,
        floorNumber,
        grossAreaSqMm: area,
        reservedAreaSqMm: 0,
        usableAreaSqMm: area,
        version: 1,
        updatedAt: Date.now(),
        updatedByUserId: ctx.tenant.actor._id,
      });
    return { written: true as const, documentId };
  },
});

type Zone = Doc<"storageZones">;

/** One spot below an area, with the `locations` row its label names. */
async function insertPosition(
  ctx: TenantFunctionContext,
  zone: Zone,
  spot: Pick<
    Doc<"storagePositions">,
    | "code"
    | "label"
    | "kind"
    | "xMm"
    | "yMm"
    | "widthMm"
    | "depthMm"
    | "fixtureCode"
    | "bayIndex"
    | "levelIndex"
    | "slotIndex"
    | "elevationMm"
  >,
) {
  const building = await mustGet<Doc<"storageBuildings">>(
    ctx,
    "storageBuildings",
    zone.buildingId,
  );
  const locationId = await ctx.tenantDb.insert("locations", {
    warehouseId: zone.warehouseId,
    code: spot.code,
    locationType: spot.kind === "RACK_SLOT" ? "RACK_BIN" : "FLOOR_BLOCK",
    buildingId: zone.buildingId,
    floorId: zone.floorId,
    status: building.status === "ACTIVE" ? "ACTIVE" : "INACTIVE",
  });
  return await ctx.tenantDb.insert("storagePositions", {
    buildingId: zone.buildingId,
    floorId: zone.floorId,
    zoneId: zone._id,
    warehouseId: zone.warehouseId,
    locationId,
    qrValue: makeStorageZoneQrValue(locationId),
    isDefault: false,
    ...spot,
    version: 1,
    status: "ACTIVE",
    ...stamp(ctx),
  });
}

export const createStorageZone = mutationWithOrg({
  ...command,
  args: {
    warehouseId: v.id("warehouses"),
    buildingId: v.id("storageBuildings"),
    floorNumber: v.number(),
    requestId: v.string(),
    label: v.string(),
    storageCondition: v.optional(v.string()),
    ...box,
    maxStackHeightMm: v.number(),
    mode,
  },
  target: { table: "storageZones" },
  handler: async (ctx, { requestId: _requestId, floorNumber, ...area }) => {
    const building = await mustGet<Doc<"storageBuildings">>(
      ctx,
      "storageBuildings",
      area.buildingId,
    );
    const floor = await ctx.tenantDb
      .byIndex<Doc<"storageFloors">>(
        "storageFloors",
        "by_orgId_buildingId_floorNumber",
        [
          { field: "buildingId", value: area.buildingId },
          { field: "floorNumber", value: floorNumber },
        ],
      )
      .unique();
    if (floor === null) throw new Error(`No floor ${floorNumber}`);
    const siblings = await ctx.tenantDb
      .byIndex<Zone>("storageZones", "by_orgId_floorId_status_code", [
        { field: "floorId", value: floor._id },
        { field: "status", value: "ACTIVE" },
      ])
      .all(500);
    const code = `${building.code}-F${two(floorNumber)}-Z${two(siblings.length + 1)}`;
    const locationId = await ctx.tenantDb.insert("locations", {
      warehouseId: area.warehouseId,
      code,
      locationType: "FLOOR_BLOCK",
      buildingId: area.buildingId,
      floorId: floor._id,
      status: building.status === "ACTIVE" ? "ACTIVE" : "INACTIVE",
    });
    const qrValue = makeStorageZoneQrValue(locationId);
    const { storageCondition, mode: asked, ...shape } = area;
    const condition = storageCondition?.trim();
    const documentId = await ctx.tenantDb.insert("storageZones", {
      ...shape,
      floorId: floor._id,
      locationId,
      code,
      qrValue,
      ...(condition ? { storageCondition: condition } : {}),
      mode: asked ?? "SIMPLE",
      status: "ACTIVE",
      ...stamp(ctx),
    });
    // A simple area is one spot, so it stands in for its own only position.
    if ((asked ?? "SIMPLE") === "SIMPLE")
      await ctx.tenantDb.insert("storagePositions", {
        buildingId: area.buildingId,
        floorId: floor._id,
        zoneId: documentId,
        warehouseId: area.warehouseId,
        locationId,
        code,
        label: area.label,
        qrValue,
        kind: "DEFAULT",
        isDefault: true,
        xMm: area.xMm,
        yMm: area.yMm,
        widthMm: area.widthMm,
        depthMm: area.depthMm,
        version: 1,
        status: "ACTIVE",
        ...stamp(ctx),
      });
    return { written: true as const, documentId, code, qrValue };
  },
});

export const createStoragePosition = mutationWithOrg({
  ...command,
  args: {
    warehouseId: v.id("warehouses"),
    zoneId: v.id("storageZones"),
    requestId: v.string(),
    code: v.string(),
    label: v.string(),
    ...box,
  },
  target: { table: "storagePositions" },
  handler: async (
    ctx,
    { requestId: _requestId, warehouseId: _warehouseId, zoneId, ...spot },
  ) => {
    const zone = await mustGet<Zone>(ctx, "storageZones", zoneId);
    const code = `${zone.code}-${spot.code}`;
    return {
      written: true as const,
      documentId: await insertPosition(ctx, zone, {
        ...spot,
        code,
        kind: "FLOOR",
      }),
      code,
    };
  },
});

export const generateRackStoragePositions = mutationWithOrg({
  ...command,
  args: {
    warehouseId: v.id("warehouses"),
    zoneId: v.id("storageZones"),
    requestId: v.string(),
    fixtureCode: v.string(),
    bayCount: v.number(),
    levelCount: v.number(),
    slotsPerBay: v.number(),
    bayWidthMm: v.number(),
    rackDepthMm: v.number(),
    levelHeightMm: v.number(),
  },
  target: { table: "storagePositions" },
  handler: async (ctx, rack) => {
    const zone = await mustGet<Zone>(ctx, "storageZones", rack.zoneId);
    const widthMm = Math.floor(rack.bayWidthMm / rack.slotsPerBay);
    const positionIds: string[] = [];
    for (let bay = 1; bay <= rack.bayCount; bay++)
      for (let level = 1; level <= rack.levelCount; level++)
        for (let slot = 1; slot <= rack.slotsPerBay; slot++)
          positionIds.push(
            await insertPosition(ctx, zone, {
              code: `${zone.code}-${rack.fixtureCode}-B${two(bay)}-L${two(level)}-S${two(slot)}`,
              label: `${rack.fixtureCode} / Bay ${two(bay)} / Level ${two(level)}`,
              kind: "RACK_SLOT",
              fixtureCode: rack.fixtureCode,
              bayIndex: bay,
              levelIndex: level,
              slotIndex: slot,
              xMm:
                zone.xMm + (bay - 1) * rack.bayWidthMm + (slot - 1) * widthMm,
              yMm: zone.yMm,
              widthMm,
              depthMm: rack.rackDepthMm,
              elevationMm: (level - 1) * rack.levelHeightMm,
            }),
          );
    return { written: true as const, documentId: zone._id, positionIds };
  },
});

/** Runs one of these commands as a signed-in test user. */
export const writeLayout = (
  actor: Pick<ConvexTenantWorld["t"], "run">,
  layoutCommand: unknown,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; value: { written: true; documentId: string } }> =>
  actor.run((ctx) =>
    (
      layoutCommand as {
        _handler(ctx: unknown, args: unknown): Promise<never>;
      }
    )._handler(ctx, args),
  );
