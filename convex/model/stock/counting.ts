/**
 * The rules of a stock count: which places are due, what should stand in a
 * place, what a counted place says and what an approval may still change.
 */
import type { IsoDate } from "../hr/calendar";
import { dayNumber } from "../hr/calendar";
import type { BoardPallet, PlaceState, SeatedPallet } from "./board";
import { freeSeats, hasBoards } from "./fit";
import { COUNT_REASONS } from "./reasons";

/** Places one change adds to a count, or sends back to be counted again. */
export const COUNT_PART = 300;
/**
 * Most places of one count. Closing it writes each of its lines, and undoing
 * that writes them again, which has to fit in one change.
 */
export const MAX_COUNT_PLACES = 600;

/** Why a count differs from the system, as codes. */
type CountReason = (typeof COUNT_REASONS)[number];
export const isCountReason = (reason: string): reason is CountReason =>
  (COUNT_REASONS as readonly string[]).includes(reason);

/**
 * One approval is one entry in the book, whatever its places say. The entry
 * keeps every reason somebody knew, once.
 */
export function joinReasons(
  reasons: readonly (string | undefined)[],
): string | undefined {
  const known = COUNT_REASONS.filter(
    (reason) => reason !== "NOT_KNOWN" && reasons.includes(reason),
  );
  return known.length ? known.join(",") : undefined;
}
/** The reasons of an entry; what somebody typed stays as it is. */
export function splitReasons(reason: string): readonly string[] {
  const codes = reason.split(",");
  return codes.every(isCountReason) ? codes : [reason];
}

/** Places a count of what is due starts with. */
const LONGEST = 12;

interface DuePlace {
  readonly placeId: string;
  /** Days since it was counted. Null: never. */
  readonly days: number | null;
}

/** Places with stock that were never counted or not for a while. */
export function dueOf(
  places: readonly { readonly placeId: string; readonly countedOn?: IsoDate }[],
  today: IsoDate,
  everyDays: number,
): { due: DuePlace[]; longest: DuePlace[] } {
  const now = dayNumber(today)!;
  const due = places
    .map(({ placeId, countedOn }): DuePlace => ({
      placeId,
      days: countedOn === undefined ? null : now - dayNumber(countedOn)!,
    }))
    .filter(({ days }) => days === null || days >= everyDays);
  // A place nobody ever counted has waited longest of all.
  const waited = ({ days }: DuePlace) => days ?? Infinity;
  const longest = [...due]
    .sort((a, b) =>
      waited(a) === waited(b) ? 0 : waited(a) > waited(b) ? -1 : 1,
    )
    .slice(0, LONGEST);
  return { due, longest };
}

/** What should stand here now, in the order somebody sees it: top first. */
export const expectedIn = (state: Pick<PlaceState, "seats">): BoardPallet[] =>
  state.seats
    .filter((seat) => seat.state === "stored" && seat.move !== "moving")
    .sort((a, b) => b.l - a.l || a.c - b.c)
    .map(({ pallet }) => pallet);

interface Marks {
  readonly missing: readonly string[];
  readonly found: readonly string[];
}
export const differs = ({ missing, found }: Marks) =>
  missing.length > 0 || found.length > 0;

/** From what somebody scanned to what is missing and what was found. */
export const marksOf = (
  expected: readonly string[],
  seen: readonly string[],
): Marks => ({
  missing: expected.filter((id) => !seen.includes(id)),
  found: [...new Set(seen)].filter((id) => !expected.includes(id)),
});

/** The place once these pallets are gone and the stacks have come down. */
export function without(
  state: PlaceState,
  gone: readonly string[],
): PlaceState {
  const kept = state.seats.filter(
    (seat) => seat.state !== "stored" || !gone.includes(seat.pallet.id),
  );
  if (hasBoards(state.place) || kept.length === state.seats.length)
    return { ...state, seats: kept };
  const levels = new Map<number, number>();
  const seats = [...kept]
    .sort((a, b) => a.l - b.l)
    .map((seat): SeatedPallet => {
      if (seat.state === "target") return seat;
      const l = levels.get(seat.c) ?? 0;
      levels.set(seat.c, l + 1);
      return { ...seat, l };
    });
  return { ...state, seats };
}

/** Is there a position for every pallet found here? */
export const roomForFound = (
  state: PlaceState,
  missing: readonly string[],
  found: number,
) => freeSeats(without(state, missing)).length >= found;

interface CountedLine extends Marks {
  readonly active: boolean;
  readonly countedBy?: string | undefined;
  readonly reason?: string | undefined;
}

/** The places of a count that an approval still has to correct. */
export const toApprove = <T extends CountedLine>(lines: readonly T[]) =>
  lines.filter((line) => line.active && differs(line));

/**
 * The places one change corrects: as many as stay within what a change may
 * touch, in the order they were counted. Always at least one.
 */
export function nextPart<T extends Marks>(
  lines: readonly T[],
  limits: { readonly pallets: number; readonly places: number },
): T[] {
  const part: T[] = [];
  let pallets = 0;
  let places = 0;
  for (const line of lines) {
    pallets += line.missing.length + line.found.length;
    // A pallet found here may come from a place of its own.
    places += 1 + line.found.length;
    if (part.length && (pallets > limits.pallets || places > limits.places))
      break;
    part.push(line);
  }
  return part;
}

/** How many pallets these places miss, and how many others stand there. */
export function totalsOf(
  lines: readonly {
    readonly missing: readonly string[];
    readonly found: readonly string[];
  }[],
) {
  const total = (key: "missing" | "found") =>
    lines.reduce((sum, line) => sum + line[key].length, 0);
  return { missing: total("missing"), found: total("found") };
}
