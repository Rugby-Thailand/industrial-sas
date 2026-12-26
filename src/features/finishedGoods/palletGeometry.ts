import { projectIsometricPoint } from "@/lib/storageLayouts/isometricGeometry";

export interface PalletDimensions {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
}

export interface PalletPlacement {
  readonly xMm: number;
  readonly yMm: number;
  readonly rotation: 0 | 90;
  readonly zMm?: number;
}

export interface OccupiedPallet extends PalletDimensions {
  readonly id: string;
  readonly label: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly status: "RESERVED" | "STORED";
  readonly zMm?: number;
}

export function validDimensions(dimensions: PalletDimensions): boolean {
  return [dimensions.widthMm, dimensions.depthMm, dimensions.heightMm].every(
    (value) => Number.isFinite(value) && value > 0 && value <= 100_000_000,
  );
}

export function palletFootprint(
  dimensions: PalletDimensions,
  rotation: 0 | 90,
): PalletDimensions {
  return rotation === 90
    ? {
        ...dimensions,
        widthMm: dimensions.depthMm,
        depthMm: dimensions.widthMm,
      }
    : dimensions;
}

export function palletPlacementIssue(
  dimensions: PalletDimensions,
  area: PalletDimensions,
  placement: PalletPlacement,
  occupied: readonly OccupiedPallet[],
): "dimensions" | "boundary" | "height" | "overlap" | undefined {
  if (!validDimensions(dimensions) || !validDimensions(area))
    return "dimensions";
  const footprint = palletFootprint(dimensions, placement.rotation);
  if (
    !Number.isFinite(placement.xMm) ||
    !Number.isFinite(placement.yMm) ||
    placement.xMm < 0 ||
    placement.yMm < 0 ||
    placement.xMm + footprint.widthMm > area.widthMm ||
    placement.yMm + footprint.depthMm > area.depthMm
  )
    return "boundary";
  const elevation = placement.zMm ?? 0;
  if (
    !Number.isFinite(elevation) ||
    elevation < 0 ||
    dimensions.heightMm + elevation > area.heightMm
  )
    return "height";
  if (
    occupied.some(
      (other) =>
        placement.xMm < other.xMm + other.widthMm &&
        placement.xMm + footprint.widthMm > other.xMm &&
        placement.yMm < other.yMm + other.depthMm &&
        placement.yMm + footprint.depthMm > other.yMm &&
        elevation < (other.zMm ?? 0) + other.heightMm &&
        elevation + dimensions.heightMm > (other.zMm ?? 0),
    )
  )
    return "overlap";
  return undefined;
}

export function rotatePalletPoint(x: number, y: number, quarterTurns: number) {
  switch (((quarterTurns % 4) + 4) % 4) {
    case 1:
      return { x: -y, y: x };
    case 2:
      return { x: -x, y: -y };
    case 3:
      return { x: y, y: -x };
    default:
      return { x, y };
  }
}

export function projectPalletPoint(
  x: number,
  y: number,
  z: number,
  quarterTurns: number,
  planView: boolean,
) {
  const rotated = rotatePalletPoint(x, y, quarterTurns);
  return planView ? rotated : projectIsometricPoint({ ...rotated, z });
}
