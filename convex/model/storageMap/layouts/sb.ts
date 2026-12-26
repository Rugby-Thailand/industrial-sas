import type { LayoutApi } from "../language";

export function sb({ building, rack, aisle }: LayoutApi): void {
  // SB, the racks behind the main hall. Bay lengths come from the 2025 plan;
  // where the two rows stand and the shelf heights are estimates.
  building("SB", { width: 22.3, depth: 4.8, height: 2.5 });

  // Bay L1 and slot 1 are on the right. A shelf is as deep as its pallet, so
  // it says that one fits: with air on every side there would be no room.
  const row = {
    ...{ x: 1, depth: 0.8, levels: 2, slots: 2, step: -1 },
    fits: [1, 1] as const,
    high: 1,
  };
  rack("SB-RA", {
    ...row,
    code: "SB-RA-L%b-%l-%s",
    y: 1,
    bay: 2.48,
    bays: 6,
    from: 6,
    level: 1,
    pallet: { width: 1.2, depth: 0.8, height: 0.9 },
  });
  aisle({ x: 1, y: 1.8, width: 20.3, depth: 1.2 });
  rack("SB-RB", {
    ...row,
    code: "SB-RB-L%b-%l-%s",
    y: 3,
    bay: 2.9,
    bays: 7,
    from: 7,
    level: 1.25,
    pallet: { width: 1.2, depth: 0.8, height: 1.15 },
  });
}
