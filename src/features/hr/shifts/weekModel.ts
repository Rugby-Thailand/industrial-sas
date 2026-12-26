/**
 * The week of shifts without React: which days a week has, what a day reads
 * as, which days a tap means, and how a change and its Undo become commands.
 */
import { addDays } from "../format";
import type {
  Assignment,
  AssignedShift,
  CellLock,
  RosterAnswer,
  RosterCell,
  RosterPerson,
  ShiftRow,
} from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The Monday of the week a date is in, or null when it is not a date. */
export function weekStart(date: string): string | null {
  if (!DATE.test(date)) return null;
  const value = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(value.getTime())) return null;
  if (value.toISOString().slice(0, 10) !== date) return null;
  return addDays(date, -((value.getUTCDay() + 6) % 7));
}

export const monthOf = (date: string) => date.slice(0, 7);
export const cellKey = (employeeId: string, date: string) =>
  `${employeeId}:${date}`;

/** Sun from 04:00, half sun from noon, moon from 18:00. */
export type ShiftKind = "MORNING" | "AFTERNOON" | "NIGHT";
export function shiftKind(startTime: string): ShiftKind {
  const hour = Number(startTime.slice(0, 2));
  if (hour >= 4 && hour < 12) return "MORNING";
  return hour >= 12 && hour < 18 ? "AFTERNOON" : "NIGHT";
}

/** Shifts in the order of the day. */
export const byStart = (shifts: readonly ShiftRow[]): readonly ShiftRow[] =>
  [...shifts].sort((a, b) => a.startTime.localeCompare(b.startTime));

export interface Hours {
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
}
/** What a day reads as in the grid. */
export type Mark =
  | {
      readonly kind: "SHIFT";
      readonly shift: Pick<ShiftRow, "code" | "name" | "color"> & Hours;
    }
  /** Weekly hours that are no named shift. */
  | { readonly kind: "USUAL"; readonly hours: Hours }
  | { readonly kind: "OFF" }
  | { readonly kind: "HOLIDAY"; readonly name: string }
  | { readonly kind: "LEAVE" }
  | { readonly kind: "NONE" };

const sameHours = (a: Hours, b: Hours) =>
  a.startTime === b.startTime &&
  a.endTime === b.endTime &&
  a.endsNextDay === b.endsNextDay;

/**
 * A recorded day reads as the plan it was worked with. Weekly hours equal to
 * a named shift read as that shift, so the same hours never look different.
 */
export function markOf(cell: RosterCell, shifts: readonly ShiftRow[]): Mark {
  const { plan, assignment, lock } = cell;
  if (lock === "NOT_EMPLOYED" || lock === "EMPLOYEE_SITE_MISMATCH")
    return { kind: "NONE" };
  if (lock === "LEAVE_CLAIMED") return { kind: "LEAVE" };
  if (plan.reason === "HOLIDAY")
    return { kind: "HOLIDAY", name: plan.holidayName ?? "" };
  if (plan.kind !== "SCHEDULED") return { kind: "OFF" };
  const hours: Hours = {
    startTime: plan.startTime ?? "",
    endTime: plan.endTime ?? "",
    endsNextDay: plan.endsNextDay ?? false,
  };
  if (assignment?.kind === "SHIFT" && sameHours(assignment, hours))
    return { kind: "SHIFT", shift: assignment };
  const active = shifts.filter((shift) => shift.status === "ACTIVE");
  const named =
    active.find(
      (shift) => shift.code === plan.shiftCode && sameHours(shift, hours),
    ) ?? active.find((shift) => sameHours(shift, hours));
  return named === undefined
    ? { kind: "USUAL", hours }
    : { kind: "SHIFT", shift: named };
}

/** The hours a mark stands for, or null on a day nobody works. */
export const hoursOf = (mark: Mark): Hours | null =>
  mark.kind === "SHIFT"
    ? mark.shift
    : mark.kind === "USUAL"
      ? mark.hours
      : null;

/** Which kinds of icon need words beside them to stay apart. */
export interface Lettering {
  /** The shift's short code: this icon stands for more than one thing. */
  readonly codes: ReadonlySet<ShiftKind>;
  /** The start time: people's usual hours differ from each other. */
  readonly hours: ReadonlySet<ShiftKind>;
}
/**
 * Icons repeat when a workplace has several shifts of one kind, so then the
 * short code is always written. Usual hours have no code: alone they stay
 * bare beside coded shifts, and tell each other apart by their start.
 */
export function letteringOf(
  marks: readonly Mark[],
  shifts: readonly ShiftRow[],
): Lettering {
  const named = new Map<ShiftKind, Set<string>>();
  const usual = new Map<ShiftKind, Set<string>>();
  const add = (
    known: Map<ShiftKind, Set<string>>,
    startTime: string,
    value: string,
  ) => {
    const kind = shiftKind(startTime);
    known.set(kind, (known.get(kind) ?? new Set()).add(value));
  };
  for (const shift of shifts)
    if (shift.status === "ACTIVE") add(named, shift.startTime, shift.code);
  for (const mark of marks) {
    if (mark.kind === "SHIFT")
      add(named, mark.shift.startTime, mark.shift.code);
    if (mark.kind === "USUAL")
      add(
        usual,
        mark.hours.startTime,
        `${mark.hours.startTime}–${mark.hours.endTime}`,
      );
  }
  return {
    codes: new Set(
      [...named].flatMap(([kind, codes]) =>
        codes.size + (usual.has(kind) ? 1 : 0) > 1 ? [kind] : [],
      ),
    ),
    hours: new Set(
      [...usual].flatMap(([kind, hours]) => (hours.size > 1 ? [kind] : [])),
    ),
  };
}

/** What to write beside a mark's icon, if anything. */
export function letterOf(mark: Mark, lettering: Lettering): string | null {
  if (mark.kind === "SHIFT")
    return lettering.codes.has(shiftKind(mark.shift.startTime))
      ? mark.shift.code
      : null;
  if (mark.kind === "USUAL")
    return lettering.hours.has(shiftKind(mark.hours.startTime))
      ? mark.hours.startTime
      : null;
  return null;
}

/** A company holiday keeps everybody off whatever shift is set on it. */
export type Closed = CellLock | "HOLIDAY";
export const closedBy = (cell: RosterCell): Closed | null =>
  cell.lock ?? (cell.plan.reason === "HOLIDAY" ? "HOLIDAY" : null);

/* Names -------------------------------------------------------------------- */

/** First name and an initial: "Somchai K.", "สมชาย ก.". */
export function shortName(name: string): string {
  const words = name
    .replace(/\([^)]*\)/gu, " ")
    .trim()
    .split(/\s+/u);
  const last = words.length > 1 ? words.at(-1)! : "";
  const letter = /^[\p{L}]/u.test(last)
    ? // A leading Thai vowel such as เ is written first but is no initial.
      /^[\u0E40-\u0E44]/u.test(last)
      ? last.match(/[ก-ฮ]/u)?.[0]
      : last[0]
    : undefined;
  return letter === undefined
    ? words.join(" ")
    : `${words[0]} ${letter.toLocaleUpperCase("en")}.`;
}

/** Two people who would read the same also show their employee code. */
export function rowNames(
  people: readonly Pick<RosterPerson, "id" | "code" | "displayName">[],
): ReadonlyMap<string, { readonly name: string; readonly code?: string }> {
  const seen = new Map<string, number>();
  for (const person of people) {
    const name = shortName(person.displayName);
    seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  return new Map(
    people.map((person) => {
      const name = shortName(person.displayName);
      return [
        person.id,
        seen.get(name)! > 1 ? { name, code: person.code } : { name },
      ];
    }),
  );
}

/* Choosing days ------------------------------------------------------------ */

/** A chosen day as it was when it was tapped. */
export interface Picked {
  readonly employeeId: string;
  readonly date: string;
  readonly revision: number;
  readonly before: Assignment;
}
export type Selection = ReadonlyMap<string, Picked>;

export const pickedOf = (employeeId: string, cell: RosterCell): Picked => ({
  employeeId,
  date: cell.date,
  revision: cell.revision,
  before: cell.assignment,
});

const openCells = (person: RosterPerson) =>
  person.cells
    .filter((cell) => closedBy(cell) === null)
    .map((cell) => pickedOf(person.id, cell));

/** A name means that person's working days; with none, every open day. */
export function daysOfPerson(person: RosterPerson): readonly Picked[] {
  const working = person.cells
    .filter((cell) => closedBy(cell) === null && cell.plan.kind === "SCHEDULED")
    .map((cell) => pickedOf(person.id, cell));
  return working.length > 0 ? working : openCells(person);
}

/** A date means that day for everybody who can be changed. */
export const peopleOnDate = (
  people: readonly RosterPerson[],
  date: string,
): readonly Picked[] =>
  people.flatMap((person) =>
    openCells(person).filter((cell) => cell.date === date),
  );

/** Add the days, or take them out when every one is already chosen. */
export function toggleDays(
  current: Selection,
  days: readonly Picked[],
): Selection {
  const next = new Map(current);
  const all = days.every((day) => next.has(cellKey(day.employeeId, day.date)));
  for (const day of days) {
    const key = cellKey(day.employeeId, day.date);
    if (all) next.delete(key);
    else if (!next.has(key)) next.set(key, day);
  }
  return next;
}

/** The chosen days that can still be changed, for people on this page. */
export function stillOpen(
  selection: Selection,
  people: readonly RosterPerson[],
): Selection {
  const closed = new Set(
    people.flatMap((person) =>
      person.cells
        .filter((cell) => closedBy(cell) !== null)
        .map((cell) => cellKey(person.id, cell.date)),
    ),
  );
  if (![...selection.keys()].some((key) => closed.has(key))) return selection;
  return new Map([...selection].filter(([key]) => !closed.has(key)));
}

/** The same days with what the server says about them now. */
export function observedAgain(
  selection: Selection,
  people: readonly RosterPerson[],
): Selection {
  const now = new Map(
    people.flatMap((person) =>
      openCells(person).map(
        (cell) => [cellKey(cell.employeeId, cell.date), cell] as const,
      ),
    ),
  );
  return new Map(
    [...selection].map(([key, picked]) => [key, now.get(key) ?? picked]),
  );
}

/* Commands ----------------------------------------------------------------- */

export type Target =
  | { readonly kind: "OFF" }
  /** Back to the person's weekly hours. */
  | { readonly kind: "CLEAR" }
  | {
      readonly kind: "SHIFT";
      readonly shiftId: string;
      readonly expectedShiftVersion: number;
    };

export interface CommandCell {
  readonly employeeId: string;
  readonly date: string;
  readonly expectedRevision: number;
}
export interface Command {
  readonly action: Target;
  readonly cells: readonly CommandCell[];
}

const byMonth = <Cell extends { readonly date: string }>(
  cells: readonly Cell[],
): readonly (readonly [string, readonly Cell[]])[] => {
  const months = new Map<string, Cell[]>();
  for (const cell of cells)
    months.set(monthOf(cell.date), [
      ...(months.get(monthOf(cell.date)) ?? []),
      cell,
    ]);
  return [...months].sort(([a], [b]) => a.localeCompare(b));
};

/** One command per month: the server refuses days of two months together. */
export const commandsFor = (
  action: Target,
  cells: readonly Picked[],
): readonly Command[] =>
  byMonth(cells).map(([, days]) => ({
    action,
    cells: days.map(({ employeeId, date, revision }) => ({
      employeeId,
      date,
      expectedRevision: revision,
    })),
  }));

/** A saved day: what it was, and the revision our change gave it. */
export interface Changed extends Picked {
  readonly after: number;
}
export type LeftReason = "CHANGED" | "SHIFT_EDITED" | "LOCKED";
export interface LeftDay {
  readonly employeeId: string;
  readonly date: string;
  readonly why: LeftReason;
}

const targetBefore = (before: Assignment): Target | null => {
  if (before === null) return { kind: "CLEAR" };
  if (before.kind === "OFF") return { kind: "OFF" };
  return before.shiftId === undefined
    ? null
    : {
        kind: "SHIFT",
        shiftId: before.shiftId,
        expectedShiftVersion: before.version,
      };
};

/**
 * Undo as commands: the days of one month that were the same before go
 * together. A day somebody changed since, or whose old shift was edited or
 * switched off, is left as it is and named.
 */
export function undoCommands(
  changed: readonly Changed[],
  people: readonly RosterPerson[],
  shifts: readonly ShiftRow[],
): {
  readonly commands: readonly Command[];
  readonly left: readonly LeftDay[];
} {
  const live = new Map(
    people.flatMap((person) =>
      person.cells.map(
        (cell) => [cellKey(person.id, cell.date), cell] as const,
      ),
    ),
  );
  const usable = (shift: AssignedShift) =>
    shifts.some(
      (row) =>
        row.id === shift.shiftId &&
        row.version === shift.version &&
        row.status === "ACTIVE",
    );
  const left: LeftDay[] = [];
  const groups = new Map<string, { action: Target; cells: Changed[] }>();
  for (const day of changed) {
    const { employeeId, date, before } = day;
    const now = live.get(cellKey(employeeId, date));
    const action = targetBefore(before);
    if (now !== undefined && now.revision !== day.after)
      left.push({ employeeId, date, why: "CHANGED" });
    else if (action === null || (before?.kind === "SHIFT" && !usable(before)))
      left.push({ employeeId, date, why: "SHIFT_EDITED" });
    else {
      const key = `${monthOf(date)}|${JSON.stringify(action)}`;
      const group = groups.get(key) ?? { action, cells: [] };
      group.cells.push(day);
      groups.set(key, group);
    }
  }
  return {
    left,
    commands: [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, { action, cells }]) => ({
        action,
        cells: cells.map(({ employeeId, date, after }) => ({
          employeeId,
          date,
          expectedRevision: after,
        })),
      })),
  };
}

/* Counts ------------------------------------------------------------------- */

export interface CountRow {
  readonly key: string;
  readonly mark: Mark;
  /** People planned on each day, in the order of the week. */
  readonly days: readonly number[];
}

const MAX_IDLE_ROWS = 6;
/**
 * People per shift and day. It is only true when everybody in the chosen
 * department is on the page, so anything less answers null and shows none.
 */
export function countPeople(
  answer: Pick<RosterAnswer, "page" | "dates" | "shifts" | "isDone">,
  whole: boolean,
): readonly CountRow[] | null {
  if (!whole || !answer.isDone) return null;
  const rows = new Map<string, { mark: Mark; days: number[] }>();
  const rowFor = (mark: Mark) => {
    const hours = hoursOf(mark);
    if (hours === null) return null;
    const key =
      mark.kind === "SHIFT"
        ? `shift ${mark.shift.code}`
        : `usual ${hours.startTime}-${hours.endTime}`;
    const row = rows.get(key) ?? { mark, days: answer.dates.map(() => 0) };
    rows.set(key, row);
    return row;
  };
  const active = answer.shifts.filter((shift) => shift.status === "ACTIVE");
  if (active.length <= MAX_IDLE_ROWS)
    for (const shift of active) rowFor({ kind: "SHIFT", shift });
  for (const person of answer.page)
    person.cells.forEach((cell, index) => {
      const row = rowFor(markOf(cell, answer.shifts));
      if (row !== null) row.days[index]! += 1;
    });
  return [...rows]
    .map(([key, row]) => ({ key, ...row }))
    .sort((a, b) =>
      `${hoursOf(a.mark)!.startTime} ${a.key}`.localeCompare(
        `${hoursOf(b.mark)!.startTime} ${b.key}`,
      ),
    );
}
