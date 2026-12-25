"use client";

import { useMemo } from "react";
import { useQueries } from "@/lib/convex/react";
import { stockBoardRefs } from "@/lib/convex/stockApi";
import type { LastVisit } from "./lastVisit";
import {
  boardQueries,
  stockQueries,
  waitingQueries,
  type InBuilding,
} from "./waitingQueries";

const NO_PARTS: LastVisit["parts"] = [];

/**
 * Asks for a building while the list of buildings, its layout and the code of
 * the page are still on their way, so they come side by side. Whoever shows an
 * answer asks for it as well and says what is wrong with it: a building of an
 * old address is nobody's problem here.
 */
export function AskAhead({
  warehouseId,
  buildingId,
  today,
  parts = NO_PARTS,
}: InBuilding & {
  readonly today: string;
  /** The areas of its stock, when they are known before its layout is. */
  readonly parts?: LastVisit["parts"];
}) {
  useQueries(
    useMemo(() => {
      const at = { warehouseId, buildingId };
      const { layout, unplaced, products, ...small } = boardQueries(at);
      // The answers come in about this order: what the map cannot do without,
      // its stock, the first page, and the long lists last.
      return {
        layout,
        buildings: { query: stockBoardRefs.buildings, args: { warehouseId } },
        ...small,
        ...stockQueries(warehouseId, parts),
        ...waitingQueries(at, today),
        unplaced,
        products,
      };
    }, [warehouseId, buildingId, today, parts]),
  );
  return null;
}
