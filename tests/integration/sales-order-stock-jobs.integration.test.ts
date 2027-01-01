import { expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as shipments from "../../convex/stock/shipments";
import { call, expectRefused, expectWritten } from "../fixtures/domain-results";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, pieces } from "../fixtures/order-world";

const D10 = day(10);
const FIRST = "SO-0001-1";

const ask = (w: RunningWorld, fn: unknown, args: object) =>
  call(w.world, fn, {
    warehouseId: w.warehouseId,
    requestId: w.requestId(),
    ...args,
  });

async function atJob(w: RunningWorld, number = FIRST) {
  const { _id: jobId, updatedAt: rev } = await w.job(number);
  return { jobId, rev };
}

it("keeps the customer after the order closes so the same truck can leave again", async () => {
  const w = await runningWorld();
  const id = await w.running([w.line(w.box, 500, { [D10]: 500 })]);
  const { shipmentId } = await w.send(await w.pack(FIRST, 500));
  expect((await w.read(id)).status).toBe("CLOSED");
  const customerId = await w.customer("XYZ", "Other");
  expectRefused(
    await ask(w, jobs.change, { ...(await atJob(w)), customerId }),
    "ORDER_JOB_CUSTOMER",
  );
  await w.floor(loads.takeBack, { shipmentId });
  await w.told();
  expect((await w.read(id)).status).toBe("RUNNING");
  await w.floor(loads.leave, { shipmentId });
  await w.told();
  expect((await w.read(id)).status).toBe("CLOSED");
  expect((await w.rows("stockDispatches")).at(-1)?.to).toMatchObject({
    customerId: w.customerId,
  });
});

it("takes an unsent job out of a closed order until its customer change is undone", async () => {
  const w = await runningWorld();
  const id = await w.running([
    w.line(w.box, 1000, { [D10]: 500, [day(11)]: 500 }),
  ]);
  const second = "SO-0001-2";
  await w.floor(jobs.finish, await atJob(w, second));
  await w.byHand(FIRST, { ordered: 1000 });
  await w.send(await w.pack(FIRST, 1000));
  expect((await w.read(id)).status).toBe("CLOSED");
  const customerId = await w.customer("XYZ", "Other");

  const giveTo = async (customerId: typeof w.customerId) =>
    w.floor(jobs.change, { ...(await atJob(w, second)), customerId });
  await giveTo(customerId);
  expect((await w.read(id)).jobs).toHaveLength(1);
  await giveTo(w.customerId);
  expect((await w.read(id)).jobs).toHaveLength(2);
  // It has pieces to make again, so the order runs until it is ended.
  await w.told();
  expect((await w.read(id)).status).toBe("RUNNING");
  expectRefused(
    await ask(w, jobs.change, { ...(await atJob(w, second)), customerId }),
    "ORDER_JOB_CUSTOMER",
  );
  await w.floor(jobs.finish, await atJob(w, second));
  await w.told();
  expect((await w.read(id)).status).toBe("CLOSED");
  await giveTo(customerId);
  const pallet = await w.pack(second, 500);
  await w.told();
  expect((await w.read(id)).status).toBe("CLOSED");
  await w.send(pallet);
  expect((await w.follow(id)).lines[0]?.deliveries[1]).toMatchObject({
    left: 0,
    jobs: [],
  });
});

async function fromStock(quantity: number) {
  const w = await runningWorld();
  await w.inStock(w.box, 500, 500);
  const id = await w.running([
    w.line(
      w.box,
      quantity,
      {},
      {
        deliveries: [
          { quantity: pieces(quantity), wantedOn: D10, fromStock: pieces(500) },
        ],
      },
    ),
  ]);
  const [shipment] = await w.rows("stockShipments");
  return { w, id, shipmentId: shipment!._id, to: shipment!.to };
}

it("keeps job pallets out of an order's stock shipment, even when picked by hand", async () => {
  const { w, id, shipmentId, to } = await fromStock(1000);
  const palletId = await w.pack(FIRST, 500);
  const plan = { shipmentId, buildingId: w.buildingId, leavesOn: D10, to };
  expectRefused(
    await ask(w, shipments.save, { ...plan, lines: [], byHand: [palletId] }),
    "PALLET_HAS_JOB",
  );
  await w.floor(shipments.save, {
    ...plan,
    lines: [{ productId: w.box, unit: "PIECES", quantity: 1000 }],
    byHand: [],
    acceptShort: true,
  });
  expectRefused(await ask(w, shipments.fill, { shipmentId }), "NOTHING_TO_ADD");
  expectRefused(
    await ask(w, shipments.tick, { shipmentId, palletId, on: true }),
    "PALLET_NOT_IN_SHIPMENT",
  );
  expectRefused(
    await ask(w, loads.put, {
      shipmentId,
      buildingId: w.buildingId,
      palletIds: [palletId],
    }),
    "LOAD_NOT_FOUND",
  );
  await w.sendPlanned(shipmentId);
  expect((await w.read(id)).status).toBe("RUNNING");
  expect((await w.follow(id)).lines[0]?.left).toBe(500);
  await w.send(palletId);
  expect((await w.read(id)).status).toBe("CLOSED");
});

it("checks who gets a pallet even when its dated job comes after the first 500", async () => {
  const w = await runningWorld();
  await w.running([w.line(w.box, 500, { [D10]: 500 })]);
  const { _id, _creationTime, ...job } = await w.job(FIRST);
  const last = await w.world.t.run(async (ctx) => {
    let id = _id;
    for (let i = 1; i <= 500; i++) {
      const number = `Extra-${i}`;
      id = await ctx.db.insert("stockPackJobs", {
        ...job,
        number,
        numberKey: number,
      });
    }
    return id;
  });
  await w.packJob(last, 500);
  const customerId = await w.customer("XYZ", "Other");
  const plan = {
    buildingId: w.buildingId,
    leavesOn: D10,
    lines: [{ productId: w.box, unit: "PALLETS", quantity: 1 }],
    byHand: [],
    to: { kind: "CUSTOMER", customerId, name: "" },
  };
  expectRefused(await ask(w, shipments.save, plan), "SHORT");
  await w.inStock(w.box, 500, 500);
  const { documentId } = await w.floor(shipments.save, plan);
  await w.sendPlanned(documentId as Id<"stockShipments">);
});

it("requires an order right to create a job without a day", async () => {
  const w = await runningWorld();
  const job = {
    number: "FO-1",
    productId: w.box,
    customerId: w.customerId,
    ordered: 500,
    perPallet: 500,
    deliveryOn: null,
  };
  expectRefused(await ask(w, jobs.create, job), "NOT_ALLOWED");
  await w.floor(jobs.create, job);
});

it("lets a stock planner edit an undated job and set a day, but not remove it", async () => {
  const w = await runningWorld();
  await w.running([w.line(w.box, 500)]);
  const change = async (fields: object) =>
    ask(w, jobs.change, { ...(await atJob(w)), ...fields });
  expectWritten(await change({ ordered: 600, deliveryOn: null }));
  expectWritten(await change({ deliveryOn: D10 }));
  expectRefused(await change({ deliveryOn: null }), "NOT_ALLOWED");
  expect((await w.job(FIRST)).deliveryOn).toBe(D10);
});

it("does not plan a shipment again that the order gave up", async () => {
  const { w, id, shipmentId } = await fromStock(500);
  const { historyId } = await w.floor(shipments.cancel, { shipmentId });
  await w.told();
  expect(await w.close(id, [{ line: 1, here: 0 }])).toMatchObject({
    status: "CLOSED",
  });
  expectRefused(await ask(w, history.undo, { historyId }), "BY_ORDER");
  await w.told();
  expect((await w.read(id)).status).toBe("CLOSED");
});

it("cancels a shipment of the order with nothing on it when the rest is closed", async () => {
  const { w, id, shipmentId, to } = await fromStock(500);
  const [pallet] = await w.rows("stockShipmentPallets");
  await w.floor(shipments.save, {
    ...{ shipmentId, buildingId: w.buildingId, leavesOn: D10, to, byHand: [] },
    lines: [{ productId: w.tray, unit: "PIECES", quantity: 1 }],
    acceptShort: true,
  });
  expect(
    (await w.rows("stockShipmentPallets")).find(
      ({ _id }) => _id === pallet!._id,
    )?.active,
  ).not.toBe(true);
  expect(await w.close(id, [{ line: 1, here: 0 }])).toMatchObject({
    status: "CLOSED",
  });
  expect((await w.rows("stockShipments"))[0]?.status).toBe("CANCELLED");
});
