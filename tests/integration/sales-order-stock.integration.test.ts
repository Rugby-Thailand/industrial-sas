/** Deliveries that come from stock that is here, and nobody gets twice. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as jobs from "../../convex/stock/jobs";
import * as shipments from "../../convex/stock/shipments";
import { orderStockWorld, type OrderStockWorld } from "../fixtures/order-stock";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

const free = async (w: OrderStockWorld, productId = w.tray) =>
  allowed(
    await w.nok.as.query(sales.ordersFollow.stock, {
      productIds: [productId],
      today: day(0),
    }),
  )[0]!.pieces;
/** An order of trays for one day, with so many from stock. */
const trays = (
  w: OrderStockWorld,
  amount: number,
  fromStock: number,
  on: string | null = day(14),
) => [
  w.line(w.tray, amount, [
    {
      quantity: pieces(amount),
      ...(on ? { wantedOn: on } : {}),
      fromStock: pieces(fromStock),
    },
  ]),
];
const booked = async (w: OrderStockWorld) =>
  (await w.rows("stockShipmentPallets")).filter(({ active }) => active);

describe("A day from stock", () => {
  it("books what is here for the day, and makes only the rest", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 3_000, 1_000);
    expect(await free(w)).toBe(3_000);
    const orderId = await w.running(trays(w, 5_000, 3_000));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1, ordered: 2_000, on: day(14) },
    ]);
    const [plan] = await w.rows("stockShipments");
    // The storage map shows it on its day, with the customer and the order.
    expect(plan).toMatchObject({
      status: "PLANNED",
      leavesOn: day(14),
      reference: (await w.read(orderId)).number,
      to: { kind: "CUSTOMER", customerId: w.customerId },
      lines: [{ productId: w.tray, unit: "PIECES", quantity: 3_000 }],
    });
    expect(await booked(w)).toHaveLength(3);
    expect(await free(w)).toBe(0);
    const [one] = (await w.follow(orderId)).lines;
    expect(one!.deliveries).toMatchObject([
      { state: "PACKED", here: 3_000, pieces: 5_000, short: 0 },
    ]);
    expect(
      allowed(await w.nok.as.query(sales.ordersReads.history, { orderId }))
        .events.map(({ kind, pieces: count }) => [kind, count])
        .filter(([kind]) => kind === "STOCK_USED"),
    ).toEqual([["STOCK_USED", 3_000]]);
  });

  it("leaves with the planned shipment, and arrives", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 3_000, 1_000);
    const orderId = await w.running(trays(w, 2_500, 2_500));
    expect(await w.jobsOf(orderId)).toEqual([]);
    const [plan] = await w.rows("stockShipments");
    await w.sendPlanned(plan!._id);
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      left: 2_500,
      deliveries: [{ state: "LEFT", left: 2_500, short: 0 }],
    });
    await w.arrive(plan!._id);
    expect((await w.follow(orderId)).lines[0]!.deliveries).toMatchObject([
      { state: "ARRIVED", arrived: 2_500 },
    ]);
  });

  it("does not make up for less silently: it says how many are left", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 2_000, 1_000);
    const orderId = await w.typed(trays(w, 5_000, 3_000));
    expect(allowed(await w.confirm(orderId))).toMatchObject({
      code: "STOCK_IS_LESS",
      field: "lines.0.deliveries.0.fromStock",
      numbers: { wanted: 3_000, left: 2_000 },
    });
    expect((await w.read(orderId)).status).toBe("CHECK");
    expect(await w.jobsOf(orderId)).toEqual([]);
    expect(await booked(w)).toEqual([]);
    // Somebody read that, and wants the missing ones made.
    ordered(await w.confirm(orderId, { makeMissing: true }));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { ordered: 3_000, on: day(14) },
    ]);
    expect(await free(w)).toBe(0);
  });

  it("gives the same boxes to one of two orders at the same moment", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 3_000, 1_000);
    const one = await w.typed(trays(w, 3_000, 3_000));
    const two = await w.typed(trays(w, 2_000, 2_000));
    const answers = (await Promise.all([w.confirm(one), w.confirm(two)])).map(
      (answer) => allowed(answer),
    );
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers.find(({ ok }) => !ok)).toMatchObject({
      code: "STOCK_IS_LESS",
    });
    const pallets = (await booked(w)).map(({ palletId }) => palletId);
    expect(new Set(pallets).size).toBe(pallets.length);
  });

  it("is never what a job, a shipment or a hold already has", async () => {
    const w = await orderStockWorld();
    const [first] = await w.inStock(w.tray, 4_000, 1_000);
    await w.world.t.run((ctx) =>
      ctx.db.patch(first!, { holdReason: "Wet corner" }),
    );
    expect(await free(w)).toBe(3_000);
    const other = await w.running([w.line(w.tray, 1_000)]);
    const [job] = (await w.jobs()).filter(({ orderId }) => orderId === other);
    await w.pack(job!._id, 1_000);
    expect(await free(w)).toBe(3_000);
    await w.running(trays(w, 1_000, 1_000));
    expect(await free(w)).toBe(2_000);
  });

  it("comes free again when the storage map cancels it, and the order shows it", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 3_000, 1_000);
    const orderId = await w.running(trays(w, 3_000, 3_000));
    const [plan] = await w.rows("stockShipments");
    await w.floor(shipments.cancel, { shipmentId: plan!._id });
    expect(await free(w)).toBe(3_000);
    expect((await w.follow(orderId)).lines[0]!.deliveries).toMatchObject([
      { state: "WAITING", here: 0, short: 3_000 },
    ]);
  });
});

describe("Without a day from stock", () => {
  it("keeps whole pallets for the customer, and counts them as made", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 3_000, 1_000);
    const orderId = await w.running(trays(w, 8_000, 3_000, null));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { ordered: 8_000, on: null, here: 3_000 },
    ]);
    expect(await free(w)).toBe(0);
    expect((await w.follow(orderId)).lines[0]!.waits).toMatchObject({
      pieces: 8_000,
      here: 3_000,
      toMake: 5_000,
    });
    // On the floor they are of this customer's job now.
    const [pallet] = await w.rows("finishedGoodsPallets");
    expect(pallet).toMatchObject({ ofJob: true });
    // Another order does not get them.
    const other = await w.typed(trays(w, 1_000, 1_000));
    expect(allowed(await w.confirm(other))).toMatchObject({
      code: "STOCK_IS_LESS",
      numbers: { left: 0 },
    });
  });

  it("makes nothing more when the rest is only made when needed", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.tray, 3_000, 1_000);
    const [line] = trays(w, 8_000, 3_000, null);
    const orderId = await w.running([{ ...line!, whenNeeded: true }]);
    expect(await w.jobsOf(orderId)).toMatchObject([
      { ordered: 3_000, on: null, here: 3_000 },
    ]);
    expect((await w.follow(orderId)).lines[0]!.waits).toMatchObject({
      pieces: 8_000,
      here: 3_000,
      toMake: 0,
    });
  });
});

describe("Sending some from stock", () => {
  it("lowers what is still to make, and takes it back again", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    await w.inStock(w.tray, 2_000, 1_000);
    expect(
      allowed(await w.send(orderId, 3_000, { fromStock: true })),
    ).toMatchObject({
      code: "STOCK_IS_LESS",
      numbers: { wanted: 3_000, left: 2_000 },
    });
    ordered(await w.send(orderId, 2_000, { fromStock: true }));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      { no: 2, ordered: 6_000, on: null },
    ]);
    expect((await w.follow(orderId)).lines[1]).toMatchObject({
      deliveries: [{ kind: "SEND", state: "HERE", here: 2_000, short: 0 }],
      waits: { pieces: 6_000, toMake: 6_000 },
    });
    ordered(
      await w.nok.as.mutation(sales.ordersSends.takeBack, {
        ...(await w.now(orderId)),
        send: 1,
      }),
    );
    expect(await free(w)).toBe(2_000);
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      { no: 2, ordered: 8_000, on: null },
    ]);
  });

  it("does not take others while theirs are here", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    const job = (await w.jobs()).find(({ number }) => number.endsWith("-2"))!;
    for (let index = 0; index < 7; index += 1) await w.pack(job._id, 1_000);
    await w.inStock(w.tray, 5_000, 1_000);
    expect(
      allowed(await w.send(orderId, 2_000, { fromStock: true })),
    ).toMatchObject({
      code: "KEPT_ARE_HERE",
      numbers: { wanted: 2_000, left: 1_000 },
    });
  });

  it("leaves no job behind when all of it came from stock", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    await w.inStock(w.tray, 8_000, 1_000);
    ordered(await w.send(orderId, 8_000, { fromStock: true }));
    expect((await w.jobsOf(orderId))[1]).toMatchObject({ status: "CLOSED" });
    expect((await w.follow(orderId)).lines[1]).not.toHaveProperty("waits");
    ordered(
      await w.nok.as.mutation(sales.ordersSends.takeBack, {
        ...(await w.now(orderId)),
        send: 1,
      }),
    );
    expect((await w.follow(orderId)).lines[1]!.waits).toMatchObject({
      pieces: 8_000,
      toMake: 8_000,
    });
  });
});

describe("Several places", () => {
  const site = (w: OrderStockWorld, customerId = w.customerId) =>
    w.world.t.run((ctx) =>
      ctx.db.insert("customerSites", {
        orgId: w.world.orgA,
        customerId,
        label: "Rayong, dock 5",
        line: "99 Moo 4",
        subdistrict: "Pluak Daeng",
        district: "Pluak Daeng",
        province: "Rayong",
        postcode: "21140",
        isDefault: true,
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        createdByUserId: w.world.userA,
        updatedAt: 1,
        updatedByUserId: w.world.userA,
      }),
    );

  it("splits 12,000 over two docks, and 2,000 wait without a day", async () => {
    const w = await orderStockWorld();
    const siteId = await site(w);
    expect(
      allowed(
        await w.nok.as.query(sales.ordersFollow.places, {
          customerId: w.customerId,
        }),
      ),
    ).toMatchObject([{ siteId, name: "Rayong, dock 5" }]);
    await w.inStock(w.box, 4_000, 1_000);
    const orderId = await w.running([
      w.line(w.box, 12_000, [
        {
          quantity: pieces(6_000),
          wantedOn: day(14),
          place: "Rayong, dock 2",
        },
        {
          quantity: pieces(4_000),
          wantedOn: day(14),
          siteId,
          fromStock: pieces(4_000),
        },
      ]),
    ]);
    expect(await w.jobsOf(orderId)).toMatchObject([
      { ordered: 6_000, on: day(14) },
      { ordered: 2_000, on: null },
    ]);
    // The truck goes to the place that was chosen.
    expect((await w.rows("stockShipments"))[0]).toMatchObject({
      to: { siteId },
    });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      deliveries: [
        { pieces: 6_000, place: "Rayong, dock 2", state: "WAITING" },
        { pieces: 4_000, place: "Rayong, dock 5", state: "HERE" },
      ],
      waits: { pieces: 2_000 },
    });
    ordered(await w.send(orderId, 1_000, { line: 1, siteId }));
    expect((await w.follow(orderId)).lines[0]!.deliveries.at(-1)).toMatchObject(
      { state: "ASKED", place: "Rayong, dock 5" },
    );
  });

  it("takes no place of another customer", async () => {
    const w = await orderStockWorld();
    const theirs = await site(w, await w.customer("OTHER", "Somebody else"));
    const [line] = trays(w, 1_000, 1_000);
    expect(
      allowed(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          lines: [
            {
              ...line!,
              deliveries: [{ ...line!.deliveries[0]!, siteId: theirs }],
            },
          ],
        }),
      ),
    ).toMatchObject({
      code: "FIELD_INVALID",
      field: "lines.0.deliveries.0.siteId",
    });
    const orderId = await w.bangPu();
    expect(
      allowed(await w.send(orderId, 1_000, { siteId: theirs })),
    ).toMatchObject({ code: "FIELD_INVALID", field: "siteId" });
  });
});

it("changes nothing on the floor for who has no orders", async () => {
  const w = await orderStockWorld();
  await w.inStock(w.box, 2_000, 1_000);
  const { documentId } = await w.floor(jobs.create, {
    number: "FO-1",
    customerId: w.customerId,
    productId: w.box,
    ordered: 1_000,
    perPallet: 1_000,
    deliveryOn: day(3),
  });
  const pallet = await w.pack(documentId as Id<"stockPackJobs">, 1_000);
  await w.leave(await w.load([pallet]));
  await w.told();
  for (const table of [
    "salesOrders",
    "salesOrderKept",
    "salesOrderShipments",
  ] as const)
    expect(await w.rows(table)).toEqual([]);
});
