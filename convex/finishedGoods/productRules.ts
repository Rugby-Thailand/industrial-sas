/** What saving a product checks beside its own fields: stock and part numbers. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { validateCustomerPart } from "../model/customers/partNumbers";
import { failure } from "./commands";

type Product = Doc<"finishedGoodsProducts">;

/** A change that packed or stored goods already depend on. */
export async function productInUseRefusal(
  ctx: TenantFunctionContext,
  before: Product,
  next: {
    readonly unit: string;
    readonly storageFormat?: Product["storageFormat"] | undefined;
    readonly storageCondition: string;
  },
) {
  const unitChanged =
    before.unit.trim().toUpperCase() !== next.unit.toUpperCase();
  if (
    unitChanged ||
    (next.storageFormat !== undefined &&
      before.storageFormat !== next.storageFormat)
  ) {
    const existingPallet = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsPallets">>(
        "finishedGoodsPallets",
        "by_orgId_productId_status",
        [{ field: "productId", value: before._id }],
      )
      .first();
    if (existingPallet)
      return failure(
        "PRODUCT_PACKING_IN_USE",
        unitChanged ? "unit" : "storageFormat",
      );
  }
  // Product requirements are as physical as the destination's conditions:
  // changing either side must not invalidate an existing hold or stock.
  const condition = (value: string) =>
    value.trim().toUpperCase() === "ANY" ? "" : value.trim().toUpperCase();
  if (condition(before.storageCondition) === condition(next.storageCondition))
    return null;
  // Both exact index ranges participate in Convex OCC: a concurrent
  // reservation or storage transition conflicts with this requirement edit.
  const occupied = await Promise.all(
    (["RESERVED", "STORED"] as const).map((status) =>
      ctx.tenantDb
        .byIndex<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          "by_orgId_productId_status",
          [
            { field: "productId", value: before._id },
            { field: "status", value: status },
          ],
        )
        .first(),
    ),
  );
  return occupied.some(Boolean)
    ? failure("LOCATION_OCCUPIED", "storageCondition")
    : null;
}

/** Omitted keeps the saved value; empty text or null clears it. */
export const customerPartArgs = {
  customerPartNo: v.optional(v.string()),
  customerPartName: v.optional(v.string()),
  standardPackQty: v.optional(v.union(v.number(), v.null())),
};

/**
 * The customer's number, name and pack size to store. They belong to the
 * linked customer, so they are cleared when the link goes to someone else.
 */
export async function customerPartPatch(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly customerPartNo?: string | undefined;
    readonly customerPartName?: string | undefined;
    readonly standardPackQty?: number | null | undefined;
  },
  before: Product | null,
  customerId: Id<"customers"> | undefined,
) {
  const kept = before?.customerId === customerId ? before : null;
  const part = validateCustomerPart({
    customerPartNo: args.customerPartNo ?? kept?.customerPartNo,
    customerPartName: args.customerPartName ?? kept?.customerPartName,
    standardPackQty:
      args.standardPackQty === undefined
        ? kept?.standardPackQty
        : args.standardPackQty,
  });
  if (!part.ok) return failure(part.error.code, part.error.field);
  const { value } = part;
  if (!customerId)
    return Object.values(value).some((field) => field !== undefined)
      ? failure("CUSTOMER_REQUIRED", "customerPartNo")
      : value;
  if (value.customerPartKey) {
    const sameNumber = await ctx.tenantDb
      .byIndex<Product>(
        "finishedGoodsProducts",
        "by_orgId_warehouseId_customerId_customerPartKey",
        [
          { field: "warehouseId", value: args.warehouseId },
          { field: "customerId", value: customerId },
          { field: "customerPartKey", value: value.customerPartKey },
        ],
      )
      .first();
    if (sameNumber && sameNumber._id !== before?._id)
      return failure("DUPLICATE_PART_NO", "customerPartNo");
  }
  return value;
}
