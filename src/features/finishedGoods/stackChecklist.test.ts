import { describe, expect, it } from "vitest";
import { stackChecklist } from "./stackChecklist";

const states = (rows: ReturnType<typeof stackChecklist>) =>
  Object.fromEntries(rows.map((row) => [row.check, row.state]));

describe("stack eligibility checklist", () => {
  it("is pending until an upper pallet is chosen and passes every check without an error", () => {
    expect(
      Object.values(states(stackChecklist(false, null))).every(
        (state) => state === "pending",
      ),
    ).toBe(true);
    expect(
      Object.values(states(stackChecklist(true, null))).every(
        (state) => state === "pass",
      ),
    ).toBe(true);
  });

  it.each([
    ["STACK_LEVELS_EXCEEDED", "levels"],
    ["STACK_LIMITS_REQUIRED", "support-allows"],
    ["STACK_SUPPORT_MOVING", "support-ready"],
    ["STACK_SUPPORT_OCCUPIED", "support-free"],
    ["HEIGHT_EXCEEDED", "height"],
    ["OUTSIDE_LOCATION", "footprint"],
    ["SPACE_OCCUPIED", "collision"],
    ["MOVE_ALREADY_ACTIVE", "upper-free"],
    ["STORAGE_CONDITION_MISMATCH", "condition"],
  ])(
    "marks only the check that %s fails and claims no other result",
    (code, check) => {
      const result = states(stackChecklist(true, code));
      expect(result[check]).toBe("fail");
      expect(
        Object.entries(result)
          .filter(([key]) => key !== check)
          .every(([, state]) => state === "pending"),
      ).toBe(true);
    },
  );

  it("adds a failing other row for an unmapped code", () => {
    const rows = stackChecklist(true, "SOMETHING_NEW");
    expect(rows.at(-1)).toEqual({ check: "other", state: "fail" });
    expect(rows.filter((row) => row.state === "fail")).toHaveLength(1);
  });
});
