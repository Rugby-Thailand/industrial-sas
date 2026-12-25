/**
 * Puts a building's layout, the parts of its stock and what was set per place
 * together. A place nothing changed on stays the same object, so the map and
 * the lists only draw again what changed.
 */
import type { StockLayout, StockMarks, StockPart } from "@/lib/convex/stockApi";
import type {
  BoardPallet,
  BoardPlace,
  PlaceState,
  SeatedPallet,
} from "../../../../convex/model/stock/board";
import {
  holdsOf,
  seatsOf,
  type HeldSeat,
  type HoldRow,
  type PalletRow,
} from "../../../../convex/model/stock/assemble";

/** Areas in one part of the stock: few enough that a change sends little. */
export const PART_SIZE = 40;

export interface PlacedPallet {
  readonly pallet: BoardPallet;
  /** Where it stands, or where a place is kept for it. */
  readonly at: PlaceState;
  readonly seat: SeatedPallet;
  /** Where its planned move ends. */
  readonly target?: PlaceState | undefined;
}

export interface BoardStock {
  /** In the order of the plan. */
  readonly places: readonly PlaceState[];
  readonly byId: ReadonlyMap<string, PlaceState>;
  readonly byCode: ReadonlyMap<string, PlaceState>;
  /** Every pallet that stands somewhere or has a place kept for it. */
  readonly pallets: ReadonlyMap<string, PlacedPallet>;
  /**
   * Pallets on none of the places: somebody scanned them to a whole area that
   * has exact positions. The map cannot show them, but they are here.
   */
  readonly loose: readonly LoosePallet[];
  /** Some parts are not here yet. */
  readonly loading: boolean;
}
export type LoosePallet = Pick<SeatedPallet, "pallet" | "state" | "move">;

/** The areas of a layout, in parts that are read on their own. */
export function partsOf(layout: Pick<StockLayout, "places">): string[][] {
  const zones = [...new Set(layout.places.map((place) => place.zoneId))];
  return Array.from({ length: Math.ceil(zones.length / PART_SIZE) }, (_, i) =>
    zones.slice(i * PART_SIZE, (i + 1) * PART_SIZE),
  );
}

type Marks = Pick<StockMarks, "settings" | "counting">;
interface Kept {
  readonly key: string;
  readonly state: PlaceState;
}

const seatKey = (seat: HeldSeat) =>
  [
    seat.holdId,
    seat.c,
    seat.l,
    seat.state,
    seat.move ?? "",
    seat.pallet.id,
    seat.pallet.rev,
  ].join(":");

/** Remembers the last answer, so that unchanged places keep their identity. */
export function boardAssembler() {
  let layout: StockLayout | undefined;
  let groups: BoardPlace[][] = [];
  let kept = new Map<string, Kept>();
  let marksSeen: Marks | undefined;
  let partsSeen: readonly (StockPart | undefined)[] = [];
  let stock: BoardStock | undefined;

  const stateOf = (
    place: BoardPlace,
    holds: readonly HoldRow[],
    pallets: ReadonlyMap<string, PalletRow>,
    settings: PlaceState["settings"],
    counting: boolean,
  ): PlaceState => {
    const seats = seatsOf(place, settings, holds, pallets);
    const key = `${JSON.stringify(settings)}|${counting}|${seats.map(seatKey).join()}`;
    const before = kept.get(place.id);
    if (before?.key === key && before.state.place === place)
      return before.state;
    const state = { place, settings, counting, seats };
    kept.set(place.id, { key, state });
    return state;
  };

  return (
    next: StockLayout,
    parts: readonly (StockPart | undefined)[],
    marks: Marks | undefined,
  ): BoardStock => {
    if (next !== layout) {
      layout = next;
      kept = new Map();
      const part = new Map(
        partsOf(next).flatMap((zones, i) => zones.map((zone) => [zone, i])),
      );
      groups = [];
      for (const place of next.places)
        (groups[part.get(place.zoneId)!] ??= []).push(place);
    } else if (
      stock &&
      marks === marksSeen &&
      parts.length === partsSeen.length &&
      parts.every((part, i) => part === partsSeen[i])
    )
      return stock;

    const settings = new Map(
      marks?.settings.map(({ placeId, ...own }) => [placeId as string, own]),
    );
    const counting = new Set<string>(
      marks?.counting.filter((line) => line.still).map((line) => line.placeId),
    );
    const byId = new Map<string, PlaceState>();
    groups.forEach((places, i) => {
      const part = parts[i];
      const pallets = new Map<string, PalletRow>(
        part?.pallets.map((pallet) => [pallet.id, pallet]),
      );
      const holds = new Map<string, HoldRow[]>();
      for (const hold of part?.holds ?? []) {
        const own = holds.get(hold.zoneId);
        if (own) own.push(hold);
        else holds.set(hold.zoneId, [hold]);
      }
      for (const place of places) {
        const own = holds.get(place.zoneId) ?? [];
        byId.set(
          place.id,
          stateOf(
            place,
            holdsOf(place, place.positionId !== "", own),
            pallets,
            settings.get(place.id) ?? NOTHING_SET,
            counting.has(place.id),
          ),
        );
      }
    });
    marksSeen = marks;
    partsSeen = parts;
    const places = next.places.map((place) => byId.get(place.id)!);
    const pallets = palletsOf(places);
    stock = {
      places,
      byId,
      byCode: new Map(places.map((state) => [state.place.code, state])),
      pallets,
      loose: looseIn(parts, pallets),
      loading:
        marks === undefined ||
        parts.length < groups.length ||
        parts.some((part) => part === undefined),
    };
    return stock;
  };
}

const NOTHING_SET: PlaceState["settings"] = {};

function looseIn(
  parts: readonly (StockPart | undefined)[],
  placed: ReadonlyMap<string, PlacedPallet>,
): LoosePallet[] {
  return parts.flatMap((part) => {
    const pallets = part?.pallets.filter(({ id }) => !placed.has(id)) ?? [];
    if (!part || !pallets.length) return [];
    const holds = new Map<string, HoldRow>(
      part.holds.map((hold) => [hold.id, hold]),
    );
    // The place a move goes to is only kept free for it.
    return pallets.flatMap((pallet: PalletRow): LoosePallet[] => {
      const own = holds.get(pallet.holdId ?? "");
      if (!own) return [];
      const { move } = pallet;
      return [
        {
          pallet,
          state: own.stored ? "stored" : "reserved",
          ...(own.stored && move ? { move } : {}),
        },
      ];
    });
  });
}

function palletsOf(places: readonly PlaceState[]) {
  const found = new Map<string, PlacedPallet>();
  const targets = new Map<string, PlaceState>();
  for (const at of places)
    for (const seat of at.seats)
      if (seat.state === "target") targets.set(seat.pallet.id, at);
      else found.set(seat.pallet.id, { pallet: seat.pallet, at, seat });
  for (const [id, target] of targets) {
    const placed = found.get(id);
    if (placed) found.set(id, { ...placed, target });
  }
  return found;
}
