/**
 * The way of a pallet from the doors to the row it goes into. The server works
 * it out from the whole layout; `palletWay.ts` goes on from there on the phone.
 */
import type { LayoutFloor } from "./language";
import type { MapPoint, RowWays } from "./palletWay";
import { cornersOf, turned, unturned, type Outlined } from "./shape";
import {
  clamp,
  makeGrid,
  measureFrom,
  onTheFloor,
  pointOf,
  standingOn,
  straighten,
  type Field,
  type WalkLayout,
  type WalkMap,
} from "./walk";

/**
 * Half of what a pallet needs beside it: one metre wide, with some air. The
 * strips between two rows are for people, and no pallet goes through them.
 */
const PALLET = 0.6;

const PALLET_CELL = 0.3;
const PALLET_CELLS = 16_000;

interface PalletMap {
  readonly map: WalkMap;
  readonly field: Field;
  /** Where the way that begins in this cell comes through its door. */
  readonly doors: ReadonlyMap<number, MapPoint>;
}

const palletMaps = new WeakMap<WalkLayout, Map<number, PalletMap | null>>();

interface Beside {
  readonly at: number;
  /** In metres: to its side, and from there to its middle. */
  readonly gap: number;
  readonly aside: number;
  readonly facing: MapPoint;
  /** Its own nearest point. */
  readonly edge: MapPoint;
}

/** The free cells straight before something, no further than `reach`. */
function cellsBeside(map: WalkMap, of: Outlined, reach: number) {
  const corners = cornersOf(of);
  const { cell, across, down, shut } = map;
  const span = (values: readonly number[], most: number) =>
    [
      Math.max(0, Math.floor((Math.min(...values) / 1000 - reach) / cell)),
      Math.min(
        most - 1,
        Math.ceil((Math.max(...values) / 1000 + reach) / cell),
      ),
    ] as const;
  const [i0, i1] = span(
    corners.map(([x]) => x),
    across,
  );
  const [j0, j1] = span(
    corners.map(([, y]) => y),
    down,
  );
  const found: Beside[] = [];
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const at = j * across + i;
      if (shut[at]) continue;
      const point = pointOf(map, at);
      const [mx, my] = unturned(of.turn, point[0] * 1000, point[1] * 1000);
      const dx = Math.max(of.x - mx, 0, mx - of.x - of.w) / 1000;
      const dy = Math.max(of.y - my, 0, my - of.y - of.d) / 1000;
      // Past a corner it is beside something else.
      if (dx > 0 && dy > 0) continue;
      const gap = Math.max(dx, dy);
      if (gap > reach) continue;
      const [x, y] = [of.x + of.w / 2, of.y + of.d / 2];
      const aside = Math.abs(dx > 0 ? my - y : mx - x) / 1000;
      const [ax, ay] = dx > 0 ? turned(of.turn, mx, y) : turned(of.turn, x, my);
      // Straight before its middle, when that is no further than one cell.
      const facing: MapPoint = aside <= cell ? [ax / 1000, ay / 1000] : point;
      const [ex, ey] = turned(
        of.turn,
        clamp(mx, of.x, of.x + of.w),
        clamp(my, of.y, of.y + of.d),
      );
      found.push({ at, gap, aside, facing, edge: [ex / 1000, ey / 1000] });
    }
  return found;
}

/** Where a pallet can go on this floor from its doors. Null without a door. */
function palletMapOf(layout: WalkLayout, floor: LayoutFloor) {
  let maps = palletMaps.get(layout);
  if (!maps) palletMaps.set(layout, (maps = new Map()));
  const known = maps.get(floor.n);
  if (known !== undefined) return known;
  const cell = Math.max(
    PALLET_CELL,
    Math.sqrt((floor.w * floor.d) / 1e6 / PALLET_CELLS),
  );
  const map = makeGrid(layout, floor, cell, PALLET, [
    ...standingOn(layout, floor.n),
    // Nothing drives across these, also where people may cross them.
    ...layout.areas.filter(
      ({ floor: n, kind }) =>
        n === floor.n &&
        ["lift", "platform", "stairs", "closed"].includes(kind),
    ),
  ]);
  const doors = new Map<number, MapPoint>();
  for (const door of layout.areas) {
    if (door.floor !== floor.n || door.kind !== "door") continue;
    // Only people fit through this one.
    if (Math.max(door.w, door.d) < 2 * PALLET * 1000) continue;
    // A row right behind the door leaves no room: nothing comes in there.
    const [first] = cellsBeside(map, door, PALLET + cell * 1.5).sort(
      (a, b) => a.aside + a.gap - b.aside - b.gap,
    );
    if (first) doors.set(first.at, first.edge);
  }
  const made = doors.size
    ? { map, field: measureFrom(map, [...doors.keys()]), doors }
    : null;
  maps.set(floor.n, made);
  return made;
}

/** A millimetre is enough to draw, and short to send. */
const toMm = (metres: number) => Math.round(metres * 1000) / 1000;

/**
 * The row of one spot, with the way of a pallet from the nearest door that it
 * fits through to the aisle beside each of its spots. `wayInto` goes on from
 * there with what stands in the row now. The ways are null when no door is
 * drawn on this floor or nothing leads there.
 */
export function waysToRow(layout: WalkLayout, code: string): RowWays | null {
  const place = layout.places.find((one) => one.code === code);
  const floor = layout.floors.find(({ n }) => n === place?.floor);
  if (!place || !floor) return null;
  const ways = palletMapOf(layout, floor);
  const besideOf = (of: Outlined) => {
    if (!ways) return null;
    const { map, field, doors } = ways;
    let best: Beside | undefined;
    let metres = Infinity;
    for (const beside of cellsBeside(map, of, PALLET + map.cell * 1.5)) {
      const far = field.metres[beside.at]! + beside.gap + beside.aside;
      if (far < metres) [best, metres] = [beside, far];
    }
    if (!best) return null;
    const cells: number[] = [];
    for (let at = best.at; at >= 0; at = field.before[at]!) cells.push(at);
    cells.reverse();
    const aisles = straighten(map, cells);
    aisles[aisles.length - 1] = best.facing;
    const points = [doors.get(cells[0]!)!, ...aisles];
    return {
      metres,
      points: points.map(([x, y]): MapPoint => [toMm(x), toMm(y)]),
    };
  };
  const outline = ({ x, y, w, d, shape, turn }: Outlined): Outlined => ({
    ...{ x, y, w, d },
    ...(shape ? { shape } : {}),
    ...(turn ? { turn } : {}),
  });
  return {
    doors: layout.areas
      .filter((area) => area.floor === floor.n && area.kind === "door")
      .map(outline),
    places: layout.places
      .filter(
        (one) =>
          one.floor === floor.n &&
          one.group === place.group &&
          // Of a rack only what stands on the floor is drawn.
          (onTheFloor(one) || one === place),
      )
      .map((one) => ({
        ...outline(one),
        code: one.code,
        level: one.level,
        beside: besideOf(one),
      })),
  };
}
