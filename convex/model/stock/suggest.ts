/**
 * Where pallets should go: the best places for a few pallets, one place for
 * every group that waits, and moves that free a place. Only suggestions: the
 * server checks the chosen place again with `roomIn`.
 */
import { DEFAULT_LOAD } from "../storageMap/language";
import {
  conditionAt,
  needsCare,
  type BoardPallet,
  type BoardProduct,
  type PlaceState,
  type SeatedPallet,
} from "./board";
import { fitOf, isStaging, loadOf, roomFor, roomIn, type Room } from "./fit";
import type { StockSettingsValues } from "./settings";

type Rule = StockSettingsValues["suggest"];
type ConditionOf = (productId: string) => string;

export interface Suggestion {
  readonly state: PlaceState;
  /** How many of the pallets fit. */
  readonly free: number;
  readonly why: "STAGING" | "SAME_PRODUCT" | "EMPTY" | "PART_FULL";
  /**
   * The pallets need a dry or cool place and nobody said what this one is, so
   * a person has to look.
   */
  readonly conditionUnset: boolean;
  readonly score: number;
}

/** Whether the pallets may go to each of these places, in the same order. */
export const roomsFor = (
  states: readonly PlaceState[],
  pallets: readonly BoardPallet[],
  conditionOf: ConditionOf,
): Room[] => states.map((state) => roomIn(state, pallets, conditionOf));

/** The places with room, best first. The same score keeps the plan's order. */
export function suggestPlaces(
  states: readonly PlaceState[],
  rooms: readonly Room[],
  pallets: readonly BoardPallet[],
  conditionOf: ConditionOf,
  rule: Rule,
): Suggestion[] {
  if (!pallets.length) return [];
  const products = new Set(pallets.map((pallet) => pallet.productId));
  const picky = [...products].some((id) => needsCare(conditionOf(id)));
  const leaves = pallets.every((pallet) => pallet.shipmentId);
  return states
    .flatMap((state, i): Suggestion[] => {
      const free = rooms[i]?.free ?? 0;
      if (!free) return [];
      const { place, seats } = state;
      const condition = conditionAt(state);
      const staging = isStaging(place);
      const same = seats.some((seat) => products.has(seat.pallet.productId));
      const empty = !seats.length;
      const conditionUnset = picky && !condition;
      const score =
        (leaves && staging ? 5000 : 0) +
        (conditionUnset ? 0 : 600) -
        // Dry and cool places are kept for goods that need them.
        (!picky && needsCare(condition) ? 250 : 0) +
        (free >= pallets.length ? 400 : 0) +
        (rule === "SAME" && same ? 300 : 0) +
        (rule === "FILL" && !empty ? 200 : 0) +
        (rule === "EMPTY" && empty ? 300 : 0) +
        (same ? 20 : 0) -
        Math.min(90, Math.abs(free - pallets.length));
      const why = staging
        ? "STAGING"
        : same
          ? "SAME_PRODUCT"
          : empty
            ? "EMPTY"
            : "PART_FULL";
      return [{ state, free, why, conditionUnset, score }];
    })
    .sort((a, b) => b.score - a.score);
}

export interface PlaceGroup {
  readonly productId: string;
  readonly pallets: readonly BoardPallet[];
  /** Null: no place can take these now. */
  readonly to: Suggestion | null;
}

/** Pallets of one product that are the same here fit in the same places. */
const sizeOf = ({ w, d, h, shipmentId }: BoardPallet) =>
  `${w}|${d}|${h}|${!!shipmentId}`;

/**
 * The few that are hardest to place: where they all fit, every other one of
 * these pallets of one product fits too.
 */
function hardest(pallets: readonly BoardPallet[]): BoardPallet[] {
  const most = (value: (pallet: BoardPallet) => number) =>
    pallets.reduce((a, b) => (value(b) > value(a) ? b : a));
  const w = (pallet: BoardPallet) => pallet.w ?? Infinity;
  const d = (pallet: BoardPallet) => pallet.d ?? Infinity;
  const hard = [
    most((one) => Math.max(w(one), d(one))),
    most((one) => Math.min(w(one), d(one))),
    most((one) => one.h ?? Infinity),
    // The waiting area is only for goods that leave.
    most((one) => (one.shipmentId ? 0 : 1)),
  ];
  return [...new Set(hard)];
}

/**
 * A place for every waiting pallet that was measured, one product at a time.
 * Each place is used once; what does not fit goes to the next best one. When
 * no place takes all sizes, each size gets its own, so one pallet that is too
 * high does not keep the others waiting.
 */
export function placeEveryPallet(
  states: readonly PlaceState[],
  pallets: readonly BoardPallet[],
  conditionOf: ConditionOf,
  rule: Rule,
): PlaceGroup[] {
  const products = new Map<string, BoardPallet[]>();
  for (const pallet of pallets) {
    if (pallet.h === null) continue;
    const same = products.get(pallet.productId);
    if (same) same.push(pallet);
    else products.set(pallet.productId, [pallet]);
  }
  const groups: PlaceGroup[] = [];
  let open = [...states];
  /** `sizes` has at least one pallet of every size that is going. */
  const bestFor = (
    going: readonly BoardPallet[],
    sizes: readonly BoardPallet[],
  ): Suggestion | undefined =>
    suggestPlaces(
      open,
      roomsFor(open, hardest(sizes), conditionOf),
      going,
      conditionOf,
      rule,
    )[0];
  for (const [productId, group] of products) {
    let rest = group;
    const left = new Map<string, BoardPallet[]>();
    for (const pallet of group) {
      const same = left.get(sizeOf(pallet));
      if (same) same.push(pallet);
      else left.set(sizeOf(pallet), [pallet]);
    }
    const nowhere: BoardPallet[] = [];
    while (rest.length) {
      let going = rest;
      let best = bestFor(
        going,
        [...left.values()].map((same) => same[0]!),
      );
      if (!best && left.size > 1) {
        going = left.get(sizeOf(rest[0]!))!;
        best = bestFor(going, going.slice(0, 1));
      }
      const placed = new Set(best ? going.slice(0, best.free) : going);
      if (best) {
        groups.push({ productId, pallets: [...placed], to: best });
        const { state } = best;
        open = open.filter((other) => other !== state);
      } else nowhere.push(...placed);
      rest = rest.filter((pallet) => !placed.has(pallet));
      for (const size of new Set([...placed].map(sizeOf))) {
        const same = left.get(size)!.filter((pallet) => !placed.has(pallet));
        if (same.length) left.set(size, same);
        else left.delete(size);
      }
    }
    if (nowhere.length) groups.push({ productId, pallets: nowhere, to: null });
  }
  return groups;
}

export interface TidyMove {
  readonly from: PlaceState;
  readonly to: PlaceState;
  /** Top of the stack first, as they have to be moved. */
  readonly pallets: readonly BoardPallet[];
  /** Pallets the emptied place takes. */
  readonly frees: number;
}

const MAX_TIDY_MOVES = 12;
/** Looking at every place of a big building would take too long. */
const MAX_TIDY_LOOKED_AT = 400;

const resting = (seat: SeatedPallet) => seat.state === "stored" && !seat.move;

/**
 * Places at most half full whose pallets another place can take, the smallest
 * first. A place never both gives and takes. Different products come together
 * only when the warehouse does not keep products apart (rule `SAME`).
 */
export function tidyMoves(
  states: readonly PlaceState[],
  conditionOf: ConditionOf,
  rule: Rule,
): TidyMove[] {
  const capacity = (state: PlaceState) =>
    roomFor(fitOf(state.place, state.settings));
  const givers = states
    .filter(
      (state) =>
        state.seats.length > 0 &&
        state.seats.length <= capacity(state) / 2 &&
        state.settings.closed === undefined &&
        !state.counting &&
        state.seats.every(
          (seat) =>
            resting(seat) &&
            seat.pallet.hold === undefined &&
            !seat.pallet.shipmentId,
        ),
    )
    .sort((a, b) => a.seats.length - b.seats.length);
  const takers = states.filter(
    (state) => state.seats.length > 0 && state.seats.every(resting),
  );
  const moves: TidyMove[] = [];
  const gives = new Set<PlaceState>();
  const takes = new Map<PlaceState, number>();
  for (const from of givers.slice(0, MAX_TIDY_LOOKED_AT)) {
    if (moves.length >= MAX_TIDY_MOVES) break;
    if (takes.has(from)) continue;
    const pallets = [...from.seats]
      .sort((a, b) => b.l - a.l)
      .map((seat) => seat.pallet);
    const products = new Set(pallets.map((pallet) => pallet.productId));
    let best: PlaceState | null = null;
    let top = 0;
    for (const to of takers) {
      if (to === from || gives.has(to) || to.seats.length < pallets.length)
        continue;
      const same = to.seats.some((seat) => products.has(seat.pallet.productId));
      if (!same && rule === "SAME") continue;
      const score = (same ? 1 : 0) + to.seats.length / capacity(to);
      if (score <= top) continue;
      const free = roomIn(to, pallets, conditionOf).free;
      if (free - (takes.get(to) ?? 0) < pallets.length) continue;
      top = score;
      best = to;
    }
    if (!best) continue;
    moves.push({ from, to: best, pallets, frees: capacity(from) });
    gives.add(from);
    takes.set(best, (takes.get(best) ?? 0) + pallets.length);
  }
  return moves;
}

/**
 * The width and depth a form starts with when somebody measures or adds
 * pallets: those of the place they go to, else the product's usual ones.
 */
export function startSize(
  product: Pick<BoardProduct, "size">,
  target?: Pick<PlaceState, "place" | "settings">,
): { readonly w: number; readonly d: number } {
  if (target) {
    const { w, d } = loadOf(target.place, target.settings);
    return { w, d };
  }
  return product.size
    ? { w: product.size[0], d: product.size[1] }
    : { w: DEFAULT_LOAD.w, d: DEFAULT_LOAD.d };
}
