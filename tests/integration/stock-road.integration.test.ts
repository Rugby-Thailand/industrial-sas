/**
 * Trucks on the road: who drives them, what is late, that somebody saw it was
 * delivered, and who may say so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Carrier } from "../../convex/model/stock/carriers";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as history from "../../convex/stock/history";
import * as road from "../../convex/stock/road";
import * as shipments from "../../convex/stock/shipments";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { expectRefused } from "@tests/fixtures/domain-results";
import { expectWritten } from "@tests/fixtures/stock-world";

const START = Date.parse("2026-12-10T09:00:00+07:00");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (time: number) => vi.setSystemTime(START + time);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
});
afterEach(() => void vi.useRealTimers());

const CHAI: Carrier = {
  ...{ id: "chai", name: "Chai Express", hours: 24, usual: true },
  page: "https://track.example.com/parcel/{number}",
};
const OWN: Carrier = { id: "own", name: "Our own driver" };

/** A warehouse whose trucks go with Chai Express, unless somebody says so. */
async function roadWorld(
  arrive?: Parameters<typeof arrivalWorld>[0],
  carriers: readonly Carrier[] = [CHAI, OWN],
) {
  const w = await arrivalWorld(arrive ?? "skip");
  if (carriers.length) expectWritten(await w.trucks({ carriers }));
  const due = () =>
    w.read<{ times: readonly number[]; moreAt: number | null }>(road.due);
  const ids = async () => (await w.waiting()).map(({ id }) => id);
  return { ...w, due, ids };
}

describe("A truck that leaves", () => {
  it("is with the usual company, and expected after its usual hours", async () => {
    const w = await roadWorld();
    const truck = await w.sent([w.s[0]!, w.h[0]!]);
    for (const jobId of [w.siam, w.hana])
      expect(await w.sendingOf(truck, jobId)).toMatchObject({
        carrier: { id: "chai", name: "Chai Express" },
        expectedAt: START + DAY,
        awaits: "skip",
      });
    expect(await w.waiting()).toMatchObject([
      { carrier: "Chai Express", expectedAt: START + DAY, deliveredAt: null },
      { carrier: "Chai Express", expectedAt: START + DAY, deliveredAt: null },
    ]);
  });

  it("is so for a shipment that was planned too, but not between buildings", async () => {
    const w = await roadWorld();
    const send = async (to: object, from: "A01" | "A02") => {
      const plan = await w.done(shipments.save, {
        ...{ buildingId: w.buildingId, leavesOn: w.day(), lines: [], to },
        byHand: [await w.world.pallet({ at: [from, 0, 0] })],
      });
      const { dispatchId } = await w.done(shipments.send, {
        ...{ shipmentId: plan.documentId, palletIds: [], rest: "KEEP" },
      });
      return (await w.world.rows("stockDispatches")).find(
        ({ _id }) => _id === dispatchId,
      )!;
    };
    expect(
      await send({ kind: "CUSTOMER", name: "Siam Print" }, "A02"),
    ).toMatchObject({ carrier: { id: "chai" }, expectedAt: START + DAY });
    const own = await send(
      { kind: "BUILDING", buildingId: w.world.otherBuildingId, name: "" },
      "A01",
    );
    expect(own).not.toHaveProperty("carrier");
    expect(own).not.toHaveProperty("expectedAt");
  });

  it("has no company and no time while there is no usual one", async () => {
    const w = await roadWorld("skip", [OWN]);
    const truck = await w.sent([w.s[0]!]);
    const sending = await w.sendingOf(truck);
    expect(sending).not.toHaveProperty("carrier");
    expect(sending).not.toHaveProperty("expectedAt");
    expect(await w.waiting()).toMatchObject([
      { carrier: null, expectedAt: null },
    ]);
  });
});

describe("What the office fills in", () => {
  it("is the company, its number and the time, each on its own", async () => {
    const w = await roadWorld();
    const sending = await w.sendingOf(await w.sent([w.s[0]!]));
    expect(await w.sendingPage(sending._id)).toMatchObject({
      page: null,
      needsNumber: true,
      carriers: [
        { id: "chai", name: "Chai Express", hours: 24 },
        { id: "own", name: "Our own driver", hours: null },
      ],
    });
    expectWritten(await w.follow(sending, { trackingNumber: " CE 1/2 " }));
    expect(await w.sendingPage(sending._id)).toMatchObject({
      carrier: { id: "chai" },
      trackingNumber: "CE 1/2",
      expectedAt: START + DAY,
      page: "https://track.example.com/parcel/CE%201%2F2",
      needsNumber: false,
    });
    expectWritten(
      await w.follow(sending, { carrierId: "own", expectedAt: START + HOUR }),
    );
    expect(await w.sendingPage(sending._id)).toMatchObject({
      carrier: { id: "own", name: "Our own driver" },
      trackingNumber: "CE 1/2",
      expectedAt: START + HOUR,
      page: null,
      needsNumber: false,
    });
    expectWritten(
      await w.follow(sending, {
        ...{ carrierId: null, trackingNumber: null, expectedAt: null },
      }),
    );
    expect(await w.sendingPage(sending._id)).toMatchObject({
      ...{ carrier: null, trackingNumber: null, expectedAt: null },
    });
  });

  it("refuses what cannot be", async () => {
    const w = await roadWorld();
    const sending = await w.sendingOf(await w.sent([w.s[0]!]));
    for (const [set, code] of [
      [{ carrierId: "gone" }, "CARRIER_GONE"],
      [{ expectedAt: START }, "EXPECTED_TIME"],
      [{ expectedAt: START + 400 * DAY }, "EXPECTED_TIME"],
      [{ expectedAt: START + 0.5 }, "EXPECTED_TIME"],
      [{ expectedAt: 0 }, "EXPECTED_TIME"],
      // No command takes what is no number, before it looks at it.
      [{ expectedAt: Number.NaN }, "REQUEST_IDENTITY_INVALID"],
      [{ trackingNumber: "1".repeat(61) }, "TEXT_TOO_LONG"],
    ] as const)
      expectRefused(await w.follow(sending, set), code);
    expect(await w.sendingOf(sending.shipmentId)).toEqual(sending);
  });

  it("keeps the company of before after it left Settings", async () => {
    const w = await roadWorld();
    const sending = await w.sendingOf(await w.sent([w.s[0]!]));
    expectWritten(await w.trucks({ carriers: [OWN] }));
    expectWritten(
      await w.follow(sending, { carrierId: "chai", trackingNumber: "1" }),
    );
    expect(await w.sendingPage(sending._id)).toMatchObject({
      carrier: { id: "chai", name: "Chai Express" },
      page: null,
      needsNumber: false,
    });
  });
});

describe("Delivered", () => {
  it("is not yet 'all arrived', and can be taken back", async () => {
    const w = await roadWorld();
    const truck = await w.sent([w.s[0]!]);
    const sending = await w.sendingOf(truck);
    at(HOUR);
    expectWritten(await w.delivered(sending));
    // Two people looked at the same time: the first one said it.
    at(2 * HOUR);
    expectWritten(await w.delivered(sending));
    expect(await w.waiting()).toMatchObject([{ deliveredAt: START + HOUR }]);
    expect(await w.sendingPage(sending._id)).toMatchObject({
      deliveredBy: { id: w.world.userA },
      said: null,
      can: true,
    });
    expectWritten(await w.notDelivered(sending));
    expect(await w.sendingOf(truck)).toEqual(sending);
    expectWritten(await w.delivered(sending));
    await w.arrived(sending);
    expect(await w.waiting()).toEqual([]);
    for (const change of [
      w.delivered(sending),
      w.notDelivered(sending),
      w.follow(sending, { trackingNumber: "1" }),
    ])
      expectRefused(await change, "ARRIVED_ALREADY");
  });

  it("keeps a truck from not having left, and its number does not", async () => {
    const w = await roadWorld();
    const truck = await w.sent([w.s[0]!]);
    const sending = await w.sendingOf(truck);
    expectWritten(
      await w.follow(sending, {
        ...{ carrierId: "own", trackingNumber: "9", expectedAt: null },
      }),
    );
    expectWritten(await w.delivered(sending));
    expectRefused(await w.back(truck), "DELIVERY_SAID");
    const [left] = (await w.world.rows("stockHistory")).filter(
      ({ kind }) => kind === "SHIPPED",
    );
    expectRefused(
      await w.ask(history.undo, { historyId: left!._id }),
      "DELIVERY_SAID",
    );
    expectWritten(await w.notDelivered(sending));
    expectWritten(await w.back(truck));
    expect(await w.onRoad()).toEqual({
      ...{ items: [], more: false, moreAt: null },
    });
    expect(await w.due()).toEqual({ times: [], moreAt: null });
    for (const change of [w.delivered(sending), w.follow(sending, {})])
      expectRefused(await change, "DISPATCH_NOT_FOUND");
    expect(await w.sendingPage(sending._id)).toBeNull();
  });

  it("is not for a warehouse that switched the step off", async () => {
    const w = await roadWorld("off");
    const sending = await w.sendingOf(await w.sent([w.s[0]!]));
    expect(sending).not.toHaveProperty("carrier");
    expect(await w.waiting()).toEqual([]);
    expectRefused(await w.delivered(sending), "ARRIVAL_NOT_ASKED");
  });
});

describe("The list", () => {
  it("is asked of every business that did not choose, and only of new trucks", async () => {
    const w = await arrivalWorld("skip");
    expect(await w.world.rows("stockSettings")).toEqual([]);
    const old = await w.sendingOf(await w.sent([w.s[0]!]));
    // As a truck of before the step was written.
    await w.world.t.run((ctx) =>
      ctx.db.patch(old._id, { awaits: undefined, sentAt: START - 30 * DAY }),
    );
    expect(await w.waiting()).toEqual([]);
    await w.sent([w.s[1]!]);
    expect(await w.waiting()).toHaveLength(1);
  });

  it("lets go of what nobody has to say, and never of a must", async () => {
    const w = await roadWorld();
    const [timed, open, seen] = [
      await w.sendingOf(await w.sent([w.s[0]!])),
      await w.sendingOf(await w.sent([w.s[1]!])),
      await w.sendingOf(await w.sent([w.s[2]!])),
    ];
    expectWritten(await w.follow(open, { expectedAt: null }));
    expectWritten(await w.delivered(seen));
    expect(new Set(await w.ids())).toEqual(
      new Set([timed._id, open._id, seen._id]),
    );
    // Without a time it is offered for some days, as before.
    at(3 * DAY);
    expect(new Set(await w.ids())).toEqual(new Set([timed._id, seen._id]));
    at(14 * DAY);
    expect(await w.ids()).toEqual([timed._id]);
    expect((await w.due()).times).toEqual([START + DAY]);
    at(15 * DAY);
    expect(await w.onRoad()).toEqual({
      ...{ items: [], more: false, moreAt: null },
    });
    expect(await w.due()).toEqual({ times: [], moreAt: null });

    await w.rule({ arrive: "must" });
    const must = await w.sendingOf(await w.sent([w.h[0]!]), w.hana);
    at(90 * DAY);
    expect(await w.ids()).toEqual([must._id]);
    expect((await w.due()).times).toEqual([START + 16 * DAY]);
  });

  it("gives the times of today and before, and not those of tomorrow", async () => {
    const w = await roadWorld();
    const today = await w.sendingOf(await w.sent([w.s[0]!]));
    const tomorrow = await w.sendingOf(await w.sent([w.s[1]!]));
    const midnight = Date.parse("2026-12-11T00:00:00+07:00");
    expectWritten(await w.follow(today, { expectedAt: midnight - 1 }));
    expectWritten(await w.follow(tomorrow, { expectedAt: midnight }));
    expect(await w.due()).toEqual({ times: [midnight - 1], moreAt: null });
    expectWritten(await w.delivered(today));
    expect(await w.due()).toEqual({ times: [], moreAt: null });
    at(DAY);
    expect(await w.due()).toEqual({ times: [midnight], moreAt: null });
  });

  it("never leaves out a late one for those that come later", async () => {
    const w = await roadWorld("must");
    const first = await w.sendingOf(await w.sent([w.s[0]!]));
    const { _id, _creationTime, ...row } = first;
    void [_id, _creationTime];
    const more = (count: number, expectedAt: (i: number) => number) =>
      w.world.t.run(async (ctx) => {
        for (let i = 0; i < count; i++)
          await ctx.db.insert("stockDispatches", {
            ...{ ...row, expectedAt: expectedAt(i) },
          });
      });
    const late = (times: readonly (number | null)[]) =>
      times.filter((time) => time! < START).length;
    // All are written after it: late ones, this evening, and next week.
    await more(10, (i) => START - (i + 1) * HOUR);
    await more(99, () => START + 8 * HOUR);
    await more(50, (i) => START + 7 * DAY + i);
    const { items, more: others, moreAt } = await w.onRoad();
    expect(items).toHaveLength(50);
    expect(others).toBe(true);
    // The first that is left out is of this evening, so it has all late ones.
    expect(moreAt).toBe(START + 8 * HOUR);
    expect(late(items.map(({ expectedAt }) => expectedAt))).toBe(10);
    expect(items[0]).toMatchObject({ expectedAt: START - 10 * HOUR });
    // The first that Home does not get is of this evening: no late one more.
    const due = await w.due();
    expect(due.times).toHaveLength(99);
    expect(late(due.times)).toBe(10);
    expect(due.moreAt).toBe(START + 8 * HOUR);
    await more(90, (i) => START - (i + 1) * DAY);
    const all = await w.due();
    expect(late(all.times)).toBe(99);
    expect(all.moreAt).toBe(START - HOUR);
    const list = await w.onRoad();
    expect(late(list.items.map(({ expectedAt }) => expectedAt))).toBe(50);
    expect(list.moreAt).toBe(START - 40 * DAY);
  });
});

describe("The companies in Settings", () => {
  it("are saved as one list, and refused when one is wrong", async () => {
    const w = await roadWorld();
    expect(await w.read(dayChecks.settings)).toMatchObject({
      carriers: [CHAI, OWN],
    });
    expectRefused(
      await w.trucks({ carriers: [{ ...CHAI }, { ...OWN }] }),
      "NOTHING_CHANGED",
    );
    for (const [carrier, code] of [
      [{ ...OWN, page: "http://example.com" }, "CARRIER_PAGE"],
      [{ ...OWN, name: "chai express" }, "CARRIER_NAME"],
      [{ ...OWN, hours: 0 }, "CARRIER_HOURS"],
      [{ ...OWN, usual: true }, "CARRIERS_COUNT"],
    ] as const)
      expectRefused(await w.trucks({ carriers: [CHAI, carrier] }), code);
    expectWritten(await w.trucks({ carriers: [] }));
    expect(await w.read(dayChecks.settings)).toMatchObject({ carriers: [] });
  });
});
