/**
 * "Undo" in the history of the storage map, for boxes from stock that an order
 * has booked. What the order decided is changed in the order; what somebody
 * did on the map can be undone there, until the order counts on it.
 */
import { describe, expect, it } from "vitest";

import * as history from "../../convex/stock/history";
import * as shipments from "../../convex/stock/shipments";
import { call, expectAllowed } from "../fixtures/domain-results";
import { runningWorld } from "../fixtures/order-running";
import { day, pieces } from "../fixtures/order-world";

const [D15, D20] = [day(15), day(20)];
type Key = "shipmentPlanned" | "shipmentChanged" | "shipmentCancelled";

/** 2,000 boxes for day 15, all of them from stock. */
async function fromStock() {
  const w = await runningWorld();
  await w.inStock(w.box, 3_000, 500);
  const all = pieces(2_000);
  const orderId = await w.running([
    w.line(
      w.box,
      2_000,
      {},
      {
        deliveries: [{ quantity: all, wantedOn: D15, fromStock: all }],
      },
    ),
  ]);
  const now = async () => (await w.rows("stockShipments"))[0]!;
  const { _id: shipmentId } = await now();
  const entry = async (key: Key) => ({
    warehouseId: w.warehouseId,
    historyId: (await w.rows("stockHistory"))
      .filter(({ text }) => text.key === `flows.${key}`)
      .at(-1)!._id,
  });
  /** What the page says about Undo, and what it does. */
  const undo = async (key: Key) => {
    const args = await entry(key);
    const { undo: said } = expectAllowed(
      await call(w.world, history.entry, args),
    );
    const done = expectAllowed(
      await call(w.world, history.undo, {
        ...args,
        requestId: `undo-${w.requestId()}`,
      }),
    );
    await w.told();
    return [said, done];
  };
  /** The order is for so many then, from stock or made. */
  const change = async (count: number, wantedOn: string, stock: boolean) => {
    const [box] = await w.asAgreed(orderId);
    expect(
      await w.change(
        orderId,
        [
          {
            ...box!,
            quantity: pieces(count),
            deliveries: [
              {
                no: 1,
                quantity: pieces(count),
                wantedOn,
                ...(stock ? { fromStock: pieces(count) } : {}),
              },
            ],
          },
        ],
        // Whoever confirms saw what was done on the map.
        { shipmentsSeen: [{ shipmentId, rev: (await now()).updatedAt }] },
      ),
    ).toMatchObject({ ok: true });
  };
  return { w, orderId, shipmentId, now, undo, change };
}
const REFUSED = [
  { code: "BY_ORDER" },
  { written: false, error: { code: "BY_ORDER" } },
];

describe("what the order did", () => {
  it("is not undone on the map: booked, changed or cancelled", async () => {
    const { w, orderId, now, undo, change } = await fromStock();
    expect(await undo("shipmentPlanned")).toMatchObject(REFUSED);

    await change(1_000, D20, true);
    expect(await undo("shipmentChanged")).toMatchObject(REFUSED);
    expect(await now()).toMatchObject({ leavesOn: D20, status: "PLANNED" });

    const rest = (await w.rest(orderId))!;
    await w.close(
      orderId,
      rest.map(({ line, here }) => ({ line, here, made: "FREE" as const })),
    );
    expect(await undo("shipmentCancelled")).toMatchObject(REFUSED);
    expect(await now()).toMatchObject({ status: "CANCELLED" });
  });
});

describe("what somebody did on the map", () => {
  it("is undone there while the order did not change", async () => {
    const { w, shipmentId, now, undo } = await fromStock();
    await w.floor(shipments.cancel, { shipmentId });
    expect(await undo("shipmentCancelled")).toMatchObject([
      null,
      { written: true },
    ]);
    expect(await now()).toMatchObject({ status: "PLANNED" });
  });

  it("stays once the order has the boxes made instead", async () => {
    const { w, shipmentId, now, undo, change } = await fromStock();
    await w.floor(shipments.cancel, { shipmentId });
    await w.told();
    await change(2_000, D15, false);
    expect(await undo("shipmentCancelled")).toMatchObject(REFUSED);
    expect(await now()).toMatchObject({ status: "CANCELLED" });
  });
});
