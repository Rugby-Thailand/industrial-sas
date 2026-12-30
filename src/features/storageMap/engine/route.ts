/**
 * The way to walk past a number of places. Pure: the map only draws the result.
 */
import type { LayoutFloor } from "../../../../convex/model/storageMap/language";
import {
  cornersOf,
  inRing,
  onFloorAt,
  turned,
  unturned,
  type Outlined,
} from "../../../../convex/model/storageMap/shape";
import {
  makeGrid,
  measureFrom,
  pointOf,
  standingOn,
  straighten,
  type Field,
  type WalkLayout,
  type WalkMap,
} from "../../../../convex/model/storageMap/walk";
import type { MapPoint, WalkingRoute } from "./types";

/** With more stops the order is the one of the list, and no way is drawn. */
export const MOST_STOPS = 24;
/** Smallest cell of the grid, and about how many cells a floor gets. */
const SMALLEST_CELL = 0.4;
const CELLS = 12_000;
/** Room for a person beside a wall or a row. */
const BODY = 0.25;
/** Aisles this narrow, in millimetres, may fall between the cells. */
const NARROW = { from: 200, to: 1000 } as const;
/** Smaller parts of the floor are dead corners behind a row. */
const DEAD_CORNER = 0.08;
const MOST_FIELDS = 120;

/** Which parts of a floor can be walked, on a coarse grid. */
function makeWalkMap(layout: WalkLayout, floor: LayoutFloor): WalkMap {
  const width = floor.w / 1000;
  const depth = floor.d / 1000;
  const cell = Math.max(SMALLEST_CELL, Math.sqrt((width * depth) / CELLS));
  const map = makeGrid(layout, floor, cell, Math.min(BODY, cell * 0.6));
  openStrips(map, layout, floor, Math.min(BODY, cell * 0.6));
  closeDeadCorners(map.shut, map.across, map.down);
  return map;
}

/**
 * Narrow strips between two rows: a person walks along their middle, also
 * where the grid is too coarse to see them.
 */
function openStrips(
  { cell, across, down, shut, snapped }: WalkMap,
  layout: WalkLayout,
  floor: LayoutFloor,
  body: number,
) {
  const middle = (i: number) => (i + 0.5) * cell;
  const standing = standingOn(layout, floor.n);
  const taken = (x: number, y: number) =>
    !onFloorAt(floor, x * 1000, y * 1000) ||
    standing.some((o) => inRing(cornersOf(o), x * 1000, y * 1000));
  for (const area of layout.areas) {
    const narrow = Math.min(area.w, area.d);
    if (
      area.floor !== floor.n ||
      area.kind !== "aisle" ||
      area.shape ||
      narrow > NARROW.to ||
      narrow < NARROW.from
    )
      continue;
    const lengthwise = area.w > area.d;
    const length = Math.max(area.w, area.d) / 1000;
    const past = body + cell;
    for (let t = -past; t <= length + past; t += cell / 3) {
      const [mx, my] = turned(
        area.turn,
        area.x + (lengthwise ? t * 1000 : narrow / 2),
        area.y + (lengthwise ? narrow / 2 : t * 1000),
      );
      const px = mx / 1000;
      const py = my / 1000;
      const i = Math.floor(px / cell);
      const j = Math.floor(py / cell);
      if (i < 0 || j < 0 || i >= across || j >= down) continue;
      const at = j * across + i;
      const along = t >= 0 && t <= length;
      if (!shut[at] && (snapped.has(at) || along)) continue;
      const x = lengthwise && !area.turn ? middle(i) : px;
      const y = lengthwise || area.turn ? py : middle(j);
      if (!along && taken(x, y)) continue;
      shut[at] = 0;
      snapped.set(at, [x, y]);
    }
  }
}

/** Every real walkway stays, also when no way leads from one to the other. */
function closeDeadCorners(shut: Uint8Array, across: number, down: number) {
  const part = new Int32Array(shut.length).fill(-1);
  const sizes: number[] = [];
  for (let start = 0; start < shut.length; start++) {
    if (shut[start] || part[start]! >= 0) continue;
    const id = sizes.length;
    const queue = [start];
    part[start] = id;
    let size = 0;
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      size++;
      const i = at % across;
      const j = Math.floor(at / across);
      for (const [x, y] of [
        [i + 1, j],
        [i - 1, j],
        [i, j + 1],
        [i, j - 1],
      ] as const) {
        const to = y * across + x;
        if (x < 0 || y < 0 || x >= across || y >= down) continue;
        if (shut[to] || part[to]! >= 0) continue;
        part[to] = id;
        queue.push(to);
      }
    }
    sizes.push(size);
  }
  const least = Math.max(0, ...sizes) * DEAD_CORNER;
  part.forEach((id, at) => {
    if (id < 0 || sizes[id]! < least) shut[at] = 1;
  });
}

/** The walkable cell nearest to a place. */
function doorOf(map: WalkMap, place: Outlined) {
  const x0 = place.x / 1000;
  const y0 = place.y / 1000;
  const x1 = x0 + place.w / 1000;
  const y1 = y0 + place.d / 1000;
  let best = Infinity;
  let door = -1;
  map.shut.forEach((closed, at) => {
    if (closed) return;
    const point = pointOf(map, at);
    const [mx, my] = unturned(place.turn, point[0] * 1000, point[1] * 1000);
    const x = mx / 1000;
    const y = my / 1000;
    const outside = Math.hypot(
      Math.max(x0 - x, 0, x - x1),
      Math.max(y0 - y, 0, y - y1),
    );
    // In front of the middle of the place, when several are as near.
    const away =
      outside * 10 + Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2) * 0.1;
    if (away < best) {
      best = away;
      door = at;
    }
  });
  return door;
}

/** Walking distance from one cell to every other. */
function fieldFrom(map: WalkMap, from: number): Field {
  const known = map.fields.get(from);
  if (known) return known;
  const field = measureFrom(map, [from]);
  if (map.fields.size > MOST_FIELDS) map.fields.clear();
  map.fields.set(from, field);
  return field;
}

/** The shortest order: the nearest next from every start, then swaps. */
function shortestOrder(far: readonly (readonly number[])[]) {
  const lengthOf = (order: readonly number[]) =>
    order.reduce(
      (sum, stop, i) => (i ? sum + far[order[i - 1]!]![stop]! : 0),
      0,
    );
  let best: number[] = [];
  let shortest = Infinity;
  const keep = (order: number[], margin: number) => {
    const length = lengthOf(order);
    if (length >= shortest - margin) return false;
    best = order;
    shortest = length;
    return true;
  };
  for (let start = 0; start < far.length; start++) {
    const order = [start];
    const left = new Set(far.keys());
    left.delete(start);
    while (left.size) {
      const from = far[order.at(-1)!]!;
      let next = -1;
      for (const stop of left)
        if (next < 0 || from[stop]! < from[next]!) next = stop;
      order.push(next);
      left.delete(next);
    }
    keep(order, 0);
  }
  for (let round = 0, better = true; better && round < 20; round++) {
    better = false;
    for (let i = 0; i < best.length - 1; i++)
      for (let j = i + 1; j < best.length; j++) {
        const turnedPart = best.slice(i, j + 1).reverse();
        const order = [
          ...best.slice(0, i),
          ...turnedPart,
          ...best.slice(j + 1),
        ];
        if (keep(order, 0.01)) better = true;
      }
  }
  return { order: best, metres: shortest };
}

const walkMaps = new WeakMap<WalkLayout, Map<number, WalkMap>>();

function walkMapOf(layout: WalkLayout, floor: number) {
  let maps = walkMaps.get(layout);
  if (!maps) walkMaps.set(layout, (maps = new Map()));
  let map = maps.get(floor);
  if (!map)
    maps.set(
      floor,
      (map = makeWalkMap(
        layout,
        layout.floors.find(({ n }) => n === floor)!,
      )),
    );
  return map;
}

/** The shortest way past these places, floor by floor, without the stairs. */
export function planRoute(
  layout: WalkLayout,
  codes: Iterable<string>,
): WalkingRoute {
  const wanted = new Set(codes);
  const known = new Map(
    layout.places
      .filter(({ code }) => wanted.has(code))
      .map((place) => [place.code, place]),
  );
  const places = [...wanted].flatMap((code) => known.get(code) ?? []);
  if (places.length > MOST_STOPS || !places.length)
    return { stops: places.map(({ code }) => code), legs: [], metres: 0 };
  const stops: string[] = [];
  const legs: { floor: number; points: MapPoint[] }[] = [];
  let metres = 0;
  const floors = [...new Set(places.map(({ floor }) => floor))].sort(
    (a, b) => a - b,
  );
  for (const floor of floors) {
    const group = places.filter((place) => place.floor === floor);
    const map = walkMapOf(layout, floor);
    const doors = group.map((place) => doorOf(map, place));
    const far = group.map((a, i) =>
      group.map((b, j) => {
        const walked = fieldFrom(map, doors[i]!).metres[doors[j]!]!;
        return Number.isFinite(walked)
          ? walked
          : // No way in the plan: count it as a long way round.
            (3 * Math.hypot(a.x - b.x, a.y - b.y)) / 1000;
      }),
    );
    const { order, metres: length } = shortestOrder(far);
    metres += length;
    order.forEach((stop, i) => {
      stops.push(group[stop]!.code);
      if (!i) return;
      const from = doors[order[i - 1]!]!;
      const to = doors[stop]!;
      const { before } = fieldFrom(map, from);
      const cells: number[] = [];
      if (before[to]! < 0 && from !== to) cells.push(to, from);
      else
        for (let at = to; at >= 0; at = at === from ? -1 : before[at]!)
          cells.push(at);
      legs.push({ floor, points: straighten(map, cells.reverse()) });
    });
  }
  return { stops, legs, metres };
}
