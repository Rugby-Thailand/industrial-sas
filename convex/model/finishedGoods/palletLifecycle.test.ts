import { describe, expect, it } from "vitest";
import {
  palletRetirementPatch,
  palletStatusPatch,
  unplacedStatus,
} from "./palletLifecycle";

const NOW = 1_765_000_000_000;
const EARLIER = NOW - 86_400_000;

describe("palletStatusPatch", () => {
  it("stamps a new pallet's status", () => {
    expect(palletStatusPatch("AWAITING_MEASUREMENT", NOW)).toEqual({
      status: "AWAITING_MEASUREMENT",
      statusChangedAt: NOW,
    });
  });

  it("moves statusChangedAt only when the status changes", () => {
    expect(
      palletStatusPatch("RESERVED", NOW, { status: "AWAITING_PLACEMENT" }),
    ).toEqual({ status: "RESERVED", statusChangedAt: NOW });
    expect(
      palletStatusPatch("AWAITING_PLACEMENT", NOW, {
        status: "AWAITING_PLACEMENT",
      }),
    ).toEqual({ status: "AWAITING_PLACEMENT" });
  });

  it("sets storedAt the first time a pallet becomes STORED", () => {
    expect(palletStatusPatch("STORED", NOW, { status: "RESERVED" })).toEqual({
      status: "STORED",
      statusChangedAt: NOW,
      storedAt: NOW,
    });
    expect(palletStatusPatch("STORED", NOW)).toEqual({
      status: "STORED",
      statusChangedAt: NOW,
      storedAt: NOW,
    });
  });

  it("keeps the first storedAt when a pallet is stored again", () => {
    expect(
      palletStatusPatch("STORED", NOW, {
        status: "AWAITING_PLACEMENT",
        storedAt: EARLIER,
      }),
    ).toEqual({ status: "STORED", statusChangedAt: NOW });
  });

  it("leaves an unknown storedAt unknown when the status stays STORED", () => {
    expect(palletStatusPatch("STORED", NOW, { status: "STORED" })).toEqual({
      status: "STORED",
    });
  });
});

describe("unplacedStatus", () => {
  const size = { lengthMm: 1200, widthMm: 1000, heightMm: 900 };

  it("waits for placement once measured", () => {
    expect(unplacedStatus(size)).toBe("AWAITING_PLACEMENT");
    expect(unplacedStatus({ lengthMm: 1200, widthMm: 1000 })).toBe(
      "AWAITING_MEASUREMENT",
    );
    expect(unplacedStatus({ ...size, widthMm: 0 })).toBe(
      "AWAITING_MEASUREMENT",
    );
  });

  it("treats a batch package as placeable without dimensions", () => {
    expect(unplacedStatus({ preparationBatchId: "batch" })).toBe(
      "AWAITING_PLACEMENT",
    );
  });
});

describe("palletRetirementPatch", () => {
  it("writes the kind, the time and clears storedAt", () => {
    const patch = palletRetirementPatch("SHIPPED", NOW);
    expect(patch).toEqual({
      retiredAt: NOW,
      retirementKind: "SHIPPED",
      storedAt: undefined,
    });
    expect(Object.keys(patch)).toContain("storedAt");
    expect(patch).not.toHaveProperty("retirementReason");
  });

  it("keeps a free-text reason beside the kind", () => {
    expect(palletRetirementPatch("CANCELLED", NOW, "Damaged")).toMatchObject({
      retirementKind: "CANCELLED",
      retirementReason: "Damaged",
    });
  });
});
