/**
 * The way to walk past a number of places: round rows, walls and cut-outs,
 * never through them. Pure: the map only draws the result.
 */
import type {
  CompiledLayout,
  LayoutArea,
  LayoutFloor,
} from "../../../convex/model/storageMap/language";
import {
  cornersOf,
  inRing,
  onFloorAt,
  turned,
  unturned,
  type Outlined,
} from "../../../convex/model/storageMap/shape";
export type MapPoint = readonly [x: number, y: number];

export interface WalkingRoute {
  /** Place codes in walking order. */
  readonly stops: readonly string[];
  /** Points in metres from the corner of the floor. */
  readonly legs: readonly {
    readonly floor: number;
    readonly points: readonly MapPoint[];
  }[];
  readonly metres: number;
}

type WalkLayout = Pick<CompiledLayout, "floors" | "areas" | "places">;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const mix = (a: number, b: number, share: number) => a + (b - a) * share;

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

interface Field {
  /** Metres to walk from one cell to every other. */
  readonly metres: Float64Array;
  readonly before: Int32Array;
}

interface WalkMap {
  readonly cell: number;
  readonly across: number;
  readonly down: number;
  readonly shut: Uint8Array;
  /** Cells whose walking point is not their middle. */
  readonly snapped: Map<number, MapPoint>;
  readonly fields: Map<number, Field>;
}

/** Things nobody can walk through. */
const blocks = (area: LayoutArea) =>
  ["shelf", "desk", "water", "board", "post"].includes(area.kind) ||
  (area.kind === "closed" && area.h > 0) ||
  (area.kind === "stairs" && area.up !== undefined);
const onTheFloor = (place: WalkLayout["places"][number]) => place.level < 2;

/** Distance from a point to a shape, or 0 inside it. */
function distanceTo(ring: readonly MapPoint[], x: number, y: number) {
  if (inRing(ring, x, y)) return 0;
  let best = Infinity;
  ring.forEach(([a, b], i) => {
    const [u, v] = ring[(i + 1) % ring.length]!;
    const length = (u - a) ** 2 + (v - b) ** 2 || 1;
    const t = clamp(((x - a) * (u - a) + (y - b) * (v - b)) / length, 0, 1);
    best = Math.min(best, Math.hypot(x - a - t * (u - a), y - b - t * (v - b)));
  });
  return best;
}

/** Which parts of a floor can be walked, on a coarse grid. */
function makeWalkMap(layout: WalkLayout, floor: LayoutFloor): WalkMap {
  const width = floor.w / 1000;
  const depth = floor.d / 1000;
  const cell = Math.max(SMALLEST_CELL, Math.sqrt((width * depth) / CELLS));
  const across = Math.ceil(width / cell);
  const down = Math.ceil(depth / cell);
  const shut = new Uint8Array(across * down);
  const body = Math.min(BODY, cell * 0.6);
  const middle = (i: number) => (i + 0.5) * cell;
  const standing: Outlined[] = [
    ...layout.places.filter((p) => p.floor === floor.n && onTheFloor(p)),
    ...layout.areas.filter((a) => a.floor === floor.n && blocks(a)),
  ];

  const odd = floor.shape !== undefined || floor.holes !== undefined;
  const beside = [
    [0, 0],
    [body, 0],
    [-body, 0],
    [0, body],
    [0, -body],
  ] as const;
  for (let j = 0; j < down; j++)
    for (let i = 0; i < across; i++) {
      const x = middle(i);
      const y = middle(j);
      const inside =
        x >= body &&
        y >= body &&
        x <= width - body &&
        y <= depth - body &&
        (!odd ||
          beside.every(([dx, dy]) =>
            onFloorAt(floor, (x + dx) * 1000, (y + dy) * 1000),
          ));
      if (!inside) shut[j * across + i] = 1;
    }

  function shutUnder(o: Outlined) {
    if (!o.turn && !o.shape) {
      const x1 = (o.x + o.w) / 1000 + body;
      const y1 = (o.y + o.d) / 1000 + body;
      const first = (from: number) =>
        Math.max(0, Math.ceil((from / 1000 - body) / cell - 0.5));
      for (let j = first(o.y); j < down && middle(j) < y1; j++)
        for (let i = first(o.x); i < across && middle(i) < x1; i++)
          shut[j * across + i] = 1;
      return;
    }
    const ring = cornersOf(o).map(([x, y]): MapPoint => [x / 1000, y / 1000]);
    const xs = ring.map(([x]) => x);
    const ys = ring.map(([, y]) => y);
    const x1 = Math.max(...xs) + body;
    const y1 = Math.max(...ys) + body;
    const first = (from: number) =>
      Math.max(0, Math.floor((from - body) / cell));
    for (let j = first(Math.min(...ys)); j < down && j * cell < y1; j++)
      for (let i = first(Math.min(...xs)); i < across && i * cell < x1; i++)
        if (distanceTo(ring, middle(i), middle(j)) < body + 1e-9)
          shut[j * across + i] = 1;
  }
  standing.forEach(shutUnder);

  // Narrow strips between two rows: walk along their middle, also where the
  // grid is too coarse to see them.
  const snapped = new Map<number, MapPoint>();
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
  closeDeadCorners(shut, across, down);
  return { cell, across, down, shut, snapped, fields: new Map() };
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

const pointOf = (map: WalkMap, at: number): MapPoint =>
  map.snapped.get(at) ?? [
    ((at % map.across) + 0.5) * map.cell,
    (Math.floor(at / map.across) + 0.5) * map.cell,
  ];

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

/** Smallest first. */
class Heap {
  private readonly items: (readonly [metres: number, cell: number])[] = [];

  push(item: readonly [number, number]) {
    const { items } = this;
    let i = items.push(item) - 1;
    while (i) {
      const parent = (i - 1) >> 1;
      if (items[parent]![0] <= item[0]) break;
      items[i] = items[parent]!;
      i = parent;
    }
    items[i] = item;
  }
  pop() {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (!items.length || !last) return top;
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child >= items.length) break;
      if (child + 1 < items.length && items[child + 1]![0] < items[child]![0])
        child++;
      if (items[child]![0] >= last[0]) break;
      items[i] = items[child]!;
      i = child;
    }
    items[i] = last;
    return top;
  }
}

/** Walking distance from one cell to every other, in eight directions. */
function fieldFrom(map: WalkMap, from: number): Field {
  const known = map.fields.get(from);
  if (known) return known;
  const { across, down, shut, cell } = map;
  const metres = new Float64Array(shut.length).fill(Infinity);
  const before = new Int32Array(shut.length).fill(-1);
  const heap = new Heap();
  metres[from] = 0;
  heap.push([0, from]);
  for (let next = heap.pop(); next; next = heap.pop()) {
    const [walked, at] = next;
    if (walked > metres[at]!) continue;
    const i = at % across;
    const j = Math.floor(at / across);
    for (let dy = -1; dy < 2; dy++)
      for (let dx = -1; dx < 2; dx++) {
        const x = i + dx;
        const y = j + dy;
        if ((!dx && !dy) || x < 0 || y < 0 || x >= across || y >= down)
          continue;
        const to = y * across + x;
        const slanted = dx !== 0 && dy !== 0;
        // Never across the corner of a row.
        if (
          shut[to] ||
          (slanted && (shut[j * across + x] || shut[y * across + i]))
        )
          continue;
        const length = walked + (slanted ? 1.4142 : 1) * cell;
        if (length < metres[to]! - 1e-4) {
          metres[to] = length;
          before[to] = at;
          heap.push([length, to]);
        }
      }
  }
  const field = { metres, before };
  if (map.fields.size > MOST_FIELDS) map.fields.clear();
  map.fields.set(from, field);
  return field;
}

/** Drops the corners that are not needed. */
function straighten(map: WalkMap, cells: readonly number[]): MapPoint[] {
  const points = cells.map((at) => pointOf(map, at));
  const { cell, across, shut, snapped } = map;
  const clear = (a: MapPoint, b: MapPoint) => {
    const steps = Math.ceil(
      Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.25),
    );
    for (let i = 1; i < steps; i++) {
      const x = mix(a[0], b[0], i / steps);
      const y = mix(a[1], b[1], i / steps);
      const at = Math.floor(y / cell) * across + Math.floor(x / cell);
      const strip = snapped.get(at);
      // In a narrow strip only its middle is free.
      if (
        shut[at] ||
        (strip &&
          Math.min(Math.abs(x - strip[0]), Math.abs(y - strip[1])) > 0.1)
      )
        return false;
    }
    return true;
  };
  if (points.length < 3) return points;
  const out = [points[0]!];
  for (let i = 0; i < points.length - 1;) {
    let to = points.length - 1;
    while (to > i + 1 && !clear(points[i]!, points[to]!)) to--;
    out.push(points[to]!);
    i = to;
  }
  return out;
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

/** From the closest reachable mapped entrance to the aisle beside this spot.
 * Do not substitute a straight line when there is no connected path. */
export function fromEntrance(layout: WalkLayout, code: string) {
  const place = layout.places.find((p) => p.code === code);
  const floor = layout.floors.find((f) => f.n === place?.floor);
  if (!place || !floor) return null;
  const doors = layout.areas.filter(
    (a) => a.floor === floor.n && a.kind === "door",
  );
  if (!doors.length) return null;
  const map = walkMapOf(layout, floor.n);
  const goal = doorOf(map, place);
  if (goal < 0) return null;
  const { metres, before } = fieldFrom(map, goal);
  let entry = -1;
  for (const door of doors) {
    const at = doorOf(map, door);
    if (at < 0 || !Number.isFinite(metres[at])) continue;
    // A blocked door must not snap across a rack to a distant aisle.
    const [x, y] = pointOf(map, at);
    if (distanceTo(cornersOf(door), x * 1000, y * 1000) > 1500) continue;
    if (entry < 0 || metres[at]! < metres[entry]!) entry = at;
  }
  if (entry < 0) return null;
  const cells = [entry];
  for (let at = entry; at !== goal;) {
    at = before[at]!;
    if (at < 0) return null;
    cells.push(at);
  }
  return { floor, place, points: straighten(map, cells) };
}
