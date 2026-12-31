/**
 * A floor in cells, and the ways over it: round rows, walls and cut-outs, never
 * through them. For the way somebody walks and for the way of a pallet.
 */
import type { CompiledLayout, LayoutArea, LayoutFloor } from "./language";
import type { MapPoint } from "./palletWay";
import { cornersOf, inRing, onFloorAt, type Outlined } from "./shape";

export type WalkLayout = Pick<CompiledLayout, "floors" | "areas" | "places">;
export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const mix = (a: number, b: number, share: number) => a + (b - a) * share;

export interface Field {
  /** Metres to walk from one cell to every other. */
  readonly metres: Float64Array;
  readonly before: Int32Array;
}

export interface WalkMap {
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

export const onTheFloor = (place: WalkLayout["places"][number]) =>
  place.level < 2;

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

/** What stands on a floor, so that nobody walks through it. */
export const standingOn = (layout: WalkLayout, floor: number): Outlined[] => [
  ...layout.places.filter((p) => p.floor === floor && onTheFloor(p)),
  ...layout.areas.filter((a) => a.floor === floor && blocks(a)),
];

/** The floor in cells. Shut: nearer than `body` to a wall or what stands. */
export function makeGrid(
  layout: WalkLayout,
  floor: LayoutFloor,
  cell: number,
  body: number,
  standing = standingOn(layout, floor.n),
): WalkMap {
  const width = floor.w / 1000;
  const depth = floor.d / 1000;
  const across = Math.ceil(width / cell);
  const down = Math.ceil(depth / cell);
  const shut = new Uint8Array(across * down);
  const middle = (i: number) => (i + 0.5) * cell;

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
  return { cell, across, down, shut, snapped: new Map(), fields: new Map() };
}

export const pointOf = (map: WalkMap, at: number): MapPoint =>
  map.snapped.get(at) ?? [
    ((at % map.across) + 0.5) * map.cell,
    (Math.floor(at / map.across) + 0.5) * map.cell,
  ];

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

/** Distance from the nearest of these cells to every other, in eight directions. */
export function measureFrom(map: WalkMap, starts: readonly number[]): Field {
  const { across, down, shut, cell } = map;
  const metres = new Float64Array(shut.length).fill(Infinity);
  const before = new Int32Array(shut.length).fill(-1);
  const heap = new Heap();
  for (const start of starts) {
    metres[start] = 0;
    heap.push([0, start]);
  }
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
  return { metres, before };
}

/** Drops the corners that are not needed. */
export function straighten(map: WalkMap, cells: readonly number[]): MapPoint[] {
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
