import { expect } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as scanning from "../../convex/finishedGoods/scanning";
import * as workflow from "../../convex/finishedGoods/workflow";
import type { ConvexTenantWorld } from "./convex-tenant-world";
import { call, expectAllowed, expectWritten } from "./domain-results";
import { dashboardRows } from "./dashboard-world";

const ZONE_CODE = "BLDG-A-F01-Z01";
/** One active zone, and three unmeasured pallets scanned into it. */
export async function storePallets(world: ConvexTenantWorld) {
  const warehouseId = world.warehouses.alphaA;
  const zoneId = await world.t.run(async (ctx) => {
    const { building, zone } = dashboardRows(ctx, world);
    const floor = await building("BLDG-A", { name: "Building A" });
    return (
      await zone(floor, ZONE_CODE, { label: "FG-1", xMm: 1000, yMm: 2000 })
    ).zoneId;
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
  );
  const created: { id: Id<"finishedGoodsPallets">; createdAt: number }[] = [];
  for (let n = 0; n < 3; n++) {
    const palletId = expectWritten(
      await call(world, workflow.createPallet, {
        warehouseId,
        requestId: `pallet-${n}`,
        productId,
      }),
    ) as Id<"finishedGoodsPallets">;
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    expect(pallet).toMatchObject({
      status: "AWAITING_MEASUREMENT",
      statusChangedAt: expect.any(Number),
    });
    expect(pallet?.storedAt).toBeUndefined();
    created.push({ id: palletId, createdAt: pallet!.statusChangedAt! });
  }
  const pallets = await world.t.run((ctx) =>
    Promise.all(created.map((p) => ctx.db.get(p.id))),
  );
  const location = expectAllowed(
    await call(world, scanning.resolveLocationCode, {
      warehouseId,
      code: ZONE_CODE,
    }),
  ).location as { zoneId: string; version: string };
  expectWritten(
    await call(world, scanning.confirmScanAssignment, {
      warehouseId,
      requestId: "scan-assignment",
      units: pallets.map((pallet) => ({
        unitId: pallet!._id,
        version: pallet!.updatedAt,
        fillPercent: 100,
      })),
      location: { ...location, code: ZONE_CODE, method: "SCAN" },
      sameSize: false,
      physicalConfirmed: true,
    }),
  );
  return {
    world,
    warehouseId,
    zoneId,
    productId,
    created,
    pallets: created.map((p) => p.id),
  };
}
