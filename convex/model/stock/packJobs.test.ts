import { describe, expect, it } from "vitest";

import {
  finished,
  isLate,
  numberKey,
  numberSpellings,
  packedOf,
  palletsToMake,
  stateOf,
  toMakeOf,
} from "./packJobs";

const job = { ordered: 2310, here: 0, left: 0, perPallet: 1000 };

describe("the number of a job", () => {
  it("is the same in small letters and with spaces", () => {
    for (const typed of ["FO69120145", " fo69120145 ", "FO 6912 0145"])
      expect(numberKey(typed)).toBe("FO69120145");
    expect(numberKey("  ")).toBe("");
  });

  it("is looked for on paper as typed, and as it is usually written", () => {
    expect(numberSpellings(" Fo 6912 ")).toEqual([
      "Fo 6912",
      "FO6912",
      "fo6912",
    ]);
    expect(numberSpellings("6912")).toEqual(["6912"]);
    expect(numberSpellings(" ")).toEqual([]);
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

describe("a late job", () => {
  const today = "2026-12-28";
  it("is open after its day", () => {
    const on = (deliveryOn: string, status: "OPEN" | "CLOSED" = "OPEN") =>
      isLate({ status, deliveryOn }, today);
    expect(on("2026-12-27")).toBe(true);
    expect(on("2026-12-28")).toBe(false);
    expect(on("2026-12-27", "CLOSED")).toBe(false);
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
