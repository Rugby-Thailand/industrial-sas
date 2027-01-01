import { describe, expect, it } from "vitest";

import {
  monthlyDays,
  NOTHING,
  partsOf,
  shareOut,
  stateOf,
  takeFrom,
} from "./deliveries";

describe("every month from a day", () => {
  it("keeps the day, over a year's end, weekends as they are", () => {
    expect(monthlyDays("2026-11-15", 4)).toEqual([
      "2026-11-15",
      "2026-12-15",
      "2027-01-15",
      "2027-02-15",
    ]);
  });
  it("takes the last day of a shorter month, and goes back to the day", () => {
    expect(monthlyDays("2027-01-31", 5)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    expect(monthlyDays("2028-01-30", 2)).toEqual(["2028-01-30", "2028-02-29"]);
  });
  it("gives no more days than an order has deliveries", () => {
    expect(monthlyDays("2027-01-01", 0)).toEqual([]);
    expect(monthlyDays("2027-01-01", -1)).toEqual([]);
    expect(monthlyDays("2027-01-01", 500)).toHaveLength(60);
  });
});

describe("the parts of an order", () => {
  const line = (
    amount: number,
    ...deliveries: { amount: number; on?: string }[]
  ) => ({ kind: "PRODUCT" as const, amount, deliveries });
  it("counts days, and what waits as one more", () => {
    expect(partsOf([line(10, { amount: 10, on: "2027-01-15" })])).toBe(1);
    expect(partsOf([line(10)])).toBe(1);
    // SO-0391: boxes on a day, trays when they need them.
    expect(partsOf([line(2, { amount: 2, on: "2027-01-15" }), line(8)])).toBe(
      2,
    );
    expect(
      partsOf([
        line(10, { amount: 4, on: "2027-01-15" }, { amount: 2 }),
        line(5, { amount: 5, on: "2027-02-15" }),
      ]),
    ).toBe(3);
  });
  it("does not count a text line", () => {
    expect(
      partsOf([
        line(10, { amount: 10, on: "2027-01-15" }),
        { kind: "TEXT", amount: 1, deliveries: [] },
      ]),
    ).toBe(1);
  });
});

describe("how far a delivery is", () => {
  it("goes from waiting to arrived", () => {
    expect(stateOf(10, NOTHING)).toBe("WAITING");
    expect(stateOf(10, { here: 4, left: 0, arrived: 0 })).toBe("PACKED");
    expect(stateOf(10, { here: 10, left: 0, arrived: 0 })).toBe("HERE");
    expect(stateOf(10, { here: 4, left: 6, arrived: 6 })).toBe("HERE");
    expect(stateOf(10, { here: 0, left: 10, arrived: 6 })).toBe("LEFT");
    expect(stateOf(10, { here: 0, left: 10, arrived: 10 })).toBe("ARRIVED");
  });
  it("gives each piece of a shared job to one delivery", () => {
    expect(
      shareOut({ here: 3, left: 7, arrived: 5, returned: 6 }, [5, 5]),
    ).toEqual([
      { here: 0, left: 5, arrived: 5, returned: 5 },
      { here: 3, left: 2, arrived: 0, returned: 1 },
    ]);
    // More was packed than ordered: nobody gets the extra pieces.
    expect(shareOut({ ...NOTHING, here: 12 }, [5, 5])).toEqual([
      { ...NOTHING, here: 5 },
      { ...NOTHING, here: 5 },
    ]);
  });
});

describe("taking some of what waits", () => {
  const job = (jobId: string, rest: number, ready = 0) => ({
    jobId,
    rest,
    ready,
  });
  it("splits a job of 8,000 into 3,000 and 5,000", () => {
    expect(takeFrom([job("a", 8_000, 8_000)], 3_000)).toEqual({
      whole: [],
      split: { jobId: "a", amount: 3_000 },
      make: 0,
    });
  });
  it("takes a job as it is when all of it goes", () => {
    expect(takeFrom([job("a", 8_000)], 8_000)).toEqual({
      whole: ["a"],
      make: 0,
    });
  });
  it("takes what is ready first, and only then what is not made", () => {
    const jobs = [job("late", 5_000), job("ready", 3_000, 3_000)];
    expect(takeFrom(jobs, 3_000)).toEqual({ whole: ["ready"], make: 0 });
    expect(takeFrom(jobs, 4_000)).toEqual({
      whole: ["ready"],
      split: { jobId: "late", amount: 1_000 },
      make: 0,
    });
  });
  it("says what no job has", () => {
    expect(takeFrom([], 8_000)).toEqual({ whole: [], make: 8_000 });
    expect(takeFrom([job("a", 3_000, 3_000)], 4_000)).toEqual({
      whole: ["a"],
      make: 1_000,
    });
  });
});
