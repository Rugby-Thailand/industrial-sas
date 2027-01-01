/**
 * Boxes of an order that the customer sent back. The order says how many, and
 * nothing else of it changes: they count as sent, and none is made again.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as returns from "../../convex/stock/returns";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, pieces } from "../fixtures/order-world";

type PalletId = Id<"finishedGoodsPallets">;
type ShipmentId = Id<"stockShipments">;
type OrderId = Awaited<ReturnType<RunningWorld["running"]>>;
const [D15, D20] = [day(15), day(20)];

const truck = async (w: RunningWorld, shipmentId: ShipmentId) =>
  (await w.rows("stockDispatches")).find(
    (one) => one.shipmentId === shipmentId && one.undoneAt === undefined,
  )!;
/** Weeks later the customer sends so many of a pallet back. */
async function comesBack(
  w: RunningWorld,
  shipmentId: ShipmentId,
  ...lines: { palletId: PalletId; pieces: number }[]
) {
  const { _id: dispatchId } = await truck(w, shipmentId);
  await w.floor(returns.comeBack, {
    ...{ dispatchId, lines, reason: "DAMAGED", hold: false },
  });
  await w.told();
}
const first = async (w: RunningWorld, orderId: OrderId) =>
  (await w.follow(orderId)).lines[0]!;

describe("boxes that the customer sent back", () => {
  it("are told for the item and its delivery, and count as sent", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 2_000, [D20]: 1_000 }),
    ]);
    const pallets = [
      await w.pack("SO-0001-1", 1_000),
      await w.pack("SO-0001-1", 1_000),
    ];
    const { shipmentId } = await w.send(...pallets);
    await w.arrived(shipmentId);
    const before = await first(w, orderId);
    expect(before).not.toHaveProperty("returned");
    expect(before.deliveries[0]).not.toHaveProperty("returned");
    const jobs = await w.jobsOf(orderId);

    await comesBack(w, shipmentId, { palletId: pallets[0]!, pieces: 300 });
    await comesBack(w, shipmentId, { palletId: pallets[1]!, pieces: 200 });
    const [one, two] = before.deliveries;
    expect(await first(w, orderId)).toEqual({
      ...before,
      returned: 500,
      deliveries: [{ ...one, returned: 500 }, two],
    });
    expect(before).toMatchObject({ left: 2_000, arrived: 2_000 });
    expect(await w.jobsOf(orderId)).toEqual(jobs);
    // The Planner has to know it too.
    expect((await w.follow(orderId, w.krit.as)).lines[0]).toMatchObject({
      returned: 500,
    });
  });

  it("are told before somebody said that they arrived", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([w.line(w.box, 2_000, { [D15]: 2_000 })]);
    const pallet = await w.pack("SO-0001-1", 1_000);
    const { shipmentId } = await w.send(pallet);
    await comesBack(w, shipmentId, { palletId: pallet, pieces: 1_000 });
    expect(await first(w, orderId)).toMatchObject({
      left: 1_000,
      arrived: 0,
      returned: 1_000,
    });
  });

  it("do not open an order that is closed", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    const pallet = await w.pack("SO-0001-1", 1_000);
    const { shipmentId } = await w.send(pallet);
    await w.arrived(shipmentId);
    const closed = await w.read(orderId);
    expect(closed.status).toBe("CLOSED");
    await comesBack(w, shipmentId, { palletId: pallet, pieces: 1_000 });
    expect(await w.read(orderId)).toEqual(closed);
    expect((await first(w, orderId)).deliveries).toMatchObject([
      { state: "ARRIVED", left: 1_000, returned: 1_000, short: 0 },
    ]);
    // The pallet is nobody's now, and goes to somebody else.
    await w.floor(loads.put, {
      ...{ buildingId: w.buildingId, palletIds: [pallet] },
      anyway: ["OTHER_DAY"],
    });
    const again = (await w.rows("stockShipments")).find(
      ({ status }) => status === "LOADING",
    )!;
    await w.floor(loads.leave, { shipmentId: again._id });
    expect(await first(w, orderId)).toMatchObject({
      ...{ left: 1_000, arrived: 1_000, returned: 1_000 },
    });
  });

  it("are told for a shipment from stock", async () => {
    const w = await runningWorld("must");
    const pallets = await w.inStock(w.box, 3_000, 1_000);
    const orderId = await w.running([
      w.line(
        w.box,
        4_000,
        {},
        {
          deliveries: [
            {
              quantity: pieces(4_000),
              wantedOn: D15,
              fromStock: pieces(3_000),
            },
          ],
        },
      ),
    ]);
    const [{ _id: shipmentId }] = (await w.rows("stockShipments")) as [
      { _id: ShipmentId },
    ];
    await w.sendPlanned(shipmentId);
    await comesBack(w, shipmentId, { palletId: pallets[0]!, pieces: 400 });
    expect(await first(w, orderId)).toMatchObject({
      left: 3_000,
      returned: 400,
      deliveries: [
        {
          ...{ left: 3_000, returned: 400, short: 0 },
          shipments: [{ shipmentId, left: 3_000, returned: 400 }],
        },
      ],
    });
  });
});

describe("boxes that are not told as sent back", () => {
  it("are those that were not taken at the door: they go again", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    const pallet = await w.pack("SO-0001-1", 1_000);
    const { shipmentId } = await w.send(pallet);
    const { _id: dispatchId } = await truck(w, shipmentId);
    await w.floor(arrivals.confirm, {
      dispatchId,
      notAll: [{ palletId: pallet, arrived: 600, back: "DAMAGED" }],
    });
    await w.told();
    const line = await first(w, orderId);
    expect(line).toMatchObject({ left: 600, arrived: 600 });
    expect(line).not.toHaveProperty("returned");
    // Of the 600 that they took, 100 come later.
    await comesBack(w, shipmentId, { palletId: pallet, pieces: 100 });
    expect(await first(w, orderId)).toMatchObject({ left: 600, returned: 100 });
  });

  it("are those of a truck that did not leave after all", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    const pallet = await w.pack("SO-0001-1", 1_000);
    const { shipmentId } = await w.send(pallet);
    await w.floor(loads.takeBack, { shipmentId });
    await w.floor(loads.leave, { shipmentId });
    await w.told();
    await comesBack(w, shipmentId, { palletId: pallet, pieces: 250 });
    expect(await first(w, orderId)).toMatchObject({
      left: 1_000,
      returned: 250,
    });
  });

  it("are some of a pallet that jobs share, until all of it is back", async () => {
    const w = await runningWorld("must");
    const orderId = await w.running([
      w.line(w.box, 1_300, { [D15]: 300, [D20]: 1_000 }),
    ]);
    const { palletIds } = await w.floor(packing.full, {
      jobId: (await w.job("SO-0001-1"))._id,
      buildingId: w.buildingId,
      pieces: 300,
      also: [{ jobId: (await w.job("SO-0001-2"))._id, pieces: 100 }],
    });
    const [pallet] = palletIds as [PalletId];
    const { shipmentId } = await w.send(pallet);
    await comesBack(w, shipmentId, { palletId: pallet, pieces: 150 });
    // Nobody knows of which day they are.
    const some = await first(w, orderId);
    expect(some).toMatchObject({ left: 400 });
    expect(some).not.toHaveProperty("returned");
    await comesBack(w, shipmentId, { palletId: pallet, pieces: 250 });
    expect(await first(w, orderId)).toMatchObject({
      returned: 400,
      deliveries: [
        { on: D15, returned: 300 },
        { on: D20, returned: 100 },
      ],
    });
  });
});
