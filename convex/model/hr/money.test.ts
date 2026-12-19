import { expect, it } from "vitest";
import { bahtText, mulDiv, percentOf, sumSatang } from "./money";

it("rounds half up once and keeps the sign", () => {
  expect(mulDiv(1, 1, 2)).toBe(1);
  expect(mulDiv(-1, 1, 2)).toBe(-1);
  expect(mulDiv(1_800_000, 1, 240)).toBe(7_500);
  expect(percentOf(1_750_000, 500)).toBe(87_500);
});
it("refuses fractions and overflow", () => {
  expect(() => mulDiv(1.5, 1, 2)).toThrow(RangeError);
  expect(() => mulDiv(Number.MAX_SAFE_INTEGER, 3, 1)).toThrow(RangeError);
  expect(() => sumSatang([Number.MAX_SAFE_INTEGER, 1])).toThrow(RangeError);
});
it("prints two decimals", () => {
  expect([bahtText(5), bahtText(-123456), bahtText(0)]).toEqual([
    "0.05",
    "-1234.56",
    "0.00",
  ]);
});
