/** Value, losses, in and out, age, and the rows for a spreadsheet. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { addDays } from "../../convex/model/hr/calendar";
import * as counts from "../../convex/stock/counts";
import * as reports from "../../convex/stock/reports";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import { expectDenied } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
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
/** Every page of an export. */
async function exported(world: StockWorld, args: Args, who?: string) {
  const items: Row[] = [];
  let cursor: string | null | undefined;
  do {
    const page = await read(
      world,
      reports.export,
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

  it("leaves the money out for somebody who may not see costs", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    await lose(world);
    const report = await read(world, reports.losses);
    expect(report).toMatchObject({ lost: { pieces: 35 } });
    expect(JSON.stringify(report)).not.toContain("value");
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

describe("how long pallets are here", () => {
  it("groups them by days, and lists the products that are old", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0], days: 3 });
    await world.pallet({ at: ["A01", 1, 0], days: 200 });
    await world.pallet({ days: 100 });
    const report = await read(world, reports.age);
    const groups = report.groups as {
      pallets: number;
      maxDays: number | null;
    }[];
    expect(groups.reduce((sum, { pallets }) => sum + pallets, 0)).toBe(3);
    expect(groups.at(-1)!.maxDays).toBeNull();
    expect(report).toMatchObject({
      old: 2,
      oldDays: 90,
      products: [
        { product: "Film roll", pallets: 2, pieces: 200, oldest: 200 },
      ],
    });
  });
});

describe("rows for a spreadsheet", () => {
  it("gives every pallet once, page by page", async () => {
    const world = await createStockWorld();
    await lot(world, "L1", 2);
    await world.pallet({ at: ["A01", 0, 0], lot: "L1" });
    await world.pallet({ at: ["A01", 0, 1], holdReason: "Wet" });
    await world.pallet({ at: ["A02", 0, 0] });
    await world.pallet({});
    await world.pallet({ size: null });
    await world.pallet({ at: ["B01", 0, 0] });
    await world.t.run(async (ctx) => {
      const [first] = await ctx.db.query("finishedGoodsPallets").collect();
      const [known] = await ctx.db.query("stockLots").collect();
      await ctx.db.patch(first!._id, { lotId: known!._id });
    });
    const rows = await exported(world, { what: "PALLETS", limit: 2 });
    expect(rows.map(({ code, place, state }) => [code, place, state])).toEqual([
      ["P-000001", "A01", "STORED"],
      ["P-000002", "A01", "STORED"],
      ["P-000003", "A02", "STORED"],
      ["P-000004", undefined, "AWAITING_PLACEMENT"],
      ["P-000005", undefined, "AWAITING_MEASUREMENT"],
    ]);
    expect(rows[0]).toMatchObject({
      product: "Film roll",
      lot: "L1",
      pieces: 100,
      unitCost: 2,
      value: 200,
      since: today,
    });
    expect(rows[1]).toMatchObject({ holdReason: "Wet" });
  });

  it("gives products and lots with what is here", async () => {
    const world = await createStockWorld();
    await lot(world, "L1", 2, { supplierName: "Mill" });
    await lot(world, "L2");
    await world.pallet({ at: ["A01", 0, 0], lot: "L1" });
    await world.t.run((ctx) =>
      ctx.db.insert("stockMinimums", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        productId: world.products.film,
        least: 500,
        orderUpTo: 900,
        ...stampsOf(world),
      }),
    );
    expect(await exported(world, { what: "PRODUCTS", limit: 1 })).toMatchObject(
      [
        { sku: "FILM", pallets: 1, pieces: 100, perPallet: 100, least: 500 },
        { sku: "LABEL", pallets: 0, pieces: 0 },
      ],
    );
    expect(await exported(world, { what: "LOTS", limit: 1 })).toMatchObject([
      { lot: "L1", pieces: 100, unitCost: 2, value: 200, supplier: "Mill" },
      { lot: "L2", pieces: 0 },
    ]);
  });

  it("gives the history of some days and kinds, without what was undone", async () => {
    const world = await createStockWorld();
    const DAY = 24 * 60 * 60 * 1000;
    await world.t.run(async (ctx) => {
      const entry = (ago: number, kind: Kind, undoneAt?: number) =>
        ctx.db.insert("stockHistory", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          buildingId: world.buildingId,
          kind,
          text: { key: `test.${kind}`, values: {} },
          at: Date.now() - ago * DAY,
          byUserId: world.userA,
          lines: [
            { productId: world.products.film, pallets: 1, pieces: 5, value: 9 },
          ],
          palletIds: [],
          locationIds: [],
          ...(undoneAt ? { undoneAt } : {}),
        });
      await entry(9, "RECEIVED");
      await entry(2, "RECEIVED");
      await entry(1, "SHIPPED");
      await entry(1, "RECEIVED", Date.now());
    });
    const all = await exported(world, { what: "HISTORY", limit: 1 });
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
      what: "HISTORY",
      kinds: ["RECEIVED"],
      from: addDays(today, -3),
      to: addDays(today, -1),
    });
    expect(some).toHaveLength(1);
  });

  it("leaves costs out for somebody who may not see them", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const lotId = await lot(world, "L1", 2);
    const id = await world.pallet({ at: ["A01", 0, 0], lot: "L1" });
    await world.t.run((ctx) => ctx.db.patch(id, { lotId }));
    for (const what of ["PALLETS", "LOTS"]) {
      const [row] = await exported(world, { what });
      expect(row).toMatchObject({ lot: "L1" });
      expect(row).not.toHaveProperty("unitCost");
      expect(row).not.toHaveProperty("value");
    }
  });

  it("does not tell a counter what should stand in a place", async () => {
    const world = await createStockWorld();
    await world.t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key: "COUNTER",
        name: "Counter",
        seeded: false,
        status: "ACTIVE",
      });
      for (const permissionCode of [CODE.buildings.read, CODE.stock.countStock])
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId,
          permissionCode,
        });
    });
    const { clerkUserId } = await seedSecondActorForOrgA(world, "COUNTER");
    await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A02", 0, 0] });
    expectWritten(
      await ask(world, counts.start, {
        requestId: "count-for-export",
        scope: { kind: "PICKED" },
        locationIds: [world.places.A01.id],
      }),
    );
    const args = { what: "PALLETS" };
    const [first, second] = await exported(world, args, clerkUserId);
    expect(first).toMatchObject({ hidden: true });
    expect(first).not.toHaveProperty("place");
    expect(second).toMatchObject({ place: "A02" });
    expect((await exported(world, args))[0]).toMatchObject({ place: "A01" });
  });
});

describe("every report", () => {
  const all = [
    [reports.value, {}],
    [reports.losses, {}],
    [reports.flow, {}],
    [reports.age, {}],
    [reports.export, { what: "PALLETS" }],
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
