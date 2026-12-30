/**
 * The start screen of the floor. Each count is the length of the list behind
 * its row, and one scan says what comes next for a pallet, or what else the
 * code is.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { PAGE_KEYS } from "../../convex/model/search/intent";
import { toMakeOf } from "../../convex/model/stock/packJobs";
import * as floor from "../../convex/stock/floor";
import * as handling from "../../convex/stock/handling";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as storing from "../../convex/stock/storing";
import { countedReads } from "../fixtures/counted-reads";
import { dashboardRows } from "../fixtures/dashboard-world";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type Seen = Record<string, unknown>;

const day = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

let world: Awaited<ReturnType<typeof createStockWorld>>;
let requests = 0;

const ask = (fn: unknown, args: object = {}) =>
  call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `floor-${++requests}`,
    ...args,
  });
async function read<T>(fn: unknown, args: object = {}) {
  const answer = await call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    ...args,
  });
  return expectAllowed(answer) as unknown as T;
}
const seen = (code: string) => read<Seen>(floor.seen, { code });
const codeOf = async (id: PalletId) => (await world.get(id))!.code;

/** Jobs that are late, due today and fully packed, and their pallets. */
async function floorOfTheDay() {
  world = await createStockWorld();
  await usualPallet(world, world.products.film);
  const job = (number: string, ordered: number, deliveryOn: string) =>
    insertPackJob(world, number, {
      productId: world.products.film,
      perPallet: 400,
      ordered,
      deliveryOn,
    });
  const pack = async (jobId: Id<"stockPackJobs">) => {
    const answer = await ask(packing.full, {
      buildingId: world.buildingId,
      jobId,
      pieces: 400,
    });
    return (expectAllowed(answer) as { palletIds: PalletId[] }).palletIds[0]!;
  };
  const late = await job("FO-1", 1200, day(-1));
  const due = await job("FO-2", 400, day());
  return {
    late: [await pack(late), await pack(late)] as const,
    due: await pack(due),
  };
}

interface Today {
  readonly pack: { readonly jobs: number };
  readonly store: {
    readonly pallets: number;
    readonly buildings: readonly { name: string; pallets: number }[];
  } | null;
  readonly load: { readonly pallets: number; readonly late: number };
  readonly jobs: { readonly today: number; readonly late: number };
}
const today = () => read<Today>(floor.today, { today: day() });
const buildings = () => [world.buildingId, world.otherBuildingId];

/** Every count of the start screen beside the list it opens. */
async function countsAndLists() {
  const { pack, store, load, jobs: byDay } = await today();
  const open = await read<{
    items: {
      ordered: number;
      here: number;
      left: number;
      deliveryOn: string;
    }[];
  }>(jobs.list, { status: "OPEN" });
  expect(byDay).toMatchObject({
    today: open.items.filter((job) => job.deliveryOn === day()).length,
    late: open.items.filter((job) => job.deliveryOn < day()).length,
  });
  expect(pack.jobs).toBe(open.items.filter((job) => toMakeOf(job) > 0).length);
  const stored = await read<{ waiting: { count: number } }>(storing.spotFor);
  expect(store?.pallets).toBe(stored.waiting.count);
  let listed = 0;
  for (const buildingId of buildings()) {
    const page = await read<{ rows: { pallets: unknown[] }[] }>(loads.screen, {
      buildingId,
      today: day(),
    });
    listed += page.rows.flatMap((row) => row.pallets).length;
  }
  expect(load.pallets).toBe(listed);
  return {
    jobs: pack.jobs,
    store: store!.pallets,
    load: load.pallets,
    late: load.late,
  };
}

describe("the counts of the floor", () => {
  it("are what the three lists hold, in the whole warehouse", async () => {
    const { late, due } = await floorOfTheDay();
    // Stored by hand and not of a job: on no list of the floor.
    await world.pallet({ at: ["A01", 0, 0] });

    // FO-1 has 400 to make, FO-2 none.
    expect(await countsAndLists()).toEqual({
      jobs: 1,
      store: 3,
      load: 3,
      late: 2,
    });

    // A spot kept for it: nothing to fetch for storing, and still to load.
    await world.t.run((ctx) => ctx.db.patch(due, { status: "RESERVED" }));
    expect(await countsAndLists()).toMatchObject({ store: 2, load: 3 });

    // On a truck it waits for no spot, and it is listed until the truck left.
    const truck = expectWritten(
      await ask(loads.put, {
        buildingId: world.buildingId,
        palletIds: [late[0]],
      }),
    );
    expect(await countsAndLists()).toMatchObject({ store: 1, load: 3 });
    expectWritten(await ask(loads.leave, { shipmentId: truck }));
    expect(await countsAndLists()).toMatchObject({ load: 2, late: 1 });
  });

  it("say how many wait in each building only where both have some", async () => {
    const { due } = await floorOfTheDay();
    expect((await today()).store!.buildings).toEqual([]);
    await world.t.run((ctx) =>
      ctx.db.patch(due, { waitingBuildingId: world.otherBuildingId }),
    );
    expect((await today()).store).toMatchObject({
      pallets: 3,
      buildings: [
        { name: "Building A", pallets: 2 },
        { name: "Building B", pallets: 1 },
      ],
    });
  });

  it("count a pallet that travels, which the loading page leaves out", async () => {
    const { due } = await floorOfTheDay();
    await world.t.run(async (ctx) => {
      const transferId = await ctx.db.insert("stockTransfers", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        number: "T-000001",
        fromBuildingId: world.buildingId,
        toBuildingId: world.otherBuildingId,
        status: "ON_THE_WAY",
        palletIds: [due],
        sentAt: 1,
        sentByUserId: world.userA,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      } as never);
      await ctx.db.patch(due, { transferId });
    });
    expect((await today()).load.pallets).toBe(3);
    expect(await seen(await codeOf(due))).toMatchObject({
      next: "travelling",
      to: "Building B",
    });
  });

  it("read no pallet and no line for Pack and Load", async () => {
    await floorOfTheDay();
    // Nothing waits, so the Store row has nothing to read either.
    await world.t.run(async (ctx) => {
      for (const pallet of await ctx.db.query("finishedGoodsPallets").collect())
        await ctx.db.patch(pallet._id, { status: "STORED" });
    });
    const { reads } = await countedReads(world, floor.today, {
      warehouseId: world.warehouseId,
      today: day(),
    });
    expect(reads.get("stockPackJobs")).toBe(2);
    for (const table of [
      "finishedGoodsPallets",
      "stockPalletLines",
      "finishedGoodsPlacements",
    ])
      expect(reads.get(table) ?? 0, table).toBe(0);
  });

  it("have no Store row where storing is switched off", async () => {
    await floorOfTheDay();
    expectWritten(
      await ask(settings.save, { set: { flow: { store: "off" } } }),
    );
    expect((await today()).store).toBeNull();
    const [pallet] = await world.rows("finishedGoodsPallets");
    expect(await seen(pallet!.code)).toMatchObject({
      next: "store",
      storing: false,
    });
  });
});

it("counts the jobs that leave today and the late ones, without those that are closed", async () => {
  await floorOfTheDay();
  expect((await today()).jobs).toEqual({ today: 1, late: 1, more: false });
  await world.t.run(async (ctx) => {
    for (const job of await ctx.db.query("stockPackJobs").collect())
      if (job.deliveryOn === day())
        await ctx.db.patch(job._id, { status: "CLOSED" });
      else await ctx.db.patch(job._id, { deliveryOn: day(1) });
  });
  expect((await today()).jobs).toEqual({ today: 0, late: 0, more: false });
});

it("says that jobs of today may be more only when the days after were not reached", async () => {
  world = await createStockWorld();
  const add = async (count: number, on: string) => {
    for (let i = 0; i < count; i++)
      await insertPackJob(world, `FO-${on}-${i}`, {
        productId: world.products.film,
        perPallet: 400,
        ordered: 400,
        deliveryOn: on,
      });
  };
  await add(3, day());
  await add(jobs.MAX_OPEN, day(1));
  expect((await today()).jobs).toEqual({ today: 3, late: 0, more: false });
  await add(jobs.MAX_OPEN - 1, day(-1));
  expect((await today()).jobs).toEqual({
    today: 1,
    late: jobs.MAX_OPEN - 1,
    more: true,
  });
});

describe("one scan", () => {
  it("says what comes next for a pallet", async () => {
    const { late, due } = await floorOfTheDay();
    const [first, second] = late;
    expect(await seen(await codeOf(first))).toMatchObject({
      kind: "pallet",
      next: "store",
      building: { name: "Building A" },
      job: { number: "FO-1", deliveryOn: day(-1) },
    });
    // The square code of its sticker says the same.
    expect(await seen(`ISAS:PALLET:1:${first}`)).toMatchObject({ id: first });

    const stored = await world.pallet({ at: ["A01", 0, 0] });
    // The fixture numbers its pallets from 1, as the packed ones do.
    await world.t.run((ctx) => ctx.db.patch(stored, { code: "P-900001" }));
    expect(await seen(await codeOf(stored))).toMatchObject({
      next: "stored",
      place: "A01",
      job: null,
    });

    const truck = expectWritten(
      await ask(loads.put, {
        buildingId: world.buildingId,
        palletIds: [first],
      }),
    );
    expect(await seen(await codeOf(first))).toMatchObject({
      next: "truck",
      truck: { id: truck },
    });

    expectWritten(
      await ask(handling.hold, {
        buildingId: world.buildingId,
        palletIds: [second],
        reason: "Box is torn",
        on: true,
      }),
    );
    const held = await seen(await codeOf(second));
    expect(held).toMatchObject({
      next: "hold",
      hold: { reason: "Box is torn", at: expect.any(Number) },
    });
    expect(held).toHaveProperty("hold.by", expect.stringMatching(/\S/));
    expect(held).toMatchObject({ truck: null });

    expectWritten(await ask(loads.leave, { shipmentId: truck }));
    const { number } = (await world.get(truck as Id<"stockShipments">))!;
    expect(await seen(await codeOf(first))).toMatchObject({
      next: "left",
      building: null,
      left: {
        at: expect.any(Number),
        truck: number,
        to: { name: "Siam Print" },
      },
    });
    expect(await seen(await codeOf(due))).toMatchObject({ next: "store" });
  });

  it("finds a pallet of another warehouse only for who may see it", async () => {
    world = await createStockWorld();
    const id = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsPallets", {
        orgId: world.orgA,
        warehouseId: world.warehouses.bravoA,
        productId: world.products.film,
        code: "P-000777",
        quantity: 10,
        arrivedAt: 1,
        status: "AWAITING_PLACEMENT",
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const label = `ISAS:PALLET:1:${id}`;
    // The role works in every warehouse, the membership only in this one.
    const scoped = await world.t.run(async (ctx) => {
      const rows = await ctx.db.query("memberships").collect();
      return rows.find(
        (row) => row.orgId === world.orgA && row.userId === world.userA,
      )!;
    });
    expect(scoped.scopeMode).toBe("WAREHOUSE_SCOPED");
    expect(await seen(label)).toEqual({ kind: "unknown" });
    await world.t.run((ctx) =>
      ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId: scoped._id,
        warehouseId: world.warehouses.bravoA,
      }),
    );
    expect(await seen(label)).toMatchObject({
      kind: "elsewhere",
      code: "P-000777",
      warehouse: { id: world.warehouses.bravoA },
    });
    // A number alone names a pallet of this warehouse.
    expect(await seen("P-000777")).toEqual({ kind: "unknown" });
  });

  it("finds the truck of a pallet that was held on it", async () => {
    const { due } = await floorOfTheDay();
    const truck = expectWritten(
      await ask(loads.put, { buildingId: world.buildingId, palletIds: [due] }),
    );
    expectWritten(
      await ask(handling.hold, {
        buildingId: world.buildingId,
        palletIds: [due],
        sentAt: 1,
        sentByUserId: world.userA,
        reason: "Box is torn",
        on: true,
      }),
    );
    expect(await seen(await codeOf(due))).toMatchObject({
      next: "hold",
      truck: { id: truck },
    });
  });

  it("names the spot that is kept for a pallet", async () => {
    await floorOfTheDay();
    const kept = await world.pallet({ at: ["A02", 0, 0] });
    await world.t.run((ctx) =>
      ctx.db.patch(kept, { status: "RESERVED", code: "P-900002" }),
    );
    expect(await seen("P-900002")).toMatchObject({
      next: "store",
      place: "A02",
    });
  });

  it("says in one word what else a code is", async () => {
    await floorOfTheDay();
    await world.t.run(async (ctx) => {
      const rows = dashboardRows(ctx, world);
      await rows.scan("69/120044", day(), { numberKey: "69/120044" });
      // A sheet from before sheets had a key.
      await rows.scan("fo 77 001", day());
      const [job] = await ctx.db.query("stockPackJobs").collect();
      await ctx.db.patch(job!._id, { productBarcode: "Abc-123x" });
    });
    expect(await seen("A01")).toEqual({ kind: "shelf", place: "A01" });
    expect(await seen("fo-1")).toEqual({
      kind: "sheet",
      number: "FO-1",
      // It is on pallets already.
      onPaper: false,
    });
    expect(await seen("69/120044")).toEqual({
      kind: "sheet",
      number: "69/120044",
      onPaper: true,
    });
    expect(await seen("FO77001")).toEqual({
      kind: "sheet",
      number: "fo 77 001",
      onPaper: true,
    });
    // Thai digits, wherever they are in the text.
    expect(await seen("FO-๑")).toEqual({
      kind: "sheet",
      number: "FO-1",
      // It is on pallets already.
      onPaper: false,
    });
    expect(await seen("film")).toEqual({ kind: "product", name: "Film roll" });
    expect(await seen("ABC-123X")).toEqual({
      kind: "product",
      name: "Film roll",
    });
    expect(await seen("999999")).toEqual({ kind: "unknown" });
    expect(await seen("  ")).toEqual({ kind: "unknown" });
  });

  it("never takes one of several that end in a short number", async () => {
    await floorOfTheDay();
    const others = [await world.pallet(), await world.pallet()];
    await world.t.run(async (ctx) => {
      await ctx.db.patch(others[0]!, { code: "P-001418" });
      await ctx.db.patch(others[1]!, { code: "P-002418" });
      const [counter] = await ctx.db.query("finishedGoodsCounters").collect();
      await ctx.db.patch(counter!._id, { palletSequence: 2418 });
    });
    for (const typed of ["418", "P-418", "๔๑๘"])
      expect(await seen(typed)).toMatchObject({
        kind: "choose",
        items: [{ code: "P-002418" }, { code: "P-001418" }],
      });
    // The number itself wins.
    await world.t.run((ctx) => ctx.db.patch(others[0]!, { code: "P-000418" }));
    expect(await seen("418")).toMatchObject({
      kind: "pallet",
      code: "P-000418",
    });
  });
});

it("lists the start page of the floor and the jobs among the pages of the search", () => {
  expect(PAGE_KEYS).toContain("planner.palletFloor");
  expect(PAGE_KEYS).toContain("planner.palletJobs");
});
