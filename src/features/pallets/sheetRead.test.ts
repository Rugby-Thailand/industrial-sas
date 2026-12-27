import { describe, expect, it } from "vitest";
import type { BoardProduct } from "../../../convex/model/stock/board";
import { productOf, sheetRead } from "./sheetRead";

const product = (id: string, sku: string, name: string, more: object = {}) =>
  [id, { id, sku, name, unit: "pcs", ...more } as BoardProduct] as const;
const PRODUCTS = new Map([
  product("BOX", "DIV-6X4", "Divider"),
  product("TRAY", "TRY-1", "Tray"),
  product("OLD", "OLD-1", "Old tray", { inactive: true }),
]);
const meant = (
  productBarcodeText: string,
  partName: string,
  byPartNumber: readonly string[] = [],
) => {
  const { product, offer } = productOf(
    { productBarcodeText, partName },
    byPartNumber,
    PRODUCTS,
  );
  return [product?.id, offer?.id];
};

describe("the product a sheet means", () => {
  it("is never chosen by its name when the sheet has another code", () => {
    expect(meant("HAN-999", "Divider")).toEqual([undefined, "BOX"]);
    expect(meant("HAN-999", "Nothing")).toEqual([undefined, undefined]);
  });
  it("is chosen by the code, also written with spaces", () => {
    expect(meant(" div - 6x4 ", "Tray")).toEqual(["BOX", undefined]);
    expect(meant("HAN-1", "Divider", ["TRAY"])).toEqual(["TRAY", undefined]);
  });
  it("is chosen by the name where the sheet has no code", () => {
    expect(meant("", "divider")).toEqual(["BOX", undefined]);
    expect(meant("", "Old tray")).toEqual([undefined, undefined]);
  });
});

it("keeps a production day of this year, and no other", () => {
  const madeOn = (manufacturingDate: string) =>
    sheetRead(
      { manufacturingDate },
      { customer: null, productIds: [] },
      PRODUCTS,
      Date.parse("2026-12-27"),
    ).madeOn;
  expect(madeOn("26/12/2569")).toBe("2026-12-26");
  expect(madeOn("28/12/2569")).toBe("");
  expect(madeOn("26/12/2567")).toBe("");
});
