/**
 * Checks on a layout alone, and what a new layout changes compared with the
 * one in use. The team runs these in a test; the sync runs them again before
 * it writes anything.
 */
import type {
  CompiledLayout,
  Label,
  LayoutArea,
  LayoutFloor,
  LayoutPlace,
} from "./language";
import {
  cornersOf,
  rectHolds,
  rectsOverlap,
  ringBounds,
  ringOnFloor,
  ringsMeet,
  type Outlined,
} from "./shape";

export type LayoutProblem =
  | {
      readonly kind: "LIMIT";
      readonly label: Label;
      readonly need: number;
      readonly have: number;
    }
  | { readonly kind: "CODE_TWICE"; readonly code: string }
  | { readonly kind: "PAST_EDGE"; readonly code: string }
  | { readonly kind: "TOO_TALL"; readonly code: string }
  | { readonly kind: "OVERLAP"; readonly code: string; readonly other: string }
  | {
      readonly kind: "ON_AREA";
      readonly code: string;
      readonly area: LayoutArea["kind"];
    }
  | { readonly kind: "AREA_PAST_EDGE"; readonly area: LayoutArea["kind"] };

/** More than this is one broken size, not many separate mistakes. */
const MAX_PROBLEMS = 200;
const plain = (o: Outlined) => !o.turn && !o.shape;

function outside(f: LayoutFloor, o: Outlined) {
  return f.shape || f.holes || !plain(o)
    ? !ringOnFloor(f, cornersOf(o))
    : o.x < 0 || o.y < 0 || o.x + o.w > f.w || o.y + o.d > f.d;
}

function overlap(a: Outlined, b: Outlined) {
  const together =
    (plain(a) && plain(b)) ||
    (!a.shape &&
      !b.shape &&
      a.turn !== undefined &&
      a.turn.a === b.turn?.a &&
      a.turn.x === b.turn.x &&
      a.turn.y === b.turn.y);
  return together ? rectsOverlap(a, b) : ringsMeet(cornersOf(a), cornersOf(b));
}

export function layoutProblems(layout: CompiledLayout): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const floors = new Map(layout.floors.map((f) => [f.n, f]));
  for (const { label, need, have } of layout.limits)
    if (need > have + 1) problems.push({ kind: "LIMIT", label, need, have });
  const seen = new Set<string>();
  for (const p of layout.places) {
    if (seen.has(p.code)) problems.push({ kind: "CODE_TWICE", code: p.code });
    seen.add(p.code);
    const f = floors.get(p.floor)!;
    if (outside(f, p)) problems.push({ kind: "PAST_EDGE", code: p.code });
    if (p.z + p.h > f.h) problems.push({ kind: "TOO_TALL", code: p.code });
  }
  // Doors sit in the wall, so they are never on the floor.
  const areas = layout.areas.filter((a) => a.kind !== "door");
  for (const a of areas)
    if (outside(floors.get(a.floor)!, a))
      problems.push({ kind: "AREA_PAST_EDGE", area: a.kind });

  type Item = {
    readonly x: number;
    readonly to: number;
    readonly place?: LayoutPlace;
    readonly area?: LayoutArea;
  };
  const reach = (o: Outlined) => {
    const b = plain(o) ? o : ringBounds(cornersOf(o));
    return { x: b.x, to: b.x + b.w };
  };
  const items: Item[] = [
    ...layout.places.map((place) => ({ place, ...reach(place) })),
    ...areas.map((area) => ({ area, ...reach(area) })),
  ].sort((a, b) => a.x - b.x);
  let open: Item[] = [];
  for (const item of items) {
    open = open.filter((other) => other.to > item.x);
    for (const other of open) {
      const me = (item.place ?? item.area)!;
      const you = (other.place ?? other.area)!;
      if (!(item.place || other.place)) continue;
      if (me.floor !== you.floor || !overlap(me, you)) continue;
      if (item.place && other.place) {
        const a = item.place;
        const b = other.place;
        if (a.code !== b.code && a.z < b.z + b.h && b.z < a.z + a.h)
          problems.push({ kind: "OVERLAP", code: a.code, other: b.code });
        continue;
      }
      const place = (item.place ?? other.place)!;
      const area = (item.area ?? other.area)!;
      // A closed corner may be cut out of one place.
      if (!(area.kind === "closed" && rectHolds(place, area)))
        problems.push({ kind: "ON_AREA", code: place.code, area: area.kind });
    }
    if (problems.length > MAX_PROBLEMS) break;
    open.push(item);
  }
  return problems;
}

export interface PlaceGeometry extends Outlined {
  readonly code: string;
  readonly floor: number;
  readonly z: number;
  readonly h: number;
}

export interface LayoutChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
}

/** Which places a new layout adds, removes, or gives another size or spot. */
export function layoutChange(
  before: readonly PlaceGeometry[],
  after: readonly PlaceGeometry[],
): LayoutChange {
  const old = new Map(before.map((p) => [p.code, p]));
  const codes = new Set(after.map((p) => p.code));
  const same = (a: PlaceGeometry, b: PlaceGeometry) =>
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.d === b.d &&
    a.z === b.z &&
    a.h === b.h &&
    a.floor === b.floor &&
    a.turn?.a === b.turn?.a;
  const added: string[] = [];
  const changed: string[] = [];
  for (const p of after) {
    const was = old.get(p.code);
    if (!was) added.push(p.code);
    else if (!same(was, p)) changed.push(p.code);
  }
  return {
    added,
    changed,
    removed: before.filter((p) => !codes.has(p.code)).map((p) => p.code),
  };
}
