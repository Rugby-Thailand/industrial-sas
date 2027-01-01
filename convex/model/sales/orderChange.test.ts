import { describe, expect, it } from "vitest";

import { changeJobs, closeRest, type ToldJob } from "./orderChange";

const days = (all: Record<string, number>) =>
  new Map(
    Object.entries(all).map(([day, amount]) => [
      day === "later" ? null : day,
      amount,
    ]),
  );
/** `ordered` is filled in with what its day had, when it is left out. */
const job = (
  id: string,
  day: string | null,
  packed = 0,
  more: Partial<ToldJob> = {},
): ToldJob => ({ id, day, packed, here: packed, ordered: -1, ...more });
const [a, b] = ["2027-01-15", "2027-01-20"];
const change = (
  before: Record<string, number>,
  after: Record<string, number>,
  jobs: ToldJob[],
  sameProduct = true,
) =>
  changeJobs(
    days(before),
    days(after),
    jobs.map((one) => ({
      ...one,
      ordered: one.ordered < 0 ? (days(before).get(one.day) ?? 0) : one.ordered,
    })),
    sameProduct,
  );

describe("the jobs of a changed item", () => {
  it("leaves the days alone that stay the same", () => {
    expect(
      change({ [a]: 10, later: 50 }, { [a]: 10, later: 40 }, [
        job("1", a, 10),
        job("2", null),
      ]),
    ).toEqual({
      ok: true,
      changes: [{ kind: "CHANGE", id: "2", day: null, amount: 40 }],
    });
  });

  it("moves a job to another day, adds one and closes one", () => {
    expect(change({ [a]: 10 }, { [b]: 12 }, [job("1", a, 4)])).toEqual({
      ok: true,
      changes: [{ kind: "CHANGE", id: "1", day: b, amount: 12 }],
    });
    expect(change({ [a]: 10 }, { [a]: 6, [b]: 4 }, [job("1", a, 6)])).toEqual({
      ok: true,
      changes: [
        { kind: "CHANGE", id: "1", day: a, amount: 6 },
        { kind: "ADD", day: b, amount: 4 },
      ],
    });
    expect(
      change({ [a]: 10, [b]: 5 }, { [a]: 10 }, [job("1", a), job("2", b)]),
    ).toEqual({ ok: true, changes: [{ kind: "CLOSE", id: "2" }] });
  });

  it("never gives a job fewer than are packed, and says how many", () => {
    // All of the item, one day, and a job that would have to go.
    for (const [before, after, jobs, packed] of [
      [{ [a]: 10 }, { [a]: 7 }, [job("1", a, 8)], 8],
      [{ [a]: 10 }, {}, [job("1", a, 1)], 1],
    ] as const)
      expect(change(before, after, [...jobs])).toEqual({ ok: false, packed });
    expect(change({ [a]: 10 }, { [a]: 8 }, [job("1", a, 8)]).ok).toBe(true);
  });

  it("takes packed boxes along to another day", () => {
    // More is packed than its day has now: the rest goes with the new day.
    expect(change({ [a]: 10 }, { [a]: 7, [b]: 3 }, [job("1", a, 8)])).toEqual({
      ok: true,
      changes: [
        {
          kind: "SPLIT",
          id: "1",
          day: b,
          amount: 3,
          gives: 3,
          moves: 3,
          needed: true,
        },
        { kind: "CHANGE", id: "1", day: a, amount: 7 },
      ],
    });
    // What waited is packed already, so that goes first, and two are new.
    expect(
      change({ later: 50 }, { later: 30, [a]: 22 }, [job("1", null, 20)]),
    ).toEqual({
      ok: true,
      changes: [
        {
          kind: "SPLIT",
          id: "1",
          day: a,
          amount: 22,
          gives: 20,
          moves: 20,
          needed: false,
        },
        { kind: "CHANGE", id: "1", day: null, amount: 30 },
      ],
    });
    // Boxes that left cannot go again.
    expect(
      change({ [a]: 10 }, { [a]: 7, [b]: 3 }, [job("1", a, 8, { here: 0 })]),
    ).toEqual({ ok: false, packed: 8 });
  });

  it("keeps the sent part of a removed day off the new days", () => {
    const old = "2027-01-01";
    const result = change({ [old]: 1000 }, { [a]: 400, [b]: 400, later: 200 }, [
      job("1", old, 1000, { here: 800 }),
    ]);
    expect(result).toMatchObject({
      ok: true,
      changes: [
        { kind: "SPLIT", day: a, gives: 400, needed: true },
        { kind: "SPLIT", day: b, gives: 400, needed: true },
        { kind: "CHANGE", id: "1", day: null, amount: 200 },
      ],
    });
  });

  it("leaves a day no more boxes than it has, and the rest waits", () => {
    expect(
      change({ [a]: 1000 }, { [a]: 500, later: 400 }, [job("1", a, 800)]),
    ).toMatchObject({
      ok: true,
      changes: [
        { kind: "SPLIT", day: null, gives: 400, moves: 300 },
        { kind: "CHANGE", id: "1", day: a, amount: 500 },
      ],
    });
  });

  it("leaves boxes where they are when they may not be shared", () => {
    const jobs = [job("1", null, 20)];
    const [before, after] = [days({ later: 50 }), days({ later: 30, [a]: 22 })];
    expect(changeJobs(before, after, jobs, true, false)).toEqual({
      ok: true,
      changes: [
        { kind: "CHANGE", id: "1", day: null, amount: 30 },
        { kind: "ADD", day: a, amount: 22 },
      ],
    });
  });

  it("gives a job its new day when nothing of it stays", () => {
    const jobs = [
      job("1", null, 100, { ordered: 3000 }),
      job("2", null, 0, { ordered: 1000 }),
    ];
    expect(change({ later: 4000 }, { [a]: 1000, later: 900 }, jobs)).toEqual({
      ok: true,
      changes: [
        { kind: "CHANGE", id: "1", day: a, amount: 1000 },
        { kind: "CHANGE", id: "2", day: null, amount: 900 },
      ],
    });
  });

  it("shares a day over several jobs", () => {
    const two = [
      job("1", null, 20, { ordered: 30 }),
      job("2", null, 5, { ordered: 20 }),
    ];
    expect(change({ later: 50 }, { later: 50 }, two)).toEqual({
      ok: true,
      changes: [],
    });
    expect(change({ later: 50 }, { later: 60 }, two)).toMatchObject({
      changes: [
        { id: "1", amount: 40 },
        { id: "2", amount: 20 },
      ],
    });
    expect(change({ later: 50 }, { later: 28 }, two)).toMatchObject({
      changes: [
        { id: "1", amount: 23 },
        { id: "2", amount: 5 },
      ],
    });
    // A whole job goes to the new day when its boxes do not fit any more.
    expect(change({ later: 50 }, { later: 22, [a]: 28 }, two)).toMatchObject({
      ok: true,
      changes: [
        { id: "1", day: null, amount: 22 },
        { id: "2", day: a, amount: 28 },
      ],
    });
  });

  it("puts packed boxes with a day that has room", () => {
    expect(
      change({ [a]: 30, later: 20 }, { [a]: 50 }, [
        job("1", a, 10),
        job("2", null, 20),
      ]),
    ).toEqual({
      ok: true,
      changes: [
        { kind: "CHANGE", id: "1", day: a, amount: 30 },
        { kind: "CHANGE", id: "2", day: a, amount: 20 },
      ],
    });
  });

  it("gives the days with most to the jobs with most packed", () => {
    expect(
      change({ [a]: 10, later: 10 }, { [b]: 4, "2027-02-01": 16 }, [
        job("1", a, 3),
        job("2", null, 9),
      ]),
    ).toEqual({
      ok: true,
      changes: [
        { kind: "CHANGE", id: "1", day: b, amount: 4 },
        { kind: "CHANGE", id: "2", day: "2027-02-01", amount: 16 },
      ],
    });
  });

  it("makes new jobs for another product", () => {
    expect(change({ [a]: 10 }, { [a]: 10 }, [job("1", a)], false)).toEqual({
      ok: true,
      changes: [
        { kind: "CLOSE", id: "1" },
        { kind: "ADD", day: a, amount: 10 },
      ],
    });
    expect(change({ [a]: 10 }, { [a]: 10 }, [job("1", a, 2)], false)).toEqual({
      ok: false,
      packed: 2,
    });
  });

  it("does not make a job again that somebody took away", () => {
    expect(change({ [a]: 10, [b]: 5 }, { [a]: 10, [b]: 6 }, [])).toEqual({
      ok: true,
      changes: [{ kind: "ADD", day: b, amount: 6 }],
    });
  });

  it("covers every day once, whatever the change", () => {
    // Many small cases: no job is lost, none is doubled, none goes too low.
    let seed = 7;
    const random = (most: number) =>
      (seed = (seed * 48_271) % 2_147_483_647) % most;
    const all = [a, b, "2027-02-01", "2027-03-01", "later"];
    for (let round = 0; round < 3_000; round += 1) {
      const pick = () =>
        Object.fromEntries(
          all.filter(() => random(2)).map((day) => [day, 1 + random(9)]),
        );
      const [before, after] = [pick(), pick()];
      const jobs = [...days(before)].map(([day, amount], index) =>
        job(String(index), day, random(3) ? 0 : random(amount + 1)),
      );
      const result = change(before, after, jobs);
      if (!result.ok) {
        expect(result.packed).toBeGreaterThan(0);
        continue;
      }
      type Now = { day: string | null; amount: number; packed: number };
      const now = new Map<string, Now>(
        jobs.map(({ id, day, packed }) => [
          id,
          { day, amount: days(before).get(day)!, packed },
        ]),
      );
      for (const [index, one] of result.changes.entries())
        if (one.kind === "CLOSE") {
          expect(now.get(one.id)!.packed).toBe(0);
          now.delete(one.id);
        } else if (one.kind === "ADD")
          now.set(`new ${index}`, { ...one, packed: 0 });
        else if (one.kind === "SPLIT") {
          const from = now.get(one.id)!;
          const goes = one.moves;
          expect(goes).toBeLessThanOrEqual(Math.min(from.packed, one.gives));
          expect(from.amount - one.gives).toBeGreaterThan(0);
          // What its job has after it is said too: it is shown with that.
          expect(result.changes.slice(index + 1)).toContainEqual(
            expect.objectContaining({ kind: "CHANGE", id: one.id }),
          );
          now.set(`new ${index}`, { ...one, packed: goes });
          now.set(one.id, {
            ...from,
            amount: from.amount - one.gives,
            packed: from.packed - goes,
          });
        } else now.set(one.id, { ...now.get(one.id)!, ...one });
      const all_ = [...now.values()];
      expect(all_.every(({ amount, packed }) => amount >= packed)).toBe(true);
      const sums = new Map<string | null, number>();
      for (const { day, amount } of all_)
        sums.set(day, (sums.get(day) ?? 0) + amount);
      expect(sums).toEqual(days(after));
      // No box is lost on the way.
      const packedIn = (rows: Iterable<{ packed: number }>) =>
        [...rows].reduce((sum, { packed }) => sum + packed, 0);
      expect(packedIn(all_)).toBe(packedIn(jobs));
    }
  });
});

describe("closing the rest", () => {
  it("keeps what was sent and what is kept for them", () => {
    const deliveries = [
      { no: 1, amount: 10, on: a },
      { no: 2, amount: 5, on: a },
      { no: 3, amount: 20, on: b },
    ];
    const none = new Map<number, number>();
    const rest = closeRest(60, deliveries, days({ [a]: 12, later: 9 }), none);
    expect(rest.amount).toBe(21);
    expect(rest.deliveries).toEqual([
      { of: deliveries[0], amount: 10, fromStock: 0 },
      { of: deliveries[1], amount: 2, fromStock: 0 },
    ]);
    expect(closeRest(60, deliveries, new Map(), none)).toEqual({
      amount: 0,
      deliveries: [],
    });
  });

  it("counts what comes from stock with its own delivery", () => {
    const deliveries = [
      { no: 1, amount: 10, fromStock: 6, on: a },
      { no: 2, amount: 5, on: a },
      { no: 3, amount: 8, fromStock: 8 },
    ];
    const rest = closeRest(
      60,
      deliveries,
      days({ [a]: 5, later: 7 }),
      new Map([[1, 6]]),
      4,
    );
    expect(rest.deliveries).toEqual([
      { of: deliveries[0], amount: 10, fromStock: 6 },
      { of: deliveries[1], amount: 1, fromStock: 0 },
      { of: deliveries[2], amount: 7, fromStock: 7 },
    ]);
    // With the 4 that were sent later of what waited.
    expect(rest.amount).toBe(22);
  });

  it("is never more than was ordered", () => {
    const none = new Map<number, number>();
    const one = [{ no: 1, amount: 10, on: a }];
    expect(closeRest(10, one, days({ [a]: 11 }), none).amount).toBe(10);
    expect(closeRest(10, [], days({ later: 11 }), none).amount).toBe(10);
    expect(closeRest(10, [], days({ later: 11 }), none, 4).amount).toBe(10);
  });
});
