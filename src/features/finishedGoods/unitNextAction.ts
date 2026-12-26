import type { CatalogueUnit } from "@/lib/convex/finishedGoodsApi";
import { mapPalletPath } from "@/lib/storageMapPaths";

type Action = {
  readonly href: string;
  readonly label: readonly [string, string];
  /** False: the link only opens the unit. */
  readonly work: boolean;
};

/** The unit on the storage map, named after what waits there for it. */
export function unitNextAction(
  unit: CatalogueUnit,
  canManage: boolean,
): Action {
  const label = canManage && !unit.retiredAt ? nextWork(unit) : null;
  return {
    href: mapPalletPath(unit._id),
    label: label ?? ["View details", "ดูรายละเอียด"],
    work: label !== null,
  };
}

function nextWork(unit: CatalogueUnit): Action["label"] | null {
  if (unit.moveStatus === "RESERVED" || unit.moveStatus === "IN_TRANSIT")
    return ["Continue move", "ดำเนินการย้ายต่อ"];
  switch (unit.status) {
    case "AWAITING_MEASUREMENT":
    case "AWAITING_PLACEMENT":
      return unit.heightMm
        ? ["Choose storage", "เลือกจุดจัดเก็บ"]
        : ["Add size", "ใส่ขนาด"];
    case "RESERVED":
      return ["Continue placement", "ดำเนินการจัดเก็บต่อ"];
    default:
      // List rows do not include support locks. The map decides whether moving is allowed.
      return null;
  }
}
