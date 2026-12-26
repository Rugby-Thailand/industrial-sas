import { describe, expect, it, vi } from "vitest";
import { finishedGoodsList } from "@tests/fixtures/finished-goods-ui";
import { unitNextAction } from "./unitNextAction";

vi.mock("@/i18n/navigation", () => ({ Link: () => null }));

const unit = finishedGoodsList.pallets[0]!;
const href = "/storage-map?at=pallet&id=pallet-a";
const details = {
  href,
  label: ["View details", "ดูรายละเอียด"],
  work: false,
};

describe("unit next action", () => {
  it("asks for the size of a unit without one, also after simple packing", () => {
    for (const status of [
      "AWAITING_MEASUREMENT",
      "AWAITING_PLACEMENT",
    ] as const)
      expect(unitNextAction({ ...unit, status }, true)).toEqual({
        href,
        label: ["Add size", "ใส่ขนาด"],
        work: true,
      });
  });

  it("offers a spot to a measured unit, and the way on to a reserved one", () => {
    expect(
      unitNextAction(
        { ...unit, status: "AWAITING_PLACEMENT", heightMm: 1400 },
        true,
      ),
    ).toEqual({
      href,
      label: ["Choose storage", "เลือกจุดจัดเก็บ"],
      work: true,
    });
    expect(unitNextAction({ ...unit, status: "RESERVED" }, true)).toEqual({
      href,
      label: ["Continue placement", "ดำเนินการจัดเก็บต่อ"],
      work: true,
    });
  });

  it.each(["RESERVED", "IN_TRANSIT"] as const)(
    "resumes an active %s move instead of treating the unit as stored",
    (moveStatus) => {
      expect(
        unitNextAction(
          { ...unit, status: "STORED", moveStatus, activeMoveId: "move-a" },
          true,
        ),
      ).toEqual({
        href,
        label: ["Continue move", "ดำเนินการย้ายต่อ"],
        work: true,
      });
    },
  );

  it("does not offer a new move before the stored unit's support locks are known", () => {
    expect(unitNextAction({ ...unit, status: "STORED" }, true)).toEqual(
      details,
    );
  });

  it("keeps read-only and retired records on detail without offering changes", () => {
    for (const status of [
      "AWAITING_MEASUREMENT",
      "AWAITING_PLACEMENT",
      "RESERVED",
      "STORED",
    ] as const) {
      expect(
        unitNextAction(
          { ...unit, status, moveStatus: "IN_TRANSIT", activeMoveId: "move-a" },
          false,
        ),
      ).toEqual(details);
      expect(
        unitNextAction({ ...unit, status, retiredAt: 1000 }, true),
      ).toEqual(details);
    }
  });
});
