/** What the map of a building asks for, besides the places and their stock. */
import { describe, expect, it } from "vitest";
import * as board from "../../convex/stock/board";
import { boardOf, lowIn } from "../fixtures/stock-board";
import { call, createStockWorld, expectAllowed } from "../fixtures/stock-world";

describe("the products of a warehouse", () => {
  it("come in parts that leave none out", async () => {
    const world = await createStockWorld();
    const { warehouseId } = world;
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...film } = (await ctx.db.get(
        world.products.film,
      ))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 600; i++)
        await ctx.db.insert("finishedGoodsProducts", {
          ...film,
          sku: `MORE-${i}`,
        });
    });
    const part = async (from?: number) =>
      expectAllowed(
        await call(world, board.products, {
          warehouseId,
          ...(from === undefined ? {} : { from }),
        }),
      ) as { products: { id: string }[]; next: number | null };
    const first = await part();
    expect(first.next).not.toBeNull();
    const second = await part(first.next!);
    expect(second.next).toBeNull();
    const ids = [...first.products, ...second.products].map(({ id }) => id);
    const all = await world.rows("finishedGoodsProducts");
    // Of the same moment, one may come twice: the page keeps it once.
    expect(ids.length).toBeLessThan(all.length + 10);
    expect(new Set(ids)).toEqual(new Set(all.map(({ _id }) => _id)));
  });
});

describe("pallets without a spot", () => {
  it("are those of this building, and older ones that do not say", async () => {
    const world = await createStockWorld();
    const { buildingId, otherBuildingId } = world;
    const here = await world.pallet();
    const there = await world.pallet();
    const old = await world.pallet();
    const gone = await world.pallet();
    await world.t.run(async (ctx) => {
      await ctx.db.patch(there, { waitingBuildingId: otherBuildingId });
      await ctx.db.patch(old, { waitingBuildingId: undefined });
      await ctx.db.patch(gone, {
        waitingBuildingId: otherBuildingId,
        retiredAt: Date.now(),
        retirementKind: "MISSING",
      });
      for (const building of [buildingId, otherBuildingId])
        await ctx.db.insert("stockMinimums", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          buildingId: building,
          productId: world.products.film,
          least: 500,
          createdAt: 0,
          createdByUserId: world.userA,
          updatedAt: 0,
          updatedByUserId: world.userA,
        });
    });
    const ids = (pallets: readonly { readonly id: string }[]) =>
      pallets.map(({ id }) => id).sort();
    const a = await boardOf(world);
    const b = await boardOf(world, otherBuildingId);
    expect(ids(a.unplaced.waiting)).toEqual([here, old].sort());
    expect(ids(b.unplaced.waiting)).toEqual([there, old].sort());
    expect([a, b].map(({ unplaced }) => ids(unplaced.missing))).toEqual([
      [],
      [gone],
    ]);
    // Both show the old one, only one of them counts it.
    const pieces = async (building: string) =>
      (await lowIn(world, building)).items.map((item) => item.here);
    expect(await pieces(buildingId)).toEqual([200]);
    expect(await pieces(otherBuildingId)).toEqual([100]);
  });
});
