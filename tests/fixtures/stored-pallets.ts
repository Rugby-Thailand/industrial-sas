import * as workflow from "../../convex/finishedGoods/workflow";
import * as handling from "../../convex/stock/handling";
import type { Id } from "../../convex/_generated/dataModel";
import type { ConvexTenantWorld } from "./convex-tenant-world";
import { call, expectWritten } from "./domain-results";
import { dashboardRows } from "./dashboard-world";

const SIZE = { widthMm: 500, depthMm: 800, heightMm: 1000 };
const ZONE_CODE = "BLDG-A-F01-Z01";
/** One active place, and three pallets on it that take 10% of its floor each. */
export async function storePallets(world: ConvexTenantWorld) {
  const warehouseId = world.warehouses.alphaA;
  const { buildingId, zoneId, locationId } = await world.t.run(async (ctx) => {
    const { building, zone } = dashboardRows(ctx, world);
    const floor = await building("BLDG-A", { name: "Building A" });
    return zone(floor, ZONE_CODE, {
      label: "FG-1",
      xMm: 1000,
      yMm: 2000,
      mode: "SIMPLE",
      load: { ...SIZE, high: 1, columns: 3, rows: 1 },
    });
  });
  const productId = expectWritten(
    await call(world, workflow.saveProduct, {
      warehouseId,
      requestId: "product",
      sku: "SHIP",
      name: "Shipped boxes",
      unit: "pieces",
      storageFormat: "BOX",
      storageCondition: "Dry",
      draft: false,
    }),
  ) as Id<"finishedGoodsProducts">;
  const scope = { warehouseId, buildingId };
  expectWritten(
    await call(world, handling.addPallets, {
      ...scope,
      requestId: "add-pallets",
      productId,
      pieces: 3,
      piecesPerPallet: 1,
      size: SIZE,
    }),
  );
  const pallets = await world.t.run(async (ctx) =>
    (await ctx.db.query("finishedGoodsPallets").collect()).map(
      ({ _id }) => _id,
    ),
  );
  expectWritten(
    await call(world, handling.putAway, {
      ...scope,
      requestId: "put-away",
      locationId,
      palletIds: pallets,
      how: "PLACE",
    }),
  );
  return {
    world,
    warehouseId,
    buildingId,
    zoneId,
    locationId,
    productId,
    pallets,
  };
}
