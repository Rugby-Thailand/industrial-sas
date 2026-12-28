"use client";

import { valueOf } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { driverCodeRefs, type DriverCodes } from "@/lib/convex/driverApi";

/**
 * The codes that are open in this building, and what their drivers said. `on`
 * is whether this truck can have one now, or the next one without a truck.
 */
export const useDriverCodes = (
  warehouseId: string,
  buildingId: string | undefined,
  /** A planned truck. */
  shipmentId?: string,
): DriverCodes | undefined =>
  valueOf(
    useQuery(
      driverCodeRefs.open,
      buildingId === undefined
        ? "skip"
        : {
            ...{ warehouseId, buildingId },
            ...(shipmentId === undefined ? {} : { shipmentId }),
          },
    ),
  );
