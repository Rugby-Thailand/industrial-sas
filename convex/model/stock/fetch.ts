/**
 * Fetching the goods of the next truck to the door: how many the waiting area
 * takes, and which pallets of a row stand in front of another one.
 */
export const DEFAULT_WAIT_PLACES = 9;
export const WAIT_PLACES = { min: 1, max: 60 } as const;

/** Wider than this between two spots of a row is an aisle. */
const AISLE_MM = 600;

export interface RowSpot {
  readonly id: string;
  readonly planOrder: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
}

const gapBetween = (a: RowSpot, b: RowSpot) =>
  Math.max(
    Math.abs(a.xMm + a.widthMm / 2 - b.xMm - b.widthMm / 2) -
      (a.widthMm + b.widthMm) / 2,
    Math.abs(a.yMm + a.depthMm / 2 - b.yMm - b.depthMm / 2) -
      (a.depthMm + b.depthMm) / 2,
  );

/**
 * The spots of the same row that a forklift passes to reach this one, the
 * nearest to the aisle first. A row is numbered from its aisle, and another
 * aisle across it starts a new stretch.
 */
export function spotsInFront<Spot extends RowSpot>(
  row: readonly Spot[],
  id: string,
): Spot[] {
  const sorted = [...row].sort((a, b) => a.planOrder - b.planOrder);
  let stretch: Spot[] = [];
  for (const spot of sorted) {
    const before = stretch.at(-1);
    if (before && gapBetween(before, spot) > AISLE_MM) stretch = [];
    if (spot.id === id) return stretch;
    stretch.push(spot);
  }
  return [];
}
