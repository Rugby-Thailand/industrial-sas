"use client";

import { useMemo } from "react";
import { useQueries } from "@/lib/convex/react";
import {
  boardQueries,
  waitingQueries,
  type InBuilding,
} from "./waitingQueries";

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
}: InBuilding & { readonly today: string }) {
  useQueries(
    useMemo(() => {
      const at = { warehouseId, buildingId };
      return { ...boardQueries(at), ...waitingQueries(at, today) };
    }, [warehouseId, buildingId, today]),
  );
  return null;
}
