import { resolveExplicitCustomerLink } from "../customers/matching";
import { customerLinkArg } from "../customers/validators";
import {
  zoneOccupancyEntries,
  zoneOccupancyReady,
  type HeldPlacement,
} from "../lib/zoneOccupancy";
import { quantityToMinor } from "../model/finishedGoods/packing";
import { isGeometricPlacement } from "../model/finishedGoods/scanning";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { inventoryWriter } from "../lib/inventoryWriter";
import { diffFields } from "../lib/masterDataStore";
import { adjustCustomerProductCount } from "../customers/activitySummary";
import {
  canReadCustomers,
  projectProductCustomerFields,
} from "../customers/warehouseScope";
import { command, compact, created, failure, stamp } from "./commands";
import {
  customerPartArgs,
  customerPartPatch,
  productInUseRefusal,
} from "./productRules";
import { hasHeldPlacement, palletOf, productOf, rows } from "./records";
import { targetContext } from "./scanning";

const READ = "masterData.storageLayout.read";
const OPERATE = "finishedGoods.operations.manage";
const warehouseArgs = { warehouseId: v.id("warehouses") };
const productFields = {
  sku: v.string(),
  name: v.string(),
  unit: v.string(),
  storageFormat: v.optional(
    v.union(v.literal("PALLET"), v.literal("BOX"), v.literal("OTHER")),
  ),
  defaultQuantity: v.optional(v.number()),
  storageCondition: v.string(),
  notes: v.optional(v.string()),
  customerReference: v.optional(v.string()),
  ...customerPartArgs,
  productReference: v.optional(v.string()),
};

export const saveProduct = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...warehouseArgs,
    ...productFields,
    customerLink: v.optional(customerLinkArg),
    requestId: v.string(),
    productId: v.optional(v.id("finishedGoodsProducts")),
    expectedUpdatedAt: v.optional(v.number()),
    draft: v.boolean(),
  },
  returns: v.any(),
  permissionCode: OPERATE,
  target: { table: "finishedGoodsProducts" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) =>
    command(
      ctx,
      args,
      "finishedGoods.product.save",
      "finishedGoodsProducts",
      async () => {
        const before = args.productId
          ? await productOf(ctx, {
              warehouseId: args.warehouseId,
              productId: args.productId,
            })
          : null;
        if (args.productId && !before) return failure("NOT_FOUND");
        if (before && args.expectedUpdatedAt !== before.updatedAt)
          return failure("VERSION_CONFLICT");
        const sku = args.sku.trim().toUpperCase();
        const name = args.name.trim(),
          unit = args.unit.trim(),
          storageCondition = args.storageCondition.trim();
        for (const [field, value, max] of [
          ["sku", sku, 80],
          ["name", name, 200],
          ["unit", unit, 40],
          ["storageCondition", storageCondition, 100],
          ["notes", args.notes ?? "", 2000],
          ["customerReference", args.customerReference ?? "", 200],
          ["productReference", args.productReference ?? "", 200],
        ] as const) {
          if (
            value.length > max ||
            (!args.draft &&
              ["sku", "name", "unit", "storageCondition"].includes(field) &&
              !value)
          )
            return failure("FIELD_INVALID", field);
        }
        if (sku && !/^[\p{L}\p{N}_.\-/]+$/u.test(sku))
          return failure("FIELD_INVALID", "sku");
        const defaultQuantity = args.defaultQuantity ?? before?.defaultQuantity;
        if (
          defaultQuantity !== undefined &&
          quantityToMinor(defaultQuantity, unit) === null
        )
          return failure("FIELD_INVALID", "defaultQuantity");
        if (sku) {
          const duplicate = await ctx.tenantDb
            .byIndex<Doc<"finishedGoodsProducts">>(
              "finishedGoodsProducts",
              "by_orgId_warehouseId_sku",
              [
                { field: "warehouseId", value: args.warehouseId },
                { field: "sku", value: sku },
              ],
            )
            .first();
          if (duplicate && duplicate._id !== before?._id)
            return failure("DUPLICATE_KEY", "sku");
        }
        if (before?.status === "ACTIVE" && args.draft)
          return failure("PRODUCT_ALREADY_ACTIVE");
        const inUse =
          before &&
          (await productInUseRefusal(ctx, before, {
            unit,
            storageFormat: args.storageFormat,
            storageCondition,
          }));
        if (inUse) return inUse;
        // Explicit customer link only: `customerReference` may be a part
        // number and is never auto-linked. Omitted or KEEP preserves existing
        // links on unrelated edits. Both SET and CLEAR require customer read.
        const link = await resolveExplicitCustomerLink(
          ctx,
          args.customerLink,
          before,
        );
        if (!link.ok) return failure(link.code, "customerId");
        const { customerId, customerLinkSource } = link;
        const part = await customerPartPatch(ctx, args, before, customerId);
        if ("written" in part) return part;
        const fields = {
          sku,
          name,
          unit,
          storageFormat:
            args.storageFormat ?? before?.storageFormat ?? "PALLET",
          defaultQuantity,
          storageCondition,
          notes: args.notes?.trim(),
          customerReference: args.customerReference?.trim(),
          customerId,
          customerLinkSource,
          ...part,
          productReference: args.productReference?.trim(),
          status: args.draft ? "DRAFT" : "ACTIVE",
          ...stamp(ctx),
          ...(before
            ? { updatedAt: Math.max(Date.now(), before.updatedAt + 1) }
            : {}),
        };
        if (before) {
          const linkChanges = diffFields(before, {
            customerId,
            customerLinkSource,
            ...part,
          });
          await ctx.tenantDb.patch("finishedGoodsProducts", before._id, fields);
          if (before.customerId !== customerId) {
            if (before.customerId) {
              await adjustCustomerProductCount(
                ctx.tenantDb,
                args.warehouseId,
                before.customerId,
                -1,
              );
            }
            if (customerId) {
              await adjustCustomerProductCount(
                ctx.tenantDb,
                args.warehouseId,
                customerId,
                1,
              );
            }
          }
          return {
            documentId: before._id,
            ...(linkChanges.length > 0 ? { changes: linkChanges } : {}),
          };
        }
        const documentId = await ctx.tenantDb.insert("finishedGoodsProducts", {
          ...compact(fields),
          warehouseId: args.warehouseId,
          ...created(ctx),
        });
        if (customerId) {
          await adjustCustomerProductCount(
            ctx.tenantDb,
            args.warehouseId,
            customerId,
            1,
          );
        }
        const createChanges = diffFields(
          {},
          { customerId, customerLinkSource, ...part },
        );
        return {
          documentId,
          ...(createChanges.length > 0 ? { changes: createChanges } : {}),
        };
      },
    ),
});
async function currentPlacement(
  ctx: TenantFunctionContext,
  pallet: Doc<"finishedGoodsPallets">,
) {
  if (!pallet.placementId) return null;
  const row = await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
    "finishedGoodsPlacements",
    pallet.placementId,
  );
  return row?.palletId === pallet._id &&
    row.warehouseId === pallet.warehouseId &&
    row.status !== "RELEASED"
    ? row
    : null;
}
/** Reserved, then stored, each in the order they came. */
async function heldInZone(
  ctx: TenantFunctionContext,
  zone: Doc<"storageZones">,
): Promise<readonly HeldPlacement[]> {
  const derived = (await zoneOccupancyReady(ctx.tenantDb, zone.warehouseId))
    ? await zoneOccupancyEntries(ctx.tenantDb, zone._id)
    : null;
  if (derived) return derived.placements;
  const held = await Promise.all(
    (["RESERVED", "STORED"] as const).map((status) =>
      rows<Doc<"finishedGoodsPlacements">>(
        ctx,
        "finishedGoodsPlacements",
        "by_orgId_zoneId_status",
        [
          { field: "zoneId", value: zone._id },
          { field: "status", value: status },
        ],
      ),
    ),
  );
  return held.flat();
}
/** What carries the pallet above the floor: a spot of a rack, or a pallet. */
async function supportCodeOf(
  ctx: TenantFunctionContext,
  placement: Doc<"finishedGoodsPlacements">,
) {
  const { warehouseId, zoneId, supportPositionId, supportPalletId } = placement;
  if (supportPositionId) {
    const position = await ctx.tenantDb.get<Doc<"storagePositions">>(
      "storagePositions",
      supportPositionId,
    );
    return position?.zoneId === zoneId && position.status === "ACTIVE"
      ? position.code
      : undefined;
  }
  const below =
    supportPalletId &&
    (await palletOf(ctx, { warehouseId, palletId: supportPalletId }));
  return below ? below.code : undefined;
}
/** The area a measured pallet stands in, with what else stands there. */
async function destinationOf(
  ctx: TenantFunctionContext,
  placement: Doc<"finishedGoodsPlacements">,
) {
  const zone = await ctx.tenantDb.get<Doc<"storageZones">>(
    "storageZones",
    placement.zoneId,
  );
  const target =
    zone && (await targetContext(ctx, placement.warehouseId, zone));
  if (!target) return null;
  const [held, supportCode] = await Promise.all([
    heldInZone(ctx, target.zone),
    supportCodeOf(ctx, placement),
  ]);
  return {
    buildingCode: target.building.code,
    floorNumber: target.floor.floorNumber,
    locationName: target.zone.label,
    ...(supportCode === undefined ? {} : { supportCode }),
    zone: {
      widthMm: target.zone.widthMm,
      depthMm: target.zone.depthMm,
      maxStackHeightMm: target.zone.maxStackHeightMm,
      baseElevationMm: target.zone.baseElevationMm ?? 0,
    },
    occupied: held
      .filter(isGeometricPlacement)
      .filter((other) => other.palletId !== placement.palletId)
      .map((other) => ({
        placementId: other._id,
        positionCode: other.positionCode,
        xMm: other.xMm,
        yMm: other.yMm,
        zMm: other.zMm,
        widthMm: other.widthMm,
        depthMm: other.depthMm,
        heightMm: other.heightMm,
        status: other.status as "RESERVED" | "STORED",
      })),
  };
}
/**
 * Where one unit of a batch stands, for the picture beside the batch. The
 * storage map reads its pallets through `convex/stock`.
 */
export const getPallet = queryWithOrg({
  args: {
    ...warehouseArgs,
    palletId: v.id("finishedGoodsPallets"),
    /** Not used. A tab opened before the pallet pages went still sends it. */
    includeMoveHistory: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const pallet = await palletOf(ctx, args);
    if (!pallet) return null;
    const [placement, carriesPallet] = await Promise.all([
      currentPlacement(ctx, pallet),
      hasHeldPlacement(ctx, { field: "supportPalletId", value: pallet._id }),
    ]);
    return {
      placement,
      destination:
        placement && isGeometricPlacement(placement)
          ? await destinationOf(ctx, placement)
          : null,
      carriesPallet,
    };
  },
});
export const getProduct = queryWithOrg({
  args: { ...warehouseArgs, productId: v.id("finishedGoodsProducts") },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsProducts" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const product = await productOf(ctx, args);
    if (!product) return null;
    return projectProductCustomerFields(product, await canReadCustomers(ctx));
  },
});
