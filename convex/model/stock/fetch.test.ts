import { describe, expect, it } from "vitest";

import { spotsInFront, type RowSpot } from "./fetch";

/** Spots of 1.2 m side by side along x, with an aisle after the third. */
const row: RowSpot[] = [0, 1_200, 2_400, 5_000, 6_200].map((xMm, i) => ({
  id: `s${i + 1}`,
  planOrder: i,
  xMm,
  yMm: 0,
  widthMm: 1_200,
  depthMm: 1_200,
}));
const inFront = (id: string) => spotsInFront(row, id).map((spot) => spot.id);

describe("what stands in front of a spot", () => {
  it("is what comes before it in the row, up to the last aisle", () => {
    expect(inFront("s1")).toEqual([]);
    expect(inFront("s3")).toEqual(["s1", "s2"]);
    expect(inFront("s4")).toEqual([]);
    expect(inFront("s5")).toEqual(["s4"]);
  });

  it("is nothing for a spot that is not in the row", () => {
    expect(inFront("elsewhere")).toEqual([]);
  });
});
