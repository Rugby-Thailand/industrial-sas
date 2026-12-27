/**
 * A truck that is filled without a plan is a shipment too. Nothing that reads
 * or changes planned shipments may take it for one, and planning works beside
 * it as it does without it.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as board from "../../convex/stock/board";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as moves from "../../convex/stock/moves";
import * as papers from "../../convex/stock/papers";
import * as products from "../../convex/stock/products";
import * as returns from "../../convex/stock/returns";
import * as shipments from "../../convex/stock/shipments";
import * as summary from "../../convex/stock/summary";
import * as transfers from "../../convex/stock/transfers";
import { expectRefused } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type ShipmentId = Id<"stockShipments">;
type Values = Record<string, unknown>;

const day = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );
/** One planned shipment, one that left, and two pallets that are free. */
async function yard() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products: goods, places } = world;
  let requests = 0;
  const ask = (fn: unknown, args: object) =>
    call(world, fn as Parameters<typeof call>[1], {
      warehouseId,
      requestId: `readers-${++requests}`,
      ...args,
    });
  const done = async (fn: unknown, args: object) =>
    expectWritten(await ask(fn, args)) as ShipmentId;
  const read = async <T = Values>(fn: unknown, args: object = {}) =>
    expectAllowed(
      await call(world, fn as Parameters<typeof call>[1], {
        warehouseId,
        ...args,
      }),
    ) as unknown as T;
  const at = { buildingId };
  const plan = (more: object = {}) => ({
    ...at,
    to: { kind: "CUSTOMER", name: "Siam Print" },
    leavesOn: day(1),
    lines: [{ productId: goods.film, unit: "PALLETS", quantity: 1 }],
    byHand: [],
    ...more,
  });
  const gone = await world.pallet({ at: ["SH1", 0, 0], days: 60 });
  const sent = await done(shipments.save, plan({ lines: [], byHand: [gone] }));
  await done(shipments.send, { shipmentId: sent, palletIds: [], rest: "KEEP" });
  await world.pallet({ at: ["A01", 0, 0], days: 40 });
  const planned = await done(shipments.save, plan());
  const stored = await world.pallet({ at: ["A02", 0, 0], days: 20 });
  const waiting = await world.pallet({ days: 10 });
  const load = (palletIds: readonly PalletId[], more: object = {}) =>
    done(loads.put, { ...at, palletIds, ...more });
  /** Everything that shows planned shipments, or what left. */
  const seen = async () => ({
    list: await read(shipments.list, at),
    planned: await read(shipments.get, { shipmentId: planned }),
    sent: await read(shipments.sent, at),
    leaving: await read(transfers.leaving, at),
    product: (
      await read<{ shipments: unknown }>(products.detail, {
        ...at,
        productId: goods.film,
      })
    ).shipments,
    returnable: await read(returns.returnable, at),
    papers: await read(papers.find, { ...at, text: "s-0000" }),
    morning: (
      await read<{ lines: readonly { key?: string }[] }>(summary.preview, at)
    ).lines,
    moves: await read(moves.list, at),
  });
  return {
    ...{ world, ask, done, read, at, plan, places, goods, seen, load },
    ...{ planned, stored, waiting },
  };
}

describe("A truck without a plan", () => {
  it("is in no list of planned shipments, and in none of those that left", async () => {
    const { world, seen, load, done, stored, waiting, read, at } = await yard();
    const before = await seen();
    expect(before.list).toMatchObject({ items: [{ number: "S-000002" }] });
    const truck = await load([stored]);
    await load([waiting], { shipmentId: truck, pieces: 40 });
    expect(await world.get(truck)).toMatchObject({ status: "LOADING" });
    const { morning, ...rest } = await seen();
    const { morning: earlier, ...others } = before;
    expect(rest).toEqual(others);
    // A pallet on a truck does not wait for a place any more.
    const text = JSON.stringify(morning);
    expect(text).not.toEqual(JSON.stringify(earlier));
    expect(morning.length).toBe(earlier.length - 1);

    // Once it left, it is a sending like any other.
    await done(loads.leave, { shipmentId: truck });
    const after = await seen();
    expect(after.list).toEqual(before.list);
    expect(after.product).toEqual(before.product);
    expect(after.sent).toMatchObject({
      items: [{ number: "S-000003", pallets: 2 }, { number: "S-000001" }],
    });
    expect(JSON.stringify(after.papers)).toContain("S-000003");
    expect(await read(loads.open, { today: day() })).toMatchObject({
      filling: [],
      left: [{ id: truck }],
    });
    expect(await read(shipments.list, at)).toEqual(before.list);
  });

  it("cannot be changed as if it had a plan", async () => {
    const { ask, read, load, plan, stored, waiting, at, world } = await yard();
    const truck = await load([stored, waiting]);
    const shipment = { shipmentId: truck };
    const before = await world.get(truck);
    for (const [fn, args] of [
      [shipments.save, plan(shipment)],
      [shipments.cancel, shipment],
      [shipments.fill, shipment],
      [shipments.bringOut, shipment],
      [shipments.tick, { ...shipment, palletId: stored, on: false }],
      [shipments.send, { ...shipment, palletIds: [], rest: "KEEP" }],
    ] as const)
      expectRefused(await ask(fn, args), "LOAD_IS_OPEN");
    expect(
      await read(shipments.pick, { ...at, ...shipment, lines: [], byHand: [] }),
    ).toMatchObject({ error: { code: "LOAD_IS_OPEN" } });
    expect(await world.get(truck)).toEqual(before);
    // A link to it still opens: it says that it is being filled.
    expect(await read(shipments.get, shipment)).toMatchObject({
      status: "LOADING",
    });
  });

  it("keeps its pallets from a plan, and a plan keeps its own", async () => {
    const { ask, done, read, load, plan, goods, at, planned, stored, waiting } =
      await yard();
    const truck = await load([stored]);
    await load([waiting], { shipmentId: truck, pieces: 40 });
    const all = { productId: goods.film, unit: "PALLETS", quantity: 2 };
    // Also the rest of a pallet of which a part is on the truck.
    expect(
      await read(shipments.pick, { ...at, lines: [all], byHand: [] }),
    ).toMatchObject({ pallets: [], short: [{ quantity: 2 }] });
    const byHand = expectAllowed(
      await ask(shipments.save, plan({ lines: [], byHand: [stored] })),
    );
    expect(byHand).toMatchObject({ written: false });
    // The one that is planned leaves as it always did.
    const { pallets } = await read<{ pallets: { id: PalletId }[] }>(
      shipments.get,
      { shipmentId: planned },
    );
    expectRefused(
      await ask(loads.put, {
        ...at,
        shipmentId: truck,
        palletIds: [pallets[0]!.id],
      }),
      "PALLET_IS_PLANNED",
    );
    await done(shipments.tick, {
      ...{ shipmentId: planned, palletId: pallets[0]!.id, on: true },
    });
    await done(shipments.send, {
      ...{ shipmentId: planned, palletIds: [], rest: "KEEP" },
    });
    expect(
      await read(loads.screen, { ...at, shipmentId: truck }),
    ).toMatchObject({ load: { status: "LOADING" } });
  });

  it("is told on the map for what it is", async () => {
    const { read, load, at, places, stored, waiting } = await yard();
    const truck = await load([stored, waiting]);
    for (const palletId of [stored, waiting])
      expect(await read(handling.pallet, { palletId })).toMatchObject({
        shipment: { id: truck, loading: true, loaded: true },
      });
    const text = JSON.stringify([
      await read(board.stock, { zoneIds: [places.A02.zoneId] }),
      await read(board.unplaced, at),
    ]);
    // Both are still here, and both are taken.
    for (const id of [stored, waiting]) expect(text).toContain(id);
    expect(text.split(truck)).toHaveLength(3);
  });

  it("keeps a pallet that a count misses because it is on the truck", async () => {
    const { read, done, load, at, places, stored, waiting, world } =
      await yard();
    const truck = await load([stored, waiting]);
    const countId = await done(counts.start, {
      ...{ ...at, scope: { kind: "PICKED" }, blind: false, still: false },
      locationIds: [places.A02.id],
    });
    await done(counts.mark, {
      ...{ countId, locationId: places.A02.id, missing: [stored], found: [] },
    });
    await done(counts.finish, { countId });
    await done(counts.approve, {
      ...{
        countId,
        reasons: [{ locationId: places.A02.id, reason: "NOT_KNOWN" }],
      },
    });
    expect(await world.get(stored)).not.toHaveProperty("retiredAt");
    await done(loads.leave, { shipmentId: truck });
    expect(
      await read(loads.left, { shipmentId: truck, today: day() }),
    ).toMatchObject({ sendings: [{ pallets: 2 }] });
    expect(await world.get(stored)).toMatchObject({
      retirementKind: "SHIPPED",
    });
  });
});
