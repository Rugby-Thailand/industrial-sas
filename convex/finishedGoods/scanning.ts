/**
 * Which place a printed or typed code names, and whether it can be used. Job
 * scans and the picture beside a batch ask here.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { ScanLocation } from "../model/finishedGoods/scanning";
import { rows } from "./records";

/**
 * Parent readers for one authorized snapshot. List queries pass caching
 * readers so a page shares building, floor and location reads; mutations use
 * the default direct reads.
 */
export type LayoutParentReads = {
  building: (id: string) => Promise<Doc<"storageBuildings"> | null>;
  floor: (id: string) => Promise<Doc<"storageFloors"> | null>;
  location: (id: string) => Promise<Doc<"locations"> | null>;
};

function directParentReads(ctx: TenantFunctionContext): LayoutParentReads {
  return {
    building: (id) =>
      ctx.tenantDb.get<Doc<"storageBuildings">>("storageBuildings", id),
    floor: (id) => ctx.tenantDb.get<Doc<"storageFloors">>("storageFloors", id),
    location: (id) => ctx.tenantDb.get<Doc<"locations">>("locations", id),
  };
}

export async function targetContext(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  zone: Doc<"storageZones">,
  position?: Doc<"storagePositions">,
  reads: LayoutParentReads = directParentReads(ctx),
) {
  if (zone.warehouseId !== warehouseId || zone.status !== "ACTIVE") return null;
  const locationId = position?.locationId ?? zone.locationId;
  // An ordinary zone and its default position share one ledger row: read it once.
  const [building, floor, zoneLocation, positionLocation] = await Promise.all([
    reads.building(zone.buildingId),
    reads.floor(zone.floorId),
    reads.location(zone.locationId),
    locationId === zone.locationId ? null : reads.location(locationId),
  ]);
  const location =
    locationId === zone.locationId ? zoneLocation : positionLocation;
  if (
    !building ||
    building.status !== "ACTIVE" ||
    building.warehouseId !== warehouseId ||
    !floor ||
    floor.buildingId !== building._id ||
    floor.warehouseId !== warehouseId ||
    !zoneLocation ||
    zoneLocation.status !== "ACTIVE" ||
    zoneLocation.warehouseId !== warehouseId ||
    !location ||
    location.status !== "ACTIVE" ||
    location.warehouseId !== warehouseId
  )
    return null;
  if (
    position &&
    (position.status !== "ACTIVE" ||
      position.warehouseId !== warehouseId ||
      position.zoneId !== zone._id ||
      position.floorId !== floor._id ||
      position.buildingId !== building._id)
  )
    return null;
  const target = position ?? zone;
  const resolved: ScanLocation = {
    zoneId: zone._id,
    locationId: location._id,
    buildingId: building._id,
    floorId: floor._id,
    ...(position ? { supportPositionId: position._id } : {}),
    code: target.code,
    name: target.label,
    version: JSON.stringify([
      zone.updatedAt,
      building.updatedAt,
      building.version,
      floor.updatedAt,
      floor.version,
      zoneLocation.status,
      zoneLocation.code,
      location.status,
      location.code,
      position?.updatedAt ?? null,
    ]),
  };
  return { resolved, zone, target, building, floor };
}
/** Legacy QR aliases must never affect results outside the selected warehouse. */
export function locationQrRows(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  code: string,
) {
  const equality = [
    { field: "warehouseId", value: warehouseId },
    { field: "qrValue", value: code },
  ];
  return Promise.all([
    rows<Doc<"storageZones">>(
      ctx,
      "storageZones",
      "by_orgId_warehouseId_qrValue",
      equality,
    ),
    rows<Doc<"storagePositions">>(
      ctx,
      "storagePositions",
      "by_orgId_warehouseId_qrValue",
      equality,
    ),
  ]);
}

export async function resolveTarget(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  raw: string,
  qrOnly = false,
) {
  const code = raw.trim();
  if (!code || code.length > 500) return { error: "INVALID_IDENTITY" } as const;
  if (code.startsWith("ISAS:PALLET:"))
    return { error: "WRONG_ENTITY_TYPE" } as const;
  const [zonesByCode, positionsByCode, [zonesByQr, positionsByQr]] =
    await Promise.all([
      qrOnly
        ? []
        : rows<Doc<"storageZones">>(
            ctx,
            "storageZones",
            "by_orgId_warehouseId_code",
            [
              { field: "warehouseId", value: warehouseId },
              { field: "code", value: code.toUpperCase() },
            ],
          ),
      qrOnly
        ? []
        : rows<Doc<"storagePositions">>(
            ctx,
            "storagePositions",
            "by_orgId_warehouseId_code",
            [
              { field: "warehouseId", value: warehouseId },
              { field: "code", value: code.toUpperCase() },
            ],
          ),
      locationQrRows(ctx, warehouseId, code),
    ]);
  const zones = [
    ...new Map(
      [...zonesByCode, ...zonesByQr].map((row) => [row._id, row]),
    ).values(),
  ];
  const positions = [
    ...new Map(
      [...positionsByCode, ...positionsByQr].map((row) => [row._id, row]),
    ).values(),
  ];
  // Default position labels may deliberately alias their parent zone label.
  const distinctPositions = positions.filter(
    (position) =>
      !position.isDefault ||
      !zones.some(
        (zone) =>
          zone._id === position.zoneId &&
          zone.locationId === position.locationId,
      ),
  );
  if (zones.length + distinctPositions.length > 1)
    return { error: "AMBIGUOUS_IDENTITY" } as const;
  const position = distinctPositions[0];
  if (qrOnly && !zones.length && !position)
    return { error: "LOCATION_NOT_FOUND" } as const;
  const zone =
    zones[0] ??
    (position
      ? await ctx.tenantDb.get<Doc<"storageZones">>(
          "storageZones",
          position.zoneId,
        )
      : null);
  const context = zone
    ? await targetContext(
        ctx,
        warehouseId,
        zone,
        qrOnly &&
          position?.isDefault &&
          position.status !== "ACTIVE" &&
          position.locationId === zone.locationId
          ? undefined
          : position,
      )
    : null;
  return context ?? ({ error: "LOCATION_UNAVAILABLE" } as const);
}
