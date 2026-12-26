/**
 * Repeating shifts without React: the cycles to choose from, how a cycle is
 * named, and how crews share one by starting it on different days.
 */
import {
  MAX_ROSTER_CELLS,
  MAX_ROSTER_EMPLOYEES,
} from "../../../../convex/model/hr/roster";
import { patternIndex } from "../../../../convex/model/hr/shiftOptions";
import type { ShiftRow } from "./types";
import { byStart, shiftKind } from "./weekModel";

/** A shift's id, or null for a day off. */
export type Slot = string | null;

export interface SavedPattern {
  readonly id: string;
  readonly name: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly slots: readonly { readonly shiftId?: string }[];
  readonly version: number;
}
export const slotsOf = (pattern: SavedPattern): readonly Slot[] =>
  pattern.slots.map((slot) => slot.shiftId ?? null);
export const sameSlots = (a: readonly Slot[], b: readonly Slot[]) =>
  a.length === b.length && a.every((slot, index) => slot === b[index]);

/** At most two months at a time, and as many days as one command may hold. */
export const MAX_APPLY_DAYS = 62;
export const MAX_ROUND = 62;
export const MAX_CREWS = 6;
export const MAX_PEOPLE = MAX_ROSTER_EMPLOYEES;
export const daysAllowed = (people: number) =>
  Math.min(MAX_APPLY_DAYS, Math.floor(MAX_ROSTER_CELLS / Math.max(1, people)));

/** 2 day, 2 night, 2 off and 6 day, 1 off, from the shifts there are. */
export function startingPoints(
  shifts: readonly ShiftRow[],
): readonly (readonly Slot[])[] {
  const ordered = byStart(shifts);
  const night = ordered.find((s) => shiftKind(s.startTime) === "NIGHT")?.id;
  const day =
    ordered.find((s) => shiftKind(s.startTime) === "MORNING")?.id ??
    ordered.find((s) => s.id !== night)?.id;
  if (day === undefined)
    return night === undefined ? [] : [[...Array<Slot>(6).fill(night), null]];
  return [
    ...(night === undefined
      ? []
      : [[day, day, night, night, null, null] as const]),
    [...Array<Slot>(6).fill(day), null],
  ];
}

/** Runs of the same day: "กะเช้า 2 · กะดึก 2 · หยุด 2". */
export function cycleName(
  slots: readonly Slot[],
  nameOf: (slot: Slot) => string,
): string {
  const runs: { slot: Slot; count: number }[] = [];
  for (const slot of slots) {
    const last = runs.at(-1);
    if (last?.slot === slot) last.count += 1;
    else runs.push({ slot, count: 1 });
  }
  const name = runs
    .map(({ slot, count }) => `${nameOf(slot)} ${count}`)
    .join(" · ");
  return name.length > 110 ? `${name.slice(0, 109)}…` : name;
}

/** The name, numbered when another cycle already has it. */
export function freeName(
  name: string,
  patterns: readonly SavedPattern[],
): string {
  const taken = new Set(
    patterns.map((pattern) => pattern.name.toLocaleLowerCase("en")),
  );
  let free = name;
  for (let number = 2; taken.has(free.toLocaleLowerCase("en")); number += 1)
    free = `${name} (${number})`;
  return free;
}

/** The next choice for a day of my own cycle: each shift, then a day off. */
export function nextSlot(slot: Slot, shifts: readonly ShiftRow[]): Slot {
  const choices: readonly Slot[] = [...byStart(shifts).map((s) => s.id), null];
  return choices[(choices.indexOf(slot) + 1) % choices.length]!;
}

/** One crew per shift and one more to rest, or one crew that all work alike. */
export function usualCrews(slots: readonly Slot[]): number {
  const shifts = new Set(slots.filter((slot) => slot !== null));
  if (shifts.size < 2) return 1;
  return Math.min(MAX_CREWS, shifts.size + (slots.includes(null) ? 1 : 0));
}

/** Crews spread evenly over one round of the cycle. */
export const shiftByOf = (crew: number, crews: number, round: number) =>
  Math.round((crew * round) / crews) % round;

/** What a crew does on a date. Slot 1 falls on `anchor` for the first crew. */
export const slotOn = (
  slots: readonly Slot[],
  anchor: string,
  date: string,
  shiftBy: number,
): Slot => slots[patternIndex(slots.length, anchor, date, shiftBy)]!;

export const crewLetter = (crew: number) => String.fromCharCode(65 + crew);

/** Deal people over the crews in the order of the list. */
export const dealt = (
  people: readonly { readonly id: string }[],
  crews: number,
): ReadonlyMap<string, number> =>
  new Map(people.map((person, index) => [person.id, index % crews]));

/** Left out. The stop after the last crew, before the first again. */
export const OUT = -1;
export const nextCrew = (crew: number, crews: number) =>
  crew === OUT ? 0 : crew + 1 < crews ? crew + 1 : OUT;
