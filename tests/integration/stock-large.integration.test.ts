/**
 * Amounts that a real warehouse reaches, with the limits Convex has for one
 * query or change.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LayoutApi } from "../../convex/model/storageMap/language";
import { LOCAL_WAREHOUSE_CODE } from "../../convex/model/storageMap/plans";
import * as board from "../../convex/stock/board";
import * as importing from "../../convex/stock/importing";
import * as plans from "../../convex/storageLayouts/plans";
import { run as deriveOccupancy } from "../../convex/storageLayouts/zoneOccupancyBackfill";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
import { call, createStockWorld, expectAllowed } from "../fixtures/stock-world";

vi.mock(import("../fixtures/convex-tenant-world"), async (original) => {
  const fixture = await original();
  return {
    ...fixture,
    createConvexTenantWorld: () =>
      fixture.createConvexTenantWorld({}, { transactionLimits: true }),
  } satisfies typeof tenantWorld;
});

/** 480 places for two by two pallets, two high. */
const hall = vi.hoisted(() => ({ palletHeight: 1.4 }));
vi.mock(import("../../convex/model/storageMap/layouts/fg1"), () => ({
  fg1: ({ building, row, cells }: LayoutApi) => {
    building("FG1", { width: 60, depth: 88, height: 3.3 });
    const pallet = { width: 1.2, depth: 1, height: hall.palletHeight };
    for (let r = 0; r < 24; r++)
      row(
        `H${r + 10}-##`,
        { x: 0, y: 1 + r * 3.5, depth: 2.4, pallet, high: 2 },
        [cells(20, { over: 52 })],
      );
  },
}));

afterEach(() => void vi.unstubAllEnvs());

describe("an opening stock without lots", () => {
  it.each([
    { products: 25, rows: 200 },
    { products: 200, rows: 200 },
  ])(
    "is checked: $rows rows of $products products with the same initials",
    async ({ products, rows }) => {
      const world = await createStockWorld();
      const { warehouseId, buildingId } = world;
      await world.t.run(async (ctx) => {
        const film = (await ctx.db.get(world.products.film))!;
        const { _id, _creationTime, ...rest } = film;
        void _id;
        void _creationTime;
        for (let i = 0; i < products; i++)
          await ctx.db.insert("finishedGoodsProducts", {
            ...rest,
            sku: `SF-${i}`,
            name: `Stretch film ${i}`,
          });
      });
      const { items } = expectAllowed(
        await call(world, importing.check, {
          warehouseId,
          buildingId,
          rows: Array.from({ length: rows }, (_, i) => ({
            line: i + 2,
            product: `SF-${i % products}`,
            pieces: 100,
            pallets: 1,
          })),
        }),
      ) as { items: { lot?: string; problem?: unknown }[] };
      expect(items.filter(({ problem }) => problem)).toEqual([]);
      expect(new Set(items.map(({ lot }) => lot)).size).toBe(products);
    },
  );
});

describe("an opening stock that waits for its spots", () => {
  it("is listed whole", async () => {
    const world = await createStockWorld();
    const { warehouseId, buildingId } = world;
    const pallets = 2_000;
    const first = await world.pallet();
    for (let i = 1; i < pallets; i += 400)
      await world.t.run(async (ctx) => {
        const { _id, _creationTime, ...rest } = (await ctx.db.get(first))!;
        void _id;
        void _creationTime;
        for (let n = i; n < Math.min(i + 400, pallets); n++)
          await ctx.db.insert("finishedGoodsPallets", {
            ...rest,
            code: `P-W${n}`,
          });
      });
    const seen = expectAllowed(
      await call(world, board.unplaced, { warehouseId, buildingId }),
    ) as { waiting: unknown[]; truncated: boolean };
    expect(seen.waiting).toHaveLength(pallets);
    expect(seen.truncated).toBe(false);
  }, 60_000);
});

interface DerivedPage {
  readonly isDone: boolean;
  readonly ready: boolean;
  readonly runId: string;
  readonly continueCursor: string;
}
const derive = (
  world: Awaited<ReturnType<typeof createConvexTenantWorld>>,
  args: Record<string, unknown>,
) =>
  world.t.run((ctx) =>
    (
      deriveOccupancy as unknown as {
        _handler(ctx: unknown, args: unknown): Promise<DerivedPage>;
      }
    )._handler(ctx, args),
  );

describe("a building that is full", () => {
  it("can still get another layout", async () => {
    vi.stubEnv("ALLOW_LOCAL_TEST_SEED", "true");
    const world = await createConvexTenantWorld();
    await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    const warehouseId = world.warehouses.alphaA;
    await world.t.run((ctx) =>
      ctx.db.patch(warehouseId, { code: LOCAL_WAREHOUSE_CODE }),
    );
    const step = async () =>
      expectAllowed(
        await call(world, plans.apply, { warehouseId, key: "fg1" }),
      ) as { written: boolean; done?: boolean };
    const applyAll = async () => {
      for (;;) {
        const answer = await step();
        expect(answer.written).toBe(true);
        if (answer.done) return;
      }
    };
    await applyAll();

    const stamps = {
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    };
    const own = { orgId: world.orgA, warehouseId, ...stamps };
    const zones = await world.t.run((ctx) =>
      ctx.db.query("storageZones").collect(),
    );
    const productId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsProducts", {
        ...own,
        sku: "X",
        name: "Boxes",
        unit: "pieces",
        storageFormat: "PALLET",
        storageCondition: "Dry",
        status: "ACTIVE",
      }),
    );
    const box = { widthMm: 1200, heightMm: 1200 };
    for (let i = 0; i < zones.length; i += 40)
      await world.t.run(async (ctx) => {
        for (const zone of zones.slice(i, i + 40))
          for (let p = 0; p < 7; p++) {
            const code = `P-${zone.code}-${p}`;
            const slot = { c: p >> 1, l: p % 2 };
            await ctx.db.insert("finishedGoodsPlacements", {
              ...own,
              ...box,
              depthMm: 1000,
              palletId: await ctx.db.insert("finishedGoodsPallets", {
                ...own,
                ...box,
                lengthMm: 1000,
                productId,
                code,
                quantity: 10,
                status: "STORED",
              }),
              buildingId: zone.buildingId,
              floorId: zone.floorId,
              zoneId: zone._id,
              locationId: zone.locationId,
              positionCode: code,
              qrValue: code,
              status: "STORED",
              slot,
              xMm: 0,
              yMm: 0,
              zMm: slot.l * box.heightMm,
              rotation: 0,
            });
          }
      });
    // As the hourly job does it for a warehouse that has no derived rows yet.
    let page = await derive(world, { warehouseId, restart: true });
    while (!page.isDone)
      page = await derive(world, {
        warehouseId,
        cursor: page.continueCursor,
        runId: page.runId,
      });
    expect(page.ready).toBe(true);

    // Every pallet is 1.2 m high, so they all still fit.
    hall.palletHeight = 1.3;
    const list = expectAllowed(await call(world, plans.list, { warehouseId }));
    expect(list).toContainEqual(
      expect.objectContaining({ key: "fg1", details: 480, blockCount: 0 }),
    );
    await applyAll();
  }, 120_000);
});
