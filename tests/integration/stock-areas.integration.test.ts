/** Rows for one customer or one height, and the height read on the pole. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { StepState } from "../../convex/model/stock/flow";
import * as areas from "../../convex/stock/areas";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as storing from "../../convex/stock/storing";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
  type PlaceCode,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
interface Suggested {
  readonly spot: { id: string; code: string } | null;
  readonly none: string | null;
  readonly ownFull?: boolean;
}

let requests = 0;
/** Every place is a row of its own, named like the place. */
async function areaWorld(role?: string) {
  const world = await createStockWorld(role ? { role } : {});
  const { warehouseId, buildingId, products, places } = world;
  await usualPallet(world, products.film);
  await world.t.run(async (ctx) => {
    for (const [code, { zoneId }] of Object.entries(places))
      await ctx.db.patch(zoneId, { rowName: code });
    // Two boards of 1.2 m.
    const { load } = (await ctx.db.get(places.SH1.zoneId))!;
    await ctx.db.patch(places.SH1.zoneId, {
      maxStackHeightMm: 2_400,
      load: { ...load!, heightMm: 1_200 },
    });
  });
  const ask = (fn: unknown, args: object = {}) =>
    call(world, fn as Parameters<typeof call>[1], {
      warehouseId,
      requestId: `areas-${++requests}`,
      ...args,
    });
  const jobOf = (number: string) =>
    insertPackJob(world, number, {
      productId: products.film,
      ordered: 10_000,
      perPallet: 400,
    });
  const jobId = await jobOf("FO-1");
  const customerOf = async (job: Id<"stockPackJobs">) =>
    (await world.t.run((ctx) => ctx.db.get(job)))!.customerId;
  const packOne = async (job = jobId) =>
    (
      expectAllowed(
        await ask(packing.full, { jobId: job, buildingId, pieces: 400 }),
      ) as { palletIds: PalletId[] }
    ).palletIds[0]!;
  const suggest = async (palletId: PalletId, more: object = {}) =>
    expectAllowed(
      await call(world, storing.suggest, { warehouseId, palletId, ...more }),
    ) as unknown as Suggested;
  const spotFor = async (palletId: PalletId, more: object = {}) =>
    expectAllowed(
      await call(world, storing.spotFor, { warehouseId, palletId, ...more }),
    ) as unknown as {
      pole?: object;
      pallet: { state: string; heightMm: number | null; needsPole: boolean };
    };
  const row = (name: string, of: object) =>
    ask(areas.save, { row: { buildingId, name, ...of } });
  const rule = async (height: StepState) =>
    expectWritten(await ask(settings.save, { set: { flow: { height } } }));
  const read = (palletId: PalletId, height: string) =>
    ask(handling.setPoleHeight, { buildingId, palletId, height });
  const store = (
    palletId: PalletId,
    place: PlaceCode,
    how: "PLACE" | "RESERVE" = "PLACE",
  ) =>
    ask(handling.putAway, {
      buildingId,
      locationId: places[place].id,
      palletIds: [palletId],
      how,
    });
  const page = async () =>
    expectAllowed(await call(world, areas.get, { warehouseId })) as unknown as {
      pole: object;
      rows: {
        name: string;
        spots: number;
        customer: { id: string } | null;
        height: string | null;
      }[];
    };
  return {
    ...{ world, ask, jobOf, customerOf, packOne, suggest, spotFor, row, rule },
    ...{ read, store, page, places, jobId, buildingId },
  };
}

describe("a row for one customer", () => {
  it("comes first for that customer, and last for everybody else", async () => {
    const { world, jobOf, customerOf, packOne, suggest, row, jobId } =
      await areaWorld();
    const mine = await packOne();
    // Beside the same product, as long as no row is for anybody.
    await world.pallet({ at: ["A02", 0, 0] });
    expect((await suggest(mine)).spot?.code).toBe("A02");

    expectWritten(await row("A01", { customerId: await customerOf(jobId) }));
    const found = await suggest(mine);
    expect(found.spot?.code).toBe("A01");
    expect(found.ownFull).toBeUndefined();

    const other = await packOne(await jobOf("FO-2"));
    expectWritten(await row("A02", { customerId: await customerOf(jobId) }));
    // All other rows are nobody's, so they come before these two.
    expect(["A01", "A02"]).not.toContain((await suggest(other)).spot?.code);
  });

  it("says when it is full, and still offers and takes another spot", async () => {
    const { world, customerOf, packOne, suggest, row, store, jobId } =
      await areaWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    await world.pallet({ at: ["A02", 0, 1] });
    expectWritten(await row("A02", { customerId: await customerOf(jobId) }));
    const palletId = await packOne();
    const found = await suggest(palletId);
    expect(found).toMatchObject({ ownFull: true, none: null });
    expect(found.spot?.code).not.toBe("A02");
    expectWritten(await store(palletId, "A01"));
  });

  it("is not called full by somebody who only passed it over", async () => {
    const { places, customerOf, packOne, suggest, row, jobId } =
      await areaWorld();
    expectWritten(await row("A01", { customerId: await customerOf(jobId) }));
    const { id } = places.A01;
    const found = await suggest(await packOne(), { skip: [id], not: id });
    expect(found.spot?.code).not.toBe("A01");
    expect(found.ownFull).toBeUndefined();
  });

  it("changes nothing for a customer without one", async () => {
    const { world, jobOf, customerOf, packOne, suggest, row, jobId } =
      await areaWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    expectWritten(await row("A01", { customerId: await customerOf(jobId) }));
    const found = await suggest(await packOne(await jobOf("FO-2")));
    expect(found.spot?.code).toBe("A02");
    expect(found.ownFull).toBeUndefined();
  });
});

describe("the painted pole", () => {
  it("is not there until somebody switches it on", async () => {
    const { packOne, spotFor, read, row, suggest, world } = await areaWorld();
    const palletId = await packOne();
    expect((await spotFor(palletId)).pole).toBeUndefined();
    expectRefused(await read(palletId, "high"), "HEIGHT_OFF");
    // Nor does a row for a height count.
    await world.pallet({ at: ["A02", 0, 0] });
    expectWritten(await row("A01", { height: "middle" }));
    expect((await suggest(palletId)).spot?.code).toBe("A02");
  });

  it("sends each height to its rows, and none to a shelf that is too low", async () => {
    const { packOne, spotFor, read, row, rule, suggest, store } =
      await areaWorld();
    await rule("skip");
    expectWritten(await row("SH1", { height: "low" }));
    expectWritten(await row("A01", { height: "middle" }));
    expectWritten(await row("A02", { height: "high" }));
    const palletId = await packOne();
    // The usual size of the product, 1 m, is the middle colour.
    expect((await suggest(palletId)).spot?.code).toBe("A01");
    for (const [height, mm, spot] of [
      ["low", 900, "SH1"],
      ["high", 2_200, "A02"],
      ["middle", 1_450, "A01"],
    ] as const) {
      expectWritten(await read(palletId, height));
      expect((await spotFor(palletId)).pallet).toMatchObject({
        heightMm: mm,
        needsPole: false,
      });
      expect((await suggest(palletId)).spot?.code).toBe(spot);
    }
    expectWritten(await read(palletId, "high"));
    expectRefused(await store(palletId, "SH1"), "PALLET_TOO_HIGH");
  });

  it("measures a pallet that had no size at all", async () => {
    const { world, packOne, read, rule, suggest } = await areaWorld();
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("stockProducts").collect())
        await ctx.db.delete(row._id);
      // As the layouts plan it: 1.2 × 1 m.
      for (const { _id, load } of await ctx.db.query("storageZones").collect())
        await ctx.db.patch(_id, { load: { ...load!, widthMm: 1_200 } });
    });
    await rule("skip");
    const palletId = await packOne();
    expect((await suggest(palletId)).none).toBe("NOT_MEASURED");
    expectWritten(await read(palletId, "middle"));
    expect((await suggest(palletId)).spot).not.toBeNull();
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    expect(pallet?.status).toBe("AWAITING_PLACEMENT");
  });

  it("frees the place that was kept for it when that is too low now", async () => {
    const { world, ask, packOne, spotFor, read, rule, store } =
      await areaWorld();
    await rule("skip");
    const palletId = await packOne();
    expectWritten(await store(palletId, "SH1", "RESERVE"));
    expectWritten(await read(palletId, "low"));
    expect((await spotFor(palletId)).pallet.state).toBe("kept");
    expectWritten(await read(palletId, "high"));
    expect((await spotFor(palletId)).pallet).toMatchObject({
      state: "waits",
      heightMm: 2_200,
    });
    // Taken back, it has its place again.
    const change = await world.t.run((ctx) =>
      ctx.db.query("stockHistory").order("desc").first(),
    );
    expectWritten(await ask(history.undo, { historyId: change!._id }));
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    expect(pallet).toMatchObject({ status: "RESERVED", heightMm: 900 });
  });

  it("is asked before the first spot where it is a must", async () => {
    const { packOne, spotFor, read, rule, store } = await areaWorld();
    await rule("must");
    const palletId = await packOne();
    expect((await spotFor(palletId)).pallet.needsPole).toBe(true);
    expectRefused(await store(palletId, "A01"), "HEIGHT_FIRST");
    expectWritten(await read(palletId, "middle"));
    expectWritten(await store(palletId, "A01"));
    // It stands somewhere now, and is not measured from here any more.
    expectRefused(await read(palletId, "low"), "ALREADY_PLACED");
  });

  it("is not read on a truck, nor written twice, nor taken back once it stands", async () => {
    const { world, ask, packOne, read, rule, store } = await areaWorld();
    await rule("skip");
    const palletId = await packOne();
    expectWritten(await read(palletId, "middle"));
    expectRefused(await read(palletId, "middle"), "NOTHING_CHANGED");
    const measured = await world.t.run((ctx) =>
      ctx.db.query("stockHistory").order("desc").first(),
    );
    expectWritten(await store(palletId, "A01"));
    expectRefused(
      await ask(history.undo, { historyId: measured!._id }),
      "CHANGED_SINCE",
    );

    const onTruck = await packOne();
    expectWritten(
      await ask(loads.put, {
        buildingId: world.buildingId,
        palletIds: [onTruck],
      }),
    );
    expectRefused(await read(onTruck, "low"), "PALLET_BOOKED");
  });

  it("has the lines a business painted, one above the other", async () => {
    const { ask, page, packOne, read, rule, spotFor } = await areaWorld();
    await rule("skip");
    const pole = { low: 1_000, middle: 1_400, high: 1_900 };
    expectRefused(
      await ask(areas.save, { pole: { ...pole, middle: 1_000 } }),
      "POLE_INVALID",
    );
    expectWritten(await ask(areas.save, { pole }));
    expectRefused(await ask(areas.save, { pole }), "NOTHING_CHANGED");
    expect((await page()).pole).toEqual(pole);
    const palletId = await packOne();
    expectWritten(await read(palletId, "high"));
    expect((await spotFor(palletId)).pallet.heightMm).toBe(1_900);
  });
});

describe("the page of the rows", () => {
  it("keeps the customer when the height changes, and forgets an empty row", async () => {
    const { world, page, row, customerOf, jobId, buildingId } =
      await areaWorld();
    const customerId = await customerOf(jobId);
    const of = async (name: string) =>
      (await page()).rows.find((one) => one.name === name);
    expectWritten(await row("A01", { customerId }));
    expectWritten(await row("A01", { height: "high" }));
    expect(await of("A01")).toMatchObject({
      spots: 1,
      customer: { id: customerId },
      height: "high",
    });
    // Goods only wait at the door, so that is no row for anybody.
    expect(await of("OUT")).toBeUndefined();
    expectWritten(await row("A01", { customerId: null }));
    expect(await of("A01")).toMatchObject({ customer: null, height: "high" });
    expectWritten(await row("A01", { height: null }));
    expectRefused(await row("A01", { height: null }), "NOTHING_CHANGED");
    const saved = await world.t.run((ctx) =>
      ctx.db.query("stockSettings").first(),
    );
    expect(saved?.areas).toEqual([]);
    expectRefused(await row("Z99", { height: "low" }), "PLACE_NOT_FOUND");
    expect(buildingId).toBeDefined();
  });

  it("takes no building and no customer of another company", async () => {
    const { world, ask, row, customerOf, jobId } = await areaWorld();
    const mine = await customerOf(jobId);
    const { buildingId, customerId } = await world.t.run(async (ctx) => {
      const {
        _id: _b,
        _creationTime: _bt,
        ...building
      } = (await ctx.db.get(world.buildingId))!;
      const {
        _id: _c,
        _creationTime: _ct,
        ...customer
      } = (await ctx.db.get(mine))!;
      const theirs = { orgId: world.orgB };
      return {
        buildingId: await ctx.db.insert("storageBuildings", {
          ...building,
          ...theirs,
        }),
        customerId: await ctx.db.insert("customers", {
          ...customer,
          ...theirs,
        }),
      };
    });
    expectRefused(await row("A01", { customerId }), "JOB_CUSTOMER_NEEDED");
    expectRefused(
      await ask(areas.save, {
        row: { buildingId, name: "A01", height: "low" },
      }),
      "BUILDING_NOT_FOUND",
    );
    expect(
      (await world.t.run((ctx) => ctx.db.query("stockSettings").first()))
        ?.areas,
    ).toBeUndefined();
  });

  it("moves one line, and gives nobody a door or a building that is closed", async () => {
    const { world, ask, page, row, buildingId } = await areaWorld();
    expectWritten(await ask(areas.save, { pole: { low: 850 } }));
    expectWritten(await ask(areas.save, { pole: { high: 2_300 } }));
    expect((await page()).pole).toEqual({
      low: 850,
      middle: 1_450,
      high: 2_300,
    });
    expectRefused(await row("OUT", { height: "low" }), "PLACE_NOT_FOUND");
    await world.t.run((ctx) =>
      ctx.db.patch(buildingId, { status: "ARCHIVED" }),
    );
    expectRefused(await row("A01", { height: "low" }), "PLACE_NOT_FOUND");
  });

  it("is changed only by whoever may change places", async () => {
    const { row } = await areaWorld("SUPERVISOR");
    expectDenied(await row("A01", { height: "low" }));
  });
});
