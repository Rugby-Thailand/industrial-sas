import { describe, expect, it } from "vitest";

import { MOST_ON_PALLET } from "./amounts";
import {
  codesText,
  inSpotOrder,
  orderedAtFirst,
  orderedChoices,
  piecesOnSheet,
} from "./oldSheets";

describe("the pieces on the pallet of a sheet", () => {
  it.each([
    [{ quantity: 3_000, factoryQuantity: 1_000 }, "pcs", 1_000],
    [{ quantity: 1_000, factoryQuantity: 1_000 }, "pcs", 1_000],
    // The total is not on every sheet.
    [{ factoryQuantity: 1_000 }, "pcs", 1_000],
    [{ quantity: 0, factoryQuantity: 1_000 }, "pcs", 1_000],
    [{ quantity: 30, factoryQuantity: 12.5 }, "kg", 12.5],
    // Nothing here is filled in from the total.
    [{ quantity: 3_000 }, "pcs", null],
    // More than the whole job is a misread box.
    [{ quantity: 300, factoryQuantity: 1_000 }, "pcs", null],
    [{ quantity: 30, factoryQuantity: 12.5 }, "pcs", null],
    [{ factoryQuantity: 0 }, "pcs", null],
    [{ factoryQuantity: -5 }, "pcs", null],
    // No pallet can have so many, so somebody types what is there.
    [{ factoryQuantity: MOST_ON_PALLET }, "pcs", MOST_ON_PALLET],
    [{ factoryQuantity: MOST_ON_PALLET + 1 }, "pcs", null],
  ])("of %o in %s are %s", (sheet, unit, pieces) => {
    expect(piecesOnSheet(sheet, unit)).toBe(pieces);
  });
});

describe("what the job ordered", () => {
  const choices = (
    totals: readonly (number | undefined)[],
    here: number,
    gone: number | null = 0,
  ) => orderedChoices({ totals, here, gone }, "pcs");

  it("is no question when the sheets here are all of it", () => {
    expect(choices([3_000, 3_000, 3_000], 3_000)).toEqual([3_000]);
    // What left on paper does not have to be made again.
    expect(choices([3_000, 3_000], 2_000, 1_000)).toEqual([2_000]);
    expect(choices([undefined], 1_000)).toEqual([1_000]);
  });

  it("asks when more may still come, or the sheets disagree", () => {
    expect(choices([3_000, 3_000], 2_000)).toEqual([2_000, 3_000]);
    expect(choices([3_000, 4_000], 2_000)).toEqual([2_000, 3_000, 4_000]);
    // Nobody knows how many left, so the total stays a choice.
    expect(choices([3_000], 1_000, null)).toEqual([1_000, 3_000]);
  });

  it("never offers what is no number of pieces", () => {
    expect(choices([1_000, 0, -4, 10.5, 1e9], 1_000)).toEqual([1_000]);
    expect(choices([1_000], 1_000, 1_000)).toEqual([1_000]);
  });

  it("remembers the total when the job is smaller now", () => {
    expect(orderedAtFirst([3_000, 3_000], 2_000)).toBe(3_000);
    expect(orderedAtFirst([3_000, undefined], 3_000)).toBeUndefined();
    expect(orderedAtFirst([], 5)).toBeUndefined();
  });
});

it("walks building by building and spot by spot, the unknown ones last", () => {
  const at = (building: string, spot: string, time = 0) => ({
    ...{ building, spot, at: time },
  });
  const way = [
    at("A", "A2"),
    at("A", "A10", 1),
    at("A", "A10", 2),
    at("A", ""),
    at("B", "A1"),
    at("", ""),
  ];
  expect([...way].reverse().sort(inSpotOrder)).toEqual(way);
});

it.each([
  [[], ""],
  [["P-000007"], "P-000007"],
  [["P-000008", "P-000007"], "P-000007, P-000008"],
  [["P-000009", "P-000007", "P-000008"], "P-000007–P-000009"],
  [["P-000007", "P-000008", "P-000011"], "P-000007, P-000008, P-000011"],
  [
    ["P-000007", "P-000008", "P-000011", "P-000012", "P-000019"],
    "P-000007, P-000008, P-000011 +2",
  ],
])("says %j in short", (codes, text) => {
  expect(codesText(codes)).toBe(text);
});
