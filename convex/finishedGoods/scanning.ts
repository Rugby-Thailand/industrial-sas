import { CODE } from "../model/authorization/featureRegistry";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { inventoryWriter } from "../lib/inventoryWriter";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { arrivingRefusal, leavingRefusal } from "../lib/stockGuards";
import {
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { command, created, failure, stamp } from "./commands";
import {
  firstActiveMove,
  hasHeldPlacement,
  isHere,
  palletOf,
  productOf,
  rows,
} from "./records";
import {
  isGeometricPlacement,
  scanGroupError,
  type ScanFailure,
  type ScanLocation,
  type ScanUnit,
} from "../model/finishedGoods/scanning";

const READ = "masterData.storageLayout.read";
const OPERATE = CODE.finishedGoodsOperations.update;
const SCAN_VALIDATION_BATCH_SIZE = 8;
const codeArgs = { warehouseId: v.id("warehouses"), code: v.string() };
const fail = (code: string): ScanFailure => ({ ok: false, error: { code } });

async function eligible(
  ctx: TenantFunctionContext,
  pallet: Doc<"finishedGoodsPallets">,
): Promise<boolean> {
  if (
    !isHere(pallet) ||
    !["AWAITING_MEASUREMENT", "AWAITING_PLACEMENT"].includes(pallet.status)
  )
    return false;
  const [placement, child, move] = await Promise.all([
    hasHeldPlacement(ctx, { field: "palletId", value: pallet._id }),
    hasHeldPlacement(ctx, { field: "supportPalletId", value: pallet._id }),
    firstActiveMove(ctx, pallet._id),
  ]);
  return !placement && !child && !move;
}

export const resolvePackageCode = queryWithOrg({
  args: codeArgs,
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (args) => args.warehouseId,
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: true; unit: ScanUnit } | ScanFailure> => {
    const code = args.code.trim();
    if (!code || code.length > 500) return fail("INVALID_IDENTITY");
    let pallet: Doc<"finishedGoodsPallets"> | null = null;
    if (code.startsWith("ISAS:PALLET:1:")) {
      const id = code.slice("ISAS:PALLET:1:".length);
      // TenantDb normalizes ids and never exposes another tenant's documents.
      pallet = await palletOf(ctx, {
        warehouseId: args.warehouseId,
        palletId: id,
      });
    } else if (code.startsWith("ISAS:")) return fail("WRONG_ENTITY_TYPE");
    else {
      const matches = await rows<Doc<"finishedGoodsPallets">>(
        ctx,
        "finishedGoodsPallets",
        "by_orgId_warehouseId_code",
        [
          { field: "warehouseId", value: args.warehouseId },
          { field: "code", value: code.toUpperCase() },
        ],
      );
      if (matches.length > 1) return fail("AMBIGUOUS_IDENTITY");
      pallet = matches[0] ?? null;
    }
    if (!pallet) {
      const target = await resolveTarget(ctx, args.warehouseId, code);
      return fail("error" in target ? "NOT_FOUND" : "WRONG_ENTITY_TYPE");
    }
    if (!(await eligible(ctx, pallet))) return fail("UNIT_UNAVAILABLE");
    const product = await productOf(ctx, {
      warehouseId: args.warehouseId,
      productId: pallet.productId,
    });
    if (!product || product.status !== "ACTIVE")
      return fail("UNIT_UNAVAILABLE");
    return {
      ok: true,
      unit: {
        id: pallet._id,
        code: pallet.code,
        storageFormat:
          pallet.storageFormat ?? product.storageFormat ?? "PALLET",
        productId: product._id,
        ...(pallet.preparationBatchId
          ? { batchId: pallet.preparationBatchId }
          : {}),
        productName: product.name,
        status: pallet.status,
        version: pallet.updatedAt,
        ...(pallet.sameSize === undefined ? {} : { sameSize: pallet.sameSize }),
        ...(pallet.fillPercent === undefined
          ? {}
          : { fillPercent: pallet.fillPercent }),
      },
    };
  },
});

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
export const resolveLocationCode = queryWithOrg({
  args: codeArgs,
  returns: v.any(),
  permissionCode: READ,
  target: { table: "storageZones" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const result = await resolveTarget(ctx, args.warehouseId, args.code);
    return "error" in result
      ? fail(result.error)
      : { ok: true as const, location: result.resolved };
  },
});
export const confirmScanAssignment = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    units: v.array(
      v.object({
        unitId: v.id("finishedGoodsPallets"),
        version: v.number(),
        fillPercent: v.number(),
      }),
    ),
    location: v.object({
      zoneId: v.id("storageZones"),
      supportPositionId: v.optional(v.id("storagePositions")),
      version: v.string(),
      code: v.string(),
      method: v.union(v.literal("SCAN"), v.literal("MANUAL")),
    }),
    sameSize: v.boolean(),
    physicalConfirmed: v.boolean(),
  },
  returns: v.any(),
  permissionCode: OPERATE,
  target: { table: "finishedGoodsScanAssignments" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(
      ctx,
      args,
      "finishedGoods.scan.assign",
      "finishedGoodsScanAssignments",
      async () => {
        if (!args.physicalConfirmed)
          return failure("PHYSICAL_CONFIRMATION_REQUIRED");
        const error = scanGroupError(args.units);
        if (error) return failure(error);
        const target = await resolveTarget(
          ctx,
          args.warehouseId,
          args.location.code,
        );
        if ("error" in target) return failure(target.error);
        if (
          target.resolved.zoneId !== args.location.zoneId ||
          target.resolved.supportPositionId !==
            args.location.supportPositionId ||
          target.resolved.version !== args.location.version
        )
          return failure("LOCATION_CHANGED");
        const refusal = await arrivingRefusal(ctx, target.resolved);
        if (refusal) return failure(refusal);
        // Unknown occupancy would invalidate an existing measured reservation or
        // move target. Reading this range also conflicts with concurrent holds.
        const reserved = await rows<Doc<"finishedGoodsPlacements">>(
          ctx,
          "finishedGoodsPlacements",
          "by_orgId_zoneId_status",
          [
            { field: "zoneId", value: target.resolved.zoneId },
            { field: "status", value: "RESERVED" },
          ],
        );
        if (reserved.some(isGeometricPlacement))
          return failure("LOCATION_HAS_ACTIVE_RESERVATIONS");
        const pallets: Doc<"finishedGoodsPallets">[] = [];
        const products = new Map<
          Id<"finishedGoodsProducts">,
          ReturnType<typeof productOf>
        >();
        const validate = async (unit: (typeof args.units)[number]) => {
          const pallet = await palletOf(ctx, {
            warehouseId: args.warehouseId,
            palletId: unit.unitId,
          });
          if (!pallet || !(await eligible(ctx, pallet)))
            return failure("UNIT_UNAVAILABLE");
          if (pallet.updatedAt !== unit.version) return failure("UNIT_CHANGED");
          let productRead = products.get(pallet.productId);
          if (!productRead) {
            productRead = productOf(ctx, {
              warehouseId: args.warehouseId,
              productId: pallet.productId,
            });
            products.set(pallet.productId, productRead);
          }
          const product = await productRead;
          if (!product || product.status !== "ACTIVE")
            return failure("UNIT_UNAVAILABLE");
          const condition = product.storageCondition.trim().toUpperCase();
          if (
            condition &&
            condition !== "ANY" &&
            target.zone.storageCondition?.trim() &&
            target.zone.storageCondition.trim().toUpperCase() !== "ANY" &&
            condition !== target.zone.storageCondition.trim().toUpperCase()
          )
            return failure("STORAGE_CONDITION_MISMATCH");
          return { pallet };
        };
        for (
          let offset = 0;
          offset < args.units.length;
          offset += SCAN_VALIDATION_BATCH_SIZE
        ) {
          // A later read can reject before an earlier unit returns a refusal.
          // Inspect settled results in scan order before starting another batch.
          const batch = await Promise.allSettled(
            args.units
              .slice(offset, offset + SCAN_VALIDATION_BATCH_SIZE)
              .map(validate),
          );
          for (const result of batch) {
            if (result.status === "rejected") throw result.reason;
            if (!("pallet" in result.value)) return result.value;
            pallets.push(result.value.pallet);
          }
        }
        // All validation has finished. No returned refusal is allowed after the first write.
        const identity = target.resolved;
        const assignmentId = await ctx.tenantDb.insert(
          "finishedGoodsScanAssignments",
          {
            warehouseId: args.warehouseId,
            requestId: args.requestId,
            orderedUnitIds: pallets.map((p) => p._id),
            placementIds: [],
            sameSize: args.sameSize,
            fillPercents: args.units.map((u) => u.fillPercent),
            zoneId: identity.zoneId,
            locationId: identity.locationId,
            buildingId: identity.buildingId,
            floorId: identity.floorId,
            ...(identity.supportPositionId
              ? { supportPositionId: identity.supportPositionId }
              : {}),
            locationCode: identity.code,
            locationName: identity.name,
            locationVersion: identity.version,
            verificationMethod: args.location.method,
            verifiedCode: args.location.code.trim(),
            createdAt: Date.now(),
            createdByUserId: ctx.tenant.actor._id,
          },
        );
        const placementIds: string[] = [];
        for (const [index, pallet] of pallets.entries()) {
          const placementId = await ctx.tenantDb.insert(
            "finishedGoodsPlacements",
            {
              mode: "LOCATION_ONLY",
              assignmentId,
              sequence: index + 1,
              warehouseId: args.warehouseId,
              palletId: pallet._id,
              zoneId: identity.zoneId,
              locationId: identity.locationId,
              buildingId: identity.buildingId,
              floorId: identity.floorId,
              ...(identity.supportPositionId
                ? { supportPositionId: identity.supportPositionId }
                : {}),
              positionCode: identity.code,
              qrValue: target.target.qrValue,
              status: "STORED",
              verifiedAt: Date.now(),
              verifiedByUserId: ctx.tenant.actor._id,
              verificationMethod: args.location.method,
              ...created(ctx),
            },
          );
          placementIds.push(placementId);
          await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
            placementId,
            waitingBuildingId: undefined,
            ...palletStatusPatch("STORED", Date.now(), pallet),
            sameSize: args.sameSize,
            fillPercent: args.units[index]!.fillPercent,
            ...stamp(ctx),
          });
        }
        await ctx.tenantDb.patch("finishedGoodsScanAssignments", assignmentId, {
          placementIds,
        });
        return { documentId: assignmentId };
      },
    ),
});
const RELEASE = "masterData.storageLayout.activate";
const canReleaseLocationOnly = async (ctx: TenantFunctionContext) =>
  (await grantedPermissionsAmong(ctx, [OPERATE, RELEASE])).length === 2;

export const releaseLocationOnly = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    palletId: v.id("finishedGoodsPallets"),
    expectedPlacementId: v.id("finishedGoodsPlacements"),
    expectedUpdatedAt: v.number(),
    reason: v.string(),
    physicalConfirmed: v.boolean(),
  },
  returns: v.any(),
  permissionCode: RELEASE,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    if (!(await canReleaseLocationOnly(ctx)))
      return failure("PERMISSION_DENIED");
    return command(
      ctx,
      args,
      "finishedGoods.scan.release",
      "finishedGoodsPallets",
      async () => {
        const reason = args.reason.trim();
        if (!reason || reason.length > 500) return failure("REASON_REQUIRED");
        if (!args.physicalConfirmed)
          return failure("PHYSICAL_CONFIRMATION_REQUIRED");
        const pallet = await palletOf(ctx, args);
        if (!pallet) return failure("NOT_FOUND");
        if (
          pallet.status !== "STORED" ||
          pallet.updatedAt !== args.expectedUpdatedAt ||
          pallet.placementId !== args.expectedPlacementId
        )
          return failure("RESERVATION_CHANGED");
        const placement = await ctx.tenantDb.get<
          Doc<"finishedGoodsPlacements">
        >("finishedGoodsPlacements", args.expectedPlacementId);
        if (
          !placement ||
          placement.mode !== "LOCATION_ONLY" ||
          placement.status !== "STORED" ||
          placement.palletId !== pallet._id ||
          placement.warehouseId !== args.warehouseId
        )
          return failure("RESERVATION_CHANGED");
        if (
          (await firstActiveMove(ctx, pallet._id)) ||
          (await hasHeldPlacement(ctx, {
            field: "supportPalletId",
            value: pallet._id,
          }))
        )
          return failure("UNIT_UNAVAILABLE");
        const refusal = await leavingRefusal(ctx, placement);
        if (refusal) return failure(refusal);
        const status = unplacedStatus(pallet);
        await ctx.tenantDb.patch("finishedGoodsPlacements", placement._id, {
          status: "RELEASED",
          ...stamp(ctx),
        });
        await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
          placementId: undefined,
          waitingBuildingId: placement.buildingId,
          ...palletStatusPatch(status, Date.now(), pallet),
          ...stamp(ctx),
        });
        return {
          documentId: pallet._id,
          changes: [
            { field: "placementId", from: placement._id },
            { field: "assignmentId", from: placement.assignmentId },
            { field: "locationId", from: placement.locationId },
            { field: "status", from: "STORED", to: status },
            { field: "physicalConfirmed", to: "true" },
            { field: "reason", to: reason },
          ],
        };
      },
    );
  },
});

export const getScanAssignment = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    assignmentId: v.id("finishedGoodsScanAssignments"),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsScanAssignments" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const receipt = await ctx.tenantDb.get<Doc<"finishedGoodsScanAssignments">>(
      "finishedGoodsScanAssignments",
      args.assignmentId,
    );
    if (!receipt || receipt.warehouseId !== args.warehouseId) return null;
    const orderedUnits = await Promise.all(
      receipt.orderedUnitIds.map(async (unitId, index) => {
        const pallet = await ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          unitId,
        );
        const placement = await ctx.tenantDb.get<
          Doc<"finishedGoodsPlacements">
        >("finishedGoodsPlacements", receipt.placementIds[index]!);
        if (
          !pallet ||
          !placement ||
          placement.mode !== "LOCATION_ONLY" ||
          placement.assignmentId !== receipt._id ||
          placement.sequence !== index + 1 ||
          placement.palletId !== unitId
        )
          throw new Error("Scan assignment integrity failure");
        const product = await productOf(ctx, {
          warehouseId: args.warehouseId,
          productId: pallet.productId,
        });
        return {
          unitId,
          code: pallet.code,
          productName: product?.name ?? "",
          fillPercent: receipt.fillPercents[index],
          sequence: index + 1,
        };
      }),
    );
    return {
      ...receipt,
      canReleaseLocationOnly: await canReleaseLocationOnly(ctx),
      orderedUnits,
      location: {
        zoneId: receipt.zoneId,
        locationId: receipt.locationId,
        buildingId: receipt.buildingId,
        floorId: receipt.floorId,
        ...(receipt.supportPositionId
          ? { supportPositionId: receipt.supportPositionId }
          : {}),
        code: receipt.locationCode,
        name: receipt.locationName,
        version: receipt.locationVersion,
      },
    };
  },
});
