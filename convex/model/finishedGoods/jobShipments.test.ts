import { describe, expect, it } from "vitest";
import {
  canReturnToStock,
  inJobScanListFilter,
  RETURN_TO_STOCK_WINDOW_MS,
} from "./jobShipments";

describe("records-list filters", () => {
  const inStock = { mapped: true };
  const unmapped = { mapped: false };
  const shipped = { mapped: true, shippedAt: 1 };

  it("hides shipped jobs from every in-stock filter", () => {
    expect(inJobScanListFilter(inStock, "ALL")).toBe(true);
    expect(inJobScanListFilter(inStock, "MAPPED")).toBe(true);
    expect(inJobScanListFilter(unmapped, "UNMAPPED")).toBe(true);
    expect(inJobScanListFilter(unmapped, "MAPPED")).toBe(false);
    for (const filter of ["ALL", "MAPPED", "UNMAPPED"] as const)
      expect(inJobScanListFilter(shipped, filter)).toBe(false);
  });

  it("shows only shipped jobs under Shipped", () => {
    expect(inJobScanListFilter(shipped, "SHIPPED")).toBe(true);
    expect(inJobScanListFilter(inStock, "SHIPPED")).toBe(false);
  });

  it("never lists a voided scan", () => {
    for (const filter of ["ALL", "MAPPED", "UNMAPPED", "SHIPPED"] as const) {
      expect(inJobScanListFilter({ ...inStock, voided: true }, filter)).toBe(
        false,
      );
      expect(inJobScanListFilter({ ...shipped, voided: true }, filter)).toBe(
        false,
      );
    }
  });
});

describe("return to stock window", () => {
  it("allows a return until 24 hours after the job left", () => {
    expect(canReturnToStock(0, RETURN_TO_STOCK_WINDOW_MS - 1)).toBe(true);
    expect(canReturnToStock(0, RETURN_TO_STOCK_WINDOW_MS)).toBe(false);
  });
});
