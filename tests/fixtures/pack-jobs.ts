import type { Doc, Id } from "../../convex/_generated/dataModel";
import { numberKey } from "../../convex/model/stock/packJobs";
import type { ConvexTenantWorld } from "./convex-tenant-world";
import { dashboardRows } from "./dashboard-world";

type Fields = Partial<
  Omit<Doc<"stockPackJobs">, "_id" | "_creationTime" | "deliveryOn">
> & {
  /** Undefined: it has no day yet. Left out: some day. */
  readonly deliveryOn?: string | undefined;
};

/** An open job on pallets with nothing packed, with its customer and product. */
export function insertPackJob(
  world: ConvexTenantWorld,
  number: string,
  fields: Fields = {},
): Promise<Id<"stockPackJobs">> {
  const orgId = world.orgA;
  const warehouseId = world.warehouses.alphaA;
  const stamps = {
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  return world.t.run(async (ctx) => {
    const customerId =
      fields.customerId ??
      (await dashboardRows(ctx, world).customer(`C-${number}`, "Siam Print"));
    const productId =
      fields.productId ??
      (await ctx.db.insert("finishedGoodsProducts", {
        orgId,
        warehouseId,
        sku: `SKU-${number}`,
        name: "Print box",
        unit: "pcs",
        storageFormat: "PALLET",
        defaultQuantity: 1000,
        storageCondition: "ANY",
        status: "ACTIVE",
        ...stamps,
      }));
    return ctx.db.insert("stockPackJobs", {
      orgId,
      warehouseId,
      number,
      numberKey: numberKey(number),
      ordered: 2310,
      perPallet: 1000,
      deliveryOn: "2026-12-28",
      source: "MANUAL",
      status: "OPEN",
      lastNo: 0,
      here: 0,
      left: 0,
      palletsHere: 0,
      palletsLeft: 0,
      ...stamps,
      ...(fields as Partial<Doc<"stockPackJobs">>),
      customerId,
      productId,
    });
  });
}

/** So large is a pallet of the product, so a packed one can be stored. */
export const usualPallet = (
  world: ConvexTenantWorld,
  productId: Id<"finishedGoodsProducts">,
  more: Partial<Doc<"stockProducts">> = {},
) =>
  world.t.run((ctx) =>
    ctx.db.insert("stockProducts", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      productId,
      palletWidthMm: 1_100,
      palletDepthMm: 1_000,
      palletHeightMm: 1_000,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
      ...more,
    }),
  );
