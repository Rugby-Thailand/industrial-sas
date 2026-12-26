/** Goes away together with `convex/onboarding/deleteWarehouse.ts`. */
import { expect, it } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { TableNames } from "../../convex/_generated/dataModel";
import { createConvexTenantWorld } from "../fixtures/convex-tenant-world";
import { dashboardRows, jobScan } from "../fixtures/dashboard-world";

const { run } = internal.onboarding.deleteWarehouse;

async function twoWarehouses() {
  const world = await createConvexTenantWorld(
    {
      "../convex/onboarding/deleteWarehouse.ts": () =>
        import("../../convex/onboarding/deleteWarehouse"),
    },
    { transactionLimits: true },
  );
  const { alphaA, bravoA } = world.warehouses;
  await world.t.run(async (ctx) => {
    // The same rows in both: a building, places and more tickets than a step.
    for (const warehouseId of [alphaA, bravoA]) {
      const own = {
        ...world,
        warehouses: { ...world.warehouses, alphaA: warehouseId },
      };
      const { building, zone } = dashboardRows(ctx, own);
      const floor = await building("B");
      for (let n = 1; n <= 3; n++) await zone(floor, `P-${n}`);
      for (let n = 1; n <= 250; n++)
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          ...jobScan(own, `FO${n}`, n),
        });
      // A table without an index on the warehouse.
      await ctx.db.insert("storageFloorReservedBlocks", {
        orgId: world.orgA,
        warehouseId,
        ...floor,
        label: "Stairs",
        xMm: 0,
        yMm: 0,
        widthMm: 1,
        depthMm: 1,
        createdAt: 1,
        updatedAt: 1,
      });
    }
  });
  const { code } = (await world.t.run((ctx) => ctx.db.get(bravoA)))!;
  const rows = (table: TableNames) =>
    world.t.run((ctx) => ctx.db.query(table).collect());
  return { world, args: { warehouseId: bravoA, code }, rows, alphaA };
}

it("deletes one warehouse and leaves the other as it was", async () => {
  const { world, args, rows, alphaA } = await twoWarehouses();
  const tables = [
    "storageBuildings",
    "storageZones",
    "locations",
    "finishedGoodsJobScans",
    "storageFloorReservedBlocks",
  ] as const;
  const mine = async () =>
    Promise.all(
      tables.map(async (table) =>
        (await rows(table)).filter(
          (row) => "warehouseId" in row && row.warehouseId === alphaA,
        ),
      ),
    );
  const before = await mine();
  const found = await world.t.action(run, args);
  expect(found).toMatchObject({
    storageBuildings: 1,
    storageZones: 3,
    finishedGoodsJobScans: 250,
    storageFloorReservedBlocks: 1,
  });
  // Without `confirm` it only counts.
  expect(await rows("finishedGoodsJobScans")).toHaveLength(500);

  expect(await world.t.action(run, { ...args, confirm: true })).toEqual(found);
  expect(await mine()).toEqual(before);
  for (const table of tables)
    expect(JSON.stringify(await rows(table))).not.toContain(args.warehouseId);
  expect(await world.t.run((ctx) => ctx.db.get(args.warehouseId))).toBeNull();
}, 60_000);

it("refuses another code and the last warehouse in use", async () => {
  const { world, args } = await twoWarehouses();
  await expect(
    world.t.action(run, { ...args, code: "OTHER", confirm: true }),
  ).rejects.toThrow("This is not OTHER");
  await world.t.run(async (ctx) => {
    for (const { _id } of await ctx.db.query("warehouses").collect())
      if (_id !== args.warehouseId)
        await ctx.db.patch(_id, { status: "INACTIVE" });
  });
  await expect(world.t.action(run, { ...args, confirm: true })).rejects.toThrow(
    "no other warehouse in use",
  );
});

it("deletes nothing when more than stock belongs to the warehouse", async () => {
  const { world, args, rows } = await twoWarehouses();
  await world.t.run((ctx) =>
    ctx.db.insert("jobTicketAssets", {
      orgId: world.orgA,
      warehouseId: args.warehouseId,
      createdByUserId: world.userA,
      r2Key: "photo",
      mimeType: "image/jpeg",
      size: 1,
      state: "PENDING",
      expiresAt: 1,
    }),
  );
  await expect(world.t.action(run, { ...args, confirm: true })).rejects.toThrow(
    "jobTicketAssets has rows of this warehouse",
  );
  expect(await rows("finishedGoodsJobScans")).toHaveLength(500);
  const { status } = (await world.t.run((ctx) =>
    ctx.db.get(args.warehouseId),
  ))!;
  expect(status).toBe("ACTIVE");
});
