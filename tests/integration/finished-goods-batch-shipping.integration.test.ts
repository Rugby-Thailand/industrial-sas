/** What the packing screens may still do with a batch once the map sent units of it away. */
import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as batchManagement from "../../convex/finishedGoods/batchManagement";
import * as batches from "../../convex/finishedGoods/batches";
import * as handling from "../../convex/stock/handling";
import {
  call,
  expectAllowed,
  expectRefused,
  expectWritten,
} from "../fixtures/domain-results";
import { createStockWorld } from "../fixtures/stock-world";

/** A created batch of two measured 50-piece units, before any storage. */
async function batchWorld() {
  const world = await createStockWorld();
  const { warehouseId } = world;
  const productId = world.products.film;
  const row = {
    quantity: 50,
    lengthMm: 1200,
    widthMm: 1000,
    heightMm: 1400,
    dimensionsChecked: true,
  };
  const commit = {
    warehouseId,
    productId,
    requestId: "batch-1",
    totalQuantity: 100,
    storageFormat: "PALLET",
    packages: [row, row],
  };
  const batchId = expectAllowed(await call(world, batches.commitBatch, commit))[
    "batchId"
  ] as Id<"finishedGoodsBatches">;
  const live = () =>
    world.t.run(async (ctx) =>
      (await ctx.db.query("finishedGoodsPallets").collect()).filter(
        (pallet) => pallet.retiredAt === undefined,
      ),
    );
  const ship = async (palletId: Id<"finishedGoodsPallets">) =>
    expectWritten(
      await call(world, handling.takeOut, {
        warehouseId,
        buildingId: world.buildingId,
        requestId: `ship-${palletId}`,
        palletIds: [palletId],
        reason: "SAMPLE",
      }),
    );
  // What the batch list and the packing screen read about this batch.
  const summary = async () => {
    const detail = expectAllowed(
      await call(world, batches.getBatch, { warehouseId, batchId }),
    );
    const listed = (
      expectAllowed(
        await call(world, batches.pageProductBatches, {
          warehouseId,
          productId,
          pageSize: 20,
        }),
      )["page"] as { batch: Record<string, unknown>; unitCount: number }[]
    )[0]!;
    const batch = detail["batch"] as { packages: { quantity: number }[] };
    return {
      editable: detail["editable"],
      blockedReason: detail["blockedReason"],
      packages: batch.packages.map((row) => row.quantity),
      units: (detail["units"] as unknown[]).length,
      unitCount: listed.unitCount,
      totalQuantity: listed.batch["totalQuantity"],
      shippedQuantity: listed.batch["shippedQuantity"],
    };
  };
  // An editor that loaded revision 1 before anything shipped.
  const staleEditor = {
    ...commit,
    requestId: "batch-stale",
    batchId,
    expectedRevision: 1,
  };
  return {
    world,
    warehouseId,
    batchId,
    row,
    live,
    ship,
    staleEditor,
    summary,
  };
}

describe("batch units that left", () => {
  it("refuses a whole-batch replacement after a partial shipment", async () => {
    const { world, batchId, row, live, ship, staleEditor, summary } =
      await batchWorld();
    const [shipped, kept] = await live();
    expect(await summary()).toEqual({
      editable: true,
      blockedReason: undefined,
      packages: [50, 50],
      units: 2,
      unitCount: 2,
      totalQuantity: 100,
      shippedQuantity: undefined,
    });
    await ship(shipped!._id);
    expect(await world.t.run((ctx) => ctx.db.get(batchId))).toMatchObject({
      revision: 1,
      totalQuantity: 100,
      shippedQuantity: 50,
    });
    // Count and packages follow the live units; the packing screen stops
    // offering the whole-batch replacement the server would refuse.
    expect(await summary()).toEqual({
      editable: false,
      blockedReason: "BATCH_SHIPPED",
      packages: [50],
      units: 1,
      unitCount: 1,
      totalQuantity: 100,
      shippedQuantity: 50,
    });

    expectRefused(
      await call(world, batches.commitBatch, staleEditor),
      "BATCH_SHIPPED",
    );
    // Replacing only what is left is still a whole-batch replacement.
    expectRefused(
      await call(world, batches.commitBatch, {
        ...staleEditor,
        requestId: "batch-remaining",
        totalQuantity: 50,
        packages: [row],
      }),
      "BATCH_SHIPPED",
    );
    expect((await live()).map((pallet) => pallet._id)).toEqual([kept!._id]);
  });

  it("refuses a whole-batch replacement after every unit shipped", async () => {
    const { world, batchId, live, ship, staleEditor, summary } =
      await batchWorld();
    for (const pallet of await live()) await ship(pallet._id);
    expect(await world.t.run((ctx) => ctx.db.get(batchId))).toMatchObject({
      shippedQuantity: 100,
    });
    expect(await summary()).toEqual({
      editable: false,
      blockedReason: "BATCH_SHIPPED",
      packages: [],
      units: 0,
      unitCount: 0,
      totalQuantity: 100,
      shippedQuantity: 100,
    });
    expectRefused(
      await call(world, batches.commitBatch, staleEditor),
      "BATCH_SHIPPED",
    );
    expect(await live()).toEqual([]);
  });

  it("repacks the units left after a partial shipment", async () => {
    const { world, warehouseId, batchId, row, live, ship, summary } =
      await batchWorld();
    const [shipped, kept] = await live();
    await ship(shipped!._id);
    const repack = {
      warehouseId,
      batchId,
      requestId: "repack-left",
      expectedRevision: 1,
      unitIds: [kept!._id],
      packages: [
        { ...row, quantity: 25 },
        { ...row, quantity: 25 },
      ],
    };
    // A stale editor that still lists the shipped unit is refused.
    expectRefused(
      await call(world, batchManagement.repackAvailable, {
        ...repack,
        requestId: "repack-stale",
        unitIds: [shipped!._id, kept!._id],
        packages: [row, row],
      }),
      "STALE_REVISION",
    );
    expectWritten(await call(world, batchManagement.repackAvailable, repack));
    expect((await live()).map((pallet) => pallet.quantity)).toEqual([25, 25]);
    expect(await world.t.run((ctx) => ctx.db.get(batchId))).toMatchObject({
      revision: 2,
      totalQuantity: 100,
      shippedQuantity: 50,
    });
    expect(await summary()).toEqual({
      editable: false,
      blockedReason: "BATCH_SHIPPED",
      packages: [25, 25],
      units: 2,
      unitCount: 2,
      totalQuantity: 100,
      shippedQuantity: 50,
    });
    // The revision 2 receipt records what had shipped by then.
    const receipt = await world.t.run(async (ctx) =>
      (await ctx.db.query("finishedGoodsBatchRevisions").collect()).find(
        (row) => row.revision === 2,
      ),
    );
    expect(receipt).toMatchObject({ totalQuantity: 100, shippedQuantity: 50 });
    expect(receipt?.palletIds).toHaveLength(2);
    // The replacement labels name the repacked unit, not the shipped one.
    const labels = expectAllowed(
      await call(world, batchManagement.replacementLabels, {
        warehouseId,
        batchId,
        revision: 2,
      }),
    );
    expect(labels["retired"]).toEqual([
      { id: kept!._id, code: kept!.code, quantity: 50 },
    ]);
    expect(labels["replacements"]).toHaveLength(2);
  });
});
