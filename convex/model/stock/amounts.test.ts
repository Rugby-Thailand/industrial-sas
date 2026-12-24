import { describe, expect, it } from "vitest";
import { amountOk, countsWhole } from "./amounts";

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
