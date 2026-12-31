import { describe, expect, it } from "vitest";

import {
  byLeaving,
  dueBy,
  finished,
  isLate,
  numberKey,
  packedOf,
  palletsOf,
  palletsToMake,
  partAfter,
  stateOf,
  sumsAfter,
  toMakeOf,
} from "./packJobs";

const job = { ordered: 2310, here: 0, left: 0, perPallet: 1000 };

describe("the number of a job", () => {
  it("is the same in small letters and with spaces", () => {
    for (const typed of ["FO69120145", " fo69120145 ", "FO 6912 0145"])
      expect(numberKey(typed)).toBe("FO69120145");
    expect(numberKey("  ")).toBe("");
  });
});

describe("what is still to make", () => {
  it("counts what is here and what left", () => {
    expect(packedOf({ here: 1000, left: 310 })).toBe(1310);
    expect(toMakeOf({ ...job, here: 1000, left: 310 })).toBe(1000);
    expect(palletsToMake(job)).toBe(3);
    expect(palletsToMake({ ...job, here: 2000 })).toBe(1);
  });

  it("is never less than nothing, and adds up in decimals", () => {
    expect(toMakeOf({ ...job, here: 2400 })).toBe(0);
    expect(palletsToMake({ ...job, here: 2400 })).toBe(0);
    expect(toMakeOf({ ordered: 0.3, here: 0.1, left: 0.2 })).toBe(0);
  });
});

it("tells a job in pallets: what left, and what still has to", () => {
  const job = { ordered: 2310, perPallet: 1000, here: 0, left: 0 };
  // Nothing is packed yet, so all of it is due.
  expect(palletsOf({ ...job, palletsHere: 0, palletsLeft: 0 })).toEqual({
    left: 0,
    due: 3,
    all: 3,
  });
  expect(
    palletsOf({
      ...job,
      here: 1000,
      left: 1000,
      palletsHere: 1,
      palletsLeft: 1,
    }),
  ).toEqual({ left: 1, due: 2, all: 3 });
  // More pallets than planned: the job has as many as there are.
  expect(
    palletsOf({ ...job, here: 2310, palletsHere: 4, palletsLeft: 0 }),
  ).toEqual({ left: 0, due: 4, all: 4 });
});

describe("what a pallet holds of a job", () => {
  const full = { pieces: 400, left: 0, here: true };
  const after = (
    part: Parameters<typeof partAfter>[0],
    pieces: number,
    here: boolean,
    byTruck = false,
  ) => partAfter(part, { pieces, here, byTruck });

  it("counts as left only when a truck took it", () => {
    expect(after(full, 0, false, true)).toEqual({
      ...{ pieces: 0, left: 400, here: false },
    });
    expect(after(full, 0, false)).toEqual({ pieces: 0, left: 0, here: false });
    const part = after(full, 249.9, true, true);
    expect(part).toEqual({ pieces: 249.9, left: 150.1, here: true });
    // A loss from the rest of it, and then the truck comes back.
    const less = after(part, 200, true);
    expect(less).toEqual({ pieces: 200, left: 150.1, here: true });
    expect(after(less, 350.1, true, true)).toEqual({
      ...{ pieces: 350.1, left: 0, here: true },
    });
  });

  it("adds up to what the job says", () => {
    const none = { here: 0, left: 0, palletsHere: 0, palletsLeft: 0 };
    const empty = { pieces: 0, left: 0, here: false };
    const sent = { pieces: 0, left: 400, here: false };
    const packed = sumsAfter(none, [
      { before: empty, after: full },
      { before: empty, after: full },
    ]);
    expect(packed).toEqual({ ...none, here: 800, palletsHere: 2 });
    expect(sumsAfter(packed, [{ before: full, after: sent }])).toEqual({
      ...{ here: 400, left: 400, palletsHere: 1, palletsLeft: 1 },
    });
    // A pallet that left in part is here, so it is counted once.
    const part = { pieces: 100, left: 300, here: true };
    expect(sumsAfter(packed, [{ before: full, after: part }])).toEqual({
      ...{ here: 500, left: 300, palletsHere: 2, palletsLeft: 0 },
    });
  });
});

describe("a late job", () => {
  const today = "2026-12-28";
  it("is open after its day", () => {
    const on = (deliveryOn: string, status: "OPEN" | "CLOSED" = "OPEN") =>
      isLate({ status, deliveryOn }, today);
    expect(on("2026-12-27")).toBe(true);
    expect(on("2026-12-28")).toBe(false);
    expect(on("2026-12-27", "CLOSED")).toBe(false);
  });

  it("is never one without a day, which is due by no day either", () => {
    for (const deliveryOn of [undefined, null]) {
      expect(isLate({ status: "OPEN", deliveryOn }, today)).toBe(false);
      expect(dueBy(deliveryOn, "9999-12-31")).toBe(false);
    }
    expect(dueBy("2026-12-27", today)).toBe(true);
    expect(dueBy(today, today)).toBe(true);
    expect(dueBy("2026-12-29", today)).toBe(false);
  });

  it("comes before one of today, and one without a day after all", () => {
    expect(
      [undefined, today, null, "2026-12-27", "2027-01-01"].sort(byLeaving),
    ).toEqual(["2026-12-27", today, "2027-01-01", null, undefined]);
  });
});

describe("when a job closes", () => {
  it("closes when all is packed and all left", () => {
    expect(stateOf({ ...job, left: 2310 }, 5)).toEqual({
      status: "CLOSED",
      closedAt: 5,
      closedBecause: "ALL_LEFT",
    });
  });

  it.each([
    ["nothing is packed", job],
    ["some is still to make", { ...job, left: 2000 }],
    ["a pallet is still here", { ...job, left: 1310, here: 1000 }],
  ])("stays open while %s", (_, pieces) => {
    expect(stateOf(pieces, 5).status).toBe("OPEN");
  });
});

describe("done, no more to make", () => {
  it("cancels a job with nothing packed and keeps what was ordered", () => {
    expect(finished(job, 5)).toEqual({
      ordered: 2310,
      status: "CLOSED",
      closedAt: 5,
      closedBecause: "CANCELLED",
    });
  });

  it("makes what is packed the order, and remembers the first number", () => {
    expect(finished({ ...job, here: 1000, left: 1000 }, 5)).toMatchObject({
      ordered: 2000,
      orderedFirst: 2310,
      status: "OPEN",
    });
    expect(
      finished({ ...job, ordered: 2200, orderedFirst: 2310, here: 2000 }, 5),
    ).toMatchObject({ ordered: 2000, orderedFirst: 2310 });
  });

  it("closes at once when everything packed has left", () => {
    expect(finished({ ...job, left: 2000 }, 5)).toMatchObject({
      ordered: 2000,
      orderedFirst: 2310,
      closedBecause: "ALL_LEFT",
    });
  });

  it("keeps the order when more was packed", () => {
    const more = finished({ ...job, here: 2400 }, 5);
    expect(more).toMatchObject({ ordered: 2310, status: "OPEN" });
    expect(more).not.toHaveProperty("orderedFirst");
  });
});
