import { describe, expect, it } from "vitest";
import {
  isPackingSnapshot,
  mergePacking,
  type PackingSnapshot,
} from "./packingRows";

const unit = (quantity: number, lengthMm = 1000) => ({
  quantity,
  lengthMm,
  dimensionsChecked: true,
});
const base: PackingSnapshot = {
  total: "100",
  capacity: "50",
  count: "",
  storageFormat: "PALLET",
  lot: "",
  mode: "CAPACITY",
  simplePacking: false,
  sameSize: true,
  packages: [unit(50), unit(50)],
};

describe("mergePacking", () => {
  it("keeps local-only edits and takes saved-only changes", () => {
    expect(
      mergePacking(
        base,
        { ...base, lot: "L" },
        { ...base, sameSize: false, packages: [unit(50), unit(50, 1200)] },
      ),
    ).toEqual({
      kept: ["lot"],
      updated: ["sameSize", "packages"],
      conflicts: [],
    });
  });
  it("merges same-count unit lists position by position", () => {
    expect(
      mergePacking(
        base,
        { ...base, packages: [unit(50, 900), unit(50)] },
        { ...base, packages: [unit(50), unit(50, 1200)] },
      ),
    ).toEqual({ kept: ["package:0"], updated: ["package:1"], conflicts: [] });
  });
  it("reports a both-sides change as a conflict, including split values", () => {
    expect(
      mergePacking(
        base,
        { ...base, capacity: "25", packages: [unit(60, 900), unit(40)] },
        { ...base, capacity: "20", packages: [unit(70), unit(30)] },
      ),
    ).toEqual({
      kept: [],
      updated: [],
      conflicts: ["mode", "package:0", "package:1"],
    });
  });
  it("treats a changed unit count on both sides as one list conflict", () => {
    expect(
      mergePacking(
        base,
        { ...base, packages: [unit(100)] },
        { ...base, packages: [unit(25), unit(25), unit(50)] },
      ).conflicts,
    ).toEqual(["packages"]);
  });
  it("asks for every difference when a legacy draft has no baseline", () => {
    expect(
      mergePacking(
        undefined,
        { ...base, lot: "L" },
        { ...base, sameSize: false },
      ),
    ).toEqual({ kept: [], updated: [], conflicts: ["lot", "sameSize"] });
  });
  it("accepts only a well-formed stored baseline", () => {
    expect(isPackingSnapshot(base)).toBe(true);
    expect(isPackingSnapshot(undefined)).toBe(false);
    expect(isPackingSnapshot({ ...base, mode: "OTHER" })).toBe(false);
    expect(isPackingSnapshot({ ...base, packages: [{ quantity: "50" }] })).toBe(
      false,
    );
  });
});
