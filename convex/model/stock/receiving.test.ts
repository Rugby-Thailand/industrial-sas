import { describe, expect, it } from "vitest";

import {
  dueOf,
  lotProblem,
  noteKey,
  palletCount,
  splitOver,
  takesIn,
  usualLot,
} from "./receiving";

describe("how much comes in", () => {
  it("is what is due, and a little more where that is allowed", () => {
    expect(dueOf({ quantity: 500, received: 260 })).toBe(240);
    expect(dueOf({ quantity: 500, received: 600 })).toBe(0);
    expect(takesIn(240, 0)).toBe(240);
    expect(takesIn(240, 10)).toBe(264);
    expect(takesIn(5, 10)).toBe(5);
  });

  it("goes on full pallets, and the rest on the last one", () => {
    expect(splitOver(250, 100)).toEqual([100, 100, 50]);
    expect(splitOver(200, 100)).toEqual([100, 100]);
    expect(splitOver(0, 100)).toEqual([]);
    expect(palletCount(6_001, 100)).toBe(61);
    expect(palletCount(10, 0)).toBe(0);
  });
});

describe("lots", () => {
  const today = "2026-12-25";
  const check = (over: Partial<Parameters<typeof lotProblem>[0]> = {}) =>
    lotProblem({
      productId: "film",
      code: "fr-2612b",
      dated: false,
      known: null,
      today,
      ...over,
    });
  const known = (expiresOn?: string, productId = "film") => ({
    productId,
    productName: "Film roll",
    expiresOn,
  });

  it("have to be typed, and belong to one product", () => {
    expect(check()).toBeNull();
    expect(check({ code: "  " })).toEqual({ code: "LOT_MISSING" });
    expect(check({ code: "X".repeat(25) })).toEqual({
      code: "LOT_TOO_LONG",
      values: { most: 24 },
    });
    expect(check({ known: known(undefined, "label") })).toEqual({
      code: "LOT_OTHER_PRODUCT",
      values: { lot: "FR-2612B", product: "Film roll" },
    });
  });

  it("have one date that has not passed", () => {
    const dated = { dated: true };
    expect(check(dated)).toEqual({ code: "DATE_MISSING" });
    expect(check({ ...dated, expiresOn: "31/12/26" })).toEqual({
      code: "DATE_INVALID",
    });
    expect(check({ ...dated, expiresOn: "2026-12-24" })).toEqual({
      code: "DATE_PASSED",
    });
    expect(check({ ...dated, expiresOn: today })).toBeNull();
    const late = { ...dated, expiresOn: "2027-02-01" };
    expect(check({ ...late, known: known("2027-02-01") })).toBeNull();
    expect(check({ ...late, known: known("2027-01-01") })).toEqual({
      code: "LOT_OTHER_DATE",
      values: { lot: "FR-2612B", date: "2027-01-01" },
    });
    expect(check({ ...late, known: known() })).toMatchObject({
      code: "LOT_WITHOUT_DATE",
    });
  });

  it("get a usual code from the product and the half of the month", () => {
    const film = { name: "Film roll 500 mm", sku: "FG-01" };
    expect(usualLot(film, "2026-12-15")).toBe("FR-2612A");
    expect(usualLot(film, "2026-12-16")).toBe("FR-2612B");
    expect(usualLot({ name: "ฟิล์มยืด", sku: "fg-0012x9" }, today)).toBe(
      "FG0012-2612B",
    );
  });
});

it("sees the same delivery note in any case", () => {
  expect(noteKey("Siam Film ", "inv-8841")).toBe(
    noteKey("siam film", " INV-8841"),
  );
  expect(noteKey("Siam Film", "1")).not.toBe(noteKey("Thai Film", "1"));
});
