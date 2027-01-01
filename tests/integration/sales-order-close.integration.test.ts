import { describe, expect, it } from "vitest";

import * as loads from "../../convex/stock/loads";
import { expectDenied } from "../fixtures/domain-results";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

const [D10, D15] = [day(10), day(15)];

/** 5,000 boxes in two parts: SO-0001-1 for day 10, SO-0001-2 for day 15. */
const boxes = (w: RunningWorld) =>
  w.running([w.line(w.box, 5_000, { [D10]: 2_000, [D15]: 3_000 })]);
/** The first part is sent, and 1,000 of the second are made and here. */
async function halfway() {
  const w = await runningWorld();
  const orderId = await boxes(w);
  await w.send(
    await w.pack("SO-0001-1", 1_000),
    await w.pack("SO-0001-1", 1_000),
  );
  const here = await w.pack("SO-0001-2", 1_000);
  return { w, orderId, here };
}

describe("closing the rest of an order", () => {
  it("keeps what is made for them, and the rest is not made any more", async () => {
    const { w, orderId, here } = await halfway();
    expect(await w.rest(orderId)).toEqual([
      {
        line: 1,
        text: "Shipping box",
        unit: "ใบ",
        ordered: 5_000,
        sent: 2_000,
        here: 1_000,
        toMake: 2_000,
        noJob: false,
      },
    ]);
    for (const [lines, answer] of [
      [
        [{ line: 1, here: 1_000 }],
        { code: "SAY_WHAT_WITH_MADE", field: "lines.0.made", packed: 1_000 },
      ],
      // More was made since somebody looked.
      [
        [{ line: 1, here: 900, made: "KEEP" }],
        { code: "MADE_SINCE", field: "lines.0", packed: 1_000 },
      ],
      [
        [{ line: 9, here: 0 }],
        { code: "FIELD_INVALID", field: "lines.0.line" },
      ],
    ] as const)
      expect(await w.close(orderId, [...lines])).toEqual({
        ok: false,
        ...answer,
      });
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D10, "ALL_LEFT"],
      "SO-0001-2": [3_000, D15],
    });

    expect(
      await w.close(orderId, [{ line: 1, here: 1_000, made: "KEEP" }]),
    ).toMatchObject({ ok: true, status: "RUNNING", versionNo: 2 });
    expect(await w.read(orderId)).toMatchObject({
      status: "RUNNING",
      open: [],
      lines: [
        {
          quantity: pieces(3_000),
          deliveries: [
            { no: 1, quantity: pieces(2_000), on: D10 },
            { no: 2, quantity: pieces(1_000), on: D15 },
          ],
        },
      ],
      // 3,000 at 5.00.
      offer: { money: { netSatang: 1_500_000 } },
      versions: [{ versionNo: 2, confirmed: { way: "LINE" } }, {}],
    });
    // As after "no more to make" on the Jobs page: only what is made is left.
    expect(await w.jobsOf(orderId)).toMatchObject({
      "SO-0001-2": [1_000, D15],
    });
    // The kept boxes can still go, and then the order is over by itself.
    await w.send(here);
    expect(await w.read(orderId)).toMatchObject({
      status: "CLOSED",
      closed: { because: "ALL_ARRIVED" },
    });
    expect((await w.events(orderId)).slice(0, 2)).toMatchObject([
      { kind: "CLOSED" },
      { kind: "REST_CLOSED", jobs: ["SO-0001-2"], way: "LINE" },
    ]);
  });

  it("frees what is made for others, and the order is over", async () => {
    const { w, orderId, here } = await halfway();
    const args = {
      ...(await w.at(orderId)),
      way: "EMAIL" as const,
      lines: [{ line: 1, here: 1_000, made: "FREE" as const }],
    };
    const close = () => w.nok.as.mutation(sales.ordersClose.closeRest, args);
    const first = ordered(await close());
    expect(first).toMatchObject({ status: "CLOSED", versionNo: 2 });
    // A second tap does nothing twice.
    expect(ordered(await close())).toEqual({ ...first, replayed: true });
    expect(
      allowed(
        await w.nok.as.mutation(sales.ordersClose.closeRest, {
          ...args,
          requestId: w.requestId(),
        }),
      ),
    ).toMatchObject({ code: "VERSION_CONFLICT", changedBy: "Nok" });

    const pallets = await w.rows("finishedGoodsPallets");
    const freed = pallets.find(({ _id }) => _id === here)!;
    expect(freed).toMatchObject({ status: "STORED", noJob: true });
    // Its job has it no longer, and nobody packs for it any more.
    expect(await w.jobsOf(orderId)).toMatchObject({
      "SO-0001-1": [2_000, D10, "ALL_LEFT"],
      "SO-0001-2": [3_000, D15, "CANCELLED"],
    });
    expect(await w.job("SO-0001-2")).toMatchObject({ here: 0, left: 0 });
    // The pallets that left still say whose they were.
    expect(pallets.filter(({ noJob }) => noJob)).toHaveLength(1);
    expect(await w.read(orderId)).toMatchObject({
      status: "CLOSED",
      lines: [{ quantity: pieces(2_000) }],
      offer: { money: { netSatang: 1_000_000 } },
    });
    expect(
      (await w.events(orderId)).find(({ kind }) => kind === "REST_CLOSED"),
    ).toMatchObject({ pieces: 1_000, way: "EMAIL" });
    // It is no longer in what they owe, and it is found with the closed ones.
    const list = async (group: "RUNNING" | "DONE") =>
      allowed(
        await w.nok.as.query(sales.ordersReads.list, {
          group,
          pageSize: 20,
        }),
      ).orders;
    expect(await list("DONE")).toMatchObject([{ orderId }]);
    expect(await list("RUNNING")).toEqual([]);
  });

  it("closes one item, and the others run on as they were", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 3_000 }),
      w.line(w.tray, 8_000),
    ]);
    expect(await w.close(orderId, [{ line: 2, here: 0 }])).toMatchObject({
      status: "RUNNING",
      versionNo: 2,
    });
    expect((await w.read(orderId)).lines).toMatchObject([
      { no: 1, quantity: pieces(3_000) },
    ]);
    expect(await w.jobsOf(orderId)).toMatchObject({
      "SO-0001-1": [3_000, D15],
      "SO-0001-2": [8_000, null, "CANCELLED"],
    });
    // Nothing of it was made, so there is no paper with nothing on it.
    expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
      status: "CLOSED",
      versionNo: 2,
    });
    expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
      code: "STEP_IS_OVER",
    });
    expect(await w.rest(orderId)).toBeNull();
  });

  it("does not free a pallet that is on a truck, and then nothing changes", async () => {
    const { w, orderId, here } = await halfway();
    await w.load([here]);
    const before = await w.read(orderId);
    expect(
      await w.close(orderId, [{ line: 1, here: 1_000, made: "FREE" }]),
    ).toMatchObject({ code: "BOXES_NOT_FREE", reason: "PALLET_BOOKED" });
    expect(await w.read(orderId)).toEqual(before);
    expect(await w.jobsOf(orderId)).toMatchObject({
      "SO-0001-2": [3_000, D15],
    });
  });

  it("is for Customer contact, and tells nobody a price", async () => {
    const { w, orderId } = await halfway();
    const args = {
      ...(await w.at(orderId)),
      way: "LINE" as const,
      lines: [{ line: 1, here: 1_000, made: "KEEP" as const }],
    };
    for (const as of [w.krit.as, w.fah.as, w.korn.as, w.beam.as])
      expectDenied(await as.mutation(sales.ordersClose.closeRest, args));
    expectDenied(await w.beam.as.query(sales.ordersClose.rest, { orderId }));
    expect(await w.rest(orderId, w.other)).toBeNull();
    expect(JSON.stringify(await w.rest(orderId, w.krit.as))).not.toMatch(
      /satang|bps/iu,
    );
    // Not while somebody changes it.
    await w.start(orderId, await w.asAgreed(orderId), { poNumber: "PO-2" });
    expect(await w.close(orderId, args.lines)).toMatchObject({
      code: "STEP_IS_OVER",
    });
  });
});

describe("an order that is over", () => {
  it("closes by itself when all of it left, and runs again when it comes back", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 2_000, { [D15]: 2_000 })]);
    const first = await w.pack("SO-0001-1", 1_000);
    const second = await w.pack("SO-0001-1", 1_000);
    await w.send(first);
    expect(await w.read(orderId)).toMatchObject({ status: "RUNNING" });
    const { shipmentId } = await w.send(second);
    expect(await w.read(orderId)).toMatchObject({
      status: "CLOSED",
      closed: { because: "ALL_ARRIVED" },
      actions: [],
    });
    await w.floor(loads.takeBack, { shipmentId });
    await w.told();
    const again = await w.read(orderId);
    expect(again).toMatchObject({ status: "RUNNING" });
    expect(again).not.toHaveProperty("closed");
    expect((await w.events(orderId)).slice(0, 2)).toMatchObject([
      { kind: "OPENED_AGAIN" },
      { kind: "CLOSED" },
    ]);
  });

  it("waits until somebody says that the truck arrived", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([w.line(w.box, 2_000, { [D15]: 2_000 })]);
    const pallets = [
      await w.pack("SO-0001-1", 1_000),
      await w.pack("SO-0001-1", 1_000),
    ];
    const { shipmentId } = await w.send(...pallets);
    expect((await w.job("SO-0001-1")).closedBecause).toBe("ALL_LEFT");
    expect(await w.read(orderId)).toMatchObject({ status: "RUNNING" });
    await w.arrived(shipmentId);
    expect(await w.read(orderId)).toMatchObject({ status: "CLOSED" });
  });

  it("does not close while it is changed, and does after that is given up", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    const pallet = await w.pack("SO-0001-1", 1_000);
    const more = (await w.asAgreed(orderId)).map((one) => ({
      ...one,
      quantity: pieces(1_500),
    }));
    await w.start(orderId, more);
    await w.send(pallet);
    expect(await w.read(orderId)).toMatchObject({ status: "RUNNING" });
    expect(
      ordered(
        await w.nok.as.mutation(sales.ordersChange.giveUp, await w.at(orderId)),
      ),
    ).toMatchObject({ status: "CLOSED" });
    expect(await w.read(orderId)).toMatchObject({ status: "CLOSED" });
  });

  it("is closed by hand when it has only items without a job", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      {
        kind: "TEXT",
        text: "Delivery",
        unit: "ครั้ง",
        quantity: pieces(1),
        deliveries: [],
      },
    ]);
    await w.told();
    expect(await w.rest(orderId)).toMatchObject([{ noJob: true, toMake: 0 }]);
    expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
      status: "CLOSED",
      versionNo: 1,
    });
  });
});

it("waits only for this order's job and shipment among 201 other trucks", async () => {
  const w = await runningWorld("must");
  await w.running([w.line(w.tray, 100, { [D10]: 100 })]);
  const other = await w.customer("OTHER", "Another customer");
  await w.send(await w.pack("SO-0001-1", 100));
  await w.world.t.run(async (ctx) => {
    const { _id, _creationTime, ...sent } = (await ctx.db
      .query("stockDispatches")
      .first())!;
    for (let i = 0; i < 200; i++)
      await ctx.db.insert("stockDispatches", {
        ...sent,
        to: { kind: "CUSTOMER", customerId: other, name: "Other" },
      });
  });
  await w.inStock(w.box, 500, 500);
  const orderId = await w.running([
    w.line(
      w.box,
      1000,
      {},
      {
        deliveries: [
          { quantity: pieces(1000), fromStock: pieces(500), wantedOn: D10 },
        ],
      },
    ),
  ]);
  const shipment = (await w.rows("stockShipments")).find(
    (s) => s.orderId === orderId,
  )!;
  await w.sendPlanned(shipment._id);
  const { shipmentId } = await w.send(await w.pack("SO-0002-1", 500));
  expect((await w.read(orderId)).status).toBe("RUNNING");
  await w.arrived(shipment._id);
  expect((await w.read(orderId)).status).toBe("RUNNING");
  await w.arrived(shipmentId);
  expect((await w.read(orderId)).status).toBe("CLOSED");
});
