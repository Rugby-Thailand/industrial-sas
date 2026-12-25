/** Settings, the set-up check, stock from a file and the morning summary. */
import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import { mutationWithOrg } from "../../convex/lib/tenantFunctions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { addDays } from "../../convex/model/hr/calendar";
import { importParts, readRows } from "../../convex/model/stock/importRows";
import * as importing from "../../convex/stock/importing";
import * as settings from "../../convex/stock/settings";
import * as summary from "../../convex/stock/summary";
import { undoChange, undoProblem } from "../../convex/stock/undoing";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
  type StockWorld,
} from "../fixtures/stock-world";

let requests = 0;
type Args = Record<string, unknown>;

/** Calls a function for building A, as the first person unless told. */
const ask = (world: StockWorld, fn: unknown, args: Args = {}, who?: string) =>
  call(
    world,
    fn,
    { warehouseId: world.warehouseId, buildingId: world.buildingId, ...args },
    who,
  );
const write = (world: StockWorld, fn: unknown, args: Args, who?: string) =>
  ask(world, fn, { requestId: `request-${++requests}`, ...args }, who);
const read = async (world: StockWorld, fn: unknown, args: Args = {}) =>
  expectAllowed(await ask(world, fn, args));

/** The first person also works in the organisation's other warehouses. */
const everywhere = (world: StockWorld) =>
  world.t.run(async (ctx) => {
    for (const membership of await ctx.db.query("memberships").collect())
      await ctx.db.patch(membership._id, { scopeMode: "ORG_WIDE" });
  });

/** Takes the newest change back, or says why that is not possible. */
async function undoNewest(world: StockWorld) {
  const { _id } = (await world.rows("stockHistory")).at(-1)!;
  const fn = mutationWithOrg({
    writer: inventoryWriter,
    args: { warehouseId: v.id("warehouses") },
    returns: v.any(),
    permissionCode: CODE.stock.approveStock,
    target: { table: "stockHistory" },
    warehouseId: (args) => args.warehouseId,
    handler: async (ctx) => {
      const entry = await ctx.tenantDb.getX<Doc<"stockHistory">>(
        "stockHistory",
        _id,
      );
      const problem = await undoProblem(ctx, entry);
      if (!problem) await undoChange(ctx, entry);
      return problem?.code ?? null;
    },
  });
  return expectAllowed(
    await call(world, fn, { warehouseId: world.warehouseId }),
  );
}

const stampsOf = (world: StockWorld) => ({
  createdAt: Date.now(),
  createdByUserId: world.userA,
  updatedAt: Date.now(),
  updatedByUserId: world.userA,
});
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
}).format(new Date());

describe("settings", () => {
  const save = (world: StockWorld, set: Args, more: Args = {}, who?: string) =>
    write(world, settings.save, { set, ...more }, who);

  it("starts with the defaults and keeps what is saved", async () => {
    const world = await createStockWorld();
    const first = await read(world, settings.get, { buildingId: undefined });
    expect(first).toMatchObject({
      version: 0,
      rules: { countEveryDays: 30, blindCounts: true, fullPercent: 95 },
    });
    expectWritten(
      await save(world, { countEveryDays: 14, fullPercent: 90, oldDays: 90 }),
    );
    expect(
      await read(world, settings.get, { buildingId: undefined }),
    ).toMatchObject({
      rules: {
        countEveryDays: 14,
        blindCounts: true,
        fullPercent: 90,
        oldDays: 90,
      },
    });
    // "Full" is the dashboard's, with its own version and audit entry.
    expect(await world.rows("dashboardSettings")).toMatchObject([
      { zoneFullPct: 90, oldStockDays: 90, version: 1, cutoffDay: 25 },
    ]);
    expect(await world.rows("stockHistory")).toMatchObject([
      {
        kind: "SETTINGS",
        buildingId: world.buildingId,
        text: { key: "counts.settings", values: { changed: 2 } },
      },
    ]);
  });

  it("refuses what is out of range, unchanged or out of date", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    expect(expectAllowed(await save(world, { countEveryDays: 0 }))).toEqual({
      written: false,
      error: {
        code: "SETTING_OUT_OF_RANGE",
        field: "countEveryDays",
        values: { least: 1, most: 365 },
      },
    });
    expect(expectAllowed(await save(world, { oldDays: 3 }))).toMatchObject({
      error: { code: "SETTING_OUT_OF_RANGE", field: "oldDays" },
    });
    expectRefused(await save(world, { suggest: "SAME" }), "NOTHING_CHANGED");
    expectRefused(
      await save(
        world,
        { suggest: "FILL" },
        { warehouseId: world.warehouses.bravoA },
      ),
      "BUILDING_NOT_FOUND",
    );
    expectWritten(await save(world, { suggest: "FILL" }));
    expectRefused(
      await save(world, { suggest: "EMPTY" }, { expectedVersion: 0 }),
      "SETTINGS_CHANGED_MEANWHILE",
    );
  });

  it("takes a change back, with the dashboard's part of it", async () => {
    const world = await createStockWorld();
    expectWritten(await save(world, { expirySoonDays: 60, oldDays: 100 }));
    expectWritten(await save(world, { expirySoonDays: 10, oldDays: 200 }));
    expect(await undoNewest(world)).toBeNull();
    expect(
      await read(world, settings.get, { buildingId: undefined }),
    ).toMatchObject({ rules: { expirySoonDays: 60, oldDays: 100 } });
  });

  it("needs the right to change places", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    expectDenied(await save(world, { suggest: "FILL" }));
  });
});

describe("the set-up check", () => {
  interface Check {
    key: string;
    ok: boolean;
    count: number;
    names?: string[];
    placeIds?: string[];
  }
  const checksOf = async (world: StockWorld) => {
    const { checks, ready } = await read(world, settings.setup);
    return {
      ready,
      of: (key: string) =>
        (checks as Check[]).find((check) => check.key === key),
    };
  };

  it("says what is missing, and what is filled in", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0], lot: "L1" });
    await world.pallet({ size: null, lot: "L2" });
    const { of } = await checksOf(world);
    // DRY says what may stand there; the other four places do not.
    expect(of("CONDITIONS")).toMatchObject({ ok: false, count: 4 });
    expect(of("CONDITIONS")!.placeIds).not.toContain(world.places.DRY.id);
    expect(of("MEASURED")).toMatchObject({ ok: false, count: 1 });
    expect(of("DATES")).toMatchObject({ ok: true, count: 0 });
    expect(of("COSTS")).toMatchObject({ count: 2, names: ["L2", "L1"] });
    expect(of("MINIMUMS")).toMatchObject({ count: 1, names: ["Film roll"] });
    // A place that has no stock need not be counted.
    expect(of("FIRST_COUNT")).toMatchObject({
      count: 1,
      placeIds: [world.places.A01.id],
    });
    expect(of("APPROVERS")).toMatchObject({ ok: false, count: 1 });

    await seedSecondActorForOrgA(world, "WAREHOUSE_MANAGER");
    await world.t.run(async (ctx) => {
      const shared = {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        productId: world.products.film,
        ...stampsOf(world),
      };
      for (const code of ["L1", "L2"])
        await ctx.db.insert("stockLots", {
          ...shared,
          code,
          codeKey: code,
          receivedOn: today,
          unitCost: 2,
        });
      await ctx.db.insert("stockMinimums", {
        ...shared,
        buildingId: world.buildingId,
        least: 10,
      });
      await ctx.db.insert("stockProducts", {
        ...shared,
        shelfLifeDays: 100,
        // Higher than any place here.
        palletWidthMm: 1_000,
        palletDepthMm: 1_000,
        palletHeightMm: 5_900,
      });
    });
    const after = await checksOf(world);
    expect(after.of("COSTS")).toMatchObject({ ok: true });
    expect(after.of("MINIMUMS")).toMatchObject({ ok: true });
    expect(after.of("APPROVERS")).toMatchObject({ ok: true, count: 2 });
    expect(after.of("FITS")).toMatchObject({ count: 1, names: ["Film roll"] });
    expect(after.of("DATES")).toMatchObject({ count: 2 });
  });

  it("knows usual costs, limits of a spot and minimums that were taken away", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0] });
    await world.t.run(async (ctx) => {
      const shared = {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        ...stampsOf(world),
      };
      const buildingId = world.buildingId;
      const productId = world.products.film;
      await ctx.db.insert("stockProducts", {
        ...shared,
        productId,
        unitCost: 2.5,
      });
      await ctx.db.insert("stockMinimums", {
        ...shared,
        buildingId,
        productId,
        least: 0,
      });
      await ctx.db.insert("stockPlaceSettings", {
        ...shared,
        buildingId,
        locationId: world.places.A02.id,
        condition: "ANY",
      });
    });
    const { of } = await checksOf(world);
    expect(of("COSTS")).toMatchObject({ ok: true });
    expect(of("MINIMUMS")).toMatchObject({ count: 1 });
    expect(of("CONDITIONS")).toMatchObject({ count: 3 });
    expect(of("CONDITIONS")!.placeIds).not.toContain(world.places.A02.id);
  });

  it("does not mention costs to somebody who cannot see them", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const { of } = await checksOf(world);
    expect(of("COSTS")).toBeUndefined();
    expect(of("MEASURED")).toMatchObject({ ok: true });
  });

  it("answers nothing for a building of another warehouse", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    const elsewhere = { warehouseId: world.warehouses.bravoA };
    for (const fn of [settings.setup, summary.mine, summary.preview])
      expect(await read(world, fn, elsewhere)).toBeNull();
    expect(
      await read(world, importing.check, { ...elsewhere, rows: [] }),
    ).toBeNull();
  });
});

describe("stock from a file", () => {
  /** The rows as the browser reads them. */
  const rowsOf = (...lines: string[]) =>
    readRows(
      ["product,pieces,pallets,lot,best before,spot", ...lines].join("\n"),
    ).flatMap((read) => ("row" in read ? [read.row] : []));
  const run = (world: StockWorld, rows: unknown[], more: Args = {}) =>
    write(world, importing.run, { rows, first: true, ...more });
  const check = async (world: StockWorld, rows: unknown[]) =>
    (await read(world, importing.check, { rows })).items as {
      line: number;
      place?: string;
      lot?: string;
      problem?: { code: string; values?: object };
      waits?: { code: string; values?: object };
    }[];
  /** The usual pallet of a product, which imported ones get. */
  const sized = (world: StockWorld, more: Args = {}) =>
    world.t.run((ctx) =>
      ctx.db.insert("stockProducts", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        productId: world.products.film,
        palletWidthMm: 1_100,
        palletDepthMm: 1_000,
        palletHeightMm: 1_000,
        unitCost: 3,
        supplierName: "Mill",
        ...stampsOf(world),
        ...more,
      }),
    );

  it("says for each row what would happen, and changes nothing", async () => {
    const world = await createStockWorld();
    await sized(world);
    await world.pallet({ at: ["A01", 0, 0], lot: "OLD" });
    const items = await check(
      world,
      rowsOf(
        "film,100,2,new,,a01",
        "Film roll,100,4,NEW,,A01",
        "Film roll,100,3,NEW,,A02",
        "Film roll,100,1,NEW,,OUT",
        "Label roll,50,1,NEW,,",
        "Label roll,50,1,LBL,,DRY",
        "Paper,50,1,,,",
        "Film roll,50,1,,,B01",
        "Film roll,50,1,,,",
      ),
    );
    expect(items.map(({ line }) => line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(items[0]).toMatchObject({ place: "A01", lot: "NEW" });
    // Five were free, and the row above takes two of them.
    expect(items[1]!.waits).toEqual({
      code: "ROW_ONLY_FIT",
      values: { place: "A01", free: 3 },
    });
    expect(items[2]!.waits).toMatchObject({
      code: "ROW_ONLY_FIT",
      values: { free: 2 },
    });
    expect(items[3]!.waits).toMatchObject({ code: "PLACE_FOR_BOOKED" });
    expect(items[4]!.problem).toEqual({
      code: "LOT_OTHER_PRODUCT",
      values: { lot: "NEW", product: "Film roll" },
    });
    expect(items[5]!.waits).toMatchObject({ code: "ROW_WITHOUT_SIZE" });
    expect(items[6]!.problem).toMatchObject({ code: "ROW_PRODUCT_UNKNOWN" });
    // A place of the other building is no place here.
    expect(items[7]!.problem).toEqual({
      code: "ROW_PLACE_UNKNOWN",
      values: { place: "B01", building: "Building A" },
    });
    expect(items[8]).toMatchObject({ lot: expect.stringMatching(/^FR-/) });
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(1);
    expect(await world.rows("stockLots")).toHaveLength(0);
  });

  it("asks for dates that belong to the lot", async () => {
    const world = await createStockWorld();
    await sized(world, { shelfLifeDays: 100 });
    await world.t.run(async (ctx) => {
      for (const [code, expiresOn] of [
        ["DATED", "2030-01-31"],
        ["PLAIN", undefined],
      ] as const)
        await ctx.db.insert("stockLots", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          productId: world.products.film,
          code,
          codeKey: code,
          receivedOn: today,
          ...(expiresOn ? { expiresOn } : {}),
          ...stampsOf(world),
        });
    });
    const items = await check(
      world,
      rowsOf(
        "Film roll,1,1,FRESH,,",
        "Film roll,1,1,DATED,,",
        "Film roll,1,1,DATED,01/02/2030,",
        "Film roll,1,1,PLAIN,01/02/2030,",
        "Film roll,1,1,FRESH,01/02/2573,",
      ),
    );
    expect(items.map(({ problem }) => problem?.code)).toEqual([
      "LOT_DATE_NEEDED",
      undefined,
      "LOT_OTHER_DATE",
      "LOT_WITHOUT_DATE",
      undefined,
    ]);
    expect(items[1]).toMatchObject({ expiresOn: "2030-01-31" });
    expect(items[4]).toMatchObject({ expiresOn: "2030-02-01" });
  });

  it("gives a new lot one date, whatever its rows say", async () => {
    const world = await createStockWorld();
    await sized(world);
    const rows = rowsOf("Film roll,1,1,Q1,,", "Film roll,1,1,Q1,2030-01-31,");
    const [first, second] = await check(world, rows);
    expect(first!.problem).toBeUndefined();
    expect(second!.problem?.code).toBe("LOT_WITHOUT_DATE");
    expect(await run(world, rows)).toMatchObject({
      value: {
        error: { code: "LOT_WITHOUT_DATE", values: { lot: "Q1", line: 3 } },
      },
    });
    expect(await world.rows("stockLots")).toHaveLength(0);
  });

  it("makes up another lot when two products have the same initials", async () => {
    const world = await createStockWorld();
    await sized(world);
    await world.t.run((ctx) =>
      ctx.db.patch(world.products.label, { name: "Foil red" }),
    );
    const rows = rowsOf(
      "Film roll,1,1,,,",
      "Foil red,1,1,,,",
      "Foil red,2,1,,,",
      "Film roll,1,1,,2030-01-31,",
    );
    const items = await check(world, rows);
    expect(items.map(({ problem }) => problem)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    const first = items[0]!.lot!;
    expect(items.map(({ lot }) => lot)).toEqual([
      first,
      `${first}-2`,
      `${first}-2`,
      `${first}-3`,
    ]);
    expectWritten(await run(world, rows));
    expect(await world.rows("stockLots")).toHaveLength(3);
  });

  it("asks each row without a lot for its own date", async () => {
    const world = await createStockWorld();
    await sized(world, { shelfLifeDays: 90 });
    // In whatever order they come.
    const items = await check(
      world,
      rowsOf("Film roll,1,1,,2030-01-31,", "Film roll,1,1,,,"),
    );
    expect(items.map(({ problem }) => problem)).toEqual([
      undefined,
      { code: "LOT_DATE_NEEDED" },
    ]);
  });

  it("makes the pallets with their lot, on the place or waiting", async () => {
    const world = await createStockWorld();
    await sized(world);
    expectWritten(
      await run(
        world,
        rowsOf(
          "Film roll,100,2,NEW,,A01",
          "Film roll,80,2,NEW,,A01",
          "Film roll,60,3,NEW,,A02",
          "Label roll,50,1,LBL,,",
        ),
      ),
    );
    const pallets = await world.rows("finishedGoodsPallets");
    expect(pallets.map(({ status, quantity }) => [status, quantity])).toEqual([
      ["STORED", 100],
      ["STORED", 100],
      ["STORED", 80],
      ["STORED", 80],
      ["AWAITING_PLACEMENT", 60],
      ["AWAITING_PLACEMENT", 60],
      ["AWAITING_PLACEMENT", 60],
      ["AWAITING_MEASUREMENT", 50],
    ]);
    // Two rows on one place take different positions.
    const slots = (await world.rows("finishedGoodsPlacements")).map((row) =>
      "slot" in row ? JSON.stringify(row.slot) : "",
    );
    expect(new Set(slots).size).toBe(4);
    const lots = await world.rows("stockLots");
    expect(lots).toMatchObject([
      { code: "NEW", unitCost: 3, supplierName: "Mill" },
      { code: "LBL" },
    ]);
    expect(pallets[0]).toMatchObject({ lot: "NEW", lotId: lots[0]!._id });
    expect(await world.rows("stockHistory")).toMatchObject([
      {
        kind: "RECEIVED",
        reason: "OPENING_STOCK",
        text: { key: "counts.imported", values: { pallets: 8 } },
      },
    ]);
  });

  it("goes on after a failure without making anything twice", async () => {
    const world = await createStockWorld();
    await sized(world);
    const parts = importParts(rowsOf("Film roll,10,30,BIG,,"));
    expect(parts).toHaveLength(2);
    const send = (i: number) =>
      run(world, parts[i]!, { first: i === 0, requestId: `import-1-${i}` });
    const first = expectWritten(await send(0));
    // The answer got lost, so the browser sends the part again.
    expect(expectWritten(await send(0))).toBe(first);
    expectWritten(await send(1));
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(30);
    expect(await world.rows("stockLots")).toHaveLength(1);
    const history = await world.rows("stockHistory");
    expect(history.map(({ text }) => text.key)).toEqual([
      "counts.imported",
      "counts.importedMore",
    ]);
  });

  it("refuses a part as a whole and names the row", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    const good = rowsOf("Film roll,10,1,,,");
    expectRefused(await run(world, []), "NOTHING_TO_IMPORT");
    expectRefused(
      await run(world, rowsOf("Film roll,10,21,,,")),
      "TOO_MANY_PALLETS",
    );
    expectRefused(
      await run(world, good, { warehouseId: world.warehouses.bravoA }),
      "BUILDING_NOT_FOUND",
    );
    expect(
      expectAllowed(
        await run(world, [...good, { ...good[0], line: 3, product: "Paper" }]),
      ),
    ).toMatchObject({
      written: false,
      error: {
        code: "ROW_PRODUCT_UNKNOWN",
        values: { product: "Paper", line: 3 },
      },
    });
    for (const pieces of [0, 1.5])
      expectRefused(await run(world, [{ ...good[0], pieces }]), "ROW_PIECES");
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(0);
  });

  it("can be taken back", async () => {
    const world = await createStockWorld();
    await sized(world);
    expectWritten(await run(world, rowsOf("Film roll,10,2,NEW,,A01")));
    expect(await undoNewest(world)).toBeNull();
    const pallets = await world.rows("finishedGoodsPallets");
    expect(pallets.every(({ retiredAt }) => retiredAt !== undefined)).toBe(
      true,
    );
    const items = await check(world, rowsOf("Film roll,10,6,NEW,,A01"));
    expect(items[0]).toMatchObject({ place: "A01" });
  });

  it("needs the right to approve", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const rows = rowsOf("Film roll,10,1,,,");
    expectDenied(await ask(world, importing.check, { rows }));
    expectDenied(await run(world, rows));
  });
});

describe("the morning summary", () => {
  const choose = (world: StockWorld, choice: Args = {}, more: Args = {}) =>
    write(world, summary.subscribe, {
      time: "07:30",
      line: true,
      email: false,
      ...choice,
      ...more,
    });

  it("keeps what each person chose for a building", async () => {
    const world = await createStockWorld();
    expect(await read(world, summary.mine)).toEqual({
      time: "08:00",
      line: false,
      email: false,
    });
    expectWritten(await choose(world));
    expectWritten(await choose(world, { email: true }));
    expect(await read(world, summary.mine)).toEqual({
      time: "07:30",
      line: true,
      email: true,
    });
    expect(await world.rows("stockSummarySubscriptions")).toHaveLength(1);
    // Somebody else, and another building, have their own.
    expect(
      await read(world, summary.mine, { buildingId: world.otherBuildingId }),
    ).toMatchObject({ line: false });
  });

  it("refuses a time that is none and a building of another warehouse", async () => {
    const world = await createStockWorld();
    await everywhere(world);
    for (const time of ["7:30", "24:00", ""])
      expectRefused(await choose(world, { time }), "TIME_INVALID");
    expectRefused(
      await choose(world, {}, { warehouseId: world.warehouses.bravoA }),
      "BUILDING_NOT_FOUND",
    );
  });

  it("needs the right to see the building", async () => {
    const world = await createStockWorld();
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.permissionCode === CODE.buildings.read)
          await ctx.db.delete(row._id);
    });
    expectDenied(await choose(world));
    for (const fn of [summary.mine, summary.preview, settings.setup])
      expectDenied(await ask(world, fn));
    expectDenied(await ask(world, settings.get, { buildingId: undefined }));
  });

  it("says nothing on a quiet day", async () => {
    const world = await createStockWorld();
    expect(await read(world, summary.preview)).toEqual({
      building: "Building A",
      day: today,
      lines: [],
      more: false,
    });
  });

  it("tells what waits for somebody", async () => {
    const world = await createStockWorld();
    const stored = await world.pallet({
      at: ["A01", 0, 0],
      lot: "OLD",
      expiresOn: addDays(today, -1),
    });
    await world.pallet({ lot: "SOON", expiresOn: addDays(today, 5) });
    await world.t.run(async (ctx) => {
      const shared = {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        ...stampsOf(world),
      };
      const here = { ...shared, buildingId: world.buildingId };
      const film = world.products.film;
      const shipment = (number: string, leavesOn: string) =>
        ctx.db.insert("stockShipments", {
          ...here,
          number,
          status: "PLANNED",
          leavesOn,
          lines: [{ productId: film, unit: "PALLETS", quantity: 1 }],
        });
      const shipmentId = await shipment("S-1", addDays(today, -1));
      await shipment("S-2", addDays(today, 3));
      await ctx.db.insert("stockShipmentPallets", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        shipmentId,
        palletId: stored as Id<"finishedGoodsPallets">,
        byHand: false,
        active: true,
        createdAt: Date.now(),
        createdByUserId: world.userA,
      });
      await ctx.db.insert("stockDeliveries", {
        ...here,
        number: "D-1",
        status: "EXPECTED",
        supplierName: "Mill",
        expectedOn: today,
        lines: [],
      });
      await ctx.db.insert("stockMinimums", {
        ...here,
        productId: world.products.label,
        least: 10,
      });
    });
    expect((await read(world, summary.preview)).lines).toEqual([
      { key: "toLoad", values: { count: 1, late: 1 } },
      { key: "short", values: { count: 1 } },
      { key: "deliveries", values: { count: 1, from: "Mill" } },
      { key: "waiting", values: { count: 1 } },
      { key: "expired", values: { count: 1, lots: "OLD" } },
      { key: "expiring", values: { count: 1, days: 30 } },
      { key: "low", values: { count: 1, products: "Label roll" } },
    ]);
  });
});
