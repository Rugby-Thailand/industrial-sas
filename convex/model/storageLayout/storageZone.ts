import { fail, ok, type Result } from "../result";

export const STORAGE_ZONE_LIMITS = Object.freeze({
  maximumZonesPerFloor: 500,
  maximumPlacementsPerZone: 50,
  maximumDimensionMm: 1_000_000,
});

export interface StorageRectangle {
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
}

export interface StorageZoneCandidate extends StorageRectangle {
  readonly maxStackHeightMm: number;
  readonly mode?: "SIMPLE" | "FLOOR_POSITIONS" | "RACK" | "PLATFORM";
  readonly baseElevationMm?: number;
}

export type StorageZoneError =
  | { readonly code: "ZONE_DIMENSION_INVALID"; readonly field: string }
  | { readonly code: "ZONE_OUT_OF_BOUNDS" }
  | { readonly code: "ZONE_OVERLAPS_RESERVED_SPACE" }
  | { readonly code: "ZONE_OVERLAPS_STORAGE_ZONE" }
  | { readonly code: "HANDLING_UNIT_DOES_NOT_FIT" }
  | { readonly code: "STACK_SEQUENCE_INVALID" };

function positiveDimension(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= STORAGE_ZONE_LIMITS.maximumDimensionMm
  );
}

function nonNegativeCoordinate(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function storageRectanglesOverlap(
  left: StorageRectangle,
  right: StorageRectangle,
): boolean {
  return !(
    left.xMm + left.widthMm <= right.xMm ||
    right.xMm + right.widthMm <= left.xMm ||
    left.yMm + left.depthMm <= right.yMm ||
    right.yMm + right.depthMm <= left.yMm
  );
}

/** A floor reservation may carve a no-storage footprint out of one zone. */
export function storageRectangleContains(
  outer: StorageRectangle,
  inner: StorageRectangle,
): boolean {
  return (
    outer.xMm <= inner.xMm &&
    outer.yMm <= inner.yMm &&
    outer.xMm + outer.widthMm >= inner.xMm + inner.widthMm &&
    outer.yMm + outer.depthMm >= inner.yMm + inner.depthMm &&
    (outer.xMm !== inner.xMm ||
      outer.yMm !== inner.yMm ||
      outer.widthMm !== inner.widthMm ||
      outer.depthMm !== inner.depthMm)
  );
}

export function validateStorageZone(input: {
  readonly floorWidthMm: number;
  readonly floorDepthMm: number;
  readonly floorHeightMm: number;
  readonly candidate: StorageZoneCandidate;
  readonly reserved: readonly StorageRectangle[];
  readonly zones: readonly StorageRectangle[];
}): Result<StorageZoneCandidate, StorageZoneError> {
  const { candidate } = input;
  for (const [field, value, valid] of [
    ["xMm", candidate.xMm, nonNegativeCoordinate(candidate.xMm)],
    ["yMm", candidate.yMm, nonNegativeCoordinate(candidate.yMm)],
    ["widthMm", candidate.widthMm, positiveDimension(candidate.widthMm)],
    ["depthMm", candidate.depthMm, positiveDimension(candidate.depthMm)],
    [
      "maxStackHeightMm",
      candidate.maxStackHeightMm,
      positiveDimension(candidate.maxStackHeightMm),
    ],
  ] as const) {
    if (!valid || !Number.isSafeInteger(value)) {
      return fail({ code: "ZONE_DIMENSION_INVALID", field });
    }
  }
  if (
    candidate.xMm + candidate.widthMm > input.floorWidthMm ||
    candidate.yMm + candidate.depthMm > input.floorDepthMm ||
    candidate.maxStackHeightMm +
      (candidate.mode === "PLATFORM" ? (candidate.baseElevationMm ?? 0) : 0) >
      input.floorHeightMm
  ) {
    return fail({ code: "ZONE_OUT_OF_BOUNDS" });
  }
  if (
    input.reserved.some(
      (area) =>
        storageRectanglesOverlap(candidate, area) &&
        !storageRectangleContains(candidate, area),
    )
  ) {
    return fail({ code: "ZONE_OVERLAPS_RESERVED_SPACE" });
  }
  if (input.zones.some((zone) => storageRectanglesOverlap(candidate, zone))) {
    return fail({ code: "ZONE_OVERLAPS_STORAGE_ZONE" });
  }
  return ok(Object.freeze({ ...candidate }));
}

export function makeStorageZoneCode(
  buildingCode: string,
  floorNumber: number,
  ordinal: number,
): string {
  return `${buildingCode}-F${String(floorNumber).padStart(2, "0")}-Z${String(ordinal).padStart(2, "0")}`;
}

export function makeStorageZoneQrValue(locationId: string): string {
  return `ISAS:LOCATION:1:${locationId}`;
}

/**
 * Optimistic-concurrency token for a spot or exact position. Every write
 * bumps `version` and `updatedAt`; including both also detects a snapshot
 * restore that reset an unversioned legacy row.
 */
export function storageRecordRevision(row: {
  readonly version?: number | undefined;
  readonly updatedAt: number;
}): string {
  return `${row.version ?? 0}:${row.updatedAt}`;
}

/** Every semantic change advances both tokens even when the clock is frozen. */
export function nextStorageRecordRevision(row: {
  readonly version?: number | undefined;
  readonly updatedAt: number;
}) {
  return {
    version: (row.version ?? 0) + 1,
    updatedAt: Math.max(Date.now(), row.updatedAt + 1),
  };
}
