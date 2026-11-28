import { describe, expect, it } from "vitest";
import {
  MALFORMED_WAREHOUSE_SCOPE,
  warehouseScopeParam,
  warehouseScopeProps,
} from "./warehouseScopeParam";

describe("warehouseScopeParam", () => {
  it("reads an absent parameter as no scope", () => {
    expect(warehouseScopeParam(undefined)).toBeUndefined();
    expect(warehouseScopeProps(undefined)).toEqual({});
  });

  it("keeps a well-formed ID exactly", () => {
    expect(warehouseScopeParam("k57abc_DEF-9")).toBe("k57abc_DEF-9");
  });

  it.each([
    ["blank", ""],
    ["whitespace", "  "],
    ["padded", " k57abc "],
    ["too long", "x".repeat(65)],
    ["punctuated", "wh/../a"],
    ["repeated", ["wh-a", "wh-a"]],
    ["repeated and different", ["wh-a", "wh-b"]],
  ])("treats a %s value as an explicit malformed scope", (_label, raw) => {
    expect(warehouseScopeParam(raw)).toBe(MALFORMED_WAREHOUSE_SCOPE);
    expect(warehouseScopeProps(raw)).toEqual({
      requestedWarehouseId: MALFORMED_WAREHOUSE_SCOPE,
    });
  });
});
