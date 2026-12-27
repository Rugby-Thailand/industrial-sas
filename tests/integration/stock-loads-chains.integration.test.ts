/**
 * What happens to pallets while they are on a truck without a plan, or away
 * with it: holds, counts, taking them out of the stock, and undoing all that.
 * A pallet is on its truck until somebody takes it off, the truck leaves, or
 * the pallet leaves the stock. A hold only stops the truck.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Doc } from "../../convex/_generated/dataModel";
import { CANCELLED_BLOCK } from "../../convex/model/stock/reasons";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as lots from "../../convex/stock/lots";
import * as shipments from "../../convex/stock/shipments";
import { expectRefused } from "../fixtures/domain-results";
import { expectAllowed, expectWritten } from "../fixtures/stock-world";
import {
  day,
  truckWorld,
  type PalletId,
  type Values,
} from "../fixtures/truck-world";

type TruckWorld = Awaited<ReturnType<typeof truckWorld>>;
afterEach(() => void vi.useRealTimers());

/** Two changes at once have the same time. */
const later = () => new Promise((resolve) => setTimeout(resolve, 3));
const written = (answer: Parameters<typeof expectWritten>[0]) => {
  expectWritten(answer);
  return expectAllowed(answer) as Values;
};
const refusal = (answer: Parameters<typeof expectAllowed>[0]) =>
  (expectAllowed(answer) as { error?: { code: string } }).error?.code;

/** Pallets of one lot that wait in the building. */
async function ofLot(
  { world, done, buildingId, products }: TruckWorld,
  count: number,
) {
  const before = (await world.rows("finishedGoodsPallets")).length;
  await done(handling.addPallets, {
    ...{ buildingId, productId: products.film, lot: { code: "F1" } },
    ...{ pieces: 100 * count, piecesPerPallet: 100 },
    size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
  });
  const rows = await world.rows("finishedGoodsPallets");
  return rows.slice(before).map(({ _id }) => _id);
}
/** Pallets in and out of the warehouse, as the charts count them. */
async function charts({ world }: TruckWorld) {
  const rows = (await world.rows("finishedGoodsDailyStats")).filter(
    ({ customerId }) => customerId === undefined,
  );
  const sum = (field: "palletsIn" | "palletsOut") =>
    rows.reduce((all, row) => all + (row[field] ?? 0), 0);
  return { in: sum("palletsIn"), out: sum("palletsOut") };
}
const takeOut = ({ ask, buildingId }: TruckWorld, palletIds: PalletId[]) =>
  ask(handling.takeOut, { buildingId, palletIds, reason: "DAMAGED" });

describe("The charts", () => {
  it("count a pallet without a spot in before it goes out", async () => {
    const at = await truckWorld();
    const { put, goes, back, store } = at;
    const five = { in: 5, out: 0 };
    expect(await charts(at)).toEqual(five);
    const bought = await ofLot(at, 3);
    expect(await charts(at)).toEqual(five);
    const truck = await put(bought);
    await goes(truck);
    expect(await charts(at)).toEqual({ in: 8, out: 3 });
    expectWritten(await back(truck));
    expect(await charts(at)).toEqual(five);
    // One gets a spot before the truck leaves again: still once in, once out.
    await later();
    await store([bought[0]!]);
    expect(await charts(at)).toEqual({ in: 6, out: 0 });
    await later();
    await put([bought[0]!], { shipmentId: truck });
    await goes(truck);
    expect(await charts(at)).toEqual({ in: 8, out: 3 });
    expectWritten(await back(truck));
    expect(await charts(at)).toEqual({ in: 6, out: 0 });
  });
});

describe("On hold on a truck", () => {
  it("stays on it for a count that misses it on its spot", async () => {
    const { world, ask, done, s, h, store, put, hold, leave, goes, places } =
      await truckWorld();
    const [p, q] = [s[0]!, h[0]!];
    await store([p]);
    await later();
    const truck = await put([p, q]);
    expectWritten(await hold([p], { reason: CANCELLED_BLOCK }));
    const spot = places.A01.id;
    const countId = expectWritten(
      await ask(counts.start, {
        ...{ buildingId: world.buildingId, scope: { kind: "PICKED" } },
        ...{ locationIds: [spot], blind: false, still: false },
      }),
    );
    await done(counts.mark, {
      ...{ countId, locationId: spot, missing: [p], found: [] },
    });
    await done(counts.finish, { countId });
    await done(counts.approve, {
      ...{ countId, reasons: [{ locationId: spot, reason: "NOT_KNOWN" }] },
    });
    expect(await world.get(p)).not.toHaveProperty("retiredAt");
    expectRefused(await leave(truck), "PALLET_ON_HOLD");
    await done(loads.takeOff, { shipmentId: truck, palletIds: [p] });
    await goes(truck);
    expect(await world.get(p)).not.toHaveProperty("retiredAt");
  });

  it("does not come back onto a truck that has left without it", async () => {
    const at = await truckWorld();
    const { world, s, h, put, hold, goes, back, undo, leave, done } = at;
    const [p, q] = [s[0]!, h[0]!];
    const truck = await put([p, q]);
    expectWritten(await hold([p]));
    const out = written(await takeOut(at, [p]));
    await goes(truck);
    // It was on that truck, so the truck has to come back first.
    expectRefused(await undo(out), "CHANGED_SINCE");
    expectWritten(await back(truck));
    expect(await world.get(p)).toMatchObject({ retirementKind: "WRITTEN_OFF" });
    expectWritten(await undo(out));
    // It is on hold there again, for everybody to see.
    expect((await world.get(p))!.shipmentId).toBe(truck);
    expectRefused(await leave(truck), "PALLET_ON_HOLD");
    await done(loads.takeOff, { shipmentId: truck, palletIds: [p] });
    expectWritten(await hold([p], { on: false }));
    expect(await world.get(p)).not.toHaveProperty("shipmentId");
  });

  it("stays on the truck that it is on now, not on an earlier one", async () => {
    const { world, s, h, put, hold, goes, back, done } = await truckWorld();
    const [p, q] = [s[0]!, h[0]!];
    const first = await put([p, q]);
    expectWritten(await hold([p]));
    await done(loads.takeOff, { shipmentId: first, palletIds: [p] });
    await goes(first);
    expectWritten(await hold([p], { on: false }));
    const second = await put([p]);
    expectWritten(await back(first));
    expectWritten(await hold([p]));
    expectWritten(await hold([p], { on: false }));
    expect((await world.get(p))!.shipmentId).toBe(second);
    await goes(second);
    expect(await world.get(p)).toMatchObject({ retirementKind: "SHIPPED" });
  });

  it("keeps the part that goes on the truck while the rest is put away", async () => {
    const { world, s, put, hold, store, goes, putting } = await truckWorld();
    const [p, q] = [s[0]!, s[1]!];
    const truck = await put([p], { pieces: 40 });
    await put([q], { shipmentId: truck, pieces: 60 });
    expectWritten(await hold([p]));
    await later();
    await store([p, q]);
    expectWritten(await hold([p], { on: false }));
    expect((await world.get(p))!.shipmentId).toBe(truck);
    await goes(truck);
    const [sent] = await world.rows("stockDispatches");
    expect(sent!.pallets.map(({ pieces }) => pieces)).toEqual([40, 60]);
    expect(await world.get(p)).toMatchObject({
      ...{ quantity: 360, status: "STORED" },
    });
    expectWritten(await putting([p]));
  });

  it("counts among the fifty when others come back onto the truck", async () => {
    const at = await truckWorld();
    const { world, put, putting, hold, undo } = at;
    const all: PalletId[] = [];
    for (let i = 0; i < 54; i++) all.push(await world.pallet());
    const truck = await put(all.slice(0, 50));
    const on = { shipmentId: truck };
    const out = written(await takeOut(at, all.slice(0, 4)));
    expectWritten(await hold(all.slice(4, 8)));
    await put(all.slice(50), on);
    expectRefused(await putting([await world.pallet()], on), "TRUCK_IS_FULL");
    expectRefused(await undo(out), "CHANGED_SINCE");
  });

  it("gets the hold of its lot when it comes back", async () => {
    const at = await truckWorld();
    const { world, ask, put, goes, back, leave, buildingId } = at;
    const [a, b, c, d] = await ofLot(at, 4);
    const [lot] = await world.rows("stockLots");
    const holdLot = async (on: boolean) => {
      await later();
      expectWritten(
        await ask(lots.hold, {
          ...{ lotId: lot!._id, buildingId, on },
          reason: on ? "WAITING_FOR_DECISION" : "Checked",
        }),
      );
    };
    const [first, second] = [await put([a!]), await put([b!])];
    await goes(first);
    await goes(second);
    await holdLot(true);
    expectWritten(await back(first));
    expect(await world.get(a!)).toMatchObject({
      ...{ holdReason: "WAITING_FOR_DECISION", shipmentId: first },
    });
    expectRefused(await leave(first), "PALLET_ON_HOLD");
    // That hold has ended by the time the other one is back.
    await holdLot(false);
    expectWritten(await back(second));
    expect(await world.get(b!)).not.toHaveProperty("holdReason");
    for (const other of [c!, d!])
      expect(await world.get(other)).not.toHaveProperty("holdReason");
    await goes(second);
  });

  it("gets the hold of its lot back in a plan too, which is short by it then", async () => {
    const at = await truckWorld();
    const { world, ask, done, store, buildingId, undo } = at;
    const [a] = await ofLot(at, 2);
    await store([a!]);
    const shipmentId = expectWritten(
      await ask(shipments.save, {
        ...{ buildingId, to: { kind: "CUSTOMER", name: "Siam" } },
        ...{ leavesOn: day(1), lines: [], byHand: [a] },
      }),
    );
    const sent = await done(shipments.send, {
      ...{ shipmentId, palletIds: [], rest: "KEEP" },
    });
    await later();
    const [lot] = await world.rows("stockLots");
    expectWritten(
      await ask(lots.hold, {
        ...{ lotId: lot!._id, buildingId, on: true, reason: "DAMAGED" },
      }),
    );
    expectWritten(await undo(sent));
    expect(await world.get(a!)).toMatchObject({
      ...{ holdReason: "DAMAGED", status: "STORED" },
    });
    expect(await world.get(a!)).not.toHaveProperty("shipmentId");
  });
});

describe("Taking a change back", () => {
  it("brings back an older pallet that only has a spot kept for it", async () => {
    const at = await truckWorld();
    const { world, done, buildingId, places, put, goes, back, undo } = at;
    const older = await world.pallet();
    await world.t.run((ctx) =>
      ctx.db.patch(older, { waitingBuildingId: undefined }),
    );
    await done(handling.putAway, {
      ...{ buildingId, palletIds: [older], how: "RESERVE" },
      locationId: places.A02.id,
    });
    const truck = await put([older]);
    const before = await world.get(older);
    await goes(truck);
    expectWritten(await back(truck));
    expect(await world.get(older)).toMatchObject({
      ...{ status: "RESERVED", shipmentId: truck },
      placementId: before!.placementId,
    });
    // Also what the storage map undoes.
    expectWritten(await undo(written(await takeOut(at, [older]))));
    expect((await world.get(older))!.shipmentId).toBe(truck);
  });

  it("does not end a cancelled block without a reason", async () => {
    const at = await truckWorld();
    const { world, ask, s, hold, undo, buildingId } = at;
    const [p, q] = [s[0]!, s[1]!];
    const red = written(await hold([p], { reason: CANCELLED_BLOCK }));
    expectRefused(await undo(red), "RELEASE_WITH_REASON");
    expect((await world.get(p))!.holdReason).toBe(CANCELLED_BLOCK);
    // Nor when another hold was there before it.
    expectWritten(await hold([q]));
    const redder = written(await hold([q], { reason: CANCELLED_BLOCK }));
    expectRefused(await undo(redder), "RELEASE_WITH_REASON");
    // Ending it by mistake is still undone, and so is any other hold.
    const ended = written(await hold([p], { on: false, reason: "New one" }));
    expectWritten(await undo(ended));
    expect((await world.get(p))!.holdReason).toBe(CANCELLED_BLOCK);
    expectWritten(await undo(written(await hold([s[2]!]))));

    await ofLot(at, 2);
    const [lot] = await world.rows("stockLots");
    const whole = written(
      await ask(lots.hold, {
        ...{ lotId: lot!._id, buildingId, on: true, reason: CANCELLED_BLOCK },
      }),
    );
    expectRefused(await undo(whole), "RELEASE_WITH_REASON");
  });

  it("leaves as many pieces on a pallet as the truck takes of it", async () => {
    const at = await truckWorld();
    const { world, ask, put, undo, buildingId } = at;
    const pallet = await world.pallet({ pieces: 50 });
    const truck = await put([pallet]);
    const corrected = written(
      await ask(handling.correct, {
        ...{ buildingId, palletId: pallet, pieces: 113 },
        reason: "TYPED_WRONG",
      }),
    );
    await put([pallet], { shipmentId: truck, pieces: 54 });
    expectRefused(await undo(corrected), "CHANGED_SINCE");
    expect((await world.get(pallet))!.quantity).toBe(113);
    // With no more than there were before, nothing is in the way.
    await put([pallet], { shipmentId: truck, pieces: 50 });
    expectWritten(await undo(corrected));
    expect((await world.get(pallet))!.quantity).toBe(50);
  });

  it("puts a pallet back on the truck that others filled again since", async () => {
    const at = await truckWorld();
    const { world, s, h, put, undo } = at;
    const truck = await put([s[0]!]);
    const out = written(await takeOut(at, [s[0]!]));
    expect((await world.get(truck))!.status).toBe("CANCELLED");
    expect(await put([h[0]!], { shipmentId: truck })).toBe(truck);
    expectWritten(await undo(out));
    for (const id of [s[0]!, h[0]!])
      expect((await world.get(id))!.shipmentId).toBe(truck);
  });
});

describe("Two phones at one truck", () => {
  it("fill the same truck again after one of them emptied it", async () => {
    const { world, s, h, put, done, goes, sendings } = await truckWorld();
    const truck = await put([s[0]!]);
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    expect((await world.get(truck))!.status).toBe("CANCELLED");
    expect(await put([s[1]!], { shipmentId: truck })).toBe(truck);
    expect(await put([h[0]!], { shipmentId: truck })).toBe(truck);
    expect((await world.get(truck))!.status).toBe("LOADING");
    await goes(truck);
    expect(await sendings()).toMatchObject([
      { number: "S-000001" },
      { number: "S-000001-2" },
    ]);
  });

  it("open a new one where somebody chose another building since", async () => {
    const { world, s, put, done } = await truckWorld();
    const truck = await put([s[0]!]);
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    const there = await world.pallet({ at: ["B01", 0, 0] });
    const next = await put([there], {
      ...{ shipmentId: truck, buildingId: world.otherBuildingId },
    });
    expect(await world.get(next)).toMatchObject({
      ...{ number: "S-000002", buildingId: world.otherBuildingId },
    });
    expect((await world.get(truck))!.status).toBe("CANCELLED");
  });

  it("open a new one for a truck that was emptied on another day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-28T16:00:00+07:00"));
    const { world, s, put, done } = await truckWorld();
    const truck = await put([s[0]!]);
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    vi.setSystemTime(Date.parse("2026-12-29T08:00:00+07:00"));
    const next = await put([s[0]!], { shipmentId: truck });
    expect(next).not.toBe(truck);
    expect(await world.get(next)).toMatchObject({
      ...{ number: "S-000002", leavesOn: "2026-12-29" },
    });
    expect((await world.get(truck))!.status).toBe("CANCELLED");
  });
});

describe("The list of trucks", () => {
  it("says when there are more than it shows", async () => {
    const { world, put, goes, read } = await truckWorld();
    const list = async () => {
      const { filling, left, planned, planning, ...more } = await read<Values>(
        loads.open,
      );
      // Nobody plans trucks here.
      expect([planned, planning]).toEqual([[], "off"]);
      return {
        filling: (filling as []).length,
        left: (left as []).length,
        more,
      };
    };
    const trucks: string[] = [];
    const open = async () => trucks.push(await put([await world.pallet()]));
    for (let i = 0; i < 30; i++) await open();
    expect(await list()).toEqual({
      ...{ filling: 30, left: 0 },
      more: { moreFilling: false, moreLeft: false },
    });
    await open();
    expect(await list()).toMatchObject({
      ...{ filling: 30, more: { moreFilling: true, moreLeft: false } },
    });
    await goes(trucks[0]!);
    // As if a hundred others had left today as well.
    await world.t.run(async (ctx) => {
      const [{ _id, _creationTime, ...sent }] = (await ctx.db
        .query("stockDispatches")
        .collect()) as [Doc<"stockDispatches">];
      for (let i = 0; i < 100; i++)
        await ctx.db.insert("stockDispatches", { ...sent, number: `X-${i}` });
    });
    expect(await list()).toMatchObject({
      ...{ filling: 30, more: { moreFilling: false, moreLeft: true } },
    });
  });
});

describe("Two customers with one colour", () => {
  it("are asked about when they go on with one tap", async () => {
    const { world, s, h, hana, siam, putting, put } = await truckWorld();
    for (const jobId of [siam, hana]) {
      const { customerId } = (await world.get(jobId))!;
      await world.t.run((ctx) => ctx.db.patch(customerId, { signColour: 8 }));
    }
    const both = [s[0]!, h[0]!];
    const answer = await putting(both);
    expect(refusal(answer)).toBe("SAME_COLOUR");
    expect(expectAllowed(answer)).toMatchObject({
      error: { values: { customer: "Hana", other: "Siam" } },
    });
    expect(await world.rows("stockShipments")).toEqual([]);
    await put(both, { anyway: ["SAME_COLOUR"] });
  });
});
