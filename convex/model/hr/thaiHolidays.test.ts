import { expect, it } from "vitest";
import {
  keepsLabourDay,
  LEAST_HOLIDAYS,
  onWeekend,
  PUBLIC_HOLIDAYS,
  publicDate,
  substituteDay,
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
  const taken = new Set(usual.filter((date) => !onWeekend(date)));
  return usual
    .map((date) => (onWeekend(date) ? substituteDay(date, taken)! : date))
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
  const first = substituteDay("2024-04-13", taken)!;
  expect(first).toBe("2024-04-16");
  expect(substituteDay("2024-04-14", taken.add(first))).toBe("2024-04-17");
  expect(substituteDay("2028-12-31")).toBeNull();
});

it("finds Labour Day on its day or on the one that stands in for it", () => {
  expect(LEAST_HOLIDAYS).toBe(13);
  expect(keepsLabourDay(new Set(["2027-05-01"]), "2027")).toBe(true);
  expect(keepsLabourDay(new Set(["2027-05-03"]), "2027")).toBe(true);
  expect(keepsLabourDay(new Set(["2027-05-04"]), "2027")).toBe(false);
  // 1 May 2026 is a Friday, so nothing stands in for it.
  expect(keepsLabourDay(new Set(["2026-05-04"]), "2026")).toBe(false);
});
