import { expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import * as arrivals from "../../convex/stock/arrivals";
import * as history from "../../convex/stock/history";
import * as settings from "../../convex/stock/settings";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, pieces } from "../fixtures/order-world";

async function shipped(w: RunningWorld, from: "stock" | "job") {
  const quantity = pieces(500);
  if (from === "job") {
    const orderId = await w.running([w.line(w.box, 500, { [day(10)]: 500 })]);
    const palletId = await w.pack("SO-0001-1", 500);
    const { shipmentId } = await w.send(palletId);
    return { orderId, shipmentId, palletId };
  }
  const [palletId] = await w.inStock(w.box, 500, 500);
  const orderId = await w.running([
    w.line(
      w.box,
      500,
      {},
      {
        deliveries: [{ quantity, fromStock: quantity, wantedOn: day(10) }],
      },
    ),
  ]);
  const shipmentId = (await w.rows("stockShipments")).find(
    (one) => one.orderId === orderId,
  )!._id;
  await w.sendPlanned(shipmentId);
  return { orderId, shipmentId, palletId: palletId! };
}

it.each(["stock", "job"] as const)(
  "reopens a short optional arrival from %s and closes again on undo",
  async (from) => {
    const w = await runningWorld();
    const { orderId, palletId, shipmentId } = await shipped(w, from);
    expect((await w.read(orderId)).status).toBe("CLOSED");
    await w.arrived(shipmentId, [{ palletId, arrived: 400 }]);
    expect((await w.follow(orderId)).lines).toMatchObject([{ left: 400 }]);
    expect((await w.read(orderId)).status).toBe("RUNNING");
    const dispatchId = (await w.rows("stockDispatches"))[0]!._id;
    await w.floor(arrivals.takeBack, { dispatchId });
    await w.told();
    expect((await w.follow(orderId)).lines).toMatchObject([{ left: 500 }]);
    expect((await w.read(orderId)).status).toBe("CLOSED");
  },
);

it.each(["stock", "job"] as const)(
  "closes an order from %s when the warehouse stops requiring arrivals",
  async (from) => {
    const w = await runningWorld("must");
    const { orderId } = await shipped(w, from);
    expect((await w.read(orderId)).status).toBe("RUNNING");
    await w.floor(settings.save, { set: { flow: { arrive: "off" } } });
    await w.told();
    expect((await w.read(orderId)).status).toBe("CLOSED");
  },
);

it("closes when the customer says in LINE that it arrived, as theirs", async () => {
  const w = await runningWorld("must");
  const { orderId } = await shipped(w, "stock");
  const sending = (await w.rows("stockDispatches"))[0]!;
  const messageId = await w.world.t.run(async (ctx) => {
    const chat = (await ctx.db.query("customerLineChats").first())!;
    return ctx.db.insert("customerLineMessages", {
      ...{ orgId: w.world.orgA, connectionId: chat.connectionId },
      ...{ chatId: chat._id, customerId: w.customerId, at: Date.now() },
      ...{ from: "APP", kind: "QUESTION", state: "SENT" },
      ...{ dispatchId: sending._id, warehouseId: sending.warehouseId },
      queuedByUserId: sending.sentByUserId,
    });
  });
  const { orgA: orgId } = w.world;
  expect(
    await w.world.t.mutation(internal.stock.asking.tapped, {
      ...{ orgId, messageId },
    }),
  ).toMatchObject({ counts: true });
  await w.told();
  expect((await w.read(orderId)).status).toBe("CLOSED");
  expect((await w.events(orderId))[0]).toMatchObject({
    ...{ kind: "CLOSED", by: "Rayong Wiring Systems (LINE)" },
  });
});

it("waits for a customer's own rule until it too is lifted", async () => {
  const w = await runningWorld("must");
  const customerId = w.customerId;
  await w.floor(settings.saveCustomer, { customerId, set: { arrive: true } });
  const { orderId } = await shipped(w, "stock");
  await w.floor(settings.save, { set: { flow: { arrive: "skip" } } });
  await w.told();
  expect((await w.read(orderId)).status).toBe("RUNNING");
  await w.floor(settings.saveCustomer, { customerId, set: { arrive: false } });
  await w.told();
  expect((await w.read(orderId)).status).toBe("CLOSED");
});

it("checks older orders too when the first arrival setting is undone", async () => {
  const w = await runningWorld();
  const { historyId } = await w.floor(settings.save, {
    set: { flow: { arrive: "must" } },
  });
  const { orderId } = await shipped(w, "stock");
  for (let i = 0; i < 5; i++) await w.running([w.line(w.tray, 500)]);
  await w.floor(history.undo, { historyId });
  await w.told();
  expect((await w.read(orderId)).status).toBe("CLOSED");
});

it("keeps an old shortage closed after closing the rest by hand", async () => {
  const w = await runningWorld();
  const { orderId, shipmentId, palletId } = await shipped(w, "stock");
  await w.arrived(shipmentId, [{ palletId, arrived: 0 }]);
  expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
    status: "CLOSED",
  });
  const dispatchId = (await w.rows("stockDispatches"))[0]!._id;
  await w.floor(arrivals.takeBack, { dispatchId });
  await w.arrived(shipmentId, [{ palletId, arrived: 0 }]);
  expect((await w.read(orderId)).closed).toMatchObject({
    because: "REST_CLOSED",
  });
});

it("is not held open by the trucks of others when it has many pallets", async () => {
  const w = await runningWorld("must");
  const other = await w.customer("OTHER", "Another customer");
  await w.running([w.line(w.tray, 100, { [day(10)]: 100 })]);
  await w.send(await w.pack("SO-0001-1", 100));
  await w.world.t.run(async (ctx) => {
    const { _id, _creationTime, ...sent } = (await ctx.db
      .query("stockDispatches")
      .first())!;
    for (let i = 0; i < 201; i++)
      await ctx.db.insert("stockDispatches", {
        ...sent,
        to: { kind: "CUSTOMER", customerId: other, name: "Other" },
      });
  });
  const orderId = await w.running([w.line(w.box, 500, { [day(10)]: 500 })]);
  const own = await w.pack("SO-0002-1", 500);
  const { shipmentId } = await w.send(own);
  // More pallets than one look at the job goes through.
  const [spare] = await w.inStock(w.tray, 10, 10);
  await w.world.t.run(async (ctx) => {
    const lines = await ctx.db.query("stockPalletLines").collect();
    const { _id, _creationTime, ...line } = lines.find(
      ({ palletId }) => palletId === own,
    )!;
    for (let no = 2; no <= 401; no++)
      await ctx.db.insert("stockPalletLines", {
        ...line,
        palletId: spare!,
        no,
        left: 0,
      });
  });
  await w.told();
  expect((await w.read(orderId)).status).toBe("RUNNING");
  await w.arrived(shipmentId);
  expect((await w.read(orderId)).status).toBe("CLOSED");
});

const delivery = {
  kind: "TEXT" as const,
  text: "Delivery",
  unit: "ครั้ง",
  quantity: pieces(1),
  deliveries: [],
};

it("closes an order with one tap when only an item without a job stays", async () => {
  const w = await runningWorld();
  const orderId = await w.running([w.line(w.box, 1_000), delivery]);
  expect(
    await w.close(orderId, [
      { line: 1, here: 0 },
      { line: 2, here: 0 },
    ]),
  ).toMatchObject({ status: "CLOSED", versionNo: 2 });
  await w.told();
  const order = await w.read(orderId);
  expect(order).toMatchObject({
    status: "CLOSED",
    closed: { because: "REST_CLOSED" },
    lines: [{ no: 2, text: "Delivery" }],
  });
  expect(order.closed).not.toHaveProperty("empty");
});

it.each([
  ["an item was not named", [{ line: 1, here: 0 }]],
  [
    "boxes stay for them",
    [
      { line: 1, here: 500, made: "KEEP" as const },
      { line: 2, here: 0 },
    ],
  ],
])("runs on when %s", async (_why, lines) => {
  const w = await runningWorld();
  const orderId = await w.running([w.line(w.box, 1_000), delivery]);
  if (lines.length > 1) await w.pack("SO-0001-1", 500);
  expect(await w.close(orderId, lines)).toMatchObject({ status: "RUNNING" });
});
