import { describe, expect, it } from "vitest";
import {
  mergePacking,
  newPackingRow,
  packingSnapshot,
  provenUnitIds,
  reapplyPlan,
  repackPayload,
  savedSnapshot,
  trustedBaseline,
  type PackingSnapshot,
} from "./packingRows";

const unit = (quantity: number, lengthMm = 1000) => ({
  quantity,
  lengthMm,
  dimensionsChecked: true,
});
const base: PackingSnapshot = {
  revision: 1,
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
const withIds = (s: PackingSnapshot, unitIds: string[]) => ({ ...s, unitIds });
const withoutIds = ({ unitIds: _ids, ...s }: PackingSnapshot) => s;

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
  it("never matches same-count units by position without proven identity", () => {
    // Each side changed a different position; with no unit IDs that does not
    // prove they are different physical units, so the sequence is one choice.
    expect(
      mergePacking(
        base,
        { ...base, packages: [unit(50, 900), unit(50)] },
        { ...base, packages: [unit(50), unit(50, 1200)] },
      ),
    ).toEqual({ kept: [], updated: [], conflicts: ["packages"] });
  });
  it("forces a whole-sequence choice when a same-count repack replaced or reordered units", () => {
    const b = withIds(base, ["A", "B"]);
    // Another operator replaced A; the partial repack lists retained B first.
    const replaced = withIds({ ...base, packages: [unit(50), unit(50)] }, [
      "B",
      "C",
    ]);
    const local = withIds({ ...base, packages: [unit(50, 900), unit(50)] }, [
      "A",
      "B",
    ]);
    expect(mergePacking(b, local, replaced)).toEqual({
      kept: [],
      updated: [],
      conflicts: ["packages"],
    });
    // Same values, but different physical units, is still a saved change.
    expect(mergePacking(b, b, replaced).updated).toEqual(["packages"]);
  });
  it("merges unit by unit only by proven ID, independent of order", () => {
    const b = withIds({ ...base, packages: [unit(50), unit(50)] }, ["A", "B"]);
    const local = withIds({ ...base, packages: [unit(50, 900), unit(50)] }, [
      "A",
      "B",
    ]);
    // Same physical units, listed in another order, with B changed.
    const remote = withIds({ ...base, packages: [unit(50, 1200), unit(50)] }, [
      "B",
      "A",
    ]);
    expect(mergePacking(b, local, remote)).toEqual({
      kept: ["unit:A"],
      updated: ["unit:B"],
      conflicts: [],
    });
  });
  it("reports a both-sides change as a conflict, including split values", () => {
    expect(
      mergePacking(
        base,
        { ...base, capacity: "25" },
        { ...base, capacity: "20" },
      ),
    ).toEqual({ kept: [], updated: [], conflicts: ["mode"] });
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
});

describe("baseline and identity evidence", () => {
  it("compares simple packing exactly as the save payload fills group fullness", () => {
    const saved = savedSnapshot(
      {
        totalQuantity: 100,
        storageFormat: "BOX",
        splitMode: "MANUAL",
        simplePacking: true,
        packages: [
          { quantity: 100, fillPercent: 75, dimensionsChecked: false },
        ],
      },
      3,
    );
    const local = packingSnapshot({
      total: "100",
      capacity: "",
      count: "2",
      storageFormat: "BOX",
      lot: "",
      mode: "MANUAL",
      simplePacking: true,
      sameSize: true,
      groupFill: "75",
      rows: [newPackingRow("100")],
    });
    expect(mergePacking(saved, local, saved)).toEqual({
      kept: [],
      updated: [],
      conflicts: [],
    });
  });
  it("proves unit identity only from matching count and stored values", () => {
    const packages = [unit(60), unit(40)];
    expect(
      provenUnitIds(packages, [
        { _id: "A", quantity: 60, lengthMm: 1000 },
        { _id: "B", quantity: 40, lengthMm: 1000 },
      ]),
    ).toEqual(["A", "B"]);
    expect(
      provenUnitIds(packages, [
        { _id: "B", quantity: 40, lengthMm: 1000 },
        { _id: "A", quantity: 60, lengthMm: 1000 },
      ]),
    ).toBeUndefined();
    expect(
      provenUnitIds(packages, [{ _id: "A", quantity: 100 }]),
    ).toBeUndefined();
    expect(provenUnitIds(packages, undefined)).toBeUndefined();
  });
  it("trusts a stored baseline only at the draft's own revision", () => {
    expect(trustedBaseline(base, 1)).toBe(true);
    // An older client kept `base` while its own edit advanced the revision.
    expect(trustedBaseline(base, 2)).toBe(false);
    expect(trustedBaseline({ ...base, revision: undefined }, 1)).toBe(false);
    expect(trustedBaseline({ ...base, mode: "OTHER" }, 1)).toBe(false);
    expect(trustedBaseline({ ...base, unitIds: ["A"] }, 1)).toBe(false);
    expect(trustedBaseline(undefined, 1)).toBe(false);
  });
});

describe("reapplyPlan", () => {
  const saved = withIds(
    // Simple packing: the subset is validated without dimensions.
    { ...base, mode: "MANUAL", capacity: "", simplePacking: true },
    ["A", "B"],
  );
  const open = (id: string) => id !== "A";
  const plan = (local: PackingSnapshot, remote = saved) =>
    reapplyPlan(saved, local, remote, open, "PCS");
  it("plans only eligible edits and lists locked ones", () => {
    expect(
      plan(
        withIds({ ...saved, packages: [unit(50, 900), unit(50, 1200)] }, [
          "A",
          "B",
        ]),
      ),
    ).toEqual({
      eligible: [{ unitId: "B", index: 1, next: unit(50, 1200) }],
      locked: [{ unitId: "A", index: 0 }],
      blocks: [],
      issue: null,
      ready: true,
    });
  });
  it("blocks unproven identity, added rows, batch-wide changes, server changes and moved quantity", () => {
    expect(
      reapplyPlan(base, withoutIds(saved), saved, open, "PCS").blocks,
    ).toEqual(["IDENTITY"]);
    expect(
      plan({
        ...saved,
        packages: [...saved.packages, unit(1)],
        unitIds: ["A", "B", "C"],
      }).blocks,
    ).toContain("ROWS");
    expect(plan({ ...saved, lot: "X" }).blocks).toEqual(["GLOBAL"]);
    expect(
      plan(
        withIds({ ...saved, packages: [unit(50), unit(50, 1300)] }, ["A", "B"]),
        withIds({ ...saved, packages: [unit(50), unit(50, 1200)] }, ["A", "B"]),
      ).blocks,
    ).toEqual(["CONFLICT"]);
    const moved = plan(
      withIds({ ...saved, packages: [unit(60), unit(40)] }, ["A", "B"]),
    );
    expect(moved.blocks).toEqual(["SUBTOTAL"]);
    expect(moved.ready).toBe(false);
  });
  it("ignores an unedited unit another session replaced, but not an edited one", () => {
    const b3 = withIds({ ...saved, packages: [unit(50), unit(50), unit(50)] }, [
      "A",
      "B",
      "C",
    ]);
    // Live: C was repacked into D by someone else; A is locked.
    const live = withIds(
      { ...saved, packages: [unit(50), unit(50), unit(50)] },
      ["A", "B", "D"],
    );
    const editB = withIds(
      { ...saved, packages: [unit(50), unit(50, 1200), unit(50)] },
      ["A", "B", "C"],
    );
    expect(reapplyPlan(b3, editB, live, open, "PCS")).toMatchObject({
      ready: true,
      eligible: [{ unitId: "B" }],
      blocks: [],
    });
    const editC = withIds(
      { ...saved, packages: [unit(50), unit(50, 1200), unit(50, 900)] },
      ["A", "B", "C"],
    );
    expect(reapplyPlan(b3, editC, live, open, "PCS").blocks).toEqual([
      "CONFLICT",
    ]);
  });
  it("produces exactly the eligible unit IDs and packages, never batch-wide values", () => {
    const ready = plan(
      withIds({ ...saved, packages: [unit(50), unit(50, 1200)] }, ["A", "B"]),
    );
    expect(repackPayload(ready, "batch-a", 3, "req")).toEqual({
      batchId: "batch-a",
      expectedRevision: 3,
      unitIds: ["B"],
      packages: [unit(50, 1200)],
      requestId: "req",
    });
    expect(() => repackPayload(plan(saved), "batch-a", 3, "req")).toThrow();
  });
});

it("lets an eligible B edit proceed when concurrent C-to-D repack normalizes untouched A", () => {
  const checked = {
    quantity: 50,
    lengthMm: 1000,
    widthMm: 1000,
    heightMm: 1000,
    dimensionsChecked: true,
  };
  const unchecked = { ...checked, dimensionsChecked: false };
  const batch = {
    totalQuantity: 150,
    storageFormat: "PALLET" as const,
    splitMode: "MANUAL" as const,
    simplePacking: true,
    packages: [unchecked, checked, checked],
  };
  const base = savedSnapshot(batch, 1, ["A", "B", "C"]);
  const local = {
    ...base,
    packages: [unchecked, { ...checked, lengthMm: 1200 }, checked],
  };
  const remote = savedSnapshot(
    { ...batch, packages: [checked, checked, checked] },
    2,
    ["A", "B", "D"],
  );
  expect(
    reapplyPlan(base, local, remote, (id) => id !== "A", "PCS"),
  ).toMatchObject({ ready: true, blocks: [], eligible: [{ unitId: "B" }] });
});
