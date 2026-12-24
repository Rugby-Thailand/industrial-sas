/**
 * What the pages for putting away and moving work out on the screen: parts of
 * a change that is too large for one command, why no spot can take pallets,
 * and a spot for every pallet that a person changed here and there. What fits
 * where is decided by `convex/model/stock`.
 */
import type {
  BoardPallet,
  PlaceState,
} from "../../../../convex/model/stock/board";
import {
  allAbove,
  roomIn,
  type Refusal,
  type Room,
} from "../../../../convex/model/stock/fit";
import type { StockSettingsValues } from "../../../../convex/model/stock/settings";
import {
  placeEveryPallet,
  roomsFor,
  suggestPlaces,
  type Suggestion,
} from "../../../../convex/model/stock/suggest";
import type { PlacedPallet } from "../data/boardStock";

/** Most pallets, and most places, one command takes: see `stock/shared.ts`. */
export const MOST_AT_ONCE = 60;

export function inParts<T>(items: readonly T[], most = MOST_AT_ONCE): T[][] {
  return Array.from({ length: Math.ceil(items.length / most) }, (_, i) =>
    items.slice(i * most, (i + 1) * most),
  );
}

export interface PalletsTo {
  readonly locationId: string;
  readonly palletIds: readonly string[];
}

/** Groups in parts of at most 60 pallets. A large group is cut in two. */
export function groupParts(
  groups: readonly PalletsTo[],
  most = MOST_AT_ONCE,
): PalletsTo[][] {
  const parts: PalletsTo[][] = [];
  let part: PalletsTo[] = [];
  let left = most;
  for (const { locationId, palletIds } of groups)
    for (let from = 0; from < palletIds.length;) {
      const ids = palletIds.slice(from, from + left);
      part.push({ locationId, palletIds: ids });
      from += ids.length;
      left -= ids.length;
      if (left > 0) continue;
      parts.push(part);
      part = [];
      left = most;
    }
  return part.length ? [...parts, part] : parts;
}

/** Stacks are taken down from the top, so the highest go first. */
export const topFirst = (placed: readonly PlacedPallet[]) =>
  [...placed].sort((a, b) => b.seat.l - a.seat.l);

/**
 * These pallets with everything that stands on them, or null when something
 * above them is kept for another pallet or moves itself.
 */
export function withAllAbove(
  placed: readonly PlacedPallet[],
  pallets: ReadonlyMap<string, PlacedPallet>,
): PlacedPallet[] | null {
  const all = new Map(placed.map((item) => [item.pallet.id, item]));
  for (const { at, seat } of placed)
    for (const { pallet, state, move } of allAbove(at, seat)) {
      if (all.has(pallet.id)) continue;
      const item = pallets.get(pallet.id);
      if (state !== "stored" || move || !item) return null;
      all.set(pallet.id, item);
    }
  return topFirst([...all.values()]);
}

/** The code of `errorText` for what `roomIn` refuses, as the server says it. */
export function refusalError(
  refusal: Refusal,
  place: string,
): { readonly code: string; readonly values: Record<string, string | number> } {
  switch (refusal.code) {
    case "CLOSED":
      return {
        code: "PLACE_CLOSED",
        values: { place, reason: refusal.reason },
      };
    case "COUNTING":
      return { code: "PLACE_BEING_COUNTED", values: { place } };
    case "STAGING_ONLY":
      return { code: "PLACE_FOR_BOOKED", values: { place } };
    case "ALREADY_HERE":
      return { code: "ALREADY_THERE", values: { place } };
    case "CONDITION":
      return {
        code: "PLACE_CONDITION",
        values: { place, needs: refusal.needs, has: refusal.has },
      };
    case "NOT_MEASURED":
      return {
        code: "PALLET_NOT_MEASURED",
        values: { pallet: refusal.pallet },
      };
    case "TOO_SMALL":
      return { code: "PLACE_TOO_SMALL", values: { place } };
    case "PALLET_TOO_WIDE":
      return {
        code: "PALLET_TOO_WIDE",
        values: { place, pallet: refusal.pallet },
      };
    case "PALLET_TOO_HIGH":
      return {
        code: "PALLET_TOO_HIGH",
        values: {
          place,
          pallet: refusal.pallet,
          height: refusal.height / 1000,
          level: Math.round(refusal.level / 10) / 100,
        },
      };
    case "FULL":
      return { code: "PLACE_FULL", values: { place } };
  }
}

/** Why no spot can take pallets, in the order people ask about it. */
export const NO_ROOM_REASONS = [
  "full",
  "low",
  "condition",
  "closed",
  "small",
  "staging",
  "counting",
  "here",
] as const;
export type NoRoomReason = (typeof NO_ROOM_REASONS)[number];
const REASON_OF: Readonly<Record<Refusal["code"], NoRoomReason | null>> = {
  FULL: "full",
  PALLET_TOO_HIGH: "low",
  CONDITION: "condition",
  CLOSED: "closed",
  TOO_SMALL: "small",
  PALLET_TOO_WIDE: "small",
  STAGING_ONLY: "staging",
  COUNTING: "counting",
  ALREADY_HERE: "here",
  NOT_MEASURED: null,
};

export function countNoRoom(rooms: Iterable<Room>) {
  const counts = new Map<NoRoomReason, number>();
  for (const { refusal } of rooms) {
    const reason = refusal && REASON_OF[refusal.code];
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return NO_ROOM_REASONS.flatMap((reason) => {
    const count = counts.get(reason);
    return count === undefined ? [] : [{ reason, count }];
  });
}

/** Pallets that have their spot already. */
export interface Pin {
  readonly palletIds: ReadonlySet<string>;
  readonly placeId: string;
  /** Why it was suggested; missing when a person chose it. */
  readonly why?: Suggestion["why"] | undefined;
}
export interface BatchGroup {
  readonly productId: string;
  readonly pallets: readonly BoardPallet[];
  readonly to: PlaceState | null;
  readonly why?: Suggestion["why"] | undefined;
  readonly byHand: boolean;
}

/**
 * A spot for every pallet. Pinned pallets keep their spot as long as it has
 * room, the first pin wins; the others share the spots that are left.
 */
export function batchGroups(
  states: readonly PlaceState[],
  pallets: readonly BoardPallet[],
  conditionOf: (productId: string) => string,
  rule: StockSettingsValues["suggest"],
  pins: readonly Pin[],
): BatchGroup[] {
  const byId = new Map(states.map((state) => [state.place.id, state]));
  const pinned: BatchGroup[] = [];
  const done = new Set<string>();
  const used = new Set<PlaceState>();
  for (const { palletIds, placeId, why } of pins) {
    const to = byId.get(placeId);
    const group = pallets.filter(
      ({ id }) => palletIds.has(id) && !done.has(id),
    );
    if (!to || !group.length || used.has(to)) continue;
    const { free } = roomIn(to, group, conditionOf);
    if (!free) continue;
    const going = group.slice(0, free);
    for (const { id } of going) done.add(id);
    used.add(to);
    pinned.push({
      productId: going[0]!.productId,
      pallets: going,
      to,
      why,
      byHand: why === undefined,
    });
  }
  const others = placeEveryPallet(
    states.filter((state) => !used.has(state)),
    pallets.filter(({ id }) => !done.has(id)),
    conditionOf,
    rule,
  ).map(({ productId, pallets: going, to }): BatchGroup => ({
    productId,
    pallets: going,
    to: to?.state ?? null,
    why: to?.why,
    byHand: false,
  }));
  // A group keeps its line when somebody changes its spot.
  const order = new Map(pallets.map(({ id }, i) => [id, i]));
  const lineOf = (group: BatchGroup) => order.get(group.pallets[0]!.id) ?? 0;
  return [...pinned, ...others].sort((a, b) => lineOf(a) - lineOf(b));
}

/** Pins for the groups as they are, so that they stay where they are. */
export const pinsOf = (groups: readonly BatchGroup[]): Pin[] =>
  groups.flatMap(({ pallets, to, why, byHand }) =>
    to && !byHand
      ? [
          {
            palletIds: new Set(pallets.map((pallet) => pallet.id)),
            placeId: to.place.id,
            why,
          },
        ]
      : [],
  );

/** Whether the groups can still go where they were sent. */
export const stillFits = (
  groups: readonly BatchGroup[],
  byId: ReadonlyMap<string, PlaceState>,
  conditionOf: (productId: string) => string,
) =>
  groups.every(({ to, pallets }) => {
    if (!to) return true;
    const now = byId.get(to.place.id);
    return (
      now !== undefined &&
      roomIn(now, pallets, conditionOf).free >= pallets.length
    );
  });

export interface Fitting {
  readonly productId: string;
  readonly pallets: readonly BoardPallet[];
  /** For how many of them this spot has room; and why for none. */
  readonly room: Room;
}

/** Waiting pallets by product, for one spot: what fits comes first. */
export function fittingHere(
  state: PlaceState,
  pallets: readonly BoardPallet[],
  conditionOf: (productId: string) => string,
): Fitting[] {
  const groups = new Map<string, BoardPallet[]>();
  for (const pallet of pallets) {
    if (pallet.h === null) continue;
    const own = groups.get(pallet.productId);
    if (own) own.push(pallet);
    else groups.set(pallet.productId, [pallet]);
  }
  const all = [...groups].map(([productId, own]): Fitting => {
    // One high pallet must not keep the others of its product away.
    const fitting = own.filter(
      (pallet) => roomIn(state, [pallet], conditionOf).free > 0,
    );
    const pallets = fitting.length ? fitting : own;
    return { productId, pallets, room: roomIn(state, pallets, conditionOf) };
  });
  return all.sort((a, b) => Math.sign(b.room.free) - Math.sign(a.room.free));
}

/** The four best spots of a list that was already ranked. */
export function rankPlaces(
  states: readonly PlaceState[],
  pallets: readonly BoardPallet[],
  conditionOf: (productId: string) => string,
  rule: StockSettingsValues["suggest"],
  taken: ReadonlySet<string>,
) {
  const rooms = roomsFor(states, pallets, conditionOf);
  const open = rooms.map((room, i): Room =>
    taken.has(states[i]!.place.id)
      ? { free: 0, refusal: { code: "FULL" } }
      : room,
  );
  return {
    rooms: new Map(states.map((state, i) => [state.place.id, open[i]!])),
    ranked: suggestPlaces(states, open, pallets, conditionOf, rule),
  };
}
