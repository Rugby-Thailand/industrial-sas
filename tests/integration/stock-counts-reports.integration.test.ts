/** Value, losses, in and out, and the history for a spreadsheet. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { addDays } from "../../convex/model/hr/calendar";
import * as history from "../../convex/stock/history";
import * as reports from "../../convex/stock/reports";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import { expectDenied } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  expectAllowed,
  type StockWorld,
} from "../fixtures/stock-world";

type Args = Record<string, unknown>;
type Row = Record<string, unknown>;

const ask = (world: StockWorld, fn: unknown, args: Args = {}, who?: string) =>
  call(
    world,
    fn,
    { warehouseId: world.warehouseId, buildingId: world.buildingId, ...args },
    who,
  );
const read = async (
  world: StockWorld,
  fn: unknown,
  args: Args = {},
  who?: string,
) => expectAllowed(await ask(world, fn, args, who));
/** Every page of the exported history. */
async function exported(world: StockWorld, args: Args, who?: string) {
  const items: Row[] = [];
  let cursor: string | null | undefined;
  do {
    const page = await read(
      world,
      reports.historyRows,
      { ...args, ...(cursor ? { cursor } : {}) },
      who,
    );
    items.push(...(page.items as Row[]));
    cursor = page.cursor as string | null;
  } while (cursor);
  return items;
}

const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
}).format(new Date());
const stampsOf = (world: StockWorld) => ({
  createdAt: Date.now(),
  createdByUserId: world.userA,
  updatedAt: Date.now(),
  updatedByUserId: world.userA,
});

const lot = (
  world: StockWorld,
  code: string,
  unitCost?: number,
  more: Args = {},
) =>
  world.t.run((ctx) =>
    ctx.db.insert("stockLots", {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      productId: world.products.film,
      code,
      codeKey: code,
      receivedOn: today,
      ...(unitCost === undefined ? {} : { unitCost }),
      ...stampsOf(world),
      ...more,
    }),
  );

type Kind = "RECEIVED" | "SHIPPED" | "WRITTEN_OFF" | "COUNTED" | "FOUND";
const flowed = (
  world: StockWorld,
  rows: readonly (readonly [
    daysAgo: number,
    kind: Kind,
    pieces: number,
    value?: number,
    reason?: string,
    productId?: Id<"finishedGoodsProducts">,
  ])[],
) =>
  world.t.run(async (ctx) => {
    for (const [ago, kind, pieces, value = 0, reason = "", productId] of rows)
      await ctx.db.insert("stockDailyFlow", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        day: addDays(today, -ago),
        productId: productId ?? world.products.film,
        kind,
        reason,
        pallets: 0,
        pieces,
        value,
      });
  });

describe("what the stock is worth", () => {
  it("adds up the lots at their cost, with what is old or expired", async () => {
    const world = await createStockWorld();
    await lot(world, "L1", 2.5);
    await world.pallet({ at: ["A01", 0, 0], lot: "L1", days: 200 });
    await world.pallet({ lot: "L1", expiresOn: addDays(today, -1) });
    await world.pallet({ product: "label", lot: "L2" });
    // Another building has its own report.
    await world.pallet({ at: ["B01", 0, 0], lot: "L1" });
    expect(await read(world, reports.value)).toMatchObject({
      value: 500,
      old: 250,
      expired: 250,
      oldDays: 90,
      more: false,
      products: [
        {
          product: "Film roll",
          sku: "FILM",
          unit: "pcs",
          pieces: 200,
          share: 1,
        },
        { product: "Label roll", pieces: 100, value: 0, share: 0 },
      ],
      lots: [
        { lot: "L1", pallets: 2, pieces: 200, unitCost: 2.5, value: 500 },
        { lot: "L2", value: 0 },
      ],
    });
  });

  it("says apart what is still on the road to this building", async () => {
    const world = await createStockWorld();
    await lot(world, "L1", 2.5);
    const sent = await world.pallet({ lot: "L1" });
    const free = await world.pallet({ product: "label" });
    await world.t.run(async (ctx) => {
      const pallet = (await ctx.db.get(sent))!;
      const { orgId, createdByUserId } = pallet;
      const transferId = await ctx.db.insert("stockTransfers", {
        orgId,
        warehouseId: world.warehouseId,
        number: "T-000001",
        fromBuildingId: world.otherBuildingId,
        toBuildingId: world.buildingId,
        status: "ON_THE_WAY",
        palletIds: [sent, free],
        sentAt: Date.now(),
        sentByUserId: createdByUserId,
        createdAt: Date.now(),
        createdByUserId,
        updatedAt: Date.now(),
        updatedByUserId: createdByUserId,
      });
      await ctx.db.patch(sent, { transferId });
      await ctx.db.patch(free, { transferId });
    });
    expect(await read(world, reports.value)).toMatchObject({
      value: 0,
      coming: { value: 250, free: 1 },
    });
  });

  it("uses the cost of a lot for its own product only", async () => {
    const world = await createStockWorld();
    await lot(world, "L1", 50);
    // An older page let people type any lot code.
    await world.pallet({ product: "label", lot: "L1", pieces: 10 });
    const report = await read(world, reports.value);
    expect(report).toMatchObject({ value: 0, lots: [{ lot: "L1", value: 0 }] });
    expect((report as { lots: object[] }).lots[0]).not.toHaveProperty("lotId");
  });

  it("is only for those who may see costs", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    expectDenied(await ask(world, reports.value));
  });
});

describe("losses", () => {
  const lose = (world: StockWorld) =>
    flowed(world, [
      [0, "WRITTEN_OFF", -10, -25, "DAMAGED"],
      [0, "COUNTED", -20, -50, "THROWN_AWAY,USED_INSIDE"],
      [0, "COUNTED", -5, 0, "", world.products.label],
      [0, "FOUND", 4, 10],
      // Neither a loss nor within the six months.
      [0, "SHIPPED", -100, -250],
      [400, "WRITTEN_OFF", -1, -2, "DAMAGED"],
    ]);

  it("adds up what was lost by month, reason and product", async () => {
    const world = await createStockWorld();
    await lose(world);
    const report = await read(world, reports.losses);
    expect(report).toMatchObject({
      lost: { pieces: 35, value: 75 },
      foundAgain: { pieces: 4, value: 10 },
      reasons: [
        { reasons: ["THROWN_AWAY", "USED_INSIDE"], pieces: 20, value: 50 },
        { reasons: ["DAMAGED"], pieces: 10 },
        { reasons: ["MISSING_AT_COUNT"], pieces: 5 },
      ],
      products: [
        { product: "Film roll", pieces: 30 },
        { product: "Label roll", pieces: 5 },
      ],
      more: false,
    });
    expect((report.months as Row[]).at(-1)).toEqual({
      month: today.slice(0, 7),
      pieces: 35,
      value: 75,
    });
  });

  it("leaves out the oldest months when there are too many changes", async () => {
    const world = await createStockWorld();
    const many = (daysAgo: number, count: number) =>
      flowed(
        world,
        Array.from({ length: count }, () => [daysAgo, "WRITTEN_OFF", -1]),
      );
    await flowed(world, [[0, "WRITTEN_OFF", -5_000, -5_000, "DAMAGED"]]);
    // Two months of the same size, of which only the newer one can be read.
    await many(45, 5_000);
    await many(80, 5_000);
    const report = await read(world, reports.losses);
    expect(report).toMatchObject({ lost: { pieces: 10_000 }, more: true });
    expect((report.months as Row[]).at(-1)).toMatchObject({ pieces: 5_000 });
  }, 30_000);

  it("leaves the money out for somebody who may not see costs", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    await lose(world);
    const report = await read(world, reports.losses);
    expect(report).toMatchObject({ lost: { pieces: 35 } });
    expect(JSON.stringify(report)).not.toContain("value");
    expect(report).not.toHaveProperty("unpriced");
  });
});

describe("in and out", () => {
  it("shows twelve weeks and how long the stock lasts", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0], pieces: 100 });
    await world.pallet({ product: "label", pieces: 50 });
    await flowed(world, [
      [0, "RECEIVED", 300],
      [0, "SHIPPED", -112],
      [8, "SHIPPED", -448],
      [100, "SHIPPED", -999],
    ]);
    const report = await read(world, reports.flow);
    const weeks = report.weeks as Row[];
    expect(weeks).toHaveLength(12);
    expect(weeks.at(-1)).toMatchObject({ in: 300, out: 112 });
    expect(weeks.at(-2)).toMatchObject({ in: 0, out: 448 });
    // 560 pieces left in eight weeks: ten a day.
    expect(report.lasting).toMatchObject([
      { product: "Film roll", pieces: 100, perDay: 10, days: 10 },
      { product: "Label roll", pieces: 50, perDay: 0, days: null },
    ]);
    const one = await read(world, reports.flow, {
      productId: world.products.label,
    });
    expect((one.weeks as Row[]).at(-1)).toMatchObject({ in: 0, out: 0 });
    expect(one.lasting).toHaveLength(1);
  });
});

describe("the history for a spreadsheet", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const changed = (
    world: StockWorld,
    rows: readonly {
      readonly ago: number;
      readonly kind: Kind;
      readonly byUserId?: Id<"users">;
      readonly undoneAt?: number;
    }[],
  ) =>
    world.t.run(async (ctx) => {
      for (const { ago, kind, byUserId = world.userA, ...more } of rows)
        await ctx.db.insert("stockHistory", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          buildingId: world.buildingId,
          kind,
          text: { key: `test.${kind}`, values: {} },
          at: Date.now() - ago * DAY,
          byUserId,
          lines: [
            { productId: world.products.film, pallets: 1, pieces: 5, value: 9 },
          ],
          palletIds: [],
          locationIds: [],
          ...more,
        });
    });

  it("gives some days and kinds, without what was undone", async () => {
    const world = await createStockWorld();
    await changed(world, [
      { ago: 9, kind: "RECEIVED" },
      { ago: 2, kind: "RECEIVED" },
      { ago: 1, kind: "SHIPPED" },
      { ago: 1, kind: "RECEIVED", undoneAt: Date.now() },
    ]);
    const all = await exported(world, { limit: 1 });
    expect(all.map(({ kind }) => kind)).toEqual([
      "SHIPPED",
      "RECEIVED",
      "RECEIVED",
    ]);
    expect(all[0]).toMatchObject({
      by: { name: expect.any(String) },
      lines: [{ product: "Film roll", pieces: 5, value: 9 }],
    });
    const some = await exported(world, {
      kinds: ["RECEIVED"],
      from: addDays(today, -3),
      to: addDays(today, -1),
    });
    expect(some).toHaveLength(1);
  });

  it("leaves nothing out between two kinds", async () => {
    const world = await createStockWorld();
    await changed(
      world,
      Array.from({ length: 8 }, (_, i) => ({
        ago: i,
        kind: i % 2 ? ("RECEIVED" as const) : ("SHIPPED" as const),
      })),
    );
    // Neither kind fills a page by itself.
    const kinds = ["RECEIVED", "SHIPPED"];
    expect(await exported(world, { kinds, limit: 5 })).toHaveLength(8);
  });

  it("gives the changes of one person, and says who there are", async () => {
    const world = await createStockWorld();
    const { userId } = await seedSecondActorForOrgA(world, "SUPERVISOR");
    await changed(world, [
      { ago: 3, kind: "RECEIVED" },
      { ago: 2, kind: "SHIPPED", byUserId: userId },
      { ago: 1, kind: "SHIPPED" },
      { ago: 0, kind: "FOUND", byUserId: userId },
    ]);
    const theirs = await exported(world, { byUserId: userId, limit: 1 });
    expect(theirs.map(({ kind }) => kind)).toEqual(["FOUND", "SHIPPED"]);
    const people: unknown = await read(world, history.people);
    expect(people).toHaveLength(2);
    expect(people).toContainEqual(theirs[0]!.by);
  });

  it("leaves costs out for somebody who may not see them", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    await changed(world, [{ ago: 1, kind: "RECEIVED" }]);
    const [row] = await exported(world, {});
    expect(row!.lines).toEqual([expect.not.objectContaining({ value: 9 })]);
  });
});

describe("every report", () => {
  const all = [
    [reports.value, {}],
    [reports.losses, {}],
    [reports.flow, {}],
    [reports.historyRows, {}],
  ] as const;

  it("answers nothing for a building of another warehouse", async () => {
    const world = await createStockWorld();
    await world.t.run(async (ctx) => {
      for (const membership of await ctx.db.query("memberships").collect())
        await ctx.db.patch(membership._id, { scopeMode: "ORG_WIDE" });
    });
    for (const [fn, args] of all)
      expect(
        await read(world, fn, {
          ...args,
          warehouseId: world.warehouses.bravoA,
        }),
      ).toBeNull();
  });

  it("needs its right", async () => {
    const world = await createStockWorld();
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (
          row.permissionCode === CODE.buildings.read ||
          row.permissionCode === CODE.stock.seeCosts
        )
          await ctx.db.delete(row._id);
    });
    for (const [fn, args] of all) expectDenied(await ask(world, fn, args));
  });
});
