/** Shapes in metres: turned blocks, triangles of any outline, walls. */
import type { Ring, Turn } from "../../../../convex/model/storageMap/shape";
import type { MapPoint } from "./types";

/** Low corner, then high corner, in the straight coordinates of a block. */
export type Box = readonly [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
];

export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
export const mix = (a: number, b: number, share: number) => a + (b - a) * share;

/** Where a floor lies on the map. */
export interface FloorAt {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const turnOnMap = (
  turn: Turn | undefined,
  at: Pick<FloorAt, "x" | "y">,
): Turn | undefined =>
  turn && { ...turn, x: at.x + turn.x / 1000, y: at.y + turn.y / 1000 };

export const ringOnMap = (
  ring: Ring,
  at: Pick<FloorAt, "x" | "y">,
): MapPoint[] => ring.map(([x, y]) => [at.x + x / 1000, at.y + y / 1000]);

const doubleArea = (a: MapPoint, b: MapPoint, c: MapPoint) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const crosses = (a: MapPoint, b: MapPoint, c: MapPoint, d: MapPoint) =>
  doubleArea(a, b, c) * doubleArea(a, b, d) < 0 &&
  doubleArea(c, d, a) * doubleArea(c, d, b) < 0;
const same = (a: MapPoint, b: MapPoint) => a[0] === b[0] && a[1] === b[1];
const next = <T>(list: readonly T[], i: number) => list[(i + 1) % list.length]!;
const previous = <T>(list: readonly T[], i: number) =>
  list[(i + list.length - 1) % list.length]!;

/** One ring that also runs round every cut-out. */
function joinHoles(rim: readonly MapPoint[], holes: readonly MapPoint[][]) {
  const furthest = (ring: readonly MapPoint[]) =>
    ring.reduce((best, p, i) => (p[0] > ring[best]![0] ? i : best), 0);
  const left = [...holes].sort(
    (a, b) => b[furthest(b)]![0] - a[furthest(a)]![0],
  );
  let ring = [...rim];
  for (let hole = left.shift(); hole; hole = left.shift()) {
    const inner = [...hole].reverse();
    const start = furthest(inner);
    const from = inner[start]!;
    // Along the shortest line that crosses nothing.
    const walls = [ring, ...left, hole];
    let best = -1;
    let shortest = Infinity;
    ring.forEach((to, i) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (
        length < shortest &&
        !walls.some((wall) =>
          wall.some((p, j) => crosses(from, to, p, next(wall, j))),
        )
      ) {
        shortest = length;
        best = i;
      }
    });
    ring = [
      ...ring.slice(0, best + 1),
      ...inner.slice(start),
      ...inner.slice(0, start + 1),
      ...ring.slice(best),
    ];
  }
  return ring;
}

/** Any outline with cut-outs as triangles: every three points are one. */
export function triangles(
  rim: readonly MapPoint[],
  holes: readonly MapPoint[][] = [],
): MapPoint[] {
  const ring = joinHoles(rim, holes);
  const out: MapPoint[] = [];
  const flat = 1e-9;
  const isEar = (b: MapPoint, i: number) => {
    const a = previous(ring, i);
    const c = next(ring, i);
    if (doubleArea(a, b, c) <= flat) return false;
    return !ring.some(
      (q) =>
        !same(q, a) &&
        !same(q, b) &&
        !same(q, c) &&
        doubleArea(a, b, q) >= -flat &&
        doubleArea(b, c, q) >= -flat &&
        doubleArea(c, a, q) >= -flat,
    );
  };
  while (ring.length > 3) {
    const ear = ring.findIndex(isEar);
    // No ear left: drop a corner that lies on a straight line.
    const at =
      ear >= 0
        ? ear
        : ring.findIndex(
            (b, i) =>
              Math.abs(doubleArea(previous(ring, i), b, next(ring, i))) <= flat,
          );
    if (at < 0) return out;
    if (ear >= 0) out.push(previous(ring, at), ring[at]!, next(ring, at));
    ring.splice(at, 1);
  }
  out.push(...ring);
  return out;
}

export interface WallStrip {
  readonly turn: Turn;
  /** Before the turn: where the wall starts, and how long it is. */
  readonly x: number;
  readonly y: number;
  readonly length: number;
}

/** A wall on the outside of every edge, with closed corners. */
export function wallStrips(
  ring: readonly MapPoint[],
  thickness: number,
): WallStrip[] {
  const direction = ring.map(([x, y], i) => {
    const [u, v] = next(ring, i);
    return Math.atan2(v - y, u - x);
  });
  /** How far a wall goes past its corner to meet the one before. */
  const past = (i: number) => {
    const bend = direction[i]! - previous(direction, i);
    const angle = Math.atan2(Math.sin(bend), Math.cos(bend));
    return angle > 0 ? thickness * Math.min(2, Math.tan(angle / 2)) : 0;
  };
  return ring.map(([x, y], i) => {
    const [u, v] = next(ring, i);
    const a = direction[i]!;
    const before = past(i);
    const after = past((i + 1) % ring.length);
    return {
      turn: { a, c: Math.cos(a), s: Math.sin(a), x, y },
      x: x - before,
      y: y - thickness,
      length: Math.hypot(u - x, v - y) + before + after,
    };
  });
}

/** For each edge its corners and the way it faces. */
export function facesOf(ring: readonly MapPoint[]) {
  return ring.map((from, i) => {
    const to = next(ring, i);
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    return {
      from,
      to,
      length,
      nx: (to[1] - from[1]) / length,
      ny: (from[0] - to[0]) / length,
    };
  });
}
