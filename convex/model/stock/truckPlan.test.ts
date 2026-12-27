import { describe, expect, it } from "vitest";

import {
  biggerTruck,
  followed,
  goingStops,
  inTheWay,
  isTruck,
  loadingOrder,
  oneEarlier,
  overPlanned,
  palletsIn,
  tally,
  weightOf,
  whyOff,
  withoutSome,
  type JobFacts,
  type JobNow,
  type PalletNow,
  type PlannedStop,
} from "./truckPlan";
import { DEFAULT_TRUCK_SIZES, sizesProblem, truckRules } from "./trucks";

const DAY = "2026-12-28";
const stop = (customerId: string, ...jobs: (string | [string, number])[]) => ({
  customerId,
  jobs: jobs.map((job) =>
    typeof job === "string"
      ? { jobId: job, day: DAY }
      : { jobId: job[0], pallets: job[1], day: DAY },
  ),
});
const pallets = (state: PalletNow["state"], ...ids: string[]) =>
  ids.map((id) => ({ id, state }));
const now = (more: Partial<JobNow> = {}): JobNow => ({
  pallets: [],
  toMake: 0,
  others: 0,
  ...more,
});
const nowOf = (jobs: Record<string, JobNow>) => (jobId: string) => jobs[jobId]!;

describe("the order", () => {
  it("loads the first stop last", () => {
    expect(loadingOrder(["first", "second", "third"])).toEqual([
      "third",
      "second",
      "first",
    ]);
  });
  it("moves a stop one earlier, and the first one nowhere", () => {
    expect(oneEarlier(["a", "b", "c"], 2)).toEqual(["a", "c", "b"]);
    expect(oneEarlier(["a", "b", "c"], 0)).toEqual(["a", "b", "c"]);
  });
  it("counts what of later stops would stand in the way", () => {
    const stops = [{ waiting: 3 }, { waiting: 4 }, { waiting: 2 }];
    expect(inTheWay(stops, 0)).toBe(6);
    expect(inTheWay(stops, 1)).toBe(2);
    expect(inTheWay(stops, 2)).toBe(0);
  });
});

it("knows a truck of the loading page from a shipment of the storage map", () => {
  expect(isTruck({ unplanned: true })).toBe(true);
  expect(isTruck({ stops: [] })).toBe(true);
  expect(isTruck({})).toBe(false);
});

describe("how many pallets", () => {
  it("counts what is here and what is still to make", () => {
    const [siam] = tally(
      [stop("siam", "A")],
      nowOf({
        A: now({
          pallets: [...pallets("on", "p1"), ...pallets("free", "p2")],
          toMake: 3,
        }),
      }),
    );
    expect(siam).toMatchObject({ pallets: 5, on: 1, waiting: 4 });
    expect(siam!.jobs[0]).toMatchObject({ next: ["p2"], coming: 3, most: 5 });
  });
  it("does not count what is on another truck", () => {
    const [siam] = tally(
      [stop("siam", "A")],
      nowOf({
        A: now({
          pallets: [...pallets("away", "p1"), ...pallets("free", "p2")],
        }),
      }),
    );
    expect(siam).toMatchObject({ pallets: 1, waiting: 1 });
  });
  it("counts a pallet that jobs share once", () => {
    const shared = pallets("free", "both");
    const [siam] = tally(
      [stop("siam", "A", "B")],
      nowOf({
        A: now({ pallets: [...shared, ...pallets("free", "a")] }),
        B: now({ pallets: [...pallets("free", "b"), ...shared] }),
      }),
    );
    expect(siam).toMatchObject({ pallets: 3, waiting: 3 });
    // The shared one goes along, so it is the first that B sends.
    const [one] = tally(
      [stop("siam", "A", ["B", 1])],
      nowOf({
        A: now({ pallets: shared }),
        B: now({ pallets: [...pallets("free", "b"), ...shared] }),
      }),
    );
    expect(one).toMatchObject({ pallets: 1 });
  });
  it("takes only so many of a job, those that can go before those on hold", () => {
    const [siam] = tally(
      [stop("siam", ["A", 2])],
      nowOf({
        A: now({
          pallets: [...pallets("held", "h"), ...pallets("free", "p")],
          toMake: 5,
        }),
      }),
    );
    expect(siam).toMatchObject({ pallets: 2, waiting: 2 });
    expect(siam!.jobs[0]).toMatchObject({ held: [], coming: 1, most: 7 });
  });
  it("leaves the pallets that other trucks take", () => {
    const [siam] = tally(
      [stop("siam", "A")],
      nowOf({ A: now({ toMake: 14, others: 10 }) }),
    );
    expect(siam).toMatchObject({ pallets: 4 });
  });
  it("does not wait for what is on hold", () => {
    const [siam] = tally(
      [stop("siam", "A")],
      nowOf({ A: now({ pallets: pallets("held", "h") }) }),
    );
    expect(siam).toMatchObject({ pallets: 1, waiting: 0 });
  });
  it("keeps what is on the truck, though fewer are planned by now", () => {
    const [siam] = tally(
      [stop("siam", ["A", 1])],
      nowOf({ A: now({ pallets: pallets("on", "p1", "p2") }) }),
    );
    expect(siam).toMatchObject({ pallets: 2, on: 2, waiting: 0 });
  });
});

describe("it does not fit", () => {
  const jobs = {
    A: now({ toMake: 4 }),
    B: now({ toMake: 5 }),
    C: now({ pallets: pallets("on", "c1"), toMake: 1 }),
  };
  const count = (stops: readonly PlannedStop[]) => tally(stops, nowOf(jobs));
  const all = [stop("siam", "A"), stop("hana", "B"), stop("fab", "C")];
  it("leaves out from the last stop up, and never what is on the truck", () => {
    expect(palletsIn(count(all))).toBe(11);
    expect(withoutSome(all, 8, count)).toEqual([
      stop("siam", "A"),
      stop("hana", ["B", 3]),
      stop("fab", ["C", 1]),
    ]);
  });
  it("takes a stop off of which nothing goes", () => {
    expect(withoutSome(all.slice(0, 2), 4, count)).toEqual([stop("siam", "A")]);
  });
  it("offers the smallest truck that takes it", () => {
    const [four, six, ten] = DEFAULT_TRUCK_SIZES;
    expect(biggerTruck(DEFAULT_TRUCK_SIZES, four!, 5, null)).toBe(six);
    const heavy = { kg: 6_000, atLeast: true };
    expect(biggerTruck(DEFAULT_TRUCK_SIZES, six!, 10, heavy)).toBe(ten);
    expect(biggerTruck(DEFAULT_TRUCK_SIZES, six!, 11, null)).toBeNull();
  });
});

it("never invents a weight", () => {
  expect(weightOf([undefined, undefined])).toBeNull();
  expect(weightOf([])).toBeNull();
  expect(weightOf([400, undefined])).toEqual({ kg: 400, atLeast: true });
  expect(weightOf([400, 250.4])).toEqual({ kg: 650, atLeast: false });
});

describe("a job on two trucks", () => {
  it("is fine while there is enough for both", () => {
    expect(overPlanned([10, undefined], 14)).toBe(false);
    expect(overPlanned([10, 4], 14)).toBe(false);
  });
  it("is not when nothing is left for one of them", () => {
    expect(overPlanned([undefined, undefined], 14)).toBe(true);
    expect(overPlanned([14, undefined], 14)).toBe(true);
    expect(overPlanned([10, 5], 14)).toBe(true);
  });
});

describe("a job that changes", () => {
  const open = (more: Partial<JobFacts> = {}): JobFacts => ({
    status: "OPEN",
    customerId: "siam",
    deliveryOn: DAY,
    ...more,
  });
  const planned = { customerId: "siam", day: DAY, leavesOn: DAY };
  it.each([
    [open(), null],
    [open({ deliveryOn: "2026-12-30" }), "DAY"],
    [open({ customerId: "hana" }), "CUSTOMER"],
    [open({ status: "CLOSED", closedBecause: "ALL_LEFT" }), "DONE"],
    [open({ status: "CLOSED", closedBecause: "CANCELLED" }), "CANCELLED"],
  ])("%o", (job, why) => {
    expect(whyOff(job, planned)).toBe(why);
  });
  it("stays with a late job, and with one that moves to the truck's day", () => {
    const late = { ...planned, day: "2026-12-25" };
    expect(whyOff(open({ deliveryOn: "2026-12-25" }), late)).toBeNull();
    expect(whyOff(open(), late)).toBeNull();
  });

  const plan = {
    stops: [stop("siam", "A", "B"), stop("hana", "C")],
    leavesOn: DAY,
  };
  const moved = new Map([["A", open({ deliveryOn: "2026-12-30" })]]);
  const yes = () => true;
  it("leaves, and comes back where it stood", () => {
    const off = followed(plan, moved, yes, 7)!;
    expect(off.off).toEqual([{ jobId: "A", why: "DAY" }]);
    expect(goingStops(off.stops)).toEqual([
      stop("siam", "B"),
      stop("hana", "C"),
    ]);
    const back = followed(
      { ...plan, stops: off.stops },
      new Map([["A", open()]]),
      yes,
      8,
    )!;
    expect(back.back).toEqual(["A"]);
    expect(back.stops).toEqual(plan.stops);
  });
  it("does not come back when another truck has it", () => {
    const { stops } = followed(plan, moved, yes, 7)!;
    expect(
      followed({ ...plan, stops }, new Map([["A", open()]]), () => false, 8),
    ).toBeNull();
  });
  it("says nothing about jobs that did not change", () => {
    expect(followed(plan, new Map(), yes, 7)).toBeNull();
    expect(followed(plan, new Map([["A", open()]]), yes, 7)).toBeNull();
  });
});

describe("the sizes of the trucks", () => {
  it("has the usual ones until a business says others", () => {
    expect(truckRules(null).sizes).toBe(DEFAULT_TRUCK_SIZES);
    const own = [{ id: "a", name: "Pickup", pallets: 1 }];
    expect(truckRules({ trucks: { sizes: own } }).sizes).toBe(own);
  });
  it.each([
    [[], "TRUCK_SIZES_COUNT"],
    [[{ id: "a", pallets: 3 }], "TRUCK_SIZE_NAME"],
    [
      [
        { id: "a", name: "Van", pallets: 3 },
        { id: "b", name: " van ", pallets: 4 },
      ],
      "TRUCK_SIZE_NAME",
    ],
    [[{ id: "6", pallets: 0 }], "TRUCK_SIZE_PALLETS"],
    [[{ id: "6", pallets: 51 }], "TRUCK_SIZE_PALLETS"],
    [[{ id: "6", pallets: 9, kg: 0 }], "TRUCK_SIZE_WEIGHT"],
    [DEFAULT_TRUCK_SIZES, null],
  ])("%o", (sizes, problem) => {
    expect(sizesProblem(sizes)).toBe(problem);
  });
});
