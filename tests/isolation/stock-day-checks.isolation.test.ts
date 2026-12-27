/** The evening question and its answers belong to one business. */
import { describe, expect, it } from "vitest";

import * as dayChecks from "../../convex/stock/dayChecks";
import { call, createStockWorld, expectAllowed } from "../fixtures/stock-world";

const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
}).format(Date.now());

describe("day checks of another business", () => {
  /** A building and an answer of the other business, in its own warehouse. */
  async function otherWorld() {
    const world = await createStockWorld();
    const theirs = await world.t.run(async (ctx) => {
      const own = (await ctx.db.get(world.buildingId))!;
      const { _id, _creationTime, ...fields } = own;
      void _id;
      void _creationTime;
      const warehouse = (await ctx.db
        .query("warehouses")
        .filter((q) => q.eq(q.field("orgId"), world.orgB))
        .first())!;
      const buildingId = await ctx.db.insert("storageBuildings", {
        ...fields,
        orgId: world.orgB,
        warehouseId: warehouse._id,
      });
      const checkId = await ctx.db.insert("stockDayChecks", {
        orgId: world.orgB,
        warehouseId: warehouse._id,
        buildingId,
        day,
        answeredAt: Date.now(),
        answeredByUserId: world.userA,
        pallets: 7,
        historyIds: [],
        madeIds: [],
      });
      return { warehouseId: warehouse._id, buildingId, checkId };
    });
    return { world, theirs };
  }

  it("are not read through this business's warehouse", async () => {
    const { world, theirs } = await otherWorld();
    const { warehouseId } = world;
    const question = await call(world, dayChecks.question, {
      ...{ warehouseId, buildingId: theirs.buildingId, at: "x" },
    });
    expect(expectAllowed(question)).toBeNull();
    const rows = await call(world, dayChecks.rows, { warehouseId, at: "x" });
    expect(JSON.stringify(rows)).not.toContain(theirs.buildingId);
  });

  it("are not reached by their warehouse or their building", async () => {
    const { world, theirs } = await otherWorld();
    await expect(
      call(world, dayChecks.question, {
        warehouseId: theirs.warehouseId,
        buildingId: theirs.buildingId,
        at: "x",
      }),
    ).rejects.toThrow("WAREHOUSE_UNKNOWN");
    for (const [fn, more] of [
      [dayChecks.answer, { truckIds: [], palletIds: [] }],
      [dayChecks.reopen, {}],
    ] as const) {
      const outcome = await call(world, fn, {
        warehouseId: world.warehouseId,
        requestId: `their-${"truckIds" in more ? "answer" : "reopen"}`,
        buildingId: theirs.buildingId,
        day,
        ...more,
      });
      expect(expectAllowed(outcome)).toMatchObject({
        written: false,
        error: { code: "BUILDING_NOT_FOUND" },
      });
    }
    expect(await world.get(theirs.checkId)).toMatchObject({ pallets: 7 });
  });
});
