import { describe, expect, it } from "vitest";

import { isArray, isRecord, isSafeInt, isString } from "./guards";

describe("guards", () => {
  it("narrows strings and safe integers only", () => {
    expect([isString("a"), isString(1), isString(null)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([
      isSafeInt(0),
      isSafeInt(-1),
      isSafeInt(1.5),
      isSafeInt(2 ** 53),
      isSafeInt(Number.NaN),
      isSafeInt(Number.POSITIVE_INFINITY),
      isSafeInt("1"),
      isSafeInt(null),
    ]).toEqual([true, true, false, false, false, false, false, false]);
  });

  it("treats null as not a record, so a field read cannot throw", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord("a")).toBe(false);
  });

  it("recognises an array without widening its element type", () => {
    expect(isArray([1, 2])).toBe(true);
    expect(isArray("12")).toBe(false);
    expect(isArray({ length: 2 })).toBe(false);
  });
});
