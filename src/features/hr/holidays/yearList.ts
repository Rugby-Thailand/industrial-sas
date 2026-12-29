import { isIsoDate } from "../../../../convex/model/hr/calendar";
import {
  isRestDay,
  mayMove,
  OFFICE_WEEK,
  PUBLIC_HOLIDAYS,
  publicDate,
  substituteDay,
  type PublicHoliday,
  type WorkWeek,
} from "../../../../convex/model/hr/thaiHolidays";

/** A workplace's holiday as it is saved. */
export interface Holiday {
  readonly id: string;
  readonly date: string;
  readonly name: string;
  readonly nameEn?: string | null;
  readonly type?: "PUBLIC" | "COMPANY" | "SPECIAL" | null;
  readonly workBasisPoints?: number | null;
  readonly overtimeBasisPoints?: number | null;
}

/** One line of the list somebody is making. */
export interface ListDay {
  readonly key: string;
  /** Saved for this year, taken from last year, a public one, or typed here. */
  readonly source: "SAVED" | "LAST" | "PUBLIC" | "OWN";
  /** Which public holiday it is, if any. */
  readonly kind?: string;
  readonly on: boolean;
  /** The holiday's own day; empty while nobody has said when it is. */
  readonly base: string;
  /**
   * A working day stands in for it. Null while nobody has said: then only when
   * nobody works on the day itself.
   */
  readonly move: boolean | null;
  readonly name: string;
  readonly nameEn: string;
  readonly type: "PUBLIC" | "COMPANY" | "SPECIAL";
}

const STANDS_IN = /ชดเชย|substitut|in lieu/iu;
const usual = (holiday: PublicHoliday) => holiday.unusual === undefined;

/**
 * Where each line falls. Lines on a day off that move take the next working
 * day no other line has, in the order of their dates; a line that is not
 * chosen shows where it would go.
 */
export function placed(
  days: readonly ListDay[],
  week: WorkWeek,
): ReadonlyMap<string, string> {
  const dates = new Map<string, string>();
  const taken = new Set<string>();
  const moves = (day: ListDay) =>
    isIsoDate(day.base) &&
    (day.move ?? isRestDay(day.base, week)) &&
    mayMove(day.base, week);
  for (const day of days)
    if (!moves(day)) {
      dates.set(day.key, day.base);
      if (day.on) taken.add(day.base);
    }
  for (const day of [...days]
    .filter(moves)
    .sort(
      (a, b) => Number(b.on) - Number(a.on) || (a.base < b.base ? -1 : 1),
    )) {
    const date = substituteDay(day.base, week, taken) ?? day.base;
    dates.set(day.key, date);
    if (day.on) taken.add(date);
  }
  return dates;
}

const publicDay = (holiday: PublicHoliday, year: number): ListDay => ({
  key: holiday.key,
  source: "PUBLIC",
  kind: holiday.key,
  on: false,
  base: publicDate(holiday, year) ?? "",
  move: null,
  name: holiday.th,
  nameEn: holiday.en,
  type: "PUBLIC",
});

/** Which public holiday each saved one is: by its word, its day or its substitute day. */
function kindsOf(
  holidays: readonly Holiday[],
  year: number,
): ReadonlyMap<string, PublicHoliday> {
  const kinds = new Map<string, PublicHoliday>();
  const left = new Set(PUBLIC_HOLIDAYS);
  const claim = (match: (item: Holiday, kind: PublicHoliday) => boolean) => {
    for (const item of holidays) {
      if (kinds.has(item.id)) continue;
      const kind = [...left].find((one) => match(item, one));
      if (kind === undefined) continue;
      kinds.set(item.id, kind);
      left.delete(kind);
    }
  };
  const words = (item: Holiday) => `${item.name} ${item.nameEn ?? ""}`;
  claim((item, kind) => kind.words?.test(words(item)) === true);
  claim((item, kind) => publicDate(kind, year) === item.date);
  claim(
    (item, kind) =>
      STANDS_IN.test(words(item)) &&
      (item.name.includes(kind.th) || words(item).includes(kind.en)),
  );
  const usualDays = placed(
    PUBLIC_HOLIDAYS.filter(usual).map((one) => ({
      ...publicDay(one, year),
      on: true,
    })),
    OFFICE_WEEK,
  );
  claim((item, kind) => usualDays.get(kind.key) === item.date);
  return kinds;
}

const sortDate = (day: ListDay, year: number) =>
  day.base ||
  `${year}-${PUBLIC_HOLIDAYS.find((one) => one.key === day.kind)?.day ?? "12-31"}`;

/**
 * Everything the year could hold, in order: what is saved, last year's
 * holidays on this year's dates, then the public ones missing from both. What
 * is saved is chosen; an empty year starts as last year was, and without a
 * last year with the usual public holidays.
 */
export function startList(
  year: number,
  saved: readonly Holiday[],
  last: readonly Holiday[],
): readonly ListDay[] {
  const savedKinds = kindsOf(saved, year);
  const lastKinds = kindsOf(last, year - 1);
  const have = new Set([...savedKinds.values()].map((kind) => kind.key));
  const days: ListDay[] = saved.map((item) => {
    const kind = savedKinds.get(item.id)?.key;
    return {
      key: item.id,
      source: "SAVED",
      ...(kind === undefined ? {} : { kind }),
      on: true,
      base: item.date,
      move: false,
      name: item.name,
      nameEn: item.nameEn ?? "",
      type: item.type ?? (kind === undefined ? "COMPANY" : "PUBLIC"),
    };
  });
  for (const item of last) {
    const kind = lastKinds.get(item.id);
    if (kind !== undefined) {
      if (have.has(kind.key)) continue;
      have.add(kind.key);
      const day = publicDay(kind, year);
      // The company's own words, unless they speak of last year's substitute.
      days.push({
        ...day,
        source: "LAST",
        ...(STANDS_IN.test(`${item.name} ${item.nameEn ?? ""}`)
          ? {}
          : { name: item.name, nameEn: item.nameEn ?? "" }),
      });
      continue;
    }
    const date = `${year}${item.date.slice(4)}`;
    if (saved.some((one) => one.date === date || one.name === item.name))
      continue;
    days.push({
      key: item.id,
      source: "LAST",
      on: false,
      // 29 February has no date in most years.
      base: isIsoDate(date) ? date : "",
      move: null,
      name: item.name,
      nameEn: item.nameEn ?? "",
      type: item.type ?? "COMPANY",
    });
  }
  for (const kind of PUBLIC_HOLIDAYS)
    if (!have.has(kind.key)) days.push(publicDay(kind, year));
  days.sort((a, b) => (sortDate(a, year) < sortDate(b, year) ? -1 : 1));
  return saved.length > 0
    ? days
    : chooseFrom(days, last.length > 0 ? "LAST" : "PUBLIC");
}

/** The two quick starts: as last year, or the usual public holidays. */
export type Start = "LAST" | "PUBLIC";
const startsWith = (day: ListDay, start: Start) =>
  day.source === "SAVED" ||
  day.source === "OWN" ||
  (start === "LAST"
    ? day.source === "LAST"
    : PUBLIC_HOLIDAYS.some((one) => one.key === day.kind && usual(one)));
export const chooseFrom = (
  days: readonly ListDay[],
  start: Start,
): readonly ListDay[] =>
  days.map((day) => ({ ...day, on: startsWith(day, start) }));
export const isStart = (days: readonly ListDay[], start: Start): boolean =>
  days.every((day) => day.on === startsWith(day, start));

/** Different dates that are chosen: what the law counts. */
export const countDays = (days: readonly ListDay[], week: WorkWeek): number => {
  const dates = placed(days, week);
  return new Set(
    days.flatMap((day) => {
      const date = dates.get(day.key)!;
      return day.on && date !== "" ? [date] : [];
    }),
  ).size;
};

export type Problem =
  | { readonly kind: "DATE" | "NAME" | "YEAR"; readonly day: ListDay }
  | { readonly kind: "TWICE"; readonly day: ListDay; readonly date: string };

/** The first thing to put right before the list can be saved. */
export function problemOf(
  days: readonly ListDay[],
  year: number,
  week: WorkWeek,
): Problem | null {
  const dates = placed(days, week);
  const seen = new Set<string>();
  for (const day of days) {
    if (!day.on) continue;
    const date = dates.get(day.key)!;
    if (day.name.trim() === "") return { kind: "NAME", day };
    if (!isIsoDate(date)) return { kind: "DATE", day };
    if (!date.startsWith(`${year}-`)) return { kind: "YEAR", day };
    if (seen.has(date)) return { kind: "TWICE", day, date };
    seen.add(date);
  }
  return null;
}

/** The name on the day that stands in for the holiday. */
export const standInName = (name: string, nameEn: string) => ({
  name: STANDS_IN.test(name) ? name : `ชดเชย${name}`,
  nameEn:
    nameEn === "" || STANDS_IN.test(nameEn) ? nameEn : `${nameEn} (substitute)`,
});

/** The chosen lines as they are saved. */
export function daysToSave(days: readonly ListDay[], week: WorkWeek) {
  const dates = placed(days, week);
  return days
    .filter((day) => day.on)
    .map((day) => {
      const date = dates.get(day.key)!;
      const { name, nameEn } =
        date === day.base ? day : standInName(day.name.trim(), day.nameEn);
      return {
        date,
        name: name.trim(),
        ...(nameEn.trim() === "" ? {} : { nameEn: nameEn.trim() }),
        type: day.type,
      };
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const nameIn = (
  locale: string,
  holiday: { readonly name: string; readonly nameEn?: string | null },
): string => (locale === "en" && holiday.nameEn) || holiday.name;
