import { expect, it } from "vitest";
import {
  commonEra,
  isRestDay,
  keepsLabourDay,
  LEAST_HOLIDAYS,
  mayMove,
  OFFICE_WEEK,
  PUBLIC_HOLIDAYS,
  publicDate,
  substituteDay,
  UNKNOWN_WEEK,
} from "./thaiHolidays";

const dateOf = (key: string, year: number) =>
  publicDate(
    PUBLIC_HOLIDAYS.find((one) => one.key === key)!,
    year,
  );

/** The dates banks close, with the substitute days, as the notification has them. */
const bankDays = (year: number) => {
  const usual = PUBLIC_HOLIDAYS.filter((one) => one.unusual === undefined).map(
    (one) => publicDate(one, year)!,
  );
  const taken = new Set(usual.filter((date) => !isRestDay(date, OFFICE_WEEK)));
  return usual
    .map((date) =>
      isRestDay(date, OFFICE_WEEK)
        ? substituteDay(date, OFFICE_WEEK, taken)!
        : date,
    )
    .sort();
};

it("comes to the Bank of Thailand's list for 2026 and 2027", () => {
  // No. 31/2568, without the special holiday of 2 January.
  expect(bankDays(2026).map((date) => date.slice(5))).toEqual(
    (
      "01-01 03-03 04-06 04-13 04-14 04-15 05-01 05-04 06-01 06-03 07-28 " +
      "07-29 08-12 10-13 10-23 12-07 12-10 12-31"
    ).split(" "),
  );
  // No. 37/2569.
  expect(bankDays(2027).map((date) => date.slice(5))).toEqual(
    (
      "01-01 02-22 04-06 04-13 04-14 04-15 05-03 05-04 05-20 06-03 07-19 " +
      "07-28 08-12 10-13 10-25 12-06 12-10 12-31"
    ).split(" "),
  );
});

it("knows no date by the moon for a year nobody has confirmed", () => {
  for (const key of ["makha", "visakha", "asanha", "khaoPhansa"])
    expect([dateOf(key, 2025), dateOf(key, 2028)]).toEqual([null, null]);
  expect(dateOf("khaoPhansa", 2027)).toBe("2027-07-19");
  expect(dateOf("newYear", 2040)).toBe("2040-01-01");
});

it("gives each holiday of one weekend a day of its own, inside the year", () => {
  // Songkran 2024: Saturday, Sunday and Monday.
  const taken = new Set(["2024-04-15"]);
  const first = substituteDay("2024-04-13", OFFICE_WEEK, taken)!;
  expect(first).toBe("2024-04-16");
  expect(substituteDay("2024-04-14", OFFICE_WEEK, taken.add(first))).toBe(
    "2024-04-17",
  );
  expect(substituteDay("2028-12-31", OFFICE_WEEK)).toBeNull();
});

const week = (...people: number[]) => ({ complete: true, people });
const SIX_DAYS = week(12, 12, 12, 12, 12, 12, 1);

it("moves a holiday by itself only from a day nobody works on", () => {
  // 1 May 2027 is a Saturday, 2 May a Sunday with one guard.
  expect(isRestDay("2027-05-01", OFFICE_WEEK)).toBe(true);
  expect(isRestDay("2027-05-01", SIX_DAYS)).toBe(false);
  expect(isRestDay("2027-05-02", SIX_DAYS)).toBe(false);
  // Not everybody's days are known: it stays, and may still be moved by hand.
  const partly = { complete: false, people: [12, 12, 12, 12, 12, 0, 0] };
  for (const unknown of [UNKNOWN_WEEK, partly])
    expect([
      isRestDay("2027-05-01", unknown),
      mayMove("2027-05-01", unknown),
    ]).toEqual([false, true]);
  // Nobody is there yet: many factories work Saturdays, hardly any Sundays.
  const nobody = week(0, 0, 0, 0, 0, 0, 0);
  expect(isRestDay("2027-05-01", nobody)).toBe(false);
  expect(isRestDay("2027-05-02", nobody)).toBe(true);
  expect(substituteDay("2027-05-02", nobody)).toBe("2027-05-03");
  // Closed on Mondays.
  expect(isRestDay("2027-05-03", week(0, 9, 9, 9, 9, 9, 9))).toBe(true);
});

it("gives a day people work as the substitute", () => {
  expect(substituteDay("2027-05-01", SIX_DAYS)).toBe("2027-05-03");
  // Sunday has only a guard, and Monday nobody.
  expect(substituteDay("2027-05-01", week(0, 9, 9, 9, 9, 0, 1))).toBe(
    "2027-05-04",
  );
  // Saturday is a working day for a Sunday holiday's neighbour on Friday.
  expect(substituteDay("2027-04-30", SIX_DAYS)).toBe("2027-05-01");
});

it("finds Labour Day on its day, or on the one that stands in where nobody works", () => {
  expect(LEAST_HOLIDAYS).toBe(13);
  const keeps = (date: string, days = OFFICE_WEEK) =>
    keepsLabourDay(new Set([date]), date.slice(0, 4), days);
  expect(keeps("2027-05-01", SIX_DAYS)).toBe(true);
  expect(keeps("2027-05-03")).toBe(true);
  expect(keeps("2027-05-04")).toBe(false);
  expect(keeps("2027-05-03", SIX_DAYS)).toBe(false);
  expect(keeps("2027-05-03", UNKNOWN_WEEK)).toBe(false);
  // 1 May 2026 is a Friday, so nothing stands in for it.
  expect(keeps("2026-05-04")).toBe(false);
});

it("turns a typed Buddhist year into the common one, and leaves others alone", () => {
  expect(commonEra("2570-05-01")).toBe("2027-05-01");
  for (const date of [
    "2027-05-01",
    "0257-05-01",
    "2542-05-01",
    "2572-02-29",
    "",
  ])
    expect(commonEra(date)).toBe(date);
});
