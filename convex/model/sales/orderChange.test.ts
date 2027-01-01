import { describe, expect, it } from "vitest";

import { changeJobs, closeRest, type ToldJob } from "./orderChange";

const days = (all: Record<string, number>) =>
  new Map(
    Object.entries(all).map(([day, amount]) => [
      day === "later" ? null : day,
      amount,
    ]),
  );
const job = (id: string, day: string | null, packed = 0): ToldJob => ({
  id,
  day,
  packed,
});
const [a, b] = ["2027-01-15", "2027-01-20"];
const change = (
  before: Record<string, number>,
  after: Record<string, number>,
  jobs: ToldJob[],
  sameProduct = true,
) => changeJobs(days(before), days(after), jobs, sameProduct);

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
      [{ [a]: 10 }, { [a]: 7, [b]: 3 }, [job("1", a, 8)], 8],
      [{ [a]: 10, [b]: 5 }, { [a]: 15 }, [job("1", a, 2), job("2", b, 3)], 3],
      [{ [a]: 10 }, {}, [job("1", a, 1)], 1],
    ] as const)
      expect(change(before, after, [...jobs])).toEqual({ ok: false, packed });
    expect(change({ [a]: 10 }, { [a]: 8 }, [job("1", a, 8)]).ok).toBe(true);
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
        { kind: "CHANGE", id: "2", day: "2027-02-01", amount: 16 },
        { kind: "CHANGE", id: "1", day: b, amount: 4 },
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
      const now = new Map(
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
        else now.set(one.id, { ...now.get(one.id)!, ...one });
      expect(
        [...now.values()].every(({ amount, packed }) => amount >= packed),
      ).toBe(true);
      expect(new Map([...now.values()].map((o) => [o.day, o.amount]))).toEqual(
        days(after),
      );
      expect(now.size).toBe(days(after).size);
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
    expect(closeRest(60, deliveries, days({ [a]: 12, later: 9 }))).toEqual({
      amount: 21,
      deliveries: [
        { no: 1, amount: 10, on: a },
        { no: 2, amount: 2, on: a },
      ],
    });
    expect(closeRest(60, deliveries, new Map())).toEqual({
      amount: 0,
      deliveries: [],
    });
  });

  it("is never more than was ordered", () => {
    expect(
      closeRest(10, [{ amount: 10, on: a }], days({ [a]: 11 })).amount,
    ).toBe(10);
    expect(closeRest(10, [], days({ later: 11 })).amount).toBe(10);
  });
});
