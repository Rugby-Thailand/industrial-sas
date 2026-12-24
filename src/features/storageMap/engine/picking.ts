/** What lies under a point of the canvas. */
import { turned, type Turn } from "../../../../convex/model/storageMap/shape";
import { groundAt, project, rayAt, type Lens } from "./camera";
import type { Box } from "./geometry";
import type { MapModel } from "./model";
import type { PlaceNode } from "./placeBoxes";
import type { MapPallet, MapPoint } from "./types";

interface Ray {
  readonly from: readonly number[];
  readonly way: readonly number[];
}

/** The ray as a turned block sees it, with heights as they are drawn. */
function rayIn(
  lens: Lens,
  sx: number,
  sy: number,
  turn: Turn | undefined,
): Ray {
  const way = rayAt(lens, sx, sy);
  const { eye } = lens;
  if (!turn) return { from: eye, way };
  const dx = eye[0] - turn.x;
  const dy = eye[1] - turn.y;
  return {
    from: [
      turn.x + dx * turn.c + dy * turn.s,
      turn.y - dx * turn.s + dy * turn.c,
      eye[2],
    ],
    way: [
      way[0] * turn.c + way[1] * turn.s,
      way[1] * turn.c - way[0] * turn.s,
      way[2],
    ],
  };
}

/** How far along the ray a box is, or Infinity when the ray misses it. */
function distance({ from, way }: Ray, box: Box, rise: number) {
  let near = 0;
  let far = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const scale = axis === 2 ? rise : 1;
    const a = (box[axis]! * scale - from[axis]!) / way[axis]!;
    const b = (box[axis + 3]! * scale - from[axis]!) / way[axis]!;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return Infinity;
  }
  return near;
}

/** The index of the place under a point of the canvas, or -1. */
export function placeAt(model: MapModel, lens: Lens, sx: number, sy: number) {
  const flat = lens.depth < 0.5;
  let best = Infinity;
  let found = -1;
  let turn: Turn | undefined;
  let ray = rayIn(lens, sx, sy, undefined);
  for (const node of model.nodes) {
    if (!node.visible || (flat && node.place.level > 1)) continue;
    // Places of one row share their turn.
    if (
      node.turn?.a !== turn?.a ||
      node.turn?.x !== turn?.x ||
      node.turn?.y !== turn?.y
    ) {
      turn = node.turn;
      ray = rayIn(lens, sx, sy, turn);
    }
    const away = distance(ray, node.box, lens.rise);
    if (away < best) {
      best = away;
      found = node.index;
    }
  }
  return found;
}

/** The pallet of a place under a point of the canvas. */
export function palletAt(
  node: PlaceNode,
  lens: Lens,
  sx: number,
  sy: number,
): MapPallet | null {
  const ray = rayIn(lens, sx, sy, node.turn);
  let best = Infinity;
  let found: MapPallet | null = null;
  for (const { pallet, box } of node.standing) {
    const away = distance(ray, box, lens.rise);
    if (away < best) {
      best = away;
      found = pallet;
    }
  }
  return found;
}

/** The corners of a box as they lie on the map. */
export const cornersOn = (
  [x0, y0, , x1, y1]: Box,
  turn: Turn | undefined,
): readonly [MapPoint, MapPoint, MapPoint, MapPoint] => [
  turned(turn, x0, y0),
  turned(turn, x1, y0),
  turned(turn, x1, y1),
  turned(turn, x0, y1),
];

export interface FloorPoint {
  /** On the map. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** From the corner of the floor. */
  readonly onFloor: MapPoint;
}

const SNAP_PIXELS = 11;
const SNAP_METRES = 3;

/** The floor under the pointer, pulled to the corner of a place nearby. */
export function floorPoint(
  model: MapModel,
  lens: Lens,
  sx: number,
  sy: number,
): FloorPoint {
  const floor = model.shownFloors[0]!.n;
  const at = model.floorAt(floor);
  let [x, y] = groundAt(lens, sx, sy, at.z);
  const under: MapPoint = [x, y];
  let best = SNAP_PIXELS;
  for (const { visible, place, box, turn } of model.nodes) {
    if (!visible || place.floor !== floor || place.level > 1) continue;
    for (const corner of cornersOn(box, turn)) {
      if (
        Math.abs(corner[0] - under[0]) > SNAP_METRES ||
        Math.abs(corner[1] - under[1]) > SNAP_METRES
      )
        continue;
      const seen = project(lens, corner[0], corner[1], at.z);
      const off = Math.hypot(seen[0] - sx, seen[1] - sy);
      if (off < best) {
        best = off;
        [x, y] = corner;
      }
    }
  }
  return { x, y, z: at.z, onFloor: [x - at.x, y - at.y] };
}
