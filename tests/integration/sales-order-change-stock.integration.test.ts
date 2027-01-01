/**
 * A change or a close of a running order with boxes that were booked in stock,
 * kept for the customer, or sent later. No box is lost, and none goes twice.
 */
import { describe, expect, it } from "vitest";

import * as shipments from "../../convex/stock/shipments";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Awaited<ReturnType<RunningWorld["running"]>>;
type Line = Awaited<ReturnType<RunningWorld["asAgreed"]>>[number];
type Delivery = NonNullable<Line["deliveries"]>[number];
const [D10, D15, D20] = [day(10), day(15), day(20)];

/** Boxes in deliveries: so many, the day, and how many of them from stock. */
const parts = (
  w: RunningWorld,
  ...all: (readonly [count: number, on: string | null, stock?: number])[]
): Line =>
  w.line(
    w.box,
    all.reduce((sum, [count]) => sum + count, 0),
    {},
    {
      deliveries: all.map(([count, on, stock]) => ({
        quantity: pieces(count),
        ...(on ? { wantedOn: on } : {}),
        ...(stock ? { fromStock: pieces(stock) } : {}),
      })),
    },
  );
/** The agreed item with other deliveries. Each keeps its number. */
async function other(
  w: RunningWorld,
  orderId: OrderId,
  ...all: (readonly [
    no: number | null,
    count: number,
    on: string | null,
    stock?: number,
  ])[]
): Promise<Line> {
  const [first] = await w.asAgreed(orderId);
  return {
    ...first!,
    quantity: pieces(all.reduce((sum, [, count]) => sum + count, 0)),
    deliveries: all.map(([no, count, on, stock]): Delivery => ({
      ...(no === null ? {} : { no }),
      quantity: pieces(count),
      ...(on ? { wantedOn: on } : {}),
      ...(stock ? { fromStock: pieces(stock) } : {}),
    })),
  };
}
/** What is booked now: the day, the pieces, and how many pallets. */
const booked = async (w: RunningWorld) => {
  const rows = (await w.rows("stockShipmentPallets")).filter(
    ({ active }) => active,
  );
  expect(new Set(rows.map(({ palletId }) => palletId)).size).toBe(rows.length);
  return (await w.rows("stockShipments"))
    .filter(({ status }) => status === "PLANNED")
    .map((one) => [
      one.leavesOn,
      one.lines.reduce((sum, { quantity }) => sum + quantity, 0),
      rows.filter(({ shipmentId }) => shipmentId === one._id).length,
    ])
    .sort();
};
const free = async (w: RunningWorld) =>
  allowed(
    await w.nok.as.query(sales.ordersFollow.stock, {
      productIds: [w.box],
      today: day(0),
    }),
  )[0]!.pieces;
const oneShipment = async (w: RunningWorld) => {
  const all = (await w.rows("stockShipments")).filter(
    ({ status }) => status === "PLANNED",
  );
  expect(all).toHaveLength(1);
  return all[0]!;
};

/** 5,000 boxes for day 15, 3,000 of them from stock where 4,000 are free. */
async function fromStock() {
  const w = await runningWorld("must");
  await w.inStock(w.box, 4_000, 1_000);
  const orderId = await w.running([parts(w, [5_000, D15, 3_000])]);
  expect(await booked(w)).toEqual([[D15, 3_000, 3]]);
  expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D15] });
  return { w, orderId };
}

describe("a change with boxes from stock", () => {
  it("moves the shipment with its pallets to another day", async () => {
    const { w, orderId } = await fromStock();
    const before = await oneShipment(w);
    const line = await other(w, orderId, [1, 5_000, D20, 3_000]);
    await w.startAnswered(orderId, [line]);
    expect(await w.work(orderId)).toEqual({
      jobs: [
        {
          kind: "CHANGE",
          line: 1,
          jobId: (await w.job("SO-0001-1"))._id,
          number: "SO-0001-1",
          now: { pieces: 2_000, deliveryOn: D15 },
          will: { pieces: 2_000, deliveryOn: D20 },
        },
      ],
      stock: [
        {
          line: 1,
          delivery: 1,
          shipmentId: before._id,
          number: before.number,
          now: { pieces: 3_000, on: D15 },
          will: { pieces: 3_000, on: D20 },
        },
      ],
    });
    // Nothing moved by looking at it.
    expect(await booked(w)).toEqual([[D15, 3_000, 3]]);
    await w.nok.as.mutation(sales.ordersChange.giveUp, await w.at(orderId));

    expect(await w.change(orderId, [line])).toMatchObject({
      status: "RUNNING",
    });
    expect((await oneShipment(w))._id).toBe(before._id);
    expect(await booked(w)).toEqual([[D20, 3_000, 3]]);
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D20] });
    expect((await w.follow(orderId)).lines[0]!.deliveries).toMatchObject([
      { on: D20, pieces: 5_000, here: 3_000, short: 0 },
    ]);
  });

  it("gives the last pallets back for fewer, and a part of one stays", async () => {
    const { w, orderId } = await fromStock();
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 3_500, D15, 1_500]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    // 1,000 and half of the next pallet, which nobody else can have.
    expect(await booked(w)).toEqual([[D15, 1_500, 2]]);
    expect(await free(w)).toBe(2_000);
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D15] });
  });

  it("books more beside it, and says how many are left when it is too much", async () => {
    const { w, orderId } = await fromStock();
    const line = await other(w, orderId, [1, 6_000, D15, 6_000]);
    expect(await w.change(orderId, [line])).toMatchObject({
      code: "STOCK_IS_LESS",
      field: "lines.0.deliveries.0.fromStock",
      numbers: { wanted: 3_000, left: 1_000 },
    });
    expect(await w.work(orderId)).toMatchObject({
      refused: { code: "STOCK_IS_LESS", numbers: { wanted: 3_000 } },
      stock: [],
    });
    // Nothing half: the order runs as it was.
    expect(await booked(w)).toEqual([[D15, 3_000, 3]]);
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D15] });
    expect(
      await w.work(orderId, w.nok.as, { makeMissing: true }),
    ).toMatchObject({
      // The 2,000 that are not there are made, as many as before.
      jobs: [],
      stock: [{ will: { pieces: 1_000, on: D15 } }],
    });
    expect(
      await w.confirm(orderId, undefined, { makeMissing: true }),
    ).toMatchObject({ status: "RUNNING" });
    expect(await booked(w)).toEqual([
      [D15, 1_000, 1],
      [D15, 3_000, 3],
    ]);
    expect(await free(w)).toBe(0);
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D15] });
    expect((await w.follow(orderId)).lines[0]!.deliveries).toMatchObject([
      { pieces: 6_000, here: 4_000, short: 0 },
    ]);
  });

  it("lets one day have what another day of the same change gives back", async () => {
    const w = await runningWorld();
    await w.inStock(w.box, 3_000, 1_000);
    const orderId = await w.running([
      parts(w, [3_000, D10, 3_000], [2_000, D15]),
    ]);
    expect(await free(w)).toBe(0);
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 1_000, D10, 1_000], [2, 2_000, D15, 2_000]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    expect(await booked(w)).toEqual([
      [D10, 1_000, 1],
      [D15, 2_000, 2],
    ]);
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D15, "CANCELLED"],
    });
  });

  it("frees all of it when the delivery or the item goes away", async () => {
    const { w, orderId } = await fromStock();
    expect(
      await w.change(orderId, [
        w.line(w.tray, 700, { [D20]: 700 }, { theirSatang: 300 }),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    expect(await booked(w)).toEqual([]);
    expect(await free(w)).toBe(4_000);
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D15, "CANCELLED"],
      "SO-0001-2": [700, D20],
    });
    expect(await w.rows("salesOrderShipments")).toEqual([]);
  });

  it("does not touch what left or stands on a truck", async () => {
    const { w, orderId } = await fromStock();
    await w.tick((await oneShipment(w))._id);
    const moved = await other(w, orderId, [1, 5_000, D20, 3_000]);
    expect(await w.change(orderId, [moved])).toMatchObject({
      code: "ON_A_TRUCK",
      field: "lines.0.deliveries.0.fromStock",
    });
    // What is made for that day can still become more.
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...(await w.at(orderId)),
        lines: [await other(w, orderId, [1, 5_500, D15, 3_000])],
      }),
    );
    expect(await w.confirm(orderId)).toMatchObject({ status: "RUNNING" });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_500, D15] });
    expect(await booked(w)).toEqual([[D15, 3_000, 3]]);
  });

  it("is never less than what left, and says how many that is", async () => {
    const { w, orderId } = await fromStock();
    await w.sendPlanned((await oneShipment(w))._id);
    expect(
      await w.start(orderId, [await other(w, orderId, [1, 2_500, D15, 2_500])]),
    ).toEqual({
      ok: false,
      code: "LESS_THAN_PACKED",
      field: "lines.0.quantity",
      packed: 3_000,
    });
    // Another day is for the rest; the boxes that left stay with them.
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 4_000, D15, 3_000]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [1_000, D15] });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({ left: 3_000 });
  });

  it("says what somebody changed on the storage map, and waits for a look", async () => {
    const { w, orderId } = await fromStock();
    const { _id: shipmentId } = await oneShipment(w);
    await w.floor(shipments.cancel, { shipmentId });
    await w.told();
    const line = await other(w, orderId, [1, 5_000, D20, 3_000]);
    expect(await w.change(orderId, [line])).toMatchObject({
      code: "JOB_CHANGED_BY_HAND",
    });
    const work = await w.work(orderId);
    expect(work).toMatchObject({
      stock: [
        {
          shipmentId,
          byHand: { told: { pieces: 3_000, on: D15 }, cancelled: true },
        },
        { will: { pieces: 3_000, on: D20 } },
      ],
    });
    const { rev } = work!.stock[0]!.byHand!;
    expect(
      await w.confirm(orderId, undefined, {
        shipmentsSeen: [{ shipmentId, rev: rev - 1 }],
      }),
    ).toMatchObject({ code: "JOB_CHANGED_BY_HAND" });
    expect(
      await w.confirm(orderId, undefined, {
        shipmentsSeen: [{ shipmentId, rev }],
      }),
    ).toMatchObject({ status: "RUNNING" });
    expect(await booked(w)).toEqual([[D20, 3_000, 3]]);
    expect((await w.follow(orderId)).lines[0]!.deliveries).toMatchObject([
      { on: D20, here: 3_000, short: 0 },
    ]);
  });
});

describe("a change of what waits without a day", () => {
  it("gives a day the boxes that wait, and the rest waits on", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 8_000)]);
    await w.pack("SO-0001-1", 1_000);
    await w.pack("SO-0001-1", 1_000);
    expect(
      await w.change(orderId, [
        await other(w, orderId, [null, 3_000, D15], [null, 5_000, null]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    const [line] = (await w.follow(orderId)).lines;
    expect(line).toMatchObject({
      deliveries: [{ on: D15, pieces: 3_000, short: 0 }],
      waits: { pieces: 5_000 },
    });
    // The 2,000 are with one of the two, and nobody makes them again.
    const jobs = Object.values(await w.jobsOf(orderId));
    expect(jobs.reduce((sum, [count]) => sum + Number(count), 0)).toBe(8_000);
    expect(line!.deliveries[0]!.here + line!.waits!.here).toBe(2_000);
  });

  it("keeps more whole pallets, and never more than the job has room for", async () => {
    const w = await runningWorld();
    await w.inStock(w.box, 4_000, 1_000);
    const orderId = await w.running([parts(w, [5_000, null, 1_000])]);
    expect(await free(w)).toBe(3_000);
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 5_000, null, 3_000]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    expect(await free(w)).toBe(1_000);
    expect((await w.follow(orderId)).lines[0]!.waits).toMatchObject({
      pieces: 5_000,
      here: 3_000,
      toMake: 2_000,
    });
    await w.pack("SO-0001-1", 1_500);
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 5_000, null, 4_000]),
      ]),
    ).toMatchObject({
      code: "KEPT_ARE_HERE",
      numbers: { wanted: 1_000, left: 500 },
    });
    expect(await free(w)).toBe(1_000);
  });

  it("makes nothing more when they only want it when they need it", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 8_000)]);
    await w.pack("SO-0001-1", 1_000);
    const [line] = await w.asAgreed(orderId);
    expect(
      await w.change(orderId, [{ ...line!, whenNeeded: true }]),
    ).toMatchObject({ status: "RUNNING" });
    expect(await w.jobsOf(orderId)).toMatchObject({
      "SO-0001-1": [1_000, null],
    });
    expect((await w.follow(orderId)).lines[0]!.waits).toMatchObject({
      pieces: 8_000,
      here: 1_000,
      toMake: 0,
    });
    // And made again when they want it now after all.
    const { whenNeeded: _, ...now } = (await w.asAgreed(orderId))[0]!;
    expect(await w.change(orderId, [now])).toMatchObject({ ok: true });
    const jobs = Object.values(await w.jobsOf(orderId));
    expect(jobs.reduce((sum, [count]) => sum + Number(count), 0)).toBe(8_000);
  });

  it("leaves room for what goes later, and says how much that is", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 8_000)]);
    await w.pack("SO-0001-1", 1_000);
    await w.pack("SO-0001-1", 1_000);
    await w.sendSome(orderId, 2_000, D10);
    expect(
      await w.start(orderId, [
        await other(w, orderId, [null, 7_000, D15], [null, 1_000, null]),
      ]),
    ).toEqual({
      ok: false,
      code: "HAS_LATER_DAYS",
      field: "lines.0.quantity",
      numbers: { wanted: 1_000, left: 2_000 },
    });
    expect(
      await w.change(orderId, [
        await other(w, orderId, [null, 4_000, D15], [null, 2_500, null]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    const [line] = (await w.follow(orderId)).lines;
    expect(line).toMatchObject({
      deliveries: [
        { kind: "SEND", on: D10, pieces: 2_000, here: 2_000, short: 0 },
        { kind: "DELIVERY", on: D15, pieces: 4_000, short: 0 },
      ],
      waits: { pieces: 500, here: 0, toMake: 500 },
    });
  });

  it("counts boxes that left for a day that is taken away", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 5_000, { [D10]: 2_000 })]);
    await w.send(await w.pack("SO-0001-1", 1_000));
    // The Planner has not said yes to these.
    await w.sendSome(orderId, 3_000, D15);
    expect(
      await w.change(orderId, [await other(w, orderId, [null, 3_500, null])]),
    ).toMatchObject({
      code: "HAS_LATER_DAYS",
      field: "lines.0.quantity",
      numbers: { wanted: 3_500, left: 4_000 },
    });
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D10],
      "SO-0001-2": [3_000, null],
    });
    await w.nok.as.mutation(sales.ordersChange.giveUp, await w.at(orderId));
    expect(
      await w.change(orderId, [await other(w, orderId, [null, 4_500, null])]),
    ).toMatchObject({ status: "RUNNING" });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      left: 1_000,
      deliveries: [{ state: "ASKED", pieces: 3_000 }],
      waits: { pieces: 500 },
    });
  });

  it("leaves what left with its day when that day gets less", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 5_000, { [D15]: 5_000 })]);
    await w.send(await w.pack("SO-0001-1", 1_000));
    await w.pack("SO-0001-1", 1_000);
    await w.pack("SO-0001-1", 1_000);
    // 3,000 are packed, and the day has only 2,000 now.
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 2_000, D15], [null, 3_000, null]),
      ]),
    ).toMatchObject({ status: "RUNNING" });
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D15],
      "SO-0001-2": [3_000, null],
    });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      left: 1_000,
      deliveries: [{ on: D15, pieces: 2_000, left: 1_000, here: 1_000 }],
      waits: { pieces: 3_000, here: 1_000, toMake: 2_000 },
    });
  });

  it("does not count what left before for what is sent later", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 2_000, { [D10]: 2_000 })]);
    await w.send(await w.pack("SO-0001-1", 1_000));
    const gone = await w.change(orderId, [
      await other(w, orderId, [null, 2_000, null]),
    ]);
    expect(gone).toMatchObject({ status: "RUNNING" });
    // All that is still to come of the same job.
    await w.sendSome(orderId, 1_000, D15);
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [1_000, null, "ALL_LEFT"],
      "SO-0001-2": [1_000, D15],
    });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      left: 1_000,
      deliveries: [{ state: "WAITING", pieces: 1_000, left: 0, short: 0 }],
    });
    await w.send(await w.pack("SO-0001-2", 1_000));
    expect((await w.read(orderId)).status).toBe("CLOSED");
  });

  it("lets some of it go while somebody works on a change", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 8_000)]);
    await w.pack("SO-0001-1", 1_000);
    expect(
      await w.start(orderId, [await other(w, orderId, [null, 9_000, null])]),
    ).toMatchObject({ ok: true });
    await w.sendSome(orderId, 1_000, D10);
    // That is the order, and not the change: the Planner is asked at once.
    expect(await w.sendSome(orderId, 3_000, D15)).toMatchObject({ ok: true });
    const open = (await w.read(orderId, w.krit.as)).questions;
    expect(open.filter(({ kind }) => kind === "SEND")).toMatchObject([
      { key: "send:2", send: { quantity: pieces(3_000), on: D15 } },
    ]);
    expect(
      (await w.changed(orderId)).questions.filter(
        ({ kind }) => kind === "SEND",
      ),
    ).toEqual([]);
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:2", { choice: "TAKE" }),
    );
    expect(await w.read(orderId)).toMatchObject({
      change: { status: "CHECK" },
      questions: [{ kind: "PRICE_NEEDED" }],
    });
    expect(await w.confirm(orderId)).toMatchObject({ status: "RUNNING" });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      deliveries: [
        { pieces: 1_000, here: 1_000, short: 0 },
        { pieces: 3_000, short: 0 },
      ],
      waits: { pieces: 5_000, toMake: 5_000 },
    });
  });
});

describe("closing the rest with boxes from stock", () => {
  it("frees the booked boxes, and nobody is told to ask any more", async () => {
    const { w, orderId } = await fromStock();
    expect(await w.rest(orderId)).toMatchObject([
      { ordered: 5_000, sent: 0, here: 3_000, toMake: 2_000 },
    ]);
    expect(
      await w.close(orderId, [{ line: 1, here: 3_000, made: "FREE" }]),
    ).toMatchObject({ status: "CLOSED" });
    expect(await booked(w)).toEqual([]);
    expect(await free(w)).toBe(4_000);
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D15, "CANCELLED"],
    });
    expect(await w.rows("salesOrderShipments")).toEqual([]);
  });

  it("keeps them for their day, and is over when they arrived", async () => {
    const { w, orderId } = await fromStock();
    const { _id } = await oneShipment(w);
    expect(
      await w.close(orderId, [{ line: 1, here: 3_000, made: "KEEP" }]),
    ).toMatchObject({ status: "RUNNING", versionNo: 2 });
    expect((await w.read(orderId)).lines).toMatchObject([
      {
        quantity: pieces(3_000),
        deliveries: [{ no: 1, fromStock: pieces(3_000), on: D15 }],
      },
    ]);
    expect(await booked(w)).toEqual([[D15, 3_000, 3]]);
    await w.sendPlanned(_id);
    expect((await w.read(orderId)).status).toBe("RUNNING");
    await w.arrived(_id);
    expect(await w.read(orderId)).toMatchObject({
      status: "CLOSED",
      closed: { because: "ALL_ARRIVED" },
    });
  });

  it("does not take boxes off a truck", async () => {
    const { w, orderId } = await fromStock();
    await w.tick((await oneShipment(w))._id);
    expect(
      await w.close(orderId, [{ line: 1, here: 3_000, made: "FREE" }]),
    ).toMatchObject({ code: "BOXES_NOT_FREE", reason: "PALLET_BOOKED" });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D15] });
  });

  it("ends the reminder, and takes back what the Planner did not answer", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 2_000),
      w.line(w.tray, 1_000),
    ]);
    await w.pack("SO-0001-1", 2_000);
    await w.told();
    expect(await w.rows("salesOrderKept")).toHaveLength(1);
    await w.sendSome(orderId, 500, D15, { line: 2 });
    expect((await w.read(orderId, w.krit.as)).open).toMatchObject([
      { step: "PLAN" },
    ]);
    expect(
      await w.close(orderId, [
        { line: 1, here: 2_000, made: "FREE" },
        { line: 2, here: 0 },
      ]),
    ).toMatchObject({ status: "CLOSED" });
    expect(await w.rows("salesOrderKept")).toEqual([]);
    const over = await w.read(orderId, w.krit.as);
    expect(over.open).toEqual([]);
    expect(over.questions.filter(({ kind }) => kind === "SEND")).toEqual([]);
    for (const { as } of [w.nok, w.krit])
      expect(
        allowed(await as.query(sales.ordersReads.waiting, {})).orders,
      ).toEqual([]);
  });

  it("keeps what is here of a later delivery, and makes no more of it", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 8_000)]);
    await w.pack("SO-0001-1", 1_000);
    await w.sendSome(orderId, 3_000, D15);
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect(
      await w.close(orderId, [{ line: 1, here: 1_000, made: "KEEP" }]),
    ).toMatchObject({ status: "RUNNING" });
    const [line] = (await w.follow(orderId)).lines;
    expect(line).toMatchObject({
      quantity: pieces(1_000),
      deliveries: [{ pieces: 1_000, here: 1_000, short: 0 }],
    });
    expect(line).not.toHaveProperty("waits");
  });
});

describe("giving kept boxes several days in one change", () => {
  const first = "SO-0001-1";
  it.each([
    { packed: [500, 500], days: [500, 500] },
    { packed: [400, 300, 300], days: [400, 300, 300] },
    { packed: [1000], days: [400, 300, 300] },
    { packed: [500, 100], days: [500, 500] },
  ])(
    "shares $packed over $days and makes only the rest",
    async ({ packed, days }) => {
      const w = await runningWorld();
      const orderId = await w.running([w.line(w.box, 1000)]);
      for (const count of packed) await w.pack(first, count);
      const dates = [D10, D15, D20];
      await w.startAnswered(orderId, [
        await other(
          w,
          orderId,
          ...days.map((count, i) => [null, count, dates[i]!] as const),
        ),
      ]);
      const work = await w.work(orderId);
      expect(work?.refused).toBeUndefined();
      expect(work?.jobs).toHaveLength(days.length);
      expect(await w.confirm(orderId)).toMatchObject({ versionNo: 2 });
      const actual = await w.jobsOf(orderId);
      for (const job of work!.jobs)
        expect(actual[job.number]).toEqual([
          job.will!.pieces,
          job.will!.deliveryOn,
        ]);
      const deliveries = (await w.follow(orderId)).lines[0]!.deliveries;
      expect(deliveries).toMatchObject(
        days.map((pieces, i) => ({ on: dates[i], pieces, short: 0 })),
      );
      const total = packed.reduce((a, b) => a + b, 0);
      expect(deliveries.reduce((sum, d) => sum + d.here, 0)).toBe(total);
      if (total === 600)
        expect(deliveries.map(({ here }) => here)).toEqual([500, 100]);
      expect(
        (await w.rows("stockPalletLines")).reduce(
          (sum, l) => sum + l.pieces,
          0,
        ),
      ).toBe(total);
    },
  );

  it("keeps what left on its own job and splits what is here twice", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1000)]);
    await w.byHand(first, { deliveryOn: D10 });
    await w.send(await w.pack(first, 200));
    await w.byHand(first, { deliveryOn: null });
    await w.pack(first, 400);
    await w.pack(first, 400);
    expect(
      await w.change(orderId, [
        await other(
          w,
          orderId,
          [null, 400, D10],
          [null, 400, D15],
          [null, 200, null],
        ),
      ]),
    ).toMatchObject({ versionNo: 2 });
    expect(await w.job(first)).toMatchObject({
      left: 200,
      here: 0,
      ordered: 200,
    });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      left: 200,
      deliveries: [
        { here: 400, left: 0 },
        { here: 400, left: 0 },
      ],
    });
  });

  it("fills room beside a dated job and keeps that job", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1200, { [D10]: 200 })]);
    await w.pack(first, 200);
    for (const count of [300, 700]) await w.pack("SO-0001-2", count);
    expect(
      await w.change(orderId, [
        await other(w, orderId, [1, 500, D10], [null, 700, D15]),
      ]),
    ).toMatchObject({ versionNo: 2 });
    expect(await w.job(first)).toMatchObject({
      ordered: 200,
      here: 200,
      deliveryOn: D10,
    });
    expect((await w.follow(orderId)).lines[0]!.deliveries).toMatchObject([
      { here: 500, short: 0 },
      { here: 700, short: 0 },
    ]);
  });

  it("refuses a fifth share on one pallet before moving any of it", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1000)]);
    await w.pack(first, 1000);
    const dates = [D10, D15, D20, day(25), day(30)];
    const answer = await w.change(orderId, [
      await other(w, orderId, ...dates.map((on) => [null, 200, on] as const)),
    ]);
    expect(answer).toMatchObject({
      code: "JOB_NOT_POSSIBLE",
      reason: "SHARED_PALLET_GOES_WHOLE",
    });
    expect(await w.jobsOf(orderId)).toEqual({ [first]: [1000, null] });
  });

  it("leaves the job intact when a pallet is already on a truck", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1000)]);
    await w.byHand(first, { deliveryOn: D10 });
    const loaded = await w.pack(first, 500);
    await w.pack(first, 500);
    await w.load([loaded]);
    expect(
      await w.change(orderId, [
        await other(w, orderId, [null, 500, D10], [null, 500, D15]),
      ]),
    ).toMatchObject({ code: "ON_A_TRUCK" });
    expect(await w.jobsOf(orderId)).toEqual({ [first]: [1000, D10] });
  });
});

it("does not rebook a pallet that expired since its first booking", async () => {
  const w = await runningWorld();
  const [id] = await w.inStock(w.box, 1000, 1000);
  const orderId = await w.running([parts(w, [1000, D10, 1000], [1000, D15])]);
  await w.world.t.run((ctx) =>
    ctx.db.patch("finishedGoodsPallets", id!, { expiresOn: "2000-01-01" }),
  );
  const line = await other(w, orderId, [1, 1000, D10], [2, 1000, D15, 1000]);
  await w.startAnswered(orderId, [line]);
  expect(await w.work(orderId)).toMatchObject({
    refused: { code: "STOCK_IS_LESS" },
  });
  expect(await w.confirm(orderId)).toMatchObject({ code: "STOCK_IS_LESS" });
  expect(await booked(w)).toEqual([[D10, 1000, 1]]);
});
