/**
 * How a pallet goes into its row. The server works out the way through the
 * aisles once (`waysToRow` in `walk.ts`), as only that needs the whole floor.
 * The phone goes on from there, because what stands in the row changes.
 */
import { spotsInFront } from "../stock/fetch";
import { turned, type Outlined } from "./shape";

/** In metres, from the corner of the floor. */
export type MapPoint = readonly [x: number, y: number];

export interface RowPlace extends Outlined {
  readonly code: string;
  readonly level: number;
  /** From the nearest door to the aisle beside it. Null: nothing leads there. */
  readonly beside: {
    readonly metres: number;
    readonly points: readonly MapPoint[];
  } | null;
}
export interface RowWays {
  /** The doors of its floor. */
  readonly doors: readonly Outlined[];
  /** In the order of the plan. */
  readonly places: readonly RowPlace[];
}

const middleOf = (of: Outlined): MapPoint => {
  const [x, y] = turned(of.turn, of.x + of.w / 2, of.y + of.d / 2);
  return [x / 1000, y / 1000];
};

/**
 * The way of a pallet to its spot: along the aisles, and then into the row past
 * the spots before it, as the rest of the app says that a row is filled. In
 * front of a spot in `taken` the way ends. Null when nothing leads there: a
 * wrong way is worse than none.
 */
export function wayInto(
  { places }: RowWays,
  code: string,
  taken: ReadonlySet<string> = new Set(),
): readonly MapPoint[] | null {
  const place = places.find((one) => one.code === code);
  if (!place) return null;
  type Way = {
    beside: NonNullable<RowPlace["beside"]>;
    metres: number;
    past: readonly RowPlace[];
  };
  /** The shortest one past these, the first at the aisle, and whether it is free. */
  const past = (row: readonly RowPlace[]) => {
    let free: Way | undefined;
    let barred: Way | undefined;
    for (let from = row.length; from >= 0; from--) {
      const past = row.slice(from);
      const { beside } = past[0] ?? place;
      if (!beside) continue;
      const metres =
        beside.metres +
        past.reduce((sum, spot, i) => {
          const [a, b] = [middleOf(spot), middleOf(past[i + 1] ?? place)];
          return sum + Math.hypot(a[0] - b[0], a[1] - b[1]);
        }, 0);
      const way = { beside, metres, past };
      if (past.some((spot) => taken.has(spot.code))) {
        if (metres < (barred?.metres ?? Infinity)) barred = way;
      } else if (metres < (free?.metres ?? Infinity)) free = way;
    }
    return { free, barred };
  };
  // A shelf is reached from its aisle, never through the one beside it.
  const row = place.level
    ? []
    : places.map((one, planOrder) => ({
        ...{ id: one.code, planOrder, place: one },
        ...{ xMm: one.x, yMm: one.y, widthMm: one.w, depthMm: one.d },
      }));
  const inFront = (of: string) =>
    spotsInFront(row, of).map((spot) => spot.place);
  const front = past(inFront(code));
  // Its own aisle first. Else the other end of the row, if nothing is there.
  const behind = () =>
    past(
      row
        .map((spot) => spot.place)
        .filter((one) => inFront(one.code).includes(place))
        .reverse(),
    ).free;
  const way = front.free ?? behind() ?? front.barred;
  if (!way) return null;
  const inside: MapPoint[] = [];
  for (const spot of [...way.past, place]) {
    if (taken.has(spot.code) && spot !== place) break;
    inside.push(middleOf(spot));
  }
  return [...way.beside.points, ...inside];
}
