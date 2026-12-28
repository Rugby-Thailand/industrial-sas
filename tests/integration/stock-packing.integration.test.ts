/** Full: a pallet with its number and its job, and what becomes of it. */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { businessDate } from "../../convex/model/finishedGoods/dailyHistory";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as packing from "../../convex/stock/packing";
import * as returns from "../../convex/stock/returns";
import * as shipments from "../../convex/stock/shipments";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import { boardOf } from "../fixtures/stock-board";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
  type StockWorld,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
const tomorrow = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
}).format(Date.now() + DAY);

let requests = 0;
async function bayWorld() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, otherBuildingId, places, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object, where = warehouseId) =>
    call(world, fn, {
      warehouseId: where,
      requestId: `packing-${++requests}`,
      ...args,
    });
  const read = async (fn: unknown, args: object) =>
    expectAllowed(await call(world, fn, { warehouseId, ...args }));
  const newJob = (
    number: string,
    fields: Parameters<typeof insertPackJob>[2] = {},
  ) =>
    insertPackJob(world, number, {
      productId: products.film,
      ordered: 1000,
      perPallet: 400,
      ...fields,
    });
  const jobId = await newJob("FO-1");
  const job = async (id = jobId) => (await world.get(id))!;
  const full = (pieces: number, more: object = {}) =>
    ask(packing.full, { jobId, buildingId, pieces, ...more });
  /** The pallets of a tap that has to work, in the order of the answer. */
  const pack = async (pieces = 400, more: object = {}) => {
    const answer = await full(pieces, more);
    expectWritten(answer);
    return expectAllowed(answer) as unknown as {
      palletIds: PalletId[];
      historyId: Id<"stockHistory">;
    };
  };
  const packOne = async (pieces = 400, more: object = {}) =>
    (await pack(pieces, more)).palletIds[0]!;
  const undo = (historyId: string) => ask(history.undo, { historyId });
  const lastChange = async () =>
    (await world.rows("stockHistory"))
      .filter(({ undoneAt }) => undoneAt === undefined)
      .at(-1)!;
  const undoLast = async () =>
    expectWritten(await undo((await lastChange())._id));
  const store = async (
    palletIds: readonly PalletId[],
    place: keyof typeof places = "A01",
  ) =>
    expectWritten(
      await ask(handling.putAway, {
        buildingId,
        locationId: places[place].id,
        palletIds,
        how: "PLACE",
      }),
    );
  /** A truck with these pallets, or with a part of what is asked for. */
  const plan = async (
    byHand: readonly PalletId[],
    more: { readonly pieces?: number; readonly to?: object } = {},
  ) =>
    expectWritten(
      await ask(shipments.save, {
        buildingId,
        to: more.to ?? { kind: "CUSTOMER", name: "Siam" },
        leavesOn: tomorrow,
        lines: more.pieces
          ? [
              {
                productId: products.film,
                unit: "PIECES",
                quantity: more.pieces,
              },
            ]
          : [],
        byHand,
        acceptShort: true,
      }),
    );
  const send = (shipmentId: string) =>
    ask(shipments.send, { shipmentId, palletIds: [], rest: "DROP" });
  /** The change in the book, for taking the truck back. */
  const ship = async (...args: Parameters<typeof plan>) => {
    const sent = await send(await plan(...args));
    expectWritten(sent);
    return expectAllowed(sent).historyId as string;
  };
  const take = (code: string) =>
    world.t.run(async (ctx) => {
      for (const given of await ctx.db.query("rolePermissions").collect())
        if (given.permissionCode === code) await ctx.db.delete(given._id);
    });
  const bay = async (args: object = {}) =>
    (await read(packing.bay, { jobId, ...args })) as unknown as {
      readonly job: Record<string, unknown>;
      readonly items: readonly Record<string, unknown>[];
      readonly cursor: string | null;
    };
  const stickers = async (palletIds: readonly PalletId[]) =>
    (await read(packing.stickers, { palletIds })) as unknown as {
      readonly pallets: readonly Record<string, unknown>[];
      readonly undo: { ids: string[]; codes: string[] } | null;
      readonly together: readonly Record<string, unknown>[];
    };
  return {
    ...{ world, warehouseId, buildingId, otherBuildingId, products, places },
    ...{ ask, read, newJob, jobId, job, full, pack, packOne, take },
    ...{ undo, undoLast, lastChange, store, plan, send, ship, bay, stickers },
  };
}

describe("Full", () => {
  it("makes a pallet with a number that waits in the building, for its job", async () => {
    const { world, pack, job, buildingId, products, jobId, lastChange } =
      await bayWorld();
    const before = await job();
    const { palletIds, historyId } = await pack();
    expect(palletIds).toHaveLength(1);
    const pallet = (await world.get(palletIds[0]!))!;
    expect(pallet).toMatchObject({
      code: "P-000001",
      productId: products.film,
      quantity: 400,
      status: "AWAITING_PLACEMENT",
      waitingBuildingId: buildingId,
      packedAt: expect.any(Number),
      widthMm: 1_100,
      lengthMm: 1_000,
      heightMm: 1_000,
    });
    expect(await world.rows("stockPalletLines")).toMatchObject([
      { palletId: pallet._id, jobId, no: 1, pieces: 400, left: 0, here: true },
    ]);
    expect(await job()).toEqual({
      ...before,
      lastNo: 1,
      here: 400,
      palletsHere: 1,
      firstPackedAt: pallet.packedAt,
      // It counts in the daily history from now on.
      counted: {
        customerId: before.customerId,
        inOn: businessDate("Asia/Bangkok", pallet.packedAt!),
      },
    });
    expect(await lastChange()).toMatchObject({
      _id: historyId,
      kind: "RECEIVED",
      text: {
        key: "pallets.packed",
        values: { pallets: 1, pallet: "P-000001", job: "FO-1", no: 1 },
      },
      lines: [{ productId: products.film, pallets: 1, pieces: 400 }],
      palletIds,
    });
  });

  it("gives ten pallets ten numbers, and Undo takes one off without using its number again", async () => {
    const { world, pack, job, undoLast, bay, newJob } = await bayWorld();
    const jobId = await newJob("FO-10", { ordered: 4_000 });
    for (let tap = 0; tap < 10; tap++) await pack(400, { jobId });
    const codes = (await world.rows("finishedGoodsPallets")).map(
      ({ code }) => code,
    );
    expect(new Set(codes).size).toBe(10);
    expect(await job(jobId)).toMatchObject({ here: 4_000, palletsHere: 10 });
    await undoLast();
    expect(await job(jobId)).toMatchObject({ here: 3_600, palletsHere: 9 });
    const [again] = (await pack(400, { jobId })).palletIds;
    expect((await world.get(again!))!.code).toBe("P-000011");
    const { items } = await bay({ jobId });
    expect(items.map(({ no }) => no)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
    ]);
    expect(items[1]).toMatchObject({
      ...{ state: "gone", ended: "UNDONE", pieces: 0, left: 0 },
    });
  });

  it("makes one pallet of a tap that is sent twice", async () => {
    const { world, full } = await bayWorld();
    const tap = { requestId: "the-same-tap" };
    const first = expectAllowed(await full(400, tap));
    expect(expectAllowed(await full(400, tap))).toEqual({
      ...first,
      replayed: true,
    });
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(1);
    expect(await world.rows("stockPalletLines")).toHaveLength(1);
  });

  it("asks before there is more than was ordered, and sends all when told so", async () => {
    const { world, full, pack, job } = await bayWorld();
    await pack(400);
    await pack(400);
    const asked = await full(250);
    expect(expectAllowed(asked)).toEqual({
      written: false,
      error: {
        code: "MORE_THAN_ORDERED",
        field: "pieces",
        values: { more: 50, ordered: 1000 },
      },
    });
    // Another phone was faster: they agreed to less than it is by now.
    expectRefused(await full(260, { over: 50 }), "MORE_THAN_ORDERED");
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(2);
    await pack(250, { over: 50 });
    expect(await job()).toMatchObject({ here: 1050, ordered: 1000 });
  });

  it("keeps the rest here on a second pallet without a job", async () => {
    const { world, pack, job, undo, stickers, lastChange } = await bayWorld();
    await pack(400);
    await pack(400);
    const { palletIds, historyId } = await pack(200, { spare: 50 });
    const pallets = await Promise.all(palletIds.map((id) => world.get(id)));
    expect(pallets).toMatchObject([
      { code: "P-000003", quantity: 200 },
      { code: "P-000004", quantity: 50, packedAt: expect.any(Number) },
    ]);
    expect(await world.rows("stockPalletLines")).toHaveLength(3);
    expect(await job()).toMatchObject({ here: 1000, palletsHere: 3 });
    expect((await lastChange()).text).toMatchObject({
      key: "pallets.packed",
      values: { pallets: 2, spare: "P-000004", no: 3 },
    });
    // One tap made both, so one Undo takes both, from either of them.
    const [forJob, spare] = [
      { code: "P-000003", pieces: 200, no: 3 },
      { code: "P-000004", pieces: 50, no: null },
    ];
    const other = [spare, forJob];
    for (const [i, id] of palletIds.entries())
      expect(await stickers([id])).toMatchObject({
        undo: { ids: [historyId], codes: ["P-000003", "P-000004"] },
        together: [{ ...other[i], id: palletIds[1 - i], undone: false }],
      });
    expect((await stickers(palletIds)).together).toEqual([]);
    expectWritten(await undo(historyId));
    // And both stickers are thrown away.
    for (const [i, id] of palletIds.entries())
      expect(await stickers([id])).toMatchObject({
        undo: null,
        together: [{ ...other[i], undone: true }],
      });
    expect(await job()).toMatchObject({ here: 800, palletsHere: 2 });
    expect(
      (await world.rows("finishedGoodsPallets")).map((p) => p.retirementKind),
    ).toEqual([undefined, undefined, "UNDONE", "UNDONE"]);
  });

  it("keeps all of it here when the job has enough", async () => {
    const { world, pack, job, full, lastChange } = await bayWorld();
    await pack(1000);
    const before = await job();
    const { palletIds } = await pack(0, { spare: 30 });
    expect(await world.get(palletIds[0]!)).toMatchObject({ quantity: 30 });
    expect(await job()).toEqual(before);
    expect((await lastChange()).text.key).toBe("pallets.packedSpare");
    expectRefused(await full(0), "PIECES_INVALID");
  });

  it.each([
    ["no pieces", { pieces: 0 }, "PIECES_INVALID"],
    ["half a piece", { pieces: 10.5 }, "PIECES_INVALID"],
    ["half a piece too many", { spare: 0.5 }, "PIECES_INVALID"],
    ["nothing too many", { spare: 0 }, "PIECES_INVALID"],
  ])("refuses %s", async (_, wrong, code) => {
    const { world, full } = await bayWorld();
    expectRefused(await full(400, wrong), code);
    expect(await world.rows("finishedGoodsPallets")).toEqual([]);
  });

  it("refuses a building that is not here or not in use", async () => {
    const { world, full, buildingId } = await bayWorld();
    await world.t.run((ctx) =>
      ctx.db.patch(buildingId, { status: "ARCHIVED" }),
    );
    expectRefused(await full(400), "BUILDING_NOT_FOUND");
    await world.t.run((ctx) =>
      ctx.db.patch(buildingId, {
        status: "ACTIVE",
        warehouseId: world.warehouses.bravoA,
      }),
    );
    expectRefused(await full(400), "BUILDING_NOT_FOUND");
  });

  it("packs what was ordered of a product that is not made any more", async () => {
    const { world, full, products } = await bayWorld();
    await world.t.run((ctx) =>
      ctx.db.patch(products.film, { status: "ARCHIVED" }),
    );
    expectWritten(await full(400));
  });

  it("says that a product with best-before dates needs a lot", async () => {
    const { world, full, newJob, products } = await bayWorld();
    await usualPallet(world, products.label, { shelfLifeDays: 90 });
    const jobId = await newJob("FO-2", { productId: products.label });
    expectRefused(await full(400, { jobId }), "LOT_NEEDED");
  });

  it("refuses a job that is closed or gone", async () => {
    const { world, full, ask, job, jobId } = await bayWorld();
    expectWritten(
      await ask(jobs.finish, { jobId, rev: (await job()).updatedAt }),
    );
    expect(expectAllowed(await full(400))).toMatchObject({
      error: { code: "JOB_CLOSED", values: { job: "FO-1" } },
    });
    await world.t.run((ctx) => ctx.db.delete(jobId));
    expectRefused(await full(400), "JOB_NOT_FOUND");
  });
});

describe("the job is done with its last pallet", () => {
  const told = { last: { packed: 750, ordered: 1000 } };

  it("is one change, and one Undo gives back all of it", async () => {
    const { jobId, pack, full, job, stickers, undo, lastChange } =
      await bayWorld();
    await pack(400);
    const before = await job();
    const tap = { ...told, requestId: "the-last-pallet" };
    const answer = expectAllowed(await full(350, tap));
    expect(expectAllowed(await full(350, tap))).toEqual({
      ...answer,
      replayed: true,
    });
    const done = await job();
    expect(done).toMatchObject({
      ...{ status: "OPEN", ordered: 750, orderedFirst: 1000 },
      ...{ here: 750, palletsHere: 2, lastNo: 2 },
    });
    // The office page shows what was ordered, so it has to look again.
    expect(done.updatedAt).toBeGreaterThan(before.updatedAt);
    expect((await lastChange()).text).toMatchObject({
      key: "pallets.packedLast",
      values: { pallet: "P-000002", no: 2, job: "FO-1" },
    });
    const { undo: back } = await stickers(answer.palletIds as PalletId[]);
    expect(back).toEqual({
      ids: [answer.historyId],
      codes: ["P-000002"],
      endedJob: jobId,
    });
    const again = await undo(back!.ids[0]!);
    expectWritten(again);
    const { updatedAt, updatedByUserId, ...open } = await job();
    const { updatedAt: was, updatedByUserId: by, ...first } = before;
    expect(open).toEqual({ ...first, lastNo: 2 });
    expect(updatedAt).toBeGreaterThan(Math.max(was, done.updatedAt));
    expect(updatedByUserId).toBe(by);
  });

  it.each([
    ["another phone packed one", { packed: 350, ordered: 1000 }],
    ["the office changed the order", { packed: 750, ordered: 900 }],
  ])("writes nothing when %s since the question", async (_, last) => {
    const { world, pack, full, job } = await bayWorld();
    await pack(400);
    const before = await job();
    expect(expectAllowed(await full(350, { last }))).toMatchObject({
      error: { code: "CHANGED_MEANWHILE", values: { pallet: "FO-1" } },
    });
    expect(await job()).toEqual(before);
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(1);
  });

  it("is for who plans the work, and so is taking it back", async () => {
    const { world, pack, full, job, take, undo, stickers } = await bayWorld();
    await pack(400);
    const { palletIds, historyId } = await pack(350, told);
    await take("stock.plan");
    expect((await stickers(palletIds)).undo).toBeNull();
    expectRefused(await undo(historyId), "NOT_ALLOWED");
    expect(await job()).toMatchObject({ ordered: 750, here: 750 });
    const last = { packed: 750, ordered: 750 };
    expectRefused(await full(100, { last, over: 100 }), "NOT_ALLOWED");
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(2);
  });

  it("changes nothing on a job that has enough", async () => {
    const { pack, job, lastChange } = await bayWorld();
    const before = await job();
    await pack(1000, { last: { packed: 1000, ordered: 1000 } });
    expect(await job()).toMatchObject({ ordered: 1000, here: 1000 });
    expect(await job()).toHaveProperty("updatedAt", before.updatedAt);
    expect((await lastChange()).text.key).toBe("pallets.packed");
  });

  it("stays done with fewer on that pallet, and Undo goes back step by step", async () => {
    const at = await bayWorld();
    const { ask, pack, job, stickers, undo } = at;
    await pack(400);
    const { palletIds } = await pack(350, told);
    const [palletId] = palletIds;
    const last = { packed: 700, ordered: 750 };
    expectRefused(
      await ask(packing.change, {
        ...{ palletId, pieces: 300 },
        last: { packed: 750, ordered: 750 },
      }),
      "CHANGED_MEANWHILE",
    );
    expectWritten(await ask(packing.change, { palletId, pieces: 300, last }));
    expect(await job()).toMatchObject({
      ...{ ordered: 700, orderedFirst: 1000, here: 700 },
    });
    const { ids } = (await stickers(palletIds)).undo!;
    expectWritten(await undo(ids[0]!));
    expect(await job()).toMatchObject({
      ...{ ordered: 750, orderedFirst: 1000, here: 750 },
    });
    expectWritten(await undo(ids[1]!));
    expect(await job()).toMatchObject({ ordered: 1000, here: 400 });
    expect(await job()).not.toHaveProperty("orderedFirst");
  });

  it("keeps what the office ordered since", async () => {
    const { ask, pack, job, jobId, undo } = await bayWorld();
    const { historyId } = await pack(350, {
      last: { packed: 350, ordered: 1000 },
    });
    expectWritten(
      await ask(jobs.change, {
        ...{ jobId, rev: (await job()).updatedAt, ordered: 600 },
      }),
    );
    expectWritten(await undo(historyId));
    expect(await job()).toMatchObject({
      ...{ ordered: 600, orderedFirst: 1000, here: 0 },
    });
  });
});

describe("not full", () => {
  const change = (
    { ask }: Pick<Awaited<ReturnType<typeof bayWorld>>, "ask">,
    palletId: PalletId,
    pieces: number,
    more: object = {},
  ) => ask(packing.change, { palletId, pieces, ...more });

  it("sets the pieces under the same number", async () => {
    const at = await bayWorld();
    const { world, packOne, job, undoLast, lastChange } = at;
    const palletId = await packOne(400);
    expectWritten(await change(at, palletId, 350));
    expect(await world.get(palletId)).toMatchObject({
      code: "P-000001",
      quantity: 350,
    });
    expect(await job()).toMatchObject({ here: 350, left: 0, palletsHere: 1 });
    expect(await lastChange()).toMatchObject({
      kind: "CORRECTED",
      text: { key: "pallets.recounted", values: { from: 400, to: 350 } },
    });
    await undoLast();
    expect(await job()).toMatchObject({ here: 400 });
  });

  it("asks before it becomes more than was ordered, not when it gets less", async () => {
    const at = await bayWorld();
    const { packOne, job } = at;
    const palletId = await packOne(900);
    expectWritten(await change(at, palletId, 1000));
    expect(expectAllowed(await change(at, palletId, 1040))).toMatchObject({
      error: { code: "MORE_THAN_ORDERED", values: { more: 40 } },
    });
    expectWritten(await change(at, palletId, 1040, { over: 40 }));
    expectWritten(await change(at, palletId, 1020));
    expect(await job()).toMatchObject({ here: 1020 });
  });

  it("works for a pallet without a job", async () => {
    const at = await bayWorld();
    const { world, pack, job } = at;
    const [, spare] = (await pack(1000, { spare: 50 })).palletIds;
    expectWritten(await change(at, spare!, 5_000));
    expect(await world.get(spare!)).toMatchObject({ quantity: 5_000 });
    expect(await job()).toMatchObject({ here: 1000 });
  });

  it("is refused once it is stored or booked, and by the second of two people", async () => {
    const at = await bayWorld();
    const { world, packOne, store, plan, stickers } = at;
    const palletId = await packOne();
    const { rev } = (await stickers([palletId])).pallets[0]!;
    expectWritten(await change(at, palletId, 390, { rev }));
    expectRefused(
      await change(at, palletId, 380, { rev }),
      "CHANGED_MEANWHILE",
    );
    expectRefused(await change(at, palletId, 390), "NOTHING_CHANGED");
    expectRefused(await change(at, palletId, 0), "PIECES_INVALID");
    await store([palletId]);
    expectRefused(await change(at, palletId, 380), "PALLET_IS_STORED");
    await plan([palletId]);
    expectRefused(await change(at, palletId, 380), "PALLET_IS_STORED");
    // Booked, and taken off its spot by hand since.
    await world.t.run((ctx) =>
      ctx.db.patch(palletId, {
        status: "AWAITING_PLACEMENT",
        placementId: undefined,
      }),
    );
    expectRefused(await change(at, palletId, 380), "PALLET_BOOKED");
  });
});

describe("Undo of what was done at the bay, once the pallet went on", () => {
  it("needs the right to correct, and waits for a count, once it has a spot", async () => {
    const at = await bayWorld();
    const { world, ask, packOne, store, undo, take, buildingId, places } = at;
    const palletId = await packOne(400);
    const change = expectAllowed(
      await ask(packing.change, { palletId, pieces: 350 }),
    ).historyId as string;
    await store([palletId]);
    const countId = expectWritten(
      await ask(counts.start, {
        ...{ buildingId, scope: { kind: "PICKED" }, blind: false, still: true },
        locationIds: [places.A01.id],
      }),
    );
    await expect(undo(change)).rejects.toMatchObject({
      data: { code: "PLACE_BEING_COUNTED", values: { place: "A01" } },
    });
    expectWritten(await ask(counts.cancel, { countId }));
    await take("stock.approve");
    expectRefused(await undo(change), "NOT_ALLOWED");
    expect(await world.get(palletId)).toMatchObject({ quantity: 350 });
    // One that still waits is set by who packs it, there and back.
    const waits = await packOne(400);
    const other = expectAllowed(
      await ask(packing.change, { palletId: waits, pieces: 350 }),
    ).historyId as string;
    expectWritten(await undo(other));
  });

  it("is refused for Full when a part of the pallet left", async () => {
    const at = await bayWorld();
    const { world, ask, pack, store, ship, job, undo, lastChange } = at;
    const { palletIds, historyId } = await pack(400);
    const [palletId] = palletIds;
    await store([palletId!]);
    const stored = (await lastChange())._id;
    await ship([], { pieces: 150 });
    // It waits again, and somebody filled it up: it looks as it was packed.
    expectWritten(await undo(stored));
    expectWritten(await ask(packing.change, { palletId, pieces: 400 }));
    const before = await job();
    expect(before).toMatchObject({ here: 400, left: 150 });
    expectRefused(await undo(historyId), "PARTLY_LEFT");
    expect(await job()).toEqual(before);
    expect(await world.get(palletId!)).not.toHaveProperty("retiredAt");
  });
});

describe("the page after Full", () => {
  it("knows what is on the sticker, and what Undo has to take back", async () => {
    const { ask, pack, stickers, jobId, undo, store, job } = await bayWorld();
    await pack();
    const { palletIds, historyId } = await pack();
    const [palletId] = palletIds;
    const page = await stickers(palletIds);
    expect(page.pallets).toMatchObject([
      {
        id: palletId,
        code: "P-000002",
        pieces: 400,
        product: { name: "Film roll", unit: "pcs" },
        job: {
          ...{ id: jobId, number: "FO-1", no: 2, deliveryOn: "2026-12-28" },
          ...{ ordered: 1000, here: 800, left: 0 },
          customer: { name: "Siam Print", colour: null, company: null },
        },
        open: true,
        undone: false,
      },
    ]);
    expect(page.undo).toEqual({
      ids: [historyId],
      codes: ["P-000002"],
      endedJob: null,
    });
    const recounted = expectAllowed(
      await ask(packing.change, { palletId, pieces: 300 }),
    ).historyId as string;
    const { undo: chain } = await stickers(palletIds);
    expect(chain!.ids).toEqual([recounted, historyId]);
    for (const id of chain!.ids) expectWritten(await undo(id));
    expect(await job()).toMatchObject({ here: 400, palletsHere: 1, lastNo: 2 });
    expect(await stickers(palletIds)).toMatchObject({
      pallets: [{ code: "P-000002", open: false, undone: true }],
      undo: null,
    });

    const [other] = (await pack()).palletIds;
    await store([other!]);
    expect(await stickers([other!])).toMatchObject({
      pallets: [{ open: false }],
      undo: null,
    });
  });

  it("needs only the right to handle goods for all of it", async () => {
    const { ask, pack, take, undo, stickers, full } = await bayWorld();
    for (const code of ["stock.approve", "stock.plan", "stock.move"])
      await take(code);
    const { palletIds } = await pack();
    const [palletId] = palletIds;
    expectWritten(await ask(packing.change, { palletId, pieces: 300 }));
    const chain = (await stickers(palletIds)).undo!.ids;
    await take("stock.goods.handle");
    expectDenied(await full(400));
    expectDenied(await ask(packing.change, { palletId, pieces: 200 }));
    expectRefused(await undo(chain[0]!), "NOT_ALLOWED");
    expect((await stickers(palletIds)).pallets).toMatchObject([
      { pieces: 300 },
    ]);
  });

  it("says when it was packed and what the bars of the sticker say", async () => {
    const { world, pack, stickers, jobId } = await bayWorld();
    const { palletIds } = await pack();
    const [first] = (await stickers(palletIds)).pallets;
    expect(first).toMatchObject({
      packedAt: (await world.get(palletIds[0]!))!.packedAt,
      barcode: "FILM",
      job: { madeOn: null },
    });
    await world.t.run((ctx) =>
      ctx.db.patch(jobId, {
        madeOn: "2026-12-26",
        productBarcode: "PRT-RSC450",
      }),
    );
    expect((await stickers(palletIds)).pallets[0]).toMatchObject({
      barcode: "PRT-RSC450",
      job: { madeOn: "2026-12-26" },
    });
    await world.t.run((ctx) => ctx.db.patch(jobId, { productBarcode: "  " }));
    const [spare] = (await pack(400, { spare: 5 })).palletIds.slice(1);
    expect((await stickers([palletIds[0]!, spare!])).pallets).toMatchObject([
      { barcode: "FILM" },
      { barcode: "FILM", job: null },
    ]);
  });

  it("finds nothing in another warehouse or organisation", async () => {
    const { world, ask, packOne, jobId, buildingId } = await bayWorld();
    const palletId = await packOne();
    await world.t.run(async (ctx) => {
      for (const { _id, orgId } of await ctx.db.query("memberships").collect())
        if (orgId === world.orgA)
          await ctx.db.patch(_id, { scopeMode: "ORG_WIDE" });
    });
    const elsewhere = world.warehouses.bravoA;
    const from = async (fn: unknown, args: object) =>
      expectAllowed(await call(world, fn, { warehouseId: elsewhere, ...args }));
    expect(await from(packing.bay, { jobId })).toBeNull();
    expect(await from(packing.stickers, { palletIds: [palletId] })).toBeNull();
    expect(await from(packing.find, { text: "1" })).toEqual({ items: [] });
    const tap = { jobId, buildingId, pieces: 400 };
    expectRefused(await ask(packing.full, tap, elsewhere), "JOB_NOT_FOUND");
    expectRefused(
      await ask(packing.change, { palletId, pieces: 1 }, elsewhere),
      "PALLET_NOT_FOUND",
    );
    for (const [fn, args] of [
      [packing.bay, { jobId }],
      [packing.stickers, { palletIds: [palletId] }],
      [packing.find, { text: "1" }],
      [packing.full, tap],
      [packing.change, { palletId, pieces: 1 }],
    ] as const)
      await expect(ask(fn, args, world.warehouses.alphaB)).rejects.toThrow(
        "WAREHOUSE_UNKNOWN",
      );
    expect(await from(packing.bay, { jobId: "none" })).toBeNull();
  });
});

describe("a sticker that is torn off", () => {
  const codes = async (
    read: Awaited<ReturnType<typeof bayWorld>>["read"],
    text: string,
  ) =>
    (
      (await read(packing.find, { text })) as unknown as {
        items: readonly { code: string }[];
      }
    ).items.map(({ code }) => code);

  it("is found by the end of its number, the exact one first", async () => {
    const { world, read, pack, undoLast } = await bayWorld();
    await world.t.run(async (ctx) => {
      const counter = await ctx.db.query("finishedGoodsCounters").first();
      const palletSequence = 417;
      if (counter) await ctx.db.patch(counter._id, { palletSequence });
      else
        await ctx.db.insert("finishedGoodsCounters", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          palletSequence,
          positionSequence: 0,
        });
    });
    await pack(100);
    expect(await codes(read, "418")).toEqual(["P-000418"]);
    expect(await codes(read, "P-000418")).toEqual(["P-000418"]);
    expect(await codes(read, " ๐๔๑๘ ")).toEqual(["P-000418"]);
    // Too few digits end too many numbers.
    for (const none of ["18", "8", "", "P-", "000000", "419"])
      expect(await codes(read, none)).toEqual([]);

    // The number of an old pallet is found however many came after it.
    await world.t.run(async (ctx) => {
      const counter = (await ctx.db.query("finishedGoodsCounters").first())!;
      await ctx.db.patch(counter._id, { palletSequence: 1_000_417 });
    });
    await pack(1);
    expect(await codes(read, "418")).toEqual(["P-000418", "P-1000418"]);
    expect(await codes(read, "1000418")).toEqual(["P-1000418"]);

    // Taken back: there is no pallet left to put a sticker on.
    await undoLast();
    expect(await codes(read, "1000418")).toEqual([]);
  });
});

describe("an open office page while pallets are packed", () => {
  const seen = async (at: Awaited<ReturnType<typeof bayWorld>>) => ({
    jobId: at.jobId,
    rev: (await at.job()).updatedAt,
  });

  it("can still save", async () => {
    const at = await bayWorld();
    const { ask, pack, job } = at;
    const page = await seen(at);
    await pack();
    await pack();
    expectWritten(await ask(jobs.change, { ...page, deliveryOn: tomorrow }));
    expect(await job()).toMatchObject({ deliveryOn: tomorrow, here: 800 });
  });

  it("can still take back what it did before a Full", async () => {
    const at = await bayWorld();
    const { ask, pack, job } = at;
    await pack();
    const done = expectAllowed(await ask(jobs.finish, await seen(at)));
    expect(await job()).toMatchObject({ ordered: 400, orderedFirst: 1000 });
    await pack(100, { over: 100 });
    expectWritten(
      await ask(jobs.change, { ...(await seen(at)), ordered: 1000 }),
    );
    expect((await seen(at)).rev).toBeGreaterThan(done.rev as number);
    expect(await job()).toMatchObject({ ordered: 1000, here: 500 });
  });

  it("does not cancel a job that got a pallet, and does not close one that lost it", async () => {
    const at = await bayWorld();
    const { ask, pack, job, undoLast } = at;
    const page = await seen(at);
    await pack();
    expectRefused(
      await ask(jobs.finish, { ...page, cancel: true }),
      "CHANGED_MEANWHILE",
    );
    await undoLast();
    expectRefused(
      await ask(jobs.finish, { ...page, cancel: false }),
      "CHANGED_MEANWHILE",
    );
    expect(await job()).toMatchObject({ status: "OPEN", ordered: 1000 });
    expectWritten(await ask(jobs.finish, { ...page, cancel: true }));
    expect(await job()).toMatchObject({ closedBecause: "CANCELLED" });
  });
});

describe("a job follows its pallets", () => {
  it("counts what leaves on a truck, closes with the last one, and opens again", async () => {
    const { packOne, store, ship, job, undo, bay } = await bayWorld();
    const first = await packOne(400);
    const second = await packOne(600);
    await store([first, second]);
    const truck = await ship([first]);
    expect(await job()).toMatchObject({
      ...{ status: "OPEN", here: 600, left: 400 },
      ...{ palletsHere: 1, palletsLeft: 1, lastLeftAt: expect.any(Number) },
    });
    const last = await ship([second]);
    expect(await job()).toMatchObject({
      ...{ status: "CLOSED", closedBecause: "ALL_LEFT", here: 0, left: 1000 },
      closedAt: expect.any(Number),
    });
    expect((await bay()).items).toMatchObject([
      { no: 2, pieces: 0, left: 600, state: "gone", ended: "SHIPPED" },
      { no: 1, pieces: 0, left: 400, state: "gone", ended: "SHIPPED" },
    ]);
    expectWritten(await undo(last));
    const open = await job();
    expect(open).toMatchObject({ status: "OPEN", here: 600, left: 400 });
    expect(open).not.toHaveProperty("closedAt");
    expectWritten(await undo(truck));
    expect(await job()).toMatchObject({ here: 1000, left: 0, palletsLeft: 0 });
    expect(await job()).not.toHaveProperty("lastLeftAt");
  });

  it("counts a part of a pallet that leaves, and gets it back", async () => {
    const { packOne, store, ship, job, undoLast, bay } = await bayWorld();
    const palletId = await packOne(400);
    await store([palletId]);
    await ship([], { pieces: 150 });
    expect(await job()).toMatchObject({
      ...{ here: 250, left: 150, palletsHere: 1, palletsLeft: 0 },
    });
    expect((await bay()).items).toMatchObject([
      { pieces: 250, left: 150, state: "stored", place: { code: "A01" } },
    ]);
    await undoLast();
    expect(await job()).toMatchObject({ here: 400, left: 0 });
  });

  it("does not take goods that are lost or corrected for goods that left", async () => {
    const { ask, buildingId, packOne, store, job, undoLast } = await bayWorld();
    const palletId = await packOne(400);
    await store([palletId]);
    const at = { buildingId, palletId };
    expectWritten(
      await ask(handling.correct, { ...at, pieces: 390, reason: "WRONG" }),
    );
    expectWritten(
      await ask(handling.takePieces, {
        ...{ ...at, pieces: 10 },
        to: { kind: "OUT", reason: "DAMAGED" },
      }),
    );
    expect(await job()).toMatchObject({ here: 380, left: 0, palletsHere: 1 });
    expectWritten(
      await ask(handling.takeOut, {
        ...{ buildingId, palletIds: [palletId], reason: "DAMAGED" },
      }),
    );
    const lost = await job();
    expect(lost).toMatchObject({
      ...{ status: "OPEN", here: 0, left: 0, palletsHere: 0, palletsLeft: 0 },
    });
    expect(lost).not.toHaveProperty("firstPackedAt");
    await undoLast();
    expect(await job()).toMatchObject({ here: 380, palletsHere: 1 });
  });

  it("gets the pieces back that were taken out, when that is undone", async () => {
    const { ask, buildingId, packOne, store, ...at } = await bayWorld();
    const palletId = await packOne(400);
    await store([palletId]);
    const before = await at.job();
    const out = (pieces: number) =>
      ask(handling.takePieces, {
        ...{ buildingId, palletId, pieces },
        to: { kind: "OUT", reason: "DAMAGED" },
      });
    for (const [pieces, left] of [
      [30, { here: 370, palletsHere: 1 }],
      // The last ones: the pallet goes with them.
      [400, { here: 0, palletsHere: 0 }],
    ] as const) {
      expectWritten(await out(pieces));
      expect(await at.job()).toMatchObject({ ...left, left: 0 });
      await at.undoLast();
      expect(await at.job()).toEqual(before);
    }
    expect((await at.bay()).items).toMatchObject([
      { pieces: 400, left: 0, state: "stored" },
    ]);
  });

  it("does not notice where its pallets are put, many at once or back again", async () => {
    const { world, ask, buildingId, places, ...at } = await bayWorld();
    const [one, two, three] = [
      await at.packOne(),
      await at.packOne(),
      await at.packOne(200),
    ];
    const before = await at.job();
    expectWritten(
      await ask(handling.putAwayMany, {
        buildingId,
        groups: [
          { locationId: places.A01.id, palletIds: [one, two] },
          { locationId: places.A02.id, palletIds: [three] },
        ],
      }),
    );
    expect(await at.job()).toEqual(before);
    const state = async () => (await at.bay()).items.map((row) => row.state);
    expect(await state()).toEqual(["reserved", "reserved", "reserved"]);
    await at.undoLast();
    expect(await at.job()).toEqual(before);
    expect(await state()).toEqual(["waiting", "waiting", "waiting"]);
    // Nothing happened to them, so the bay can still take them back.
    const { undo } = await at.stickers([three]);
    expectWritten(await at.undo(undo!.ids[0]!));
    expect(await at.job()).toMatchObject({ here: 800, palletsHere: 2 });
    expect((await world.get(three))?.retirementKind).toBe("UNDONE");
  });

  it("stays as it is when goods come back from the customer", async () => {
    const { world, ask, packOne, store, ship, job } = await bayWorld();
    const palletId = await packOne(400);
    await store([palletId]);
    await ship([palletId]);
    const before = await job();
    const [dispatch] = await world.rows("stockDispatches");
    expectWritten(
      await ask(returns.comeBack, {
        dispatchId: dispatch!._id,
        lines: [{ palletId, pieces: 100 }],
        reason: "TOO_MANY",
        hold: false,
      }),
    );
    // They are a new pallet, without the job: its own is with the customer.
    expect(await job()).toEqual(before);
    expect(await world.rows("stockPalletLines")).toHaveLength(1);
  });

  it("keeps its pallets between our own buildings", async () => {
    const { packOne, store, ship, job, bay, ...at } = await bayWorld();
    const to = {
      kind: "BUILDING",
      buildingId: at.otherBuildingId,
      name: "",
    };
    const palletId = await packOne(400);
    await store([palletId]);
    const before = await job();
    await ship([palletId], { to });
    expect(await job()).toEqual(before);
    expect((await bay()).items).toMatchObject([
      { state: "travelling", pieces: 400 },
    ]);
  });

  it("is split and put together with others of its job, never with one without", async () => {
    const { world, ask, buildingId, packOne, store, job } = await bayWorld();
    const one = await packOne(400);
    const two = await packOne(400);
    await store([one, two]);
    const plain = await world.pallet({ at: ["A02", 0, 0] });
    const before = await job();
    const off = (palletId: PalletId, to: object) =>
      ask(handling.takePieces, { buildingId, palletId, pieces: 10, to });
    for (const [from, to] of [
      [one, plain],
      [plain, one],
    ] as const)
      expectRefused(
        await off(from, { kind: "PALLET", palletId: to }),
        "ONLY_ONE_HAS_A_JOB",
      );
    expect(await job()).toEqual(before);
    // What comes off is the next pallet of the job, and nothing gets lost.
    expectWritten(await off(one, { kind: "NEW", heightMm: 500 }));
    expect(await job()).toEqual({ ...before, lastNo: 3, palletsHere: 3 });
    expectWritten(await off(one, { kind: "PALLET", palletId: two }));
    expect(await job()).toEqual({ ...before, lastNo: 3, palletsHere: 3 });
    expect(await world.rows("stockPalletLines")).toMatchObject([
      { palletId: one, no: 1, pieces: 380 },
      { palletId: two, no: 2, pieces: 410 },
      { no: 3, pieces: 10 },
    ]);
    // One without a job is as it always was.
    expectWritten(await off(plain, { kind: "NEW", heightMm: 500 }));
  });

  it.each([
    ["read directly", false],
    ["from the rows per area", true],
  ])("is marked on the map, so it is no target, %s", async (_, ready) => {
    const { world, pack, store } = await bayWorld();
    if (ready)
      await world.t.run((ctx) =>
        ctx.db.insert("storageZoneOccupancyReadiness", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          version: ZONE_OCCUPANCY_VERSION,
          ready: true,
        } as Doc<"storageZoneOccupancyReadiness">),
      );
    const plain = await world.pallet({ at: ["A02", 0, 0] });
    const [ofJob, spare] = (await pack(400, { spare: 100 })).palletIds;
    await store([ofJob!, spare!]);
    const { pallets } = (await boardOf(world)).stock;
    expect(pallets.get(ofJob!)?.pallet.ofJob).toBe(true);
    // One that was kept here without a job can still take pieces.
    for (const id of [spare!, plain])
      expect(pallets.get(id)?.pallet).not.toHaveProperty("ofJob");
  });
});

describe("a part of a job's pallet for another building of our own", () => {
  const wholeOnly = {
    written: false,
    error: {
      code: "JOB_PALLET_GOES_WHOLE",
      field: "lines",
      values: { pallet: "P-000001" },
    },
  };
  async function stored(
    before?: (world: StockWorld) => Promise<"A01" | "A02">,
  ) {
    const at = await bayWorld();
    const { ask, read, products, buildingId, packOne, store } = at;
    const place = await before?.(at.world);
    const palletId = await packOne(400);
    await store([palletId], place);
    const lines = (quantity: number) => [
      { productId: products.film, unit: "PIECES", quantity },
    ];
    const plan = {
      ...{ buildingId, leavesOn: tomorrow, byHand: [], acceptShort: true },
      to: { kind: "BUILDING", buildingId: at.otherBuildingId, name: "" },
    };
    const save = (quantity: number, more: object = {}) =>
      ask(shipments.save, { ...plan, lines: lines(quantity), ...more });
    const look = (quantity: number, toBuilding = true) =>
      read(shipments.pick, {
        ...{ buildingId, byHand: [], lines: lines(quantity), toBuilding },
      });
    return { ...at, palletId, save, look };
  }

  it("is refused when it is planned, not only at the truck", async () => {
    const { world, save, look } = await stored();
    expect(expectAllowed(await save(150))).toEqual(wholeOnly);
    expect(await look(150)).toEqual({ error: wholeOnly.error });
    expect(await world.rows("stockShipments")).toEqual([]);
    // All of it is fine, and a customer can get a part of any pallet.
    expect(await look(400)).toMatchObject({
      pallets: [{ code: "P-000001", part: false }],
      short: [],
    });
    expect(await look(150, false)).toMatchObject({
      pallets: [{ code: "P-000001", pieces: 150, part: true }],
    });
    expectWritten(await save(400));
  });

  it("comes from another pallet when there is one", async () => {
    const { world, save, look, packOne, store } = await stored();
    // It came after the pallet of the job, so that one would leave first.
    const plain = await world.pallet({
      at: ["A02", 0, 0],
      days: -1,
      pieces: 200,
    });
    await store([await packOne(100)], "SH1");
    expect(await look(150)).toMatchObject({
      pallets: [
        { code: "P-000002", pieces: 100, part: false },
        { id: plain, pieces: 50, part: true },
      ],
      short: [],
    });
    expectWritten(await save(150));
  });

  it("does not come from below a pallet of a job, which has to stay", async () => {
    const { world, look, palletId } = await stored(async ({ pallet }) => {
      await pallet({ at: ["A02", 0, 0], pieces: 200 });
      return "A02";
    });
    const { placementId } = (await world.get(palletId))!;
    expect(await world.get(placementId!)).toMatchObject({ slot: { l: 1 } });
    expect(await look(150)).toEqual({ error: wholeOnly.error });
  });

  it("is not kept when a truck to a customer goes to a building instead", async () => {
    const { world, save, ask } = await stored();
    const shipmentId = expectWritten(
      await save(150, { to: { kind: "CUSTOMER", name: "Siam" } }),
    );
    expect(expectAllowed(await save(150, { shipmentId }))).toEqual(wholeOnly);
    expectWritten(await save(400, { shipmentId }));
    expect(await world.rows("stockShipmentPallets")).toMatchObject([
      { active: true },
    ]);
    expectWritten(await ask(shipments.cancel, { shipmentId }));
  });

  it("does not fill up what is short", async () => {
    const { ask, save, undoLast, palletId, packOne, store } = await stored();
    // It was planned while the pallet had no spot yet.
    await undoLast();
    const shipmentId = expectWritten(await save(150));
    await store([palletId]);
    const fill = () => ask(shipments.fill, { shipmentId });
    expect(expectAllowed(await fill())).toEqual(wholeOnly);
    await store([await packOne(150)], "A02");
    expectWritten(await fill());
  });

  it("is still refused at the truck, when the pallet got more since", async () => {
    const { world, ask, save, send, buildingId, palletId } = await stored();
    const shipmentId = expectWritten(await save(400));
    expectWritten(
      await ask(handling.correct, {
        ...{ buildingId, palletId, pieces: 420, reason: "TYPED_WRONG" },
      }),
    );
    expect(await world.rows("stockShipmentPallets")).toMatchObject([
      { pieces: 400 },
    ]);
    expect(expectAllowed(await send(shipmentId))).toMatchObject({
      error: {
        code: "JOB_PALLET_GOES_WHOLE",
        values: { pallet: "P-000001" },
      },
    });
  });
});

describe("a pallet that is missing", () => {
  async function lost() {
    const at = await bayWorld();
    const { world, ask, places, buildingId, packOne, store } = at;
    const palletId = await packOne(400);
    await store([palletId]);
    const locationId = places.A01.id;
    const countId = expectWritten(
      await ask(counts.start, {
        ...{ buildingId, scope: { kind: "PICKED" }, locationIds: [locationId] },
        ...{ blind: false, still: false },
      }),
    );
    expectWritten(
      await ask(counts.mark, {
        ...{ countId, locationId, missing: [palletId], found: [] },
        reason: "NOT_KNOWN",
      }),
    );
    expectWritten(await ask(counts.finish, { countId }));
    if ((await world.get(palletId))?.retiredAt === undefined)
      expectWritten(
        await ask(counts.approve, {
          countId,
          reasons: [{ locationId, reason: "NOT_KNOWN" }],
        }),
      );
    expect(await world.get(palletId)).toMatchObject({
      retirementKind: "MISSING",
    });
    return { ...at, palletId, locationId };
  }
  const isoDays = { deliveryOn: tomorrow };

  it("is off its job until it is found", async () => {
    const { ask, job, palletId, locationId, bay } = await lost();
    expect(await job()).toMatchObject({ here: 0, left: 0, palletsHere: 0 });
    expect((await bay()).items).toMatchObject([
      { state: "missing", pieces: 0 },
    ]);
    expectWritten(await ask(handling.found, { palletId, locationId }));
    expect(await job()).toMatchObject({ here: 400, left: 0, palletsHere: 1 });
  });

  it("is off its job when it is given up as well, and can still be found", async () => {
    const { ask, job, palletId, locationId, bay, undoLast } = await lost();
    const missing = await job();
    const giveUp = { palletIds: [palletId], reason: "NOT_KNOWN" };
    expectWritten(await ask(handling.writeOffMissing, giveUp));
    expect(await job()).toEqual(missing);
    expect((await bay()).items).toMatchObject([
      { state: "gone", ended: "WRITTEN_OFF", pieces: 0, left: 0 },
    ]);
    await undoLast();
    expect(await job()).toEqual(missing);
    expect((await bay()).items).toMatchObject([{ state: "missing" }]);
    expectWritten(await ask(handling.found, { palletId, locationId }));
    expect(await job()).toMatchObject({ here: 400, left: 0, palletsHere: 1 });
  });

  it("opens its cancelled job again, so the number stays taken", async () => {
    const { ask, job, jobId, palletId, locationId, products } = await lost();
    const { customerId, updatedAt: rev } = await job();
    expectWritten(await ask(jobs.finish, { jobId, rev, cancel: true }));
    expect(await job()).toMatchObject({ closedBecause: "CANCELLED" });
    const same = {
      ...{ number: "fo-1", customerId, productId: products.film },
      ...{ ordered: 100, perPallet: 100, ...isoDays },
    };
    expectRefused(await ask(jobs.create, same), "JOB_EXISTS");
    expectWritten(await ask(handling.found, { palletId, locationId }));
    const found = await job();
    expect(found).toMatchObject({ status: "OPEN", here: 400 });
    expect(found).not.toHaveProperty("closedBecause");
  });

  it("gives the number back when its pallets were only undone", async () => {
    const { ask, job, jobId, pack, undoLast, products } = await bayWorld();
    await pack();
    await undoLast();
    const { customerId, updatedAt: rev } = await job();
    expectWritten(await ask(jobs.finish, { jobId, rev, cancel: true }));
    expect(await job()).not.toHaveProperty("numberKey");
    expectWritten(
      await ask(jobs.create, {
        ...{ number: "FO-1", customerId, productId: products.film },
        ...{ ordered: 100, perPallet: 100, ...isoDays },
      }),
    );
  });
});

it("shows a pallet its job, and a customer its sign", async () => {
  const { world, read, packOne, job, jobId, bay } = await bayWorld();
  const { customerId } = await job();
  await world.t.run(async (ctx) => {
    const companyId = await ctx.db.insert("customerCompanies", {
      ...{ orgId: world.orgA, code: "TG", name: "Top Gold" },
      ...{ colour: 3, order: 1, version: 1 },
      ...{ createdAt: 1, createdByUserId: world.userA },
      ...{ updatedAt: 1, updatedByUserId: world.userA },
    } as Omit<Doc<"customerCompanies">, "_id" | "_creationTime">);
    await ctx.db.patch(customerId, { companyId, signColour: 7 });
  });
  const customer = {
    ...{ id: customerId, name: "Siam Print", colour: 7 },
    company: { code: "TG", name: "Top Gold", colour: 3 },
  };
  expect((await bay()).job).toMatchObject({ customer });
  expect(await read(jobs.list, { status: "OPEN" })).toMatchObject({
    items: [{ id: jobId, customer }],
  });
  const palletId = await packOne();
  expect(await read(handling.pallet, { palletId })).toMatchObject({
    state: "waiting",
    job: { id: jobId, number: "FO-1", no: 1, deliveryOn: "2026-12-28" },
  });
  expect(
    await read(handling.pallet, { palletId: await world.pallet() }),
  ).not.toHaveProperty("job");
});

it("reads a job's pallets in pages", async () => {
  const { pack, bay, newJob } = await bayWorld();
  const jobId = await newJob("FO-3", { ordered: 1_500 });
  for (let tap = 0; tap < 3; tap++) await pack(400, { jobId });
  const first = await bay({ jobId, limit: 2 });
  expect(first.items.map(({ no }) => no)).toEqual([3, 2]);
  const rest = await bay({ jobId, limit: 2, cursor: first.cursor });
  expect(rest.items.map(({ no }) => no)).toEqual([1]);
  expect(rest.cursor).toBeNull();
});
