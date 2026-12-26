import type { Doc, Id } from "../../_generated/dataModel";

export type ScanLocation = {
  zoneId: Id<"storageZones">;
  locationId: Id<"locations">;
  supportPositionId?: Id<"storagePositions">;
  buildingId: Id<"storageBuildings">;
  floorId: Id<"storageFloors">;
  code: string;
  name: string;
  version: string;
};

/** Also narrows projections of a placement (derived occupancy entries). */
export function isGeometricPlacement<
  Placement extends { mode?: "GEOMETRIC" | "LOCATION_ONLY" },
>(
  placement: Placement,
): placement is Extract<Placement, { mode?: "GEOMETRIC" }> {
  return placement.mode !== "LOCATION_ONLY";
}

/** Geometric rows can carry the zone ledger ID and the child's physical ID. */
export function placementMatchesPosition(
  placement: Pick<
    Doc<"finishedGoodsPlacements">,
    "locationId" | "supportPositionId"
  >,
  position: Pick<Doc<"storagePositions">, "_id" | "locationId">,
  zoneLocationId: Id<"locations">,
): boolean {
  return (
    placement.supportPositionId === position._id ||
    (placement.supportPositionId === undefined &&
      position.locationId !== zoneLocationId &&
      placement.locationId === position.locationId)
  );
}
