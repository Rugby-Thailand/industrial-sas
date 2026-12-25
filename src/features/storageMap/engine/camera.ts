/**
 * One camera for both views. It tilts from straight above, with almost no
 * perspective, to 3D, so 2D and 3D are the same scene.
 */
import { clamp, mix, type Box } from "./geometry";
import type { MapPoint } from "./types";

export interface Camera {
  /** The point it looks at. */
  x: number;
  y: number;
  z: number;
  /** Metres from the top to the bottom of the picture. */
  span: number;
  yaw: number;
  /** Tilt in 3D, in radians. */
  pitch: number;
  /** 0 is 2D, 1 is 3D. */
  tilt: number;
}

export interface Stage {
  readonly width: number;
  readonly height: number;
}

type Vec3 = readonly [number, number, number];

export interface Lens extends Stage {
  readonly matrix: readonly number[];
  /** Heights are pressed flat in 2D, so tall stock does not lean over. */
  readonly rise: number;
  readonly eye: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  /** From the point it looks at, to the eye. */
  readonly back: Vec3;
  readonly focus: number;
  readonly aspect: number;
  /** 0 in 2D, 1 in 3D, with a soft start and end. */
  readonly depth: number;
  /** Pixels for one metre at the point it looks at. */
  readonly pixels: number;
}

export const QUARTER = Math.PI / 2;
export const PITCH = { low: 0.28, high: 1.45, start: 0.7 } as const;
const CLOSEST = 2.5;
/** How far out: this many times the longest side of the building. */
const FURTHEST = 3.2;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** `reach`: metres from the building's middle to its furthest corner. */
export function lensOf(
  camera: Camera,
  { width, height }: Stage,
  reach: { readonly x: number; readonly y: number; readonly radius: number },
): Lens {
  const { x, y, z, span, yaw, tilt } = camera;
  const depth = tilt * tilt * (3 - 2 * tilt);
  const pitch = mix(QUARTER, camera.pitch, depth);
  const angle = (mix(4, 30, depth) * Math.PI) / 180;
  const rise = mix(0.02, 1, depth);
  const distance = span / 2 / Math.tan(angle / 2);
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const sp = Math.sin(pitch);
  const cp = Math.cos(pitch);
  const right: Vec3 = [cy, -sy, 0];
  const up: Vec3 = [-sy * sp, -cy * sp, cp];
  const back: Vec3 = [sy * cp, cy * cp, sp];
  const eye: Vec3 = [
    x + back[0] * distance,
    y + back[1] * distance,
    z * rise + back[2] * distance,
  ];
  const focus = 1 / Math.tan(angle / 2);
  const aspect = width / height;
  const radius = reach.radius + Math.hypot(x - reach.x, y - reach.y) + 14;
  const near = Math.max(distance - radius, distance * 0.02, 0.1);
  const far = distance + radius;
  const wide = focus / aspect;
  const c = -(far + near) / (far - near);
  const e = (-2 * far * near) / (far - near);
  const tz = -dot(back, eye);
  return {
    width,
    height,
    rise,
    eye,
    right,
    up,
    back,
    focus,
    aspect,
    depth,
    pixels: height / span,
    matrix: [
      wide * right[0],
      focus * up[0],
      c * back[0],
      -back[0],
      wide * right[1],
      focus * up[1],
      c * back[1],
      -back[1],
      wide * right[2],
      focus * up[2],
      c * back[2],
      -back[2],
      wide * -dot(right, eye),
      focus * -dot(up, eye),
      c * tz + e,
      -tz,
    ],
  };
}

/** A point of the map on the canvas. */
export function project(
  { matrix: m, rise, width, height }: Lens,
  x: number,
  y: number,
  z: number,
): MapPoint {
  const high = z * rise;
  const w = m[3]! * x + m[7]! * y + m[11]! * high + m[15]!;
  return [
    ((1 + (m[0]! * x + m[4]! * y + m[8]! * high + m[12]!) / w) * width) / 2,
    ((1 - (m[1]! * x + m[5]! * y + m[9]! * high + m[13]!) / w) * height) / 2,
  ];
}

/** The way the eye looks through a point of the canvas. */
export function rayAt(lens: Lens, sx: number, sy: number): Vec3 {
  const across = (((sx / lens.width) * 2 - 1) * lens.aspect) / lens.focus;
  const upward = (1 - (sy / lens.height) * 2) / lens.focus;
  const along = (i: 0 | 1 | 2) =>
    lens.right[i] * across + lens.up[i] * upward - lens.back[i];
  return [along(0), along(1), along(2)];
}

/** The point at height `z` under a point of the canvas. */
export function groundAt(
  lens: Lens,
  sx: number,
  sy: number,
  z: number,
): MapPoint {
  const ray = rayAt(lens, sx, sy);
  const length = (z * lens.rise - lens.eye[2]) / Math.min(ray[2], -0.05);
  return [lens.eye[0] + ray[0] * length, lens.eye[1] + ray[1] * length];
}

export type LensFor = (camera: Camera) => Lens;

const longest = (bounds: Box) =>
  Math.max(bounds[3] - bounds[0], bounds[4] - bounds[1]);

/** Keeps the camera over the building and not too near or far. */
export const limited = (camera: Camera, bounds: Box): Camera => ({
  ...camera,
  span: clamp(camera.span, CLOSEST, longest(bounds) * FURTHEST),
  x: clamp(camera.x, bounds[0], bounds[3]),
  y: clamp(camera.y, bounds[1], bounds[4]),
});

/** Moves the camera so that `point` lies under a point of the canvas. */
export function heldAt(
  camera: Camera,
  lensFor: LensFor,
  point: MapPoint,
  sx: number,
  sy: number,
): Camera {
  const now = groundAt(lensFor(camera), sx, sy, camera.z);
  return {
    ...camera,
    x: camera.x + point[0] - now[0],
    y: camera.y + point[1] - now[1],
  };
}

/** Zooms while the point under the pointer stays where it is. */
export function zoomedAt(
  camera: Camera,
  lensFor: LensFor,
  bounds: Box,
  factor: number,
  sx: number,
  sy: number,
): Camera {
  const point = groundAt(lensFor(camera), sx, sy, camera.z);
  const zoomed = limited({ ...camera, span: camera.span * factor }, bounds);
  return limited(heldAt(zoomed, lensFor, point, sx, sy), bounds);
}

/** Free room round the building, for the names along the walls. */
function padding({ width, height }: Stage) {
  if (height < 200) return { left: 30, right: 30, top: 18, bottom: 26 };
  if (width < 520) return { left: 30, right: 30, top: 30, bottom: 34 };
  return { left: 46, right: 46, top: 34, bottom: 40 };
}

/** The largest view that keeps the whole building in the picture. */
export function fitted(
  lensFor: LensFor,
  bounds: Box,
  corners: readonly Vec3[],
  tilt: 0 | 1,
  yaw: number,
): Camera {
  let camera: Camera = {
    x: (bounds[0] + bounds[3]) / 2,
    y: (bounds[1] + bounds[4]) / 2,
    z: tilt ? (bounds[2] + bounds[5]) / 2 : bounds[2],
    span: 40,
    yaw,
    pitch: PITCH.start,
    tilt,
  };
  // Perspective changes with the distance, so a few steps are needed.
  for (let step = 0; step < 7; step++) {
    const lens = lensFor(camera);
    const pad = padding(lens);
    const points = corners.map(([x, y, z]) => project(lens, x, y, z));
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    const middle: MapPoint = [lens.width / 2, lens.height / 2];
    const offX = (left + right) / 2 - (pad.left + lens.width - pad.right) / 2;
    const offY = (top + bottom) / 2 - (pad.top + lens.height - pad.bottom) / 2;
    const from = groundAt(lens, ...middle, camera.z);
    const to = groundAt(lens, middle[0] + offX, middle[1] + offY, camera.z);
    camera = {
      ...camera,
      x: camera.x + to[0] - from[0],
      y: camera.y + to[1] - from[1],
      span:
        camera.span *
        Math.max(
          (right - left) / Math.max(1, lens.width - pad.left - pad.right),
          (bottom - top) / Math.max(1, lens.height - pad.top - pad.bottom),
        ),
    };
  }
  return camera;
}

/** The turn that shows the building largest. */
export function bestFit(
  lensFor: LensFor,
  bounds: Box,
  corners: readonly Vec3[],
  view: "2d" | "3d",
  floors: number,
): Camera {
  const straight = fitted(lensFor, bounds, corners, 0, 0);
  const sideways = fitted(lensFor, bounds, corners, 0, -QUARTER);
  const flip = sideways.span < straight.span * 0.9;
  if (view === "2d") return flip ? sideways : straight;
  const aside = floors > 1 ? 0.5 : 0.36;
  return fitted(lensFor, bounds, corners, 1, flip ? -QUARTER + aside : -aside);
}

/** The camera on its way from one place to another. `share` runs 0 to 1. */
export function between(
  from: Camera,
  to: Partial<Camera>,
  share: number,
): Camera {
  const e = 1 - (1 - share) ** 3;
  const part = (key: "x" | "y" | "z" | "pitch" | "tilt") =>
    mix(from[key], to[key] ?? from[key], e);
  const bend = (to.yaw ?? from.yaw) - from.yaw;
  // The short way round.
  const turn = Math.atan2(Math.sin(bend), Math.cos(bend));
  return {
    x: part("x"),
    y: part("y"),
    z: part("z"),
    pitch: part("pitch"),
    tilt: part("tilt"),
    span: from.span * ((to.span ?? from.span) / from.span) ** e,
    yaw: share >= 1 ? (to.yaw ?? from.yaw) : from.yaw + turn * e,
  };
}
