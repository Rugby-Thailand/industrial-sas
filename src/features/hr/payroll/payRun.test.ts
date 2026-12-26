import { createTranslator } from "next-intl";
import { expect, it } from "vitest";

import en from "../../../../messages/en/hr.json";
import th from "../../../../messages/th/hr.json";
import {
  lineName,
  payStep,
  placeClosed,
  readPayMonth,
  shiftMonth,
  type PayLine,
} from "./payRun";
import { fileMonths } from "./PayslipFiles";

const period = (from: string, to: string, status = "CLOSED") => ({
  id: from,
  from,
  to,
  status,
});
const RANGE = ["2026-11-26", "2026-12-25"] as const;

it("calls a workplace closed only when every day of the range is", () => {
  const closed = (...periods: ReturnType<typeof period>[]) =>
    placeClosed({ periods } as Parameters<typeof placeClosed>[0], ...RANGE);
  expect(closed(period("2026-11-20", "2026-12-31"))).toBe(true);
  // In any order, and with a day in two periods.
  expect(
    closed(
      period("2026-12-10", "2026-12-25"),
      period("2026-11-26", "2026-12-10"),
    ),
  ).toBe(true);
  // One day between two periods.
  expect(
    closed(
      period("2026-11-26", "2026-12-09"),
      period("2026-12-11", "2026-12-25"),
    ),
  ).toBe(false);
  expect(closed(period("2026-11-26", "2026-12-24"))).toBe(false);
  expect(
    closed(
      period("2026-11-26", "2026-12-09"),
      period("2026-12-10", "2026-12-25", "DRAFT"),
    ),
  ).toBe(false);
  expect(closed()).toBe(false);
});

it("puts the step to do next in order", () => {
  const at = (status: string, blocked = 0) =>
    payStep(
      { status, totals: { blocked } } as Parameters<typeof payStep>[0],
      true,
    );
  expect(payStep(undefined, false)).toBe("TIME");
  expect(payStep(undefined, true)).toBe("CALCULATE");
  expect(at("DRAFT")).toBe("CALCULATE");
  expect(at("CALCULATED", 2)).toBe("CHECK");
  expect(at("CALCULATED")).toBe("APPROVE");
  expect(at("CONFIRMED")).toBe("PAY");
  expect(at("PAID")).toBeNull();
});

it("reads and moves pay months over a year’s end", () => {
  expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  expect(readPayMonth("2026-12")).toBe("2026-12");
  for (const text of [null, "", "2026-13", "2026-1", "12/2026"])
    expect(readPayMonth(text)).toBeNull();
});

it("names an amount with its hours or days, in both languages", () => {
  const line = (category: string, code: string, extra: object = {}) =>
    ({
      category,
      code,
      label: "ค่าเดินทาง",
      direction: "EARNING",
      amountSatang: 1,
      ...extra,
    }) as PayLine;
  const names = (locale: "th" | "en") => {
    const t = createTranslator({
      locale,
      messages: (locale === "th" ? th : en) as typeof en,
      namespace: "Hr.payRun.line",
    }) as unknown as Parameters<typeof lineName>[1];
    return [
      line("SALARY", "SALARY"),
      line("SALARY", "SALARY", { days: 10 }),
      line("SALARY", "DAILY_WAGE", { days: 21 }),
      line("OVERTIME", "WORKDAY_OT", { minutes: 90 }),
      line("UNPAID", "ABSENCE", { days: 1 }),
      line("ITEM", "TRAVEL"),
      // A line from before the hours were kept has its own words.
      line("OVERTIME", "WORKDAY_OT"),
    ].map((one) => lineName(one, t));
  };
  expect(names("th")).toEqual([
    "เงินเดือน",
    "เงินเดือน 10 วัน",
    "ค่าแรง 21 วัน",
    "โอที 1.5 ชม.",
    "ขาดงาน 1 วัน",
    "ค่าเดินทาง",
    "ค่าเดินทาง",
  ]);
  expect(names("en")).toEqual([
    "Salary",
    "Salary, 10 days",
    "Wage, 21 days",
    "Overtime 1.5 h",
    "Absent, 1 day",
    "ค่าเดินทาง",
    "ค่าเดินทาง",
  ]);
});

it("counts a month’s newest payslip file, and shows this month without one", () => {
  const file = (id: string, to: string, sent: boolean, people: number) => ({
    id,
    from: `${to.slice(0, 7)}-01`,
    to,
    sent,
    people,
  });
  expect(
    fileMonths(
      [
        file("c", "2026-11-30", false, 65),
        file("b", "2026-11-30", true, 64),
        file("a", "2026-10-31", true, 60),
        file("0", "2026-10-31", true, 58),
      ],
      "2026-12",
    ),
  ).toEqual([
    { payMonth: "2026-12", sent: 0, waiting: 0 },
    { payMonth: "2026-11", sent: 64, waiting: 65 },
    { payMonth: "2026-10", sent: 60, waiting: 0 },
  ]);
});
