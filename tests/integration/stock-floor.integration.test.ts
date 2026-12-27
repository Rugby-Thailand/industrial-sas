/**
 * The start screen of the floor. Each count is the length of the list behind
 * its row, and one scan says what comes next for a pallet, or what else the
 * code is.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { toMakeOf } from "../../convex/model/stock/packJobs";
import * as board from "../../convex/stock/board";
import * as floor from "../../convex/stock/floor";
import * as handling from "../../convex/stock/handling";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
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
  readonly pack: { readonly jobs: number; readonly more: boolean };
  readonly buildings: readonly {
    readonly id: Id<"storageBuildings">;
    readonly store: { readonly pallets: number };
    readonly load: { readonly pallets: number; readonly late: number };
  }[];
}

/** Every count of the start screen beside the list it opens. */
async function countsAndLists() {
  const { pack, buildings } = await read<Today>(floor.today, { today: day() });
  const open = await read<{
    items: { ordered: number; here: number; left: number }[];
  }>(jobs.list, { status: "OPEN" });
  expect(pack.jobs).toBe(open.items.filter((job) => toMakeOf(job) > 0).length);
  const reserved = (await world.rows("finishedGoodsPallets")).filter(
    ({ status, retiredAt }) => status === "RESERVED" && !retiredAt,
  );
  const placements = await world.rows("finishedGoodsPlacements");
  for (const { id, store, load } of buildings) {
    const map = await read<{ waiting: unknown[] }>(board.unplaced, {
      buildingId: id,
    });
    const kept = reserved.filter((pallet) =>
      placements.some(
        (row) => row._id === pallet.placementId && row.buildingId === id,
      ),
    );
    expect(store.pallets).toBe(map.waiting.length + kept.length);
    const page = await read<{ rows: { pallets: unknown[] }[] }>(loads.screen, {
      buildingId: id,
      today: day(),
    });
    expect(load.pallets).toBe(page.rows.flatMap((row) => row.pallets).length);
  }
  return {
    jobs: pack.jobs,
    buildings: buildings.map(({ store, load }) => ({
      store: store.pallets,
      load: load.pallets,
      late: load.late,
    })),
  };
}

describe("the counts of the floor", () => {
  it("are what the three lists hold", async () => {
    const { late } = await floorOfTheDay();
    // Stored by hand and not of a job: on no list of the floor.
    await world.pallet({ at: ["A01", 0, 0] });
    // A place kept for it: the map still has it as to be put away.
    const kept = await world.pallet({ at: ["A02", 0, 0] });
    await world.t.run((ctx) => ctx.db.patch(kept, { status: "RESERVED" }));

    // FO-1 has 400 to make, FO-2 none.
    expect(await countsAndLists()).toEqual({
      jobs: 1,
      buildings: [
        { store: 4, load: 3, late: 2 },
        { store: 0, load: 0, late: 0 },
      ],
    });

    // A pallet that waits and is on a truck stays on both lists, as the map's
    // put list and the loading page show it, until the truck left.
    const truck = expectWritten(
      await ask(loads.put, {
        buildingId: world.buildingId,
        palletIds: [late[0]],
      }),
    );
    expect((await countsAndLists()).buildings[0]).toEqual({
      store: 4,
      load: 3,
      late: 2,
    });
    expectWritten(await ask(loads.leave, { shipmentId: truck }));
    expect((await countsAndLists()).buildings[0]).toEqual({
      store: 3,
      load: 2,
      late: 1,
    });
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

  it("says in one word what else a code is", async () => {
    await floorOfTheDay();
    await world.t.run((ctx) =>
      dashboardRows(ctx, world).scan("69/120044", day(), {
        numberKey: "69/120044",
      }),
    );
    expect(await seen("A01")).toEqual({ kind: "shelf", place: "A01" });
    expect(await seen("fo-1")).toEqual({ kind: "sheet", number: "FO-1" });
    expect(await seen("69/120044")).toEqual({
      kind: "sheet",
      number: "69/120044",
    });
    expect(await seen("film")).toEqual({
      kind: "product",
      name: "Film roll",
    });
    expect(await seen("999999")).toEqual({ kind: "unknown" });
    expect(await seen("  ")).toEqual({ kind: "unknown" });
  });
});
