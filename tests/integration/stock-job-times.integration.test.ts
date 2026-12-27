/**
 * When a job was first packed and when it last left. Both are about the
 * pallets and the trucks that count now, whatever was taken back, and in any
 * order.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import { DAY, expectAllowed, expectWritten } from "@tests/fixtures/stock-world";
import {
  truckWorld,
  type PalletId,
  type Values,
} from "@tests/fixtures/truck-world";

type JobId = Id<"stockPackJobs">;

const MINUTE = 60_000;
/** In the morning, so that all of it is on one day. */
const START = Date.parse("2026-12-01T01:00:00Z");

afterEach(() => void vi.useRealTimers());

/** A world in which every truck and every pallet has its own time. */
async function clockWorld() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  const at = await truckWorld();
  const { world, buildingId, done, siam } = at;
  /** A job without pallets, and one more for the same customer. */
  const { customerId } = (await world.get(siam))!;
  const [job, other] = [
    await at.newJob("FO-11", "Siam", { customerId, ordered: 3_000 }),
    await at.newJob("FO-12", "Siam", { customerId, ordered: 3_000 }),
  ];
  const full = (jobId: JobId, pieces: number, more: object = {}) =>
    done(packing.full, { jobId, buildingId, pieces, ...more });
  const only = ({ palletIds }: Values) => (palletIds as PalletId[])[0]!;
  const undo = async (answer: Values) => expectWritten(await at.undo(answer));
  /** As if all of it was from before the lines kept their times. */
  const forget = () =>
    world.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("stockPalletLines").collect())
        await ctx.db.patch(_id, { leftAt: undefined, packedAt: undefined });
    });
  return { ...at, job, other, full, only, undo, forget };
}

describe("When a job last left", () => {
  /** Trucks that leave a minute after each other, at 1, 2, 3 and so on. */
  async function trucks() {
    const at = await clockWorld();
    const { pack, job } = at;
    const three = [
      await pack(job, 400),
      await pack(job, 400),
      await pack(job, 400),
    ] as const;
    let minute = 0;
    const next = () => vi.setSystemTime(START + ++minute * MINUTE);
    const goes = async (truck: string) => {
      next();
      await at.goes(truck);
    };
    /** Puts them on a truck that leaves at once. */
    const sent = async (palletIds: readonly PalletId[], more?: object) => {
      const truck = await at.put(palletIds, more);
      await goes(truck);
      return truck;
    };
    const back = async (truck: string) => {
      next();
      expectWritten(await at.back(truck));
    };
    /** The minute at which the job last left. */
    const left = async (jobId = job) => {
      const { lastLeftAt } = (await at.world.get(jobId))!;
      return lastLeftAt === undefined ? null : (lastLeftAt - START) / MINUTE;
    };
    /** 300 of the job and 100 of the other one on one pallet. */
    const share = async () =>
      at.only(
        await at.full(job, 300, {
          also: [{ jobId: at.other, pieces: 100 }],
        }),
      );
    return { ...at, three, goes, sent, back, left, share };
  }

  it("is the first truck again when the second comes back, also once the rest is lost", async () => {
    const { ask, buildingId, three, sent, back, left } = await trucks();
    const first = await sent([three[0]]);
    const second = await sent([three[1], three[2]]);
    expect(await left()).toBe(2);
    await back(second);
    expect(await left()).toBe(1);
    for (const palletId of [three[1], three[2]])
      expectWritten(
        await ask(handling.takePieces, {
          ...{ buildingId, palletId, pieces: 400 },
          to: { kind: "OUT", reason: "LOST" },
        }),
      );
    expect(await left()).toBe(1);
    await back(first);
    expect(await left()).toBeNull();
  });

  it("stays the second truck when the first comes back", async () => {
    const { three, sent, back, left } = await trucks();
    const first = await sent([three[0]]);
    const second = await sent([three[1]]);
    await back(first);
    expect(await left()).toBe(2);
    await back(second);
    expect(await left()).toBeNull();
  });

  it("is not a truck that came back before the last one did", async () => {
    const { three, sent, back, left } = await trucks();
    await sent([three[0]]);
    const second = await sent([three[1]]);
    const third = await sent([three[2]]);
    await back(second);
    expect(await left()).toBe(3);
    await back(third);
    expect(await left()).toBe(1);
  });

  it("is when a part left, while a later part of that pallet came back", async () => {
    const { done, three, sent, back, left } = await trucks();
    const [pallet] = three;
    await sent([pallet], { pieces: 100 });
    const second = await sent([pallet], { pieces: 50 });
    const rest = await sent([pallet]);
    expect(await left()).toBe(3);
    await back(rest);
    expect(await left()).toBe(2);
    await done(loads.takeOff, { shipmentId: rest, palletIds: [pallet] });
    await back(second);
    expect(await left()).toBe(1);
  });

  it("is of its own pieces, on a pallet that other jobs share", async () => {
    const { other, pack, share, sent, back, left } = await trucks();
    const pallet = await share();
    // 100 of one job, then what stays, which is all of the other one.
    await sent([pallet], { pieces: 100, jobId: other });
    await sent([pallet]);
    const third = await sent([await pack(other, 400)]);
    expect([await left(), await left(other)]).toEqual([2, 3]);
    await back(third);
    expect([await left(), await left(other)]).toEqual([2, 1]);
  });

  it("is of a shared pallet that left whole on the first truck", async () => {
    const { other, pack, share, sent, back, left } = await trucks();
    const first = await sent([await share()]);
    const second = await sent([await pack(other, 400)]);
    await back(second);
    expect([await left(), await left(other)]).toEqual([1, 1]);
    await back(first);
    expect([await left(), await left(other)]).toEqual([null, null]);
  });

  it("is the new time of a pallet that came back and left again", async () => {
    const { three, goes, sent, back, left } = await trucks();
    const first = await sent([three[0]]);
    const second = await sent([three[1]]);
    // It leaves again at 4, after the second.
    await back(first);
    await goes(first);
    expect(await left()).toBe(4);
    await back(second);
    expect(await left()).toBe(4);
    await goes(second);
    expect(await left()).toBe(6);
    await back(second);
    expect(await left()).toBe(4);
  });

  it("is read from the trucks for what left before the lines kept it", async () => {
    const { three, forget, sent, back, left } = await trucks();
    await sent([three[0]], { pieces: 100 });
    await sent([three[1]]);
    const third = await sent([three[2]]);
    await forget();
    await back(third);
    expect(await left()).toBe(2);
  });
});

describe("When a job was first packed", () => {
  /** What happens on the 1st, the 2nd, the 9th and so on. */
  async function days() {
    const at = await clockWorld();
    const { world, done, buildingId, job } = at;
    const on = (day: number) => vi.setSystemTime(START + (day - 1) * DAY);
    /** The day on which the job was first packed. */
    const packed = async (jobId = job) => {
      const { firstPackedAt } = (await world.get(jobId))!;
      return firstPackedAt === undefined
        ? null
        : (firstPackedAt - START) / DAY + 1;
    };
    const lose = (palletId: PalletId) =>
      done(handling.takeOut, {
        ...{ buildingId, palletIds: [palletId], reason: "LOST" },
      });
    return { ...at, on, packed, lose };
  }

  it("is the 9th when the pallet of the 1st was undone", async () => {
    const { job, on, full, undo, packed } = await days();
    on(1);
    const first = await full(job, 400);
    on(9);
    await full(job, 400);
    expect(await packed()).toBe(1);
    await undo(first);
    expect(await packed()).toBe(9);
  });

  it("is the 1st again when that pallet is found after another was packed", async () => {
    const { job, on, full, only, lose, undo, packed } = await days();
    on(1);
    const first = only(await full(job, 400));
    on(2);
    const lost = await lose(first);
    expect(await packed()).toBeNull();
    on(9);
    await full(job, 400);
    expect(await packed()).toBe(9);
    on(10);
    await undo(lost);
    expect(await packed()).toBe(1);
  });

  it("is of a pallet that left, but not of one that was lost", async () => {
    const { job, on, full, only, put, goes, lose, packed } = await days();
    on(1);
    const first = only(await full(job, 400));
    on(3);
    const second = only(await full(job, 400));
    on(5);
    await full(job, 400);
    await goes(await put([second]));
    expect(await packed()).toBe(1);
    await lose(first);
    expect(await packed()).toBe(3);
  });

  it("is of the pallets that still have pieces of the job, when jobs share them", async () => {
    const at = await days();
    const { ask, buildingId, job, other, on, full, only, packed } = at;
    on(1);
    const shared = only(
      await full(job, 300, { also: [{ jobId: other, pieces: 100 }] }),
    );
    on(4);
    await full(other, 400);
    expect([await packed(), await packed(other)]).toEqual([1, 1]);
    expectWritten(
      await ask(handling.takePieces, {
        ...{ buildingId, palletId: shared, pieces: 100, jobId: other },
        to: { kind: "OUT", reason: "DAMAGED" },
      }),
    );
    expect([await packed(), await packed(other)]).toEqual([1, 4]);
  });

  /** Puts these pieces onto another pallet, or on a new one. */
  const move = async (
    { ask, buildingId }: Awaited<ReturnType<typeof days>>,
    palletId: PalletId,
    pieces: number,
    onto?: PalletId,
    jobId?: JobId,
  ) => {
    const answer = await ask(handling.takePieces, {
      ...{ buildingId, palletId, pieces, ...(jobId ? { jobId } : {}) },
      to: onto
        ? { kind: "PALLET", palletId: onto }
        : { kind: "NEW", heightMm: 500 },
    });
    expectWritten(answer);
    return expectAllowed(answer) as Values;
  };

  it("goes with the pieces onto a pallet of another job, and back", async () => {
    const at = await days();
    const { job, other, on, full, only, store, undo, packed } = at;
    on(1);
    const old = only(await full(job, 300));
    on(9);
    const fresh = only(await full(other, 100));
    await store([old, fresh]);
    on(10);
    const merged = await move(at, fresh, 100, old);
    expect([await packed(), await packed(other)]).toEqual([1, 9]);
    on(11);
    await undo(merged);
    expect([await packed(), await packed(other)]).toEqual([1, 9]);
    // It leaves with them too.
    await move(at, fresh, 100, old);
    await at.goes(await at.put([old]));
    expect([await packed(), await packed(other)]).toEqual([1, 9]);
  });

  it("is the first of two pallets of the same job that were put together", async () => {
    const at = await days();
    const { job, on, full, only, store, lose, undo, packed } = at;
    on(1);
    const old = only(await full(job, 100));
    on(5);
    const fresh = only(await full(job, 100));
    await store([old, fresh]);
    on(6);
    const merged = await move(at, old, 100, fresh);
    expect(await packed()).toBe(1);
    // A part that comes off again is as old as what it was among.
    const split = await move(at, fresh, 50);
    const lost = await lose(fresh);
    expect(await packed()).toBe(1);
    for (const change of [lost, split, merged]) await undo(change);
    await lose(old);
    expect(await packed()).toBe(5);
  });

  it("is that of the pallet a part was split off", async () => {
    const at = await days();
    const { job, on, full, only, store, lose, packed, world } = at;
    on(1);
    const whole = only(await full(job, 200));
    await store([whole]);
    on(9);
    await move(at, whole, 100);
    expect(await packed()).toBe(1);
    await lose(whole);
    expect(await packed()).toBe(1);
    // The pallet itself is new, only its goods are not.
    const part = (await world.rows("finishedGoodsPallets")).at(-1)!;
    expect((part.createdAt - START) / DAY + 1).toBe(9);
  });

  it("is that of the pieces that came, when none of the job were left there", async () => {
    const at = await days();
    const { job, other, on, full, only, store, lose, packed } = at;
    on(1);
    const shared = only(
      await full(job, 300, { also: [{ jobId: other, pieces: 100 }] }),
    );
    await store([shared]);
    on(2);
    await move(at, shared, 100, undefined, other);
    await lose((await at.world.rows("finishedGoodsPallets")).at(-1)!._id);
    expect(await packed(other)).toBeNull();
    on(9);
    const fresh = only(await full(other, 50));
    await store([fresh]);
    await move(at, fresh, 50, shared);
    expect(await packed(other)).toBe(9);
  });

  it("stays with pieces that left before the others were taken apart", async () => {
    const at = await days();
    const { job, other, on, full, only, store, undo, lose, packed } = at;
    on(1);
    const old = only(await full(other, 50));
    on(5);
    const fresh = only(await full(job, 100));
    await store([old, fresh]);
    const merged = await move(at, old, 50, fresh);
    await at.goes(await at.put([fresh], { pieces: 10, jobId: other }));
    // Ten were found, so that all fifty can go back.
    await at.done(handling.correct, {
      ...{ buildingId: at.buildingId, palletId: fresh, pieces: 150 },
      reason: "TYPED_WRONG",
    });
    await undo(merged);
    await lose(old);
    // The ten that left were packed on the 1st as well.
    expect(await packed(other)).toBe(1);
  });

  it("is looked up for pallets from before the lines kept it", async () => {
    const at = await days();
    const { ask, job, on, full, only, lose, undo, forget, packed } = at;
    const made: PalletId[] = [];
    for (const day of [1, 3, 5]) {
      on(day);
      made.push(only(await full(job, 400)));
    }
    await forget();
    on(6);
    await full(job, 400);
    const { historyId } = await lose(made[0]!);
    expect(await packed()).toBe(3);
    await lose(made[1]!);
    expect(await packed()).toBe(5);
    expectWritten(await ask(history.undo, { historyId }));
    expect(await packed()).toBe(1);
    await undo({ historyId: (await lose(made[2]!)).historyId });
    expect(await packed()).toBe(1);
  });
});
