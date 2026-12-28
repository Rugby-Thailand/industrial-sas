/**
 * When a code at the door is over. Whatever ends it, it is deleted at once, so
 * nothing that is taken back later brings it back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as dayChecks from "../../convex/stock/dayChecks";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as plans from "../../convex/stock/plans";
import { countedReads } from "../fixtures/counted-reads";
import { driverWorld, type DriverWorld } from "../fixtures/driver-world";
import { expectRefused } from "../fixtures/domain-results";
import { expectWritten } from "../fixtures/stock-world";
import type { LoadId, PalletId } from "../fixtures/truck-world";

const today = "2026-12-28";
const tomorrow = "2026-12-29";
/** Bangkok is UTC+7. */
const at = (time: string) =>
  vi.setSystemTime(new Date(`${today}T${time}:00+07:00`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("07:20");
});
afterEach(() => void vi.useRealTimers());

const OVER = { said: false, why: "OVER" };
const isOver = async (own: DriverWorld, code: string) => {
  expect(await own.look(code)).toBeNull();
  expect(await own.say(code, [], 0)).toEqual(OVER);
};
/** Told in the evening: these left, with a truck nobody knows. */
const told = async (own: DriverWorld, palletIds: readonly PalletId[]) => {
  at("18:00");
  await own.done(dayChecks.answer, {
    ...{ buildingId: own.buildingId, day: today, truckIds: [], palletIds },
  });
};
const reopen = ({ done, buildingId }: DriverWorld) =>
  done(dayChecks.reopen, { buildingId, day: today });
const cancel = async ({ done, world }: DriverWorld, truck: LoadId) =>
  done(plans.cancel, {
    shipmentId: truck,
    rev: (await world.get(truck))!.updatedAt,
  });

/** What ends it, and what takes that back. */
type End = (own: DriverWorld, truck: LoadId) => Promise<() => Promise<unknown>>;
const planned: Record<string, End> = {
  "it is cancelled": async (own, truck) => {
    const off = await cancel(own, truck);
    return () => own.undo(off);
  },
  "it is moved to another day": async (own, truck) => {
    const moved = await own.save({ leavesOn: tomorrow }, truck);
    return () => own.undo(moved);
  },
  "it is moved to another day, and moved back": async (own, truck) => {
    await own.save({ leavesOn: tomorrow }, truck);
    return () => own.save({ leavesOn: today }, truck);
  },
  "it leaves from another building": async (own, truck) => {
    const { otherBuildingId } = own.world;
    const moved = await own.save({ buildingId: otherBuildingId }, truck);
    return () => own.undo(moved);
  },
  "its only job goes to another day, so it has no plan": async (own) => {
    const moved = await own.changeJob(own.siam, { deliveryOn: "2027-01-08" });
    return () => own.undo(moved);
  },
  "planning is switched off": async (own) => {
    const off = await own.steps({ plan: "off" });
    return () => own.undo(off);
  },
  "planning is switched off, and on again": async (own) => {
    await own.steps({ plan: "off" });
    return () => own.steps({ plan: "skip" });
  },
  "every pallet has to be scanned": async (own) => {
    const must = await own.steps({ scan: "must" });
    return () => own.undo(must);
  },
  "drivers do not use their phone any more": async (own) => {
    const off = await own.rule(false);
    return () => own.undo(off);
  },
  "it leaves": async (own, truck) => {
    await own.scan(truck, own.s[0]!);
    await own.goes(truck);
    return () => own.back(truck);
  },
  "all of its pallets are told as gone in the evening": async (own) => {
    await told(own, own.s);
    return () => reopen(own);
  },
};

describe("The code of a planned truck", () => {
  for (const [when, ends] of Object.entries(planned))
    for (const said of [false, true])
      it(`is over when ${when}${said ? ", with a note" : ""}, for good`, async () => {
        const own = await driverWorld();
        const truck = await own.plan([[own.siam]]);
        const code = await own.make(truck);
        if (said) await own.says(code, [own.s[1]!]);
        at("07:25");
        const takeBack = await ends(own, truck);
        await isOver(own, code);
        expect(await own.world.rows("stockDriverCodes")).toEqual([]);
        vi.setSystemTime(Date.now() + 60_000);
        await takeBack();
        // The truck is as it was, and nothing opens it.
        expect(await own.world.get(truck)).toMatchObject({ leavesOn: today });
        await isOver(own, code);
        expect(await own.codes()).toEqual([]);
      });

  /** A truck nobody planned leaves with a pallet that the note names. */
  const unplanned: Record<
    string,
    (own: DriverWorld) => Promise<() => Promise<unknown>>
  > = {
    "loaded by hand": async (own) => {
      const truck = await own.put([own.s[0]!], { anyway: ["ON_A_PLAN"] });
      await own.goes(truck);
      return () => own.back(truck);
    },
    "told in the evening": async (own) => {
      await told(own, [own.s[0]!]);
      return () => reopen(own);
    },
  };
  for (const [how, leaves] of Object.entries(unplanned))
    it(`is over when a truck without a plan leaves with a pallet of its note, ${how}`, async () => {
      const own = await driverWorld();
      const code = await own.make(await own.plan([[own.siam], [own.hana]]));
      await own.says(code, [own.s[0]!, own.h[0]!]);
      at("07:25");
      const takeBack = await leaves(own);
      await isOver(own, code);
      vi.setSystemTime(Date.now() + 60_000);
      await takeBack();
      await isOver(own, code);
    });

  it("is over when its truck is another day's, also one that was late", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam]]);
    vi.setSystemTime(new Date("2026-12-29T07:20:00+07:00"));
    const code = await own.make(truck);
    await own.save({ leavesOn: tomorrow }, truck);
    await isOver(own, code);
    expect(await own.look(await own.make(truck))).not.toBeNull();
  });

  it("is over when an undo takes away what it hangs on, for good", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam]], { leavesOn: tomorrow });
    const moved = await own.save({ leavesOn: today }, truck);
    const code = await own.make(truck);
    at("07:25");
    expectWritten(await own.undo(moved));
    await isOver(own, code);
    await own.save({ leavesOn: today }, truck);
    await isOver(own, code);
    // The same with a rule that is as it was before.
    await own.steps({ plan: "must" });
    const free = await own.steps({ plan: "skip" });
    const next = await own.make();
    expectWritten(await own.undo(free));
    await isOver(own, next);
    await own.steps({ plan: "skip" });
    await isOver(own, next);
    expect(await own.world.rows("stockDriverCodes")).toEqual([]);
  });

  it("goes on while other things happen", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam]]);
    const code = await own.make(truck);
    await own.says(code, [own.s[0]!]);
    at("07:25");
    // Another truck leaves, planned or not, and comes back.
    const other = await own.plan([[own.hana]]);
    await own.scan(other, own.h[0]!);
    await own.goes(other);
    expectWritten(await own.back(other));
    await cancelled(own);
    // Its own plan gets a stop more, and somebody puts a pallet on it.
    await own.save({ stops: [[own.siam], [own.mali]] }, truck);
    await own.scan(truck, own.m[0]!);
    // Planning is a must: only a code for the next truck ends with that.
    await own.steps({ plan: "must" });
    // Goods of others are told as gone.
    const extra = await own.newJob("FO-9", "Nina");
    await told(own, [await own.pack(extra, 400)]);
    expect((await own.look(code))!.said).toHaveLength(1);
    expect(await own.codes()).toHaveLength(1);
  });

  it("can be made for a truck that should have left, and not for a later one", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam]], { leavesOn: tomorrow });
    const { on } = await own.offers(truck);
    expect(on).toBe(false);
    expect((await own.making(truck)).value.error).toEqual({
      code: "DRIVER_CODE_LATER",
      values: { day: tomorrow },
    });
    vi.setSystemTime(new Date("2026-12-30T07:20:00+07:00"));
    expect((await own.offers(truck)).on).toBe(true);
    expect(await own.look(await own.make(truck))).not.toBeNull();
  });
});

/** Another plan, made and cancelled again. */
async function cancelled(own: DriverWorld) {
  await cancel(own, await own.plan([[own.mali]]));
}

const next: Record<string, End> = {
  "planning becomes a must": async (own) => {
    const must = await own.steps({ plan: "must" });
    return () => own.undo(must);
  },
  "every pallet has to be scanned": planned["every pallet has to be scanned"]!,
  "drivers do not use their phone any more":
    planned["drivers do not use their phone any more"]!,
  "a truck that was begun after it leaves": async (own) => {
    const truck = await own.put([own.h[0]!]);
    await own.goes(truck);
    return () => own.back(truck);
  },
  "a truck is told as gone in the evening": async (own) => {
    await told(own, [own.h[0]!]);
    return () => reopen(own);
  },
};

describe("Pallets of one job on two planned trucks", () => {
  /** One of Siam goes with the first truck, and two with the second. */
  const sharing = async () => {
    const own = await driverWorld();
    const [first, second] = [
      await own.plan([[[own.siam, 1]], [own.hana]]),
      await own.plan([[[own.siam, 2]]]),
    ];
    return { own, first, second, code: await own.make(first) };
  };
  type Sharing = Awaited<ReturnType<typeof sharing>>;
  /** How the second truck leaves with the pallet the first driver named. */
  const ways: Record<string, (all: Sharing) => Promise<unknown>> = {
    "sent at the loading page": async ({ own, second }) => {
      await own.scan(second, own.s[0]!);
      // On another truck it may still come off again.
      expect((await own.codes())[0]!.note!.pallets).toBe(2);
      await own.goes(second);
    },
    "with a yes to its own driver": async ({ own, second }) => {
      await own.says(await own.make(second), [own.s[0]!, own.s[1]!]);
      const [view] = (await own.codes()).filter((c) => c.truckId === second);
      expectWritten(await own.yes({}, undefined, view));
    },
    "ticked in the evening": async ({ own, second }) => {
      await own.scan(second, own.s[0]!);
      at("18:00");
      await own.done(dayChecks.answer, {
        ...{ buildingId: own.buildingId, day: today },
        ...{ truckIds: [second], palletIds: [] },
      });
    },
  };
  for (const [how, leaves] of Object.entries(ways))
    it(`takes the note off, and the code stays, when the other one leaves: ${how}`, async () => {
      const all = await sharing();
      const { own, first, second, code } = all;
      await own.says(code, [own.s[0]!, own.h[0]!]);
      const [read] = await own.codes();
      at("07:25");
      await leaves(all);
      expect(await own.look(code)).toMatchObject({ rev: 2, said: null });
      expect(await own.codes()).toMatchObject([
        { truckId: first, rev: 2, note: null },
      ]);
      // Whoever still has the note on the screen hears of it.
      for (const answer of [
        await own.yes({}, undefined, read),
        await own.no(read),
      ])
        expectRefused(answer, "DRIVER_NOTE_CHANGED");
      // Back again: the driver has to say it anew all the same.
      vi.setSystemTime(Date.now() + 60_000);
      expectWritten(await own.back(second));
      expect((await own.look(code))!.said).toBeNull();
      await own.says(code, [own.s[2]!, own.h[0]!]);
      expectWritten(await own.yes());
      expect(await own.world.get(first)).toMatchObject({ status: "SENT" });
      await isOver(own, code);
    });

  it("says nothing about a note that names others, or none", async () => {
    const { own, second, code } = await sharing();
    const other = await own.make(await own.plan([[own.mali]]));
    await own.says(code, [own.s[2]!]);
    at("07:25");
    await own.scan(second, own.s[0]!);
    await own.goes(second);
    expect(await own.look(code)).toMatchObject({
      ...{ rev: 1, said: await own.numbers([own.s[2]!]) },
    });
    expect(await own.look(other)).toMatchObject({ rev: 0, said: null });
  });

  it("ends the code when a truck without a plan took one of them as well", async () => {
    const { own, second, code } = await sharing();
    await own.says(code, [own.s[0]!, own.h[0]!]);
    const [row] = await own.world.rows("stockDriverCodes");
    at("07:25");
    await own.scan(second, own.s[0]!);
    await own.goes(second);
    // As if that had been missed.
    const { note, rev, saidAt } = row!;
    await own.world.t.run((ctx) =>
      ctx.db.patch(row!._id, { note, rev, saidAt }),
    );
    at("07:30");
    await own.goes(await own.put([own.h[0]!], { anyway: ["ON_A_PLAN"] }));
    await isOver(own, code);
    expect(await own.world.rows("stockDriverCodes")).toEqual([]);
  });

  it("treats a note as gone that no change took off", async () => {
    const { own, second, code } = await sharing();
    await own.says(code, [own.s[0]!, own.h[0]!]);
    const [row] = await own.world.rows("stockDriverCodes");
    const { note, rev, saidAt } = row!;
    at("07:25");
    await own.scan(second, own.s[0]!);
    await own.goes(second);
    const missed = () =>
      own.world.t.run((ctx) => ctx.db.patch(row!._id, { note, rev, saidAt }));
    await missed();
    const gone = { rev: 2, said: null };
    expect(await own.look(code)).toMatchObject(gone);
    expect((await own.codes())[0]).toMatchObject({ rev: 2, note: null });
    for (const [of, stop] of [
      [1, "DRIVER_NOTE_CHANGED"],
      [2, "DRIVER_NOTE_OVER"],
    ] as const) {
      const view = { id: row!._id, rev: of };
      expectRefused(await own.yes({}, undefined, view), stop);
      expectRefused(await own.no(view), stop);
    }
    // The phone that still shows it cannot say it again over that.
    const said = await own.numbers([own.h[0]!]);
    expect(await own.say(code, said, 1)).toEqual({
      ...{ said: false, why: "CHANGED" },
    });
    // The next change takes it off, and the phone sees no difference.
    await cancelled(own);
    const [now] = await own.world.rows("stockDriverCodes");
    expect(now).toMatchObject({ rev: 2 });
    expect(now).not.toHaveProperty("note");
    expect(await own.look(code)).toMatchObject(gone);
    // Missed again, and the driver says it anew before any change.
    await missed();
    expect(await own.say(code, said, 2)).toEqual({ said: true, rev: 3 });
    expect((await own.look(code))!.said).toEqual(said);
  });
});

describe("What the evening question tells", () => {
  it("leaves the code of a truck that is planned with the rest", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam], [own.hana]]);
    const code = await own.make(truck);
    await told(own, [own.s[2]!]);
    expect(await own.look(code)).toMatchObject({ rev: 0, said: null });
    await reopen(own);
    // The note names others: also when a whole customer is gone.
    await own.says(code, [own.h[0]!]);
    await told(own, own.s);
    expect((await own.look(code))!.said).toHaveLength(1);
    expectWritten(await own.yes());
    expect(await own.world.get(truck)).toMatchObject({ status: "SENT" });
  });

  it("leaves the code when another truck was ticked, or its jobs come later", async () => {
    const own = await driverWorld();
    const [first, second] = [
      await own.plan([[own.hana], [[own.siam, 1]]]),
      await own.plan([[[own.siam, 1]]]),
    ];
    const code = await own.make(first);
    await own.scan(second, own.s[0]!);
    at("18:00");
    await own.done(dayChecks.answer, {
      ...{ buildingId: own.buildingId, day: today },
      ...{ truckIds: [second], palletIds: [own.m[0]!] },
    });
    expect(await own.look(code)).not.toBeNull();
    await own.save({ stops: [[own.hana], [own.siam], [own.mali]] }, first);
    expect(await own.look(code)).not.toBeNull();
  });
});

describe("The code for the next truck", () => {
  for (const [when, ends] of Object.entries(next))
    it(`is over when ${when}, for good`, async () => {
      const own = await driverWorld();
      const code = await own.make();
      at("07:25");
      const takeBack = await ends(own, "" as LoadId);
      await isOver(own, code);
      expect(await own.world.rows("stockDriverCodes")).toEqual([]);
      vi.setSystemTime(Date.now() + 60_000);
      await takeBack();
      await isOver(own, code);
    });

  it("is over when a truck of before it leaves with a pallet of its note", async () => {
    const own = await driverWorld();
    const standing = await own.put([own.s[0]!]);
    at("07:30");
    const code = await own.make();
    await own.says(code, [own.h[0]!, own.s[1]!]);
    await own.put([own.h[0]!], { shipmentId: standing });
    expect(await own.look(code)).not.toBeNull();
    await own.goes(standing);
    await isOver(own, code);
    expectWritten(await own.back(standing));
    await isOver(own, code);
  });

  it("is over when a planned truck leaves with a pallet of its note", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.hana]]);
    const code = await own.make();
    await own.says(code, [own.h[0]!]);
    at("07:30");
    await own.scan(truck, own.h[0]!);
    await own.goes(truck);
    await isOver(own, code);
  });

  it("goes on when a note was wrong, although other trucks left meanwhile", async () => {
    const own = await driverWorld();
    const code = await own.make();
    await own.says(code, [own.s[0]!]);
    at("07:30");
    // The driver said others, so this was the truck of somebody else.
    await own.goes(await own.put([own.h[0]!]));
    at("07:40");
    expectWritten(await own.no());
    expect(await own.look(code)).toMatchObject({ said: null });
    // The same when the driver takes it back.
    await own.says(code, [own.s[0]!]);
    await own.goes(await own.put([own.h[1]!]));
    at("07:50");
    await own.says(code, []);
    expect(await own.look(code)).toMatchObject({ said: null });
    // Now nothing is said, and the next truck that leaves is the one.
    await own.goes(await own.put([own.s[2]!]));
    await isOver(own, code);
  });

  it("can take a pallet that left before the note, and came back", async () => {
    const own = await driverWorld();
    const standing = await own.put([own.s[0]!]);
    at("07:30");
    const code = await own.make();
    await own.goes(standing);
    expectWritten(await own.back(standing));
    await own.done(loads.takeOff, {
      shipmentId: standing,
      palletIds: [own.s[0]!],
    });
    at("07:40");
    await own.says(code, [own.s[0]!]);
    expect((await own.look(code))!.said).toHaveLength(1);
    expectWritten(await own.yes());
    await isOver(own, code);
  });
});

describe("A code that nothing ended", () => {
  /** As if a change had not looked at the codes. */
  const missed: Record<
    string,
    (own: DriverWorld, truck: LoadId) => Promise<unknown>
  > = {
    "its truck is on another day": ({ world }, truck) =>
      world.t.run((ctx) => ctx.db.patch(truck, { leavesOn: tomorrow })),
    "its truck has left": ({ world }, truck) =>
      world.t.run((ctx) => ctx.db.patch(truck, { status: "SENT" })),
    "its truck has no stops": ({ world }, truck) =>
      world.t.run((ctx) => ctx.db.patch(truck, { stops: [] })),
    "the rule says so": async ({ world }) => {
      const [row] = await world.rows("stockSettings");
      await world.t.run((ctx) =>
        ctx.db.patch(row!._id, { flow: { plan: "skip", scan: "must" } }),
      );
    },
  };
  for (const [when, happens] of Object.entries(missed))
    it(`does not open either when ${when}, and goes with the next change`, async () => {
      const own = await driverWorld();
      const truck = await own.plan([[own.siam]]);
      const code = await own.make(truck);
      await own.says(code, [own.s[0]!]);
      const [view] = await own.codes();
      await happens(own, truck);
      await isOver(own, code);
      expect(await own.codes()).toEqual([]);
      expectRefused(await own.yes({}, undefined, view), "DRIVER_NOTE_OVER");
      expectRefused(await own.no(view), "DRIVER_NOTE_OVER");
      expect(await own.world.rows("stockDriverCodes")).toHaveLength(1);
      await cancelled(own);
      expect(await own.world.rows("stockDriverCodes")).toEqual([]);
    });
});

it("reads the codes only for what can end one", async () => {
  const own = await driverWorld();
  const { world, warehouseId, buildingId, places, s, h } = own;
  await own.make(await own.plan([[own.siam]]));
  const reads = async (fn: unknown, args: object, requestId: string) => {
    const got = await countedReads(world, fn, {
      ...{ warehouseId, buildingId, requestId, ...args },
    });
    expectWritten(got.value as never);
    return got.reads.get("stockDriverCodes") ?? 0;
  };
  const place = { locationId: places.A01.id, palletIds: [s[0]], how: "PLACE" };
  expect(await reads(handling.putAway, place, "a")).toBe(0);
  const truck = await own.put([h[0]!]);
  const more = { shipmentId: truck, palletIds: [h[1]] };
  expect(await reads(loads.put, more, "b")).toBe(0);
  const off = { warehouseId, shipmentId: truck, palletIds: [h[1]] };
  expect(await reads(withoutBuilding(loads.takeOff), off, "c")).toBe(0);
  const leaves = withoutBuilding(loads.leave);
  expect(await reads(leaves, { shipmentId: truck }, "d")).toBe(1);
});

/** For a function whose arguments name no building. */
const withoutBuilding = (fn: unknown) => ({
  _handler: (ctx: unknown, args: Record<string, unknown>) => {
    const { buildingId: _none, ...rest } = args;
    return (
      fn as { _handler: (ctx: unknown, args: unknown) => Promise<unknown> }
    )._handler(ctx, rest);
  },
});
