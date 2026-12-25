/**
 * Plan geometry for the storage map. Every length is an integer number of
 * millimetres, from the top-left corner of the floor it belongs to. A ring is
 * a list of corners, always listed the same way round.
 */
export type Point = readonly [x: number, y: number];
export type Ring = readonly Point[];

/** A block turned about its own first corner. It keeps straight coordinates. */
export interface Turn {
  /** Angle in radians, with its cosine and sine. */
  readonly a: number;
  readonly c: number;
  readonly s: number;
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly d: number;
}

export interface Outlined extends Rect {
  readonly shape?: Ring | undefined;
  readonly turn?: Turn | undefined;
}

export interface FloorShape {
  readonly w: number;
  readonly d: number;
  readonly shape?: Ring | undefined;
  readonly holes?: readonly Ring[] | undefined;
}

export function makeTurn(degrees: number, x: number, y: number): Turn {
  const a = (degrees * Math.PI) / 180;
  return { a, c: Math.cos(a), s: Math.sin(a), x, y };
}

/** Straight block coordinates to floor coordinates. */
export function turned(t: Turn | undefined, x: number, y: number): Point {
  return t
    ? [
        t.x + (x - t.x) * t.c - (y - t.y) * t.s,
        t.y + (x - t.x) * t.s + (y - t.y) * t.c,
      ]
    : [x, y];
}

/** Floor coordinates back to the block's own straight coordinates. */
export function unturned(t: Turn | undefined, x: number, y: number): Point {
  return t
    ? [
        t.x + (x - t.x) * t.c + (y - t.y) * t.s,
        t.y - (x - t.x) * t.s + (y - t.y) * t.c,
      ]
    : [x, y];
}

export const boxRing = (x: number, y: number, w: number, d: number): Ring => [
  [x, y],
  [x + w, y],
  [x + w, y + d],
  [x, y + d],
];

/** The corners of a place or an area as they lie on the floor. */
export const cornersOf = (o: Outlined): Ring =>
  (o.shape ?? boxRing(o.x, o.y, o.w, o.d)).map(([x, y]) =>
    turned(o.turn, x, y),
  );

/** The edge of a floor: its drawn outline, or the plain rectangle. */
export const rimOf = (f: FloorShape): Ring =>
  f.shape ?? boxRing(0, 0, f.w, f.d);

/** Signed area: positive when the corners run the usual way round. */
export function ringArea(ring: Ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i]!;
    const [u, v] = ring[(i + 1) % ring.length]!;
    sum += x * v - u * y;
  }
  return sum / 2;
}

export function ringBounds(ring: Ring): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: minX, y: minY, w: maxX - minX, d: maxY - minY };
}

export function inRing(ring: Ring, x: number, y: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i]!;
    const [c, d] = ring[j]!;
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
      inside = !inside;
  }
  return inside;
}

/** Is this point on the floor: inside the outline and not in a cut-out? */
export const onFloorAt = (f: FloorShape, x: number, y: number) =>
  (f.shape
    ? inRing(f.shape, x, y)
    : x >= 0 && y >= 0 && x <= f.w && y <= f.d) &&
  !(f.holes ?? []).some((hole) => inRing(hole, x, y));

/** Pull a ring in by a hair, so shapes that only touch do not overlap. */
function pullIn(ring: Ring, by = 2): Ring {
  const mx = ring.reduce((a, p) => a + p[0], 0) / ring.length;
  const my = ring.reduce((a, p) => a + p[1], 0) / ring.length;
  return ring.map(([x, y]) => {
    const d = Math.hypot(x - mx, y - my) || 1;
    return [x + ((mx - x) / d) * by, y + ((my - y) / d) * by] as const;
  });
}

const side = (p: Point, q: Point, r: Point) =>
  Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));

const crossing = (a: Point, b: Point, c: Point, d: Point) =>
  side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

const ringsCross = (p: Ring, q: Ring) =>
  p.some((x, i) =>
    q.some((y, j) =>
      crossing(x, p[(i + 1) % p.length]!, y, q[(j + 1) % q.length]!),
    ),
  );

/** Do two shapes of any form overlap? Sharing an edge does not count. */
export function ringsMeet(p: Ring, q: Ring) {
  const a = pullIn(p);
  const b = pullIn(q);
  return (
    a.some((x) => inRing(b, x[0], x[1])) ||
    b.some((x) => inRing(a, x[0], x[1])) ||
    ringsCross(a, b)
  );
}

/** Does a whole shape stay on the floor: inside the outline, clear of cut-outs? */
export function ringOnFloor(f: FloorShape, ring: Ring) {
  const a = pullIn(ring);
  const rim = rimOf(f);
  const holes = f.holes ?? [];
  return (
    a.every((x) => inRing(rim, x[0], x[1])) &&
    !ringsCross(rim, a) &&
    !holes.some(
      (hole) =>
        ringsCross(hole, a) ||
        hole.some((x) => inRing(a, x[0], x[1])) ||
        a.some((x) => inRing(hole, x[0], x[1])),
    )
  );
}

export const rectsOverlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.d && a.y + a.d > b.y;

/** Does the first rectangle hold the whole of the second? */
export const rectHolds = (a: Rect, b: Rect) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.d <= a.y + a.d;
