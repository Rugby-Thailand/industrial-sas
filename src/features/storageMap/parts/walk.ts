/** The way past the spots of a count: which one comes next, and the route. */
import type { StockLayout } from "@/lib/convex/stockApi";
import type { CompiledLayout } from "../../../../convex/model/storageMap/language";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import { MOST_STOPS, planRoute } from "../engine";
import type { WalkingRoute } from "../engine/types";

export const NO_ROUND: WalkingRoute = { stops: [], legs: [], metres: 0 };

/** The route keeps what it found out about a floor with this object. */
const compiled = new WeakMap<StockLayout, CompiledLayout>();
function compiledOf(layout: StockLayout): CompiledLayout {
  const known = compiled.get(layout);
  if (known) return known;
  const plan = { ...layout, measures: [], limits: [] };
  compiled.set(layout, plan);
  return plan;
}

/**
 * The next spots to walk past, in the shortest order. A route has a limited
 * number of stops, so a long count is walked round by round.
 */
export const roundOf = (layout: StockLayout, codes: readonly string[]) =>
  planRoute(compiledOf(layout), codes.slice(0, MOST_STOPS));

/** Every spot in walking order, for paper and for a new count. */
export function inWalkingOrder(
  layout: StockLayout,
  codes: readonly string[],
): readonly string[] {
  return codes.length > MOST_STOPS ? codes : roundOf(layout, codes).stops;
}

/** The spots that are left, from this one on and then from the start. */
export function startingWith(left: readonly string[], code?: string) {
  const at = code === undefined ? 0 : Math.max(0, left.indexOf(code));
  return [...left.slice(at), ...left.slice(0, at)];
}

/**
 * Where to go after `from`: on in this round, then to spots that are in no
 * round yet, then back to the ones that were skipped.
 */
export function nextStop(
  stops: readonly string[],
  left: readonly string[],
  from: string,
): string | null {
  const open = new Set(left);
  open.delete(from);
  const isOpen = (code: string) => open.has(code);
  const known = new Set(stops);
  return (
    stops.slice(stops.indexOf(from) + 1).find(isOpen) ??
    left.find((code) => isOpen(code) && !known.has(code)) ??
    stops.find(isOpen) ??
    null
  );
}

/** The name of a floor, when the layout has several and names them. */
export function floorName(layout: StockLayout, n: number, locale: string) {
  const name =
    layout.floors.length > 1
      ? layout.floors.find((floor) => floor.n === n)?.name
      : undefined;
  return name === undefined ? null : labelIn(name, locale);
}
