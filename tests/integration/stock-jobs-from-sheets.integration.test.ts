/** Old paper sheets become pallets: all sheets of a job in one tap, or none. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as jobsFromSheets from "../../convex/stock/jobsFromSheets";
import * as packing from "../../convex/stock/packing";
import * as reports from "../../convex/stock/reports";
import * as storing from "../../convex/stock/storing";
import { dashboardRows } from "../fixtures/dashboard-world";
import { expectRefused } from "../fixtures/domain-results";
import {
  LEAVES,
  oldSheetsWorld,
  onSheet,
  thaiDay,
  type OldSheetsWorld,
} from "../fixtures/old-sheets";
import { DAY, expectAllowed, expectWritten } from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type JobId = Id<"stockPackJobs">;
interface Converted {
  readonly documentId: JobId;
  readonly historyId: Id<"stockHistory">;
  readonly palletIds: readonly PalletId[];
}

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());
const later = (minutes = 1) =>
  void vi.setSystemTime(Date.now() + minutes * 60_000);

const converted = (answer: unknown) => {
  expectWritten(answer);
  return expectAllowed(answer) as unknown as Converted;
};
const undo = (world: OldSheetsWorld, historyId: string) =>
  world.ask(history.undo, { historyId });

/** Three sheets of one job, in three spots, scanned on three days. */
async function threeSheets() {
  const world = await oldSheetsWorld();
  const ids = [
    await world.sheet({ at: "A02", days: 12 }),
    await world.sheet({ at: "SH1", days: 11 }),
    await world.sheet({ at: "A01", days: 10 }),
  ];
  return { world, ids };
}

describe("three sheets of one job", () => {
  it("become three pallets of one job in one tap", async () => {
    const { world, ids } = await threeSheets();
    const { documentId, palletIds } = converted(await world.convert());

    expect(palletIds).toHaveLength(3);
    expect(await world.get(documentId)).toMatchObject({
      number: "FO-1",
      numberKey: "FO-1",
      source: "SHEET",
      deliveryOn: LEAVES,
      ordered: 3_000,
      perPallet: 1_000,
      here: 3_000,
      palletsHere: 3,
      left: 0,
      status: "OPEN",
      productText: "Film roll",
      productBarcode: "FILM",
      firstPackedAt: Date.now() - 12 * DAY,
    });
    // In the order of the spots: A01, A02, SH1.
    const pallets = await Promise.all(palletIds.map((id) => world.get(id)));
    expect(pallets).toEqual(
      [10, 12, 11].map((days, i) =>
        expect.objectContaining({
          code: `P-00000${i + 1}`,
          quantity: 1_000,
          status: "AWAITING_PLACEMENT",
          waitingBuildingId: world.buildingId,
          packedAt: Date.now() - days * DAY,
          arrivedAt: Date.now() - days * DAY,
          ofJob: true,
        }),
      ),
    );
    expect(pallets.every((pallet) => !pallet!.placementId)).toBe(true);
    const lines = await world.rows("stockPalletLines");
    expect(lines.map(({ palletId, no }) => [palletId, no])).toEqual(
      palletIds.map((id, i) => [id, i + 1]),
    );
    const [inA02, inSh1, inA01] = await Promise.all(
      ids.map((id) => world.get(id)),
    );
    expect([inA01, inA02, inSh1]).toEqual(
      palletIds.map((palletId) =>
        expect.objectContaining({
          palletId,
          voided: true,
          voidReason: "ON_PALLET",
          voidedAt: Date.now(),
          version: 2,
        }),
      ),
    );
  });

  it("show their stickers in the order they were made", async () => {
    const { world } = await threeSheets();
    const { palletIds } = converted(await world.convert());
    const page = expectAllowed(
      await world.ask(packing.stickers, { palletIds }),
    ) as unknown as {
      pallets: { pieces: number; job: { number: string; no: number } }[];
    };
    expect(page.pallets.map(({ pieces, job }) => [job.number, job.no, pieces]))
      // Each says its job, its number there, and its pieces.
      .toEqual([1, 2, 3].map((no) => ["FO-1", no, 1_000]));
  });

  it("are in the book once, and the day's number counts the pallets", async () => {
    const { world } = await threeSheets();
    const { documentId } = converted(await world.convert());
    expect(await world.rows("stockHistory")).toEqual([
      expect.objectContaining({
        kind: "RECEIVED",
        text: {
          key: "pallets.fromSheets",
          values: { pallets: 3, product: "Film roll", job: "FO-1" },
        },
        fromSheets: documentId,
        buildingId: world.buildingId,
      }),
    ]);
    expect(await world.rows("stockDailyFlow")).toEqual([
      expect.objectContaining({
        day: thaiDay(0),
        kind: "RECEIVED",
        pallets: 3,
        pieces: 3_000,
      }),
    ]);
  });

  it("count as one job on the day of the first sheet, until it is undone", async () => {
    const { world } = await threeSheets();
    const days = async () =>
      (await world.rows("finishedGoodsDailyStats"))
        .filter(({ jobsIn }) => jobsIn > 0)
        .map((row) => [row.businessDate, row.customerId ?? "all", row.jobsIn])
        .sort();
    const onPaper = await days();
    const { documentId, historyId } = converted(await world.convert());
    const { customerId } = (await world.get(documentId))!;
    const first = thaiDay(-12);
    expect(await days()).toEqual(
      [
        [first, "all", 1],
        [first, customerId, 1],
      ].sort(),
    );
    later();
    expectWritten(await undo(world, historyId));
    expect(await days()).toEqual(onPaper);
  });

  it("are told apart from new goods in the report of in and out", async () => {
    const { world } = await threeSheets();
    const cameIn = async () => {
      const { weeks, fromSheets } = expectAllowed(
        await world.ask(reports.flow, { buildingId: world.buildingId }),
      ) as unknown as { weeks: { in: number }[]; fromSheets: number };
      return [weeks.at(-1)!.in, fromSheets];
    };
    expect(await cameIn()).toEqual([0, 0]);
    const { historyId } = converted(await world.convert());
    expectWritten(
      await world.ask(handling.addPallets, {
        buildingId: world.buildingId,
        productId: world.products.film,
        ...{ pieces: 500, piecesPerPallet: 500 },
      }),
    );
    expect(await cameIn()).toEqual([3_500, 3_000]);
    expectWritten(await undo(world, historyId));
    expect(await cameIn()).toEqual([500, 0]);
  });

  it("answers the same request twice with the same pallets", async () => {
    const { world } = await threeSheets();
    const args = { ...(await world.args()), requestId: "one-tap" };
    const first = converted(await world.ask(jobsFromSheets.convert, args));
    later();
    const second = converted(await world.ask(jobsFromSheets.convert, args));
    expect(second).toEqual({ ...first, replayed: true });
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(3);
  });

  it("tells the second person which pallets they have by now", async () => {
    const { world } = await threeSheets();
    const args = await world.args();
    const { documentId } = converted(await world.convert());
    const answer = await world.ask(jobsFromSheets.convert, args);
    expectRefused(answer, "SHEET_HAS_A_PALLET");
    expect(expectAllowed(answer)).toMatchObject({
      error: {
        values: {
          number: "FO-1",
          pallets: "P-000001–P-000003",
          jobId: documentId,
        },
      },
    });
    expect(await world.rows("stockPackJobs")).toHaveLength(1);
    expect(await world.seen()).toMatchObject({
      number: "FO-1",
      job: { id: documentId, codes: "P-000001–P-000003" },
      sheets: [],
      count: 0,
    });
  });
});

describe("the page of the sheets", () => {
  it("shows them as somebody walks to them, however the number is typed", async () => {
    const { world } = await threeSheets();
    await world.sheet({ number: "fo -1", at: "B01" });
    await world.sheet({ number: "FO-2" });
    const page = (await world.seen(" fo-1 "))!;
    expect(page.sheets.map(({ spot }) => spot)).toEqual([
      ...["A01", "A02", "SH1"],
      "B01",
    ]);
    expect(page).toMatchObject({ job: null, count: 4, most: 50 });
    expect(page.sheets[0]).toMatchObject({
      quantity: 3_000,
      factoryQuantity: 1_000,
      deliveryOn: LEAVES,
      customer: { id: world.customerId, name: "Siam Print" },
      barcode: "FILM",
      partName: "Film roll",
    });
  });

  it("finds a product by the customer's own number", async () => {
    const world = await oldSheetsWorld();
    await world.world.t.run((ctx) =>
      ctx.db.patch(world.products.film, {
        customerId: world.customerId,
        customerPartNo: "SP-77",
        customerPartKey: "SP-77",
      }),
    );
    await world.sheet({ productBarcodeText: "sp-77" });
    expect((await world.seen())!.sheets[0]!.productIds).toEqual([
      world.products.film,
    ]);
  });

  const part = {
    customerPartNo: "SP-77",
    customerPartKey: "SP-77",
  };

  it("is not blocked by archived products with the same part number", async () => {
    const world = await oldSheetsWorld();
    const own = { ...part, customerId: world.customerId };
    await world.world.t.run(async (ctx) => {
      const { _id, _creationTime, ...film } = (await ctx.db.get(
        world.products.film,
      ))!;
      for (const sku of ["OLD-1", "OLD-2"])
        await ctx.db.insert("finishedGoodsProducts", {
          ...{ ...film, ...own, sku },
          status: "ARCHIVED",
        });
      await ctx.db.patch(world.products.film, own);
    });
    await world.sheet({ productBarcodeText: "SP-77" });
    expect((await world.seen())!.sheets[0]!.productIds).toEqual([
      world.products.film,
    ]);
  });

  it("does not match the name of a sheet that has a code", async () => {
    const world = await oldSheetsWorld();
    await world.world.t.run((ctx) =>
      ctx.db.patch(world.products.film, {
        ...part,
        customerId: world.customerId,
      }),
    );
    await world.sheet({ productBarcodeText: "OTHER", partName: "SP-77" });
    expect((await world.seen())!.sheets[0]!.productIds).toEqual([]);
  });

  it.each(["", "   ", "x".repeat(500)])(
    "has nothing for the number %j",
    async (number) => {
      const world = await oldSheetsWorld();
      expect(await world.seen(number)).toBeNull();
    },
  );
});

describe("what a sheet does not say is never guessed", () => {
  it("without a product, it asks for one, and the sheets stay", async () => {
    const world = await oldSheetsWorld();
    await world.sheet({ productBarcodeText: "4711", without: ["partName"] });
    expect((await world.seen())!.sheets[0]!.productIds).toEqual([]);
    const gone = await world.convert("FO-1", {
      ordered: 1_000,
      productId: (await world.world.t.run((ctx) =>
        ctx.db.insert("finishedGoodsProducts", {
          ...{ orgId: world.orgA, warehouseId: world.warehouses.alphaA },
          ...{ sku: "OLD", name: "Old", unit: "pcs", storageFormat: "PALLET" },
          ...{ storageCondition: "ANY", status: "ARCHIVED" },
          ...{ createdAt: 1, createdByUserId: world.userA },
          ...{ updatedAt: 1, updatedByUserId: world.userA },
        }),
      )) as string,
    });
    expectRefused(gone, "PRODUCT_NOT_FOUND");
    expect((await world.seen())!.count).toBe(1);
  });

  it("without a customer the app knows, it asks for one", async () => {
    const world = await oldSheetsWorld();
    await world.sheet({ customer: "Somebody Else" });
    await world.sheet({ without: ["customer"] });
    const page = (await world.seen())!;
    expect(
      page.sheets.map(({ customer, customerText }) => [customer, customerText]),
    ).toEqual([
      [null, "Somebody Else"],
      [null, ""],
    ]);
    // The person chose the one that it is.
    const { documentId } = converted(await world.convert());
    expect(await world.get(documentId)).toMatchObject({
      customerId: world.customerId,
    });
  });

  it("does not offer a customer that was archived", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    await world.world.t.run((ctx) =>
      ctx.db.patch(world.customerId, { status: "ARCHIVED" }),
    );
    expect((await world.seen())!.sheets[0]).toMatchObject({
      customer: null,
      customerText: "Siam Print",
    });
    expectRefused(await world.convert(), "JOB_CUSTOMER_NEEDED");
  });

  it.each([
    ["none", { without: ["factoryQuantity"] }],
    ["more than the whole job", { factoryQuantity: 9_000 }],
    ["half a piece", { factoryQuantity: 1_000.5 }],
  ] as const)(
    "with %s on its pallet, somebody types the pieces",
    async (_, said) => {
      const world = await oldSheetsWorld();
      await world.sheet();
      const id = await world.sheet({ at: "A02", ...said });
      expectRefused(await world.convert(), "PIECES_INVALID");
      const args = await world.args("FO-1", { ordered: 1_800 });
      const { palletIds } = converted(
        await world.ask(jobsFromSheets.convert, {
          ...args,
          sheets: args.sheets.map((sheet) =>
            sheet.id === id ? { ...sheet, pieces: 800 } : sheet,
          ),
        }),
      );
      expect((await world.get(palletIds[1]!))!.quantity).toBe(800);
    },
  );

  it("does not take pieces for a sheet that says them", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    const args = await world.args("FO-1", { ordered: 900 });
    const typed = args.sheets.map((sheet) => ({ ...sheet, pieces: 900 }));
    expectRefused(
      await world.ask(jobsFromSheets.convert, { ...args, sheets: typed }),
      "SHEETS_CHANGED",
    );
  });

  it.each([
    ["no day", { without: ["deliveryDate"] }],
    ["a day of three years ago", { deliveryDate: onSheet(thaiDay(-1_100)) }],
    ["a day nobody can read", { deliveryDate: "soon" }],
  ] as const)("with %s, somebody chooses the day", async (_, said) => {
    const world = await oldSheetsWorld();
    await world.sheet(said);
    expect((await world.seen())!.sheets[0]!.deliveryOn).toBeNull();
    const day = thaiDay(5);
    const { documentId } = converted(
      await world.convert("FO-1", { deliveryOn: day, ordered: 1_000 }),
    );
    expect(await world.get(documentId)).toMatchObject({ deliveryOn: day });
  });

  it("keeps a day that has passed: the job is late, not new", async () => {
    const world = await oldSheetsWorld();
    await world.sheet({ deliveryDate: onSheet(thaiDay(-4)) });
    expectRefused(
      await world.convert("FO-1", { ordered: 1_000 }),
      "DATE_INVALID",
    );
    converted(
      await world.convert("FO-1", { deliveryOn: thaiDay(-4), ordered: 1_000 }),
    );
  });

  it("without its place, the pallet waits in its building", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    await world.world.t.run((ctx) =>
      ctx.db.patch(world.places.A01.id, { status: "INACTIVE" }),
    );
    const [seen] = (await world.seen())!.sheets;
    // What the sheet says can still be read.
    expect(seen).toMatchObject({ spotId: null, spot: "", place: "A01" });
    const { palletIds } = converted(
      await world.convert("FO-1", { ordered: 1_000 }),
    );
    expect(await world.get(palletIds[0]!)).toMatchObject({
      waitingBuildingId: world.buildingId,
    });
  });

  it("without a building, somebody says in which one it is", async () => {
    const world = await oldSheetsWorld();
    await world.sheet({ at: "A01" });
    await world.sheet({ at: null });
    const page = (await world.seen())!;
    expect(page.sheets.map(({ buildingId, place }) => [buildingId, place]))
      // The one without a spot comes at the end.
      .toEqual([
        [world.buildingId, "A01"],
        [null, "By the door"],
      ]);
    expect(page.buildings.map(({ name }) => name)).toEqual([
      "Building A",
      "Building B",
    ]);
    const more = { ordered: 2_000 };
    expectRefused(await world.convert("FO-1", more), "BUILDING_NOT_FOUND");
    const { palletIds } = converted(
      await world.convert("FO-1", {
        ...more,
        buildingId: world.otherBuildingId,
      }),
    );
    const pallets = await Promise.all(palletIds.map((id) => world.get(id)));
    expect(pallets.map((pallet) => pallet!.waitingBuildingId)).toEqual([
      world.buildingId,
      world.otherBuildingId,
    ]);
  });

  it("asks for the lot of a product with dates, and leaves the sheets", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    await world.world.t.run(async (ctx) => {
      const [row] = await ctx.db.query("stockProducts").collect();
      await ctx.db.patch(row!._id, { shelfLifeDays: 90 });
    });
    expectRefused(
      await world.convert("FO-1", { ordered: 1_000 }),
      "LOT_NEEDED",
    );
    expect((await world.seen())!.count).toBe(1);
  });
});

describe("sheets that disagree", () => {
  it("shows both days, and takes only one of them", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    const other = thaiDay(9);
    await world.sheet({ at: "A02", deliveryDate: onSheet(other) });
    const page = (await world.seen())!;
    expect(page.sheets.map((sheet) => sheet.deliveryOn)).toEqual([
      LEAVES,
      other,
    ]);
    const more = { ordered: 2_000 };
    expectRefused(
      await world.convert("FO-1", { ...more, deliveryOn: thaiDay(5) }),
      "DATE_INVALID",
    );
    const { documentId } = converted(
      await world.convert("FO-1", { ...more, deliveryOn: other }),
    );
    expect((await world.get(documentId))!.deliveryOn).toBe(other);
  });

  it("prints a production day only when no sheet says another", async () => {
    const world = await oldSheetsWorld();
    const [day, other] = [thaiDay(-20), thaiDay(-19)];
    const printed = async (number: string) => {
      const { palletIds } = converted(
        await world.convert(number, { ordered: 2_000 }),
      );
      const page = expectAllowed(
        await world.ask(packing.stickers, { palletIds }),
      ) as unknown as { pallets: { job: { madeOn: string | null } }[] };
      return page.pallets.map(({ job }) => job.madeOn);
    };
    await world.sheet({ manufacturingDate: onSheet(day) });
    await world.sheet({ at: "A02" });
    expect(await printed("FO-1")).toEqual([day, day]);
    const two = { number: "FO-2" };
    await world.sheet({ ...two, manufacturingDate: onSheet(day) });
    await world.sheet({
      ...{ ...two, at: "A02" },
      manufacturingDate: onSheet(other),
    });
    expect(await printed("FO-2")).toEqual([null, null]);
  });

  it("prints no production day that is later than today", async () => {
    const world = await oldSheetsWorld();
    await world.sheet({ manufacturingDate: onSheet(thaiDay(2)) });
    const { documentId } = converted(
      await world.convert("FO-1", { ordered: 1_000 }),
    );
    expect(await world.get(documentId)).not.toHaveProperty("madeOn");
  });

  it("shows both customers", async () => {
    const world = await oldSheetsWorld();
    const other = await world.world.t.run((ctx) =>
      dashboardRows(ctx, world.world).customer("LANNA", "Lanna Box"),
    );
    await world.sheet();
    await world.sheet({ at: "A02", customer: "Lanna Box" });
    expect((await world.seen())!.sheets.map((one) => one.customer!.id)).toEqual(
      [world.customerId, other],
    );
    const { documentId } = converted(
      await world.convert("FO-1", { ordered: 2_000, customerId: other }),
    );
    expect((await world.get(documentId))!.customerId).toBe(other);
  });

  it("takes the total of the sheets or what is here, nothing else", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    await world.sheet({ at: "A02" });
    expectRefused(
      await world.convert("FO-1", { ordered: 2_500 }),
      "PIECES_INVALID",
    );
    // One more pallet is still to come.
    const { documentId, historyId } = converted(await world.convert());
    expect(await world.get(documentId)).toMatchObject({
      ordered: 3_000,
      here: 2_000,
    });
    expect((await world.get(documentId))!.orderedFirst).toBeUndefined();
    later();
    expectWritten(await undo(world, historyId));
    // Or this is all there will be.
    const all = converted(await world.convert("FO-1", { ordered: 2_000 }));
    expect(await world.get(all.documentId)).toMatchObject({
      ordered: 2_000,
      orderedFirst: 3_000,
      here: 2_000,
    });
  });
});

describe("a job with one shipped and two open sheets", () => {
  it("goes over with what is here, and the shipped sheet stays", async () => {
    const { world, ids } = await threeSheets();
    const [first, ...open] = ids;
    expectWritten(
      await world.ask(jobShipments.shipJobScans, {
        ids: [first],
        expectedVersions: [{ id: first, version: 1 }],
      }),
    );
    later();
    const page = (await world.seen())!;
    expect(page.sheets.map(({ id }) => id).sort()).toEqual([...open].sort());
    expect(page.gone).toEqual({ sheets: 1, pieces: 1_000 });
    // 1,000 of the 3,000 are gone: nobody has to make them again.
    expectRefused(await world.convert(), "PIECES_INVALID");
    const { documentId } = converted(
      await world.convert("FO-1", { ordered: 2_000 }),
    );
    expect(await world.get(documentId)).toMatchObject({
      ordered: 2_000,
      orderedFirst: 3_000,
      here: 2_000,
      palletsHere: 2,
      deliveryOn: LEAVES,
    });
    const shipped = (await world.get(first!))!;
    expect(shipped.voided).toBeUndefined();
    expect(shipped.shippedAt).toBeDefined();
    // It cannot come back to stock beside its pallets.
    expectRefused(
      await world.ask(jobShipments.returnJobScansToStock, {
        ids: [first],
        expectedVersions: [{ id: first, version: 2 }],
      }),
      "JOB_ON_PALLETS",
    );
  });
});

describe("all sheets of the job, or none", () => {
  it("refuses while there is one more than somebody saw", async () => {
    const { world } = await threeSheets();
    const args = await world.args();
    await world.sheet({ at: "B01" });
    expectRefused(
      await world.ask(jobsFromSheets.convert, args),
      "SHEETS_CHANGED",
    );
    expect(await world.rows("finishedGoodsPallets")).toEqual([]);
    expect(await world.rows("stockPackJobs")).toEqual([]);
  });

  it("refuses when a sheet was corrected or left meanwhile", async () => {
    const { world, ids } = await threeSheets();
    const args = await world.args();
    await world.patch(ids[0]!, { version: 2 });
    expectRefused(
      await world.ask(jobsFromSheets.convert, args),
      "SHEETS_CHANGED",
    );
    await world.patch(ids[0]!, { version: 1, shippedAt: Date.now() });
    expectRefused(
      await world.ask(jobsFromSheets.convert, args),
      "SHEETS_CHANGED",
    );
  });

  it("refuses a sheet of another job, and one that is named twice", async () => {
    const { world } = await threeSheets();
    const other = await world.sheet({ number: "FO-2" });
    const args = await world.args();
    for (const id of [other, args.sheets[0]!.id])
      expectRefused(
        await world.ask(jobsFromSheets.convert, {
          ...args,
          sheets: [...args.sheets.slice(1), { id, version: 1 }, args.sheets[1]],
        }),
        "SHEETS_CHANGED",
      );
  });

  it("says so when the job has no sheets here", async () => {
    const { world } = await threeSheets();
    const args = await world.args();
    expectRefused(
      await world.ask(jobsFromSheets.convert, { ...args, number: "FO-9" }),
      "NO_SHEETS_HERE",
    );
  });

  it("needs the right to handle goods and to change sheets", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    const args = await world.args("FO-1", { ordered: 1_000 });
    await world.world.t.run(async (ctx) => {
      const rows = await ctx.db.query("rolePermissions").collect();
      for (const row of rows)
        if (row.permissionCode === "finishedGoods.scanRecords.update")
          await ctx.db.delete(row._id);
    });
    expect(await world.seen()).toBeNull();
    expectRefused(await world.ask(jobsFromSheets.convert, args), "NOT_ALLOWED");
  });
});

describe("where the pallets are", () => {
  it("lists them in their order, with the spots of the sheets", async () => {
    const { world } = await threeSheets();
    const { historyId, palletIds } = converted(await world.convert());
    const row = (i: number, spot: "A01" | "A02" | "SH1") => ({
      id: palletIds[i],
      code: `P-00000${i + 1}`,
      pieces: 1_000,
      ...{ building: "A", spot, spotId: world.places[spot].id, place: spot },
      waits: true,
    });
    const job = async () => (await world.seen())!.job;
    expect(await job()).toMatchObject({
      pallets: [row(0, "A01"), row(1, "A02"), row(2, "SH1")],
      undo: historyId,
    });
    later();
    expectWritten(
      await world.ask(handling.putAway, {
        buildingId: world.buildingId,
        palletIds: [palletIds[0]],
        locationId: world.places.A01.id,
        how: "PLACE",
      }),
    );
    // One is stored, so not all of it can be taken back any more.
    expect(await job()).toMatchObject({
      pallets: [{ waits: false }, { waits: true }, { waits: true }],
      undo: null,
    });
  });

  it("offers the spot of the old sheet first", async () => {
    const { world } = await threeSheets();
    const { palletIds } = converted(await world.convert());
    const suggest = async (palletId: PalletId, more: object = {}) =>
      expectAllowed(
        await world.ask(storing.suggest, { palletId, ...more }),
      ) as unknown as { spot: { id: string; code: string } };
    for (const [i, code] of ["A01", "A02", "SH1"].entries()) {
      const { spot } = await suggest(palletIds[i]!);
      expect(spot.code).toBe(code);
      expect(
        expectAllowed(
          await world.ask(storing.spotFor, {
            palletId: palletIds[i]!,
            spot: spot.id,
          }),
        ),
      ).toMatchObject({ spot: { code, refused: null } });
    }
    // Somebody passed it over: then the best one, as for any pallet.
    const { spot } = await suggest(palletIds[1]!, {
      skip: [world.places.A02.id],
    });
    expect(spot.code).not.toBe("A02");
    // Once it was stored, the old sheet has no say any more.
    expectWritten(
      await world.ask(handling.putAway, {
        buildingId: world.buildingId,
        palletIds: [palletIds[1]],
        locationId: world.places.A01.id,
        how: "PLACE",
      }),
    );
    expect((await world.get(palletIds[1]!))!.status).toBe("STORED");
  });
});

describe("undo", () => {
  it("takes all pallets away and brings all sheets back as they were", async () => {
    const { world, ids } = await threeSheets();
    const sheets = () => Promise.all(ids.map((id) => world.get(id)));
    const before = await sheets();
    const { documentId, historyId, palletIds } = converted(
      await world.convert(),
    );
    later();
    expectWritten(await undo(world, historyId));
    const plain = (rows: Awaited<ReturnType<typeof sheets>>) =>
      rows.map((row) => ({
        ...row,
        ...{ version: 0, updatedAt: 0, updatedByUserId: "" },
      }));
    const after = await sheets();
    expect(plain(after)).toEqual(plain(before));
    // Whoever has one open hears that something happened to it.
    expect(after.map((row) => row!.version)).toEqual([3, 3, 3]);
    for (const id of palletIds)
      expect(await world.get(id)).toMatchObject({ retirementKind: "UNDONE" });
    const job = (await world.get(documentId))!;
    expect(job).toMatchObject({
      status: "CLOSED",
      closedBecause: "CANCELLED",
      ...{ here: 0, palletsHere: 0 },
    });
    expect(job.numberKey).toBeUndefined();
    expect((await world.seen())!).toMatchObject({ job: null, count: 3 });
    expect(await world.rows("stockDailyFlow")).toEqual([
      expect.objectContaining({ pallets: 0, pieces: 0 }),
    ]);
    // And again, with new numbers: no sticker is used twice.
    const again = converted(await world.convert());
    expect((await world.get(again.palletIds[0]!))!.code).toBe("P-000004");
  });

  it("is refused once somebody stored one of the pallets", async () => {
    const { world, ids } = await threeSheets();
    const { historyId, palletIds } = converted(await world.convert());
    later();
    expectWritten(
      await world.ask(handling.putAway, {
        buildingId: world.buildingId,
        palletIds: [palletIds[0]],
        locationId: world.places.A01.id,
        how: "PLACE",
      }),
    );
    expectRefused(await undo(world, historyId), "CHANGED_SINCE");
    expect((await world.get(ids[0]!))!.voided).toBe(true);
    const entry = expectAllowed(
      await world.ask(history.entry, { historyId }),
    ) as unknown as { undo: { code: string; later: { id: string } } };
    expect(entry.undo.later.id).toBeDefined();
  });

  it("is refused once the job has another pallet, until that is undone", async () => {
    const world = await oldSheetsWorld();
    await world.sheet();
    const { documentId, historyId } = converted(await world.convert());
    later();
    const packed = converted(
      await world.ask(packing.full, {
        jobId: documentId,
        buildingId: world.buildingId,
        pieces: 500,
      }),
    );
    later();
    expectRefused(await undo(world, historyId), "CHANGED_SINCE");
    expectWritten(await undo(world, packed.historyId));
    later();
    expectWritten(await undo(world, historyId));
    expect((await world.get(documentId))!.closedBecause).toBe("CANCELLED");
  });

  it("is refused once the office changed the job", async () => {
    const { world } = await threeSheets();
    const { documentId, historyId } = converted(await world.convert());
    later();
    const { updatedAt } = (await world.get(documentId))!;
    expectWritten(
      await world.ask(jobs.change, {
        jobId: documentId,
        rev: updatedAt,
        deliveryOn: thaiDay(8),
      }),
    );
    expectRefused(await undo(world, historyId), "CHANGED_SINCE");
  });

  it("is refused twice", async () => {
    const { world } = await threeSheets();
    const { historyId } = converted(await world.convert());
    later();
    expectWritten(await undo(world, historyId));
    expectRefused(await undo(world, historyId), "UNDONE_ALREADY");
  });

  it("of sheets in two buildings takes both back, from either book", async () => {
    for (const which of [0, 1]) {
      const world = await oldSheetsWorld();
      const ids = [
        await world.sheet({ at: "A01" }),
        await world.sheet({ at: "B01" }),
      ];
      converted(await world.convert("FO-1", { ordered: 2_000 }));
      later();
      const entries = await world.rows("stockHistory");
      expect(entries.map(({ buildingId }) => buildingId)).toEqual([
        world.buildingId,
        world.otherBuildingId,
      ]);
      expectWritten(await undo(world, entries[which]!._id));
      for (const id of ids)
        expect((await world.get(id))!.voided).toBeUndefined();
      for (const row of await world.rows("stockHistory"))
        expect(row.undoneAt).toBeDefined();
      expectRefused(
        await undo(world, entries[1 - which]!._id),
        "UNDONE_ALREADY",
      );
      expect((await world.rows("stockPackJobs"))[0]!.closedBecause).toBe(
        "CANCELLED",
      );
    }
  });
});

describe("a void sheet", () => {
  it("can't be moved, corrected, shipped or deleted by its id", async () => {
    const { world, ids } = await threeSheets();
    converted(await world.convert());
    const [id] = ids;
    const chosen = { ids: [id], expectedVersions: [{ id, version: 2 }] };
    const location = { locationId: world.places.B01.id };
    for (const [fn, args] of [
      [jobScans.assignJobScanLocation, { ...chosen, location }],
      [jobScans.deleteJobScans, chosen],
      [jobShipments.shipJobScans, chosen],
      [
        jobScans.updateJobScan,
        { jobScanId: id, expectedVersion: 2, ticketPatch: { quantity: 1 } },
      ],
    ] as const)
      expectRefused(await world.ask(fn, args), "NOT_FOUND");
  });
});
