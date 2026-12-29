/**
 * Many made-up people over three years, against a second, much simpler
 * calculation of what each of them must have. The numbers come from a fixed
 * seed, so a failure names a company that fails again.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as leave from "../../../convex/hr/leave";
import * as leaveRules from "../../../convex/hr/leaveRules";
import * as leaveUsed from "../../../convex/hr/leaveUsed";
import * as policies from "../../../convex/hr/policies";
import { addDays, isoWeekday } from "../../../convex/model/hr/calendar";
import { annualPeriod } from "../../../convex/model/hr/policy";
import { saved } from "../../fixtures/hr-backend";
import {
  ledgerAddsUp,
  LEAVE_LAW,
  leaveWorld,
  setLeaveDay,
} from "../../fixtures/hr-leave";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

const COMPANIES = 24;
const PEOPLE = 6;
const TYPES = ["ANNUAL", "PERSONAL", "SICK"] as const;
type Type = (typeof TYPES)[number];

/** A small random generator (mulberry32) that a seed repeats exactly. */
function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const whole = (from: number, to: number) =>
    from + Math.floor(next() * (to - from + 1));
  return {
    whole,
    chance: (share: number) => next() < share,
    pick: <T>(items: readonly T[]) => items[whole(0, items.length - 1)]!,
  };
}

interface Rule {
  readonly from: string;
  readonly annual: number;
  readonly personal: number;
}
interface Typed {
  readonly asOf: string;
  readonly granted: number;
  /** Annual days of the year itself, without those of earlier years. */
  readonly own: number;
  /** Used, and booked in the old system. */
  readonly gone: number;
}
interface Asked {
  readonly type: Type;
  readonly dates: readonly string[];
  readonly id: string;
  status: "PENDING" | "APPROVED" | "WITHDRAWN";
}
interface Person {
  readonly subject: string;
  readonly id: Id<"hrEmployees">;
  readonly hired: string;
  work: { startDate: string; endDate?: string }[];
  readonly typed: Record<Type, Typed[]>;
  /** What HR said was used before the first day; dropped when that moves. */
  counted: Partial<Record<Type, number>>;
  /** Annual days of earlier years that HR added to what was there. */
  added: number;
  readonly asked: Asked[];
}
interface Year {
  readonly start: string;
  readonly end: string;
  readonly eligible: boolean;
}

const yearOf = (type: Type, person: Person, date: string): Year =>
  type === "ANNUAL"
    ? annualPeriod(person.hired, date)
    : {
        start: `${date.slice(0, 4)}-01-01`,
        end: `${date.slice(0, 4)}-12-31`,
        eligible: true,
      };
const worked = ({ work }: Pick<Person, "work">, from: string, to: string) =>
  work.some(
    ({ startDate, endDate }) =>
      startDate <= to && (endDate === undefined || endDate >= from),
  );
const worksOn = (person: Person, date: string) => worked(person, date, date);
const earlier = (a: string, b: string) => (a < b ? a : b);
const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0);

/** Days of one type the person asked for in a year and did not take back. */
const askedIn = (person: Person, type: Type, year: Year) =>
  sum(
    person.asked
      .filter(
        (row) =>
          row.type === type &&
          row.status !== "WITHDRAWN" &&
          row.dates[0]! >= year.start &&
          row.dates[0]! <= year.end,
      )
      .map((row) => row.dates.length),
  );

/** What must be left today, worked out from the start without any ledger. */
function mustHave(
  person: Person,
  type: "ANNUAL" | "PERSONAL",
  rules: readonly Rule[],
  today: string,
) {
  const [first] = rules;
  const day = type === "ANNUAL" ? "annual" : "personal";
  const typedIn = (year: Year) =>
    person.typed[type].find(
      (row) => row.asOf >= year.start && row.asOf <= year.end,
    );
  const rate = (year: Year) => {
    if (type === "ANNUAL" && !year.eligible) return 0;
    const until = earlier(year.end, today);
    return (rules.filter((rule) => rule.from <= until).at(-1) ?? first!)[day];
  };
  let year = yearOf(
    type,
    person,
    first!.from > person.hired ? first!.from : person.hired,
  );
  // Years typed before the rules began pass on what is left of them.
  let carried = 0;
  let least = 0;
  if (type === "ANNUAL")
    for (const row of person.typed.ANNUAL)
      if (row.asOf < year.start) {
        const more = Math.max(0, carried - (row.granted - row.own));
        carried = row.granted - row.gone + more;
        least = row.own;
      }
  for (let opening = true; ; opening = false) {
    const row = opening ? typedIn(year) : undefined;
    const base = !worked(person, year.start, year.end)
      ? 0
      : Math.max(
          rate(year),
          row?.own ?? 0,
          // What HR typed for this very year is the newer word.
          type === "ANNUAL" && row === undefined && year.eligible ? least : 0,
        );
    const extra = row === undefined ? 0 : row.granted - row.own;
    const gone = opening ? (person.counted[type] ?? row?.gone ?? 0) : 0;
    carried =
      base +
      (type === "ANNUAL" ? Math.max(carried, extra) : 0) +
      (opening && type === "ANNUAL" ? person.added : 0) -
      gone -
      askedIn(person, type, year);
    least = base;
    if (today <= year.end) return carried;
    if (type === "PERSONAL") carried = 0;
    year = yearOf(type, person, addDays(year.end, 1));
  }
}

/** The first day when days before it may be missing in today's balance. */
function notCounted(
  person: Person,
  type: Type,
  rules: readonly Rule[],
  today: string,
) {
  const start = rules[0]!.from;
  const first = yearOf(
    type,
    person,
    start > person.hired ? start : person.hired,
  );
  const now = yearOf(type, person, today);
  const dayBefore = addDays(start, -1);
  const typed = person.typed[type].find((row) => row.asOf >= first.start);
  return first.start < start &&
    worked(person, first.start, dayBefore) &&
    first.eligible &&
    person.counted[type] === undefined &&
    typed?.asOf !== dayBefore &&
    // Unused annual days take the doubt into the next year with them.
    (now.start === first.start ||
      (type === "ANNUAL" && now.start === addDays(first.end, 1)))
    ? start
    : null;
}

async function company(seed: number) {
  const random = dice(seed);
  const f = await leaveWorld({
    "hr/leave": leave,
    "hr/leaveRules": leaveRules,
    "hr/leaveUsed": leaveUsed,
    "hr/policies": policies,
  });
  const planned = addDays("2026-12-01", random.whole(0, 60));
  let today = addDays(planned, -random.whole(0, 20));
  setLeaveDay(today);

  /** Somebody hired up to four years before the start or a year after it. */
  const hire = async (index: number, typing: boolean): Promise<Person> => {
    const hired = addDays(planned, random.whole(-1500, typing ? -30 : 365));
    const work: Person["work"] = [{ startDate: hired }];
    // Some went away for a while before leave was on.
    if (random.chance(0.2) && hired < addDays(planned, -700)) {
      const end = addDays(hired, random.whole(20, 200));
      work[0] = { startDate: hired, endDate: end };
      work.push({ startDate: addDays(end, random.whole(30, 450)) });
    }
    const person = await f.staff(`P${index}`, {
      employmentStartDate: hired,
      ...(work.length > 1 ? { employmentIntervals: work } : {}),
    });
    return {
      ...person,
      hired,
      work,
      typed: { ANNUAL: [], SICK: [], PERSONAL: [] },
      counted: {},
      added: 0,
      asked: [],
    };
  };
  /** Balances of the old screens: one annual year, or two of them. */
  const type = async (person: Person) => {
    for (const kind of TYPES) {
      if (random.chance(0.3)) continue;
      const newest = addDays(planned, -random.whole(1, 420));
      const days =
        kind === "ANNUAL" && random.chance(0.5)
          ? [addDays(newest, -366), newest]
          : [newest];
      for (const asOf of days) {
        if (!worksOn(person, asOf)) continue;
        const own = { ANNUAL: 6, SICK: 30, PERSONAL: 3 }[kind];
        const more = random.whole(0, 5);
        const annual = kind === "ANNUAL";
        const granted = own + (annual || kind === "PERSONAL" ? more : 0);
        const split = annual && random.chance(0.5);
        const used = random.whole(0, granted);
        const reserved = random.chance(0.3)
          ? random.whole(0, granted - used)
          : 0;
        saved(
          await f.typed(person.id, kind, asOf, granted, used, {
            reserved,
            paidReserved: reserved,
            ...(split ? { baseGrant: own } : {}),
          }),
        );
        person.typed[kind].push({
          asOf,
          granted,
          own: split ? own : granted,
          gone: used + reserved,
        });
      }
    }
  };

  const typing = seed % 2 === 0;
  const staff: Person[] = [];
  for (let index = 0; index < PEOPLE; index += 1) {
    const person = await hire(index, typing);
    if (typing && random.chance(0.8)) await type(person);
    staff.push(person);
  }

  let rules: Rule[] = [];
  const setRules = async (from: string, annual: number, personal: number) => {
    const before = rules[0]?.from;
    saved(
      await f.turnOn({
        from,
        days: { ...LEAVE_LAW, annualDays: annual, personalDays: personal },
      }),
    );
    const now = await f.rules();
    const rule = { from, annual, personal };
    // Until somebody uses the rules, new ones take the place of the old.
    rules = now.start === from ? [rule] : [...rules, rule];
    if (before !== undefined && rules[0]!.from !== before)
      for (const person of staff) person.counted = {};
  };
  await setRules(planned, 6, 3);

  /** HR says how much was used before, and sometimes what was left over. */
  const countSome = async () => {
    for (const person of staff) {
      if (!worksOn(person, today) || !random.chance(0.4)) continue;
      const row = await f.person(person.id);
      if (row === undefined) continue;
      const added =
        row.ANNUAL != null && !row.ANNUAL.fixed && random.chance(0.3)
          ? random.whole(1, 3)
          : 0;
      const used: Partial<Record<Type, number>> = {};
      for (const kind of TYPES) {
        const cell = row[kind];
        if (cell == null || cell.fixed || random.chance(0.4)) continue;
        const most = kind === "SICK" ? 40 : cell.most;
        used[kind] = random.whole(0, Math.floor(most * 2)) / 2;
      }
      if (added === 0 && Object.keys(used).length === 0) continue;
      saved(
        await f.count(
          person.id,
          used,
          added === 0 ? {} : { brought: row.brought + added },
        ),
      );
      Object.assign(person.counted, used);
      person.added += added;
    }
  };
  await countSome();
  // The first day moves while nobody has used anything.
  if ((await f.rules()).open && random.chance(0.8)) {
    await setRules(addDays(planned, random.whole(1, 30)), 6, 3);
    if (random.chance(0.5)) await countSome();
  }

  /** The next days of work after `from` that nobody has asked for yet. */
  const freeDays = (person: Person, from: string, count: number) => {
    const taken = new Set(
      person.asked.flatMap((row) =>
        row.status === "WITHDRAWN" ? [] : row.dates,
      ),
    );
    for (let day = from; ; day = addDays(day, 1)) {
      const dates = Array.from({ length: count }, (_, i) => addDays(day, i));
      if (dates.every((date) => isoWeekday(date) < 6 && !taken.has(date)))
        return dates;
    }
  };
  /** As the form does it: a year that is missing is opened, then asked again. */
  const ask = async (person: Person, kind: Type, dates: readonly string[]) => {
    const send = () =>
      f.ask(person.subject, dates[0]!, { type: kind, to: dates.at(-1)! });
    let out = await send();
    if (!out.written && out.error.code === "OPENING_BALANCE_REQUIRED") {
      await f.renew(person.subject, dates[0]);
      out = await send();
    }
    return out;
  };
  const decide = async (person: Person) => {
    for (const row of person.asked.filter(
      ({ status }) => status === "PENDING",
    )) {
      if (random.chance(0.2)) {
        saved(await f.withdraw(person.subject, row.id));
        row.status = "WITHDRAWN";
      } else {
        await f.approve(row.id);
        row.status = "APPROVED";
      }
    }
  };
  const look = async (person: Person) => {
    const own = await f.own(person.subject);
    if (
      own.gate === "OPENING_BALANCE_REQUIRED" ||
      own.accounts.some((row: { rolloverPending?: boolean }) =>
        Boolean(row.rolloverPending),
      ) ||
      // Typed years settle the first time anything is renewed.
      person.typed.ANNUAL.length > 1
    )
      await f.renew(person.subject);
    for (const kind of TYPES) {
      const row = await f.balance(person.subject, kind);
      const what = `${kind} of ${person.subject} on ${today}`;
      expect(row?.uncountedBefore, what).toBe(
        notCounted(person, kind, rules, today),
      );
      if (kind !== "SICK")
        expect(row?.available, what).toBe(mustHave(person, kind, rules, today));
    }
  };
  const request = async (person: Person) => {
    const kind = random.pick(TYPES);
    const dates = freeDays(
      person,
      addDays(today, random.whole(1, 6)),
      random.whole(1, 3),
    );
    const last = dates.at(-1)!;
    const year = yearOf(kind, person, last);
    if (dates[0]! < year.start) return;
    const ahead = year.start > today;
    const out = await ask(person, kind, dates);
    if (kind !== "SICK" && !ahead) {
      const has = mustHave(person, kind, rules, today);
      if (dates.length > has) {
        expect(out).toMatchObject({
          error: { code: "LEAVE_INSUFFICIENT_BALANCE" },
        });
        return;
      }
    }
    // Next year begins with its own days; those of this year come later.
    if (ahead && !out.written) {
      expect(out.error.code).toBe("LEAVE_INSUFFICIENT_BALANCE");
      expect(kind === "ANNUAL" && !year.eligible).toBe(true);
      return;
    }
    person.asked.push({
      type: kind,
      dates,
      id: saved(out).documentId,
      status: "PENDING",
    });
  };
  const change = async (person: Person, work: Person["work"]) => {
    person.work = work;
    const { endDate } = work.at(-1)!;
    await f.hr.world.t.run((ctx) =>
      ctx.db.patch(person.id, {
        employmentIntervals: work,
        employmentEndDate: endDate,
        status: endDate === undefined ? "ACTIVE" : "INACTIVE",
      }),
    );
  };

  const start = rules[0]!.from;
  const end = addDays(start, 3 * 365 + 60);
  today = start;
  while (today < end) {
    setLeaveDay(today);
    if (rules.length < 3 && random.chance(0.12)) {
      const newest = rules.at(-1)!;
      await setRules(
        today,
        newest.annual + random.whole(0, 4),
        newest.personal + random.whole(1, 2),
      );
    }
    for (const person of staff) {
      const current = person.work.at(-1)!;
      if (current.endDate !== undefined) {
        // Gone; some come back.
        if (random.chance(0.2))
          await change(person, [...person.work, { startDate: today }]);
        else continue;
      }
      if (!worksOn(person, today)) continue;
      await decide(person);
      // Many do not open the app for a year or more.
      if (today === start || random.chance(0.35)) {
        await look(person);
        if (random.chance(0.8)) await request(person);
      } else if (
        random.chance(0.06) &&
        !person.asked.some((row) => row.dates.at(-1)! >= today)
      ) {
        await change(person, [
          ...person.work.slice(0, -1),
          { ...current, endDate: today },
        ]);
      }
    }
    if (random.chance(0.1)) await countSome();
    today = addDays(today, random.whole(20, 80));
  }

  // At the end everybody who works here looks once more.
  today = end;
  setLeaveDay(today);
  for (const person of staff)
    if (worksOn(person, today)) {
      await decide(person);
      await look(person);
    }
  await ledgerAddsUp(f);
  const accounts = await f.rows("hrLeaveAccounts");
  for (const person of staff) {
    for (const kind of TYPES) {
      const own = accounts.filter(
        (row) => row.employeeId === person.id && row.type === kind,
      );
      // Every day asked for or used is in the ledger, and no other day.
      const asked = person.asked.filter(
        (row) => row.type === kind && row.status !== "WITHDRAWN",
      );
      const opened = own.length > 0;
      const first = yearOf(kind, person, rules[0]!.from);
      const typedIn = person.typed[kind].map((row) => {
        const inFirst = row.asOf >= first.start;
        return inFirst && person.counted[kind] !== undefined ? 0 : row.gone;
      });
      const ruled = own.some((row) => row.periodStart >= first.start);
      expect(
        sum(own.map((row) => row.used + row.reserved)),
        `${kind} of ${person.subject} in company ${seed}`,
      ).toBe(
        opened
          ? sum(typedIn) +
              (ruled ? (person.counted[kind] ?? 0) : 0) +
              sum(asked.map((row) => row.dates.length))
          : 0,
      );
      // A year without work gave nothing. One that was opened ahead, before
      // the person left, is put right with the next look (annual leave), or
      // is over without anybody having used it.
      for (const row of own)
        if (!worked(person, row.periodStart, row.periodEnd))
          if (kind === "ANNUAL" && worksOn(person, end))
            expect(row.baseGrant).toBe(0);
          else expect(row.used + row.reserved).toBe(0);
    }
  }
}

it.each(Array.from({ length: COMPANIES }, (_, index) => index + 1))(
  "keeps every balance right for three years in made-up company %i",
  async (seed) => await company(seed),
  60_000,
);
