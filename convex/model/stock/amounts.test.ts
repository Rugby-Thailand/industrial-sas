import { describe, expect, it } from "vitest";
import { amountOk, countsWhole, readNumber } from "./amounts";

describe("an amount of a product", () => {
  it.each([
    [1, "PCS", true],
    [0.5, "PCS", false],
    [2.5, "ชิ้น", false],
    [0.5, "KG", true],
    [0.125, "KG", true],
    [0.1234, "KG", false],
    [0, "KG", false],
    [-1, "PCS", false],
    [101, "PCS", false],
    [Number.NaN, "KG", false],
  ])("%d %s: %s", (value, unit, fine) =>
    expect(amountOk(value, unit, 100)).toBe(fine),
  );
  it("knows which units are counted one by one", () => {
    expect(countsWhole("pcs")).toBe(true);
    expect(countsWhole("Roll")).toBe(false);
  });
});

describe("reading a typed number", () => {
  it.each([
    ["1,200", 1200],
    ["๑๒", 12],
    [" 7 ", 7],
    ["1 200 000", 1_200_000],
    ["12.0", 12],
    // Half a pallet is a slip of the finger, not three pallets.
    ["2.6", null],
    ["1,2000", null],
    ["1,2", null],
    ["", null],
    ["-4", null],
    ["12a", null],
  ])("%s as a whole number", (text, value) =>
    expect(readNumber(text, true)).toBe(value),
  );
  it.each([
    ["1,2", 1.2],
    ["0,125", 0.125],
    ["1,250.5", 1250.5],
    [".5", 0.5],
    ["1.", 1],
    ["1,2000", null],
    ["1.2.3", null],
  ])("%s as a size", (text, value) =>
    expect(readNumber(text, false)).toBe(value),
  );
});
