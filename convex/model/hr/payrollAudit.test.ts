/** Regressions from the payroll audit: fund base, items, one-offs, day off. */
import { describe, expect, it } from "vitest";
import { datesInRange, isoWeekday } from "./calendar";
import { deriveOvertime } from "./overtime";
import { calculatePay, type PayDay, type PayInput } from "./payrollCalc";
import type { DayPlan } from "./schedule";

const from = "2026-10-26";
const to = "2026-11-25";
const workday = (date: string, change: Partial<PayDay> = {}): PayDay => {
  const scheduled = isoWeekday(date) <= 5;
  return {
    date,
    scheduled,
    holiday: false,
    disposition: scheduled ? "WORKED" : "NONWORKING",
    plannedMinutes: scheduled ? 480 : 0,
    leaveMinutes: 0,
    leavePayPercent: 100,
    late: false,
    ...change,
  };
};
const month = (...changes: PayDay[]) =>
  new Map(
    [...datesInRange(from, to).map((date) => workday(date)), ...changes].map(
      (day) => [day.date, day],
    ),
  );
const absent = (date: string) =>
  workday(date, { disposition: "ABSENT", late: null });
/** The first ten weekdays of the range. */
const tenWeekdays = datesInRange(from, to)
  .filter((date) => isoWeekday(date) <= 5)
  .slice(0, 10);
const base: PayInput = {
  kind: "REGULAR",
  payMonth: "2026-11",
  payDate: "2026-11-30",
  from,
  to,
  part: 1,
  parts: 1,
  monthDays: 30,
  hoursPerDay: 8,
  salaries: [
    {
      effectiveDate: "2024-01-01",
      payType: "MONTHLY",
      amountSatang: 3_000_000,
    },
  ],
  employedOn: () => true,
  days: month(),
  overtime: [],
  items: [],
  adjustments: [],
  tax: { mode: "NONE" },
  ssoMember: false,
  ssoMonth: { wage: 0, contribution: 0 },
  pvd: null,
  yearToDate: { income: 0, tax: 0, sso: 0, pvd: 0 },
};
const fivePercent = { employeeBasisPoints: 500, employerBasisPoints: 500 };

describe("provident fund base", () => {
  it("takes 5% of salary less ten unpaid days: 1,000 each, not 1,500", () => {
    const pay = calculatePay({
      ...base,
      days: month(...tenWeekdays.map(absent)),
      pvd: fivePercent,
    });
    expect(pay).toMatchObject({ pvdEmployee: 100_000, pvdEmployer: 100_000 });
  });

  it("counts the membership days before a leave date inside the range", () => {
    const pay = calculatePay({
      ...base,
      pvd: { ...fivePercent, joinDate: "2026-01-01", leaveDate: "2026-11-15" },
    });
    // 26 Oct to 15 Nov: 21 of 31 days of 30,000.
    const share = Math.round((3_000_000 * 21) / 31);
    expect(pay.pvdEmployee).toBe(Math.round(share * 0.05));
    expect(pay.pvdEmployer).toBe(Math.round(share * 0.05));
    // A member who joins on the last day pays on that day only.
    expect(
      calculatePay({ ...base, pvd: { ...fivePercent, joinDate: to } })
        .pvdEmployee,
    ).toBe(Math.round((Math.round(3_000_000 / 31) * 5) / 100));
  });

  it("takes a daily employee's fund on the wage actually paid", () => {
    const daily = {
      ...base,
      salaries: [
        {
          effectiveDate: "2024-01-01",
          payType: "DAILY" as const,
          amountSatang: 50_000,
        },
      ],
      days: month(...tenWeekdays.map(absent)),
    };
    // 23 weekdays, ten absent: 13 paid days of 500.
    expect(calculatePay({ ...daily, pvd: fivePercent }).pvdEmployee).toBe(
      32_500,
    );
    // Membership from 16 Nov: only the eight paid days from then count.
    expect(
      calculatePay({
        ...daily,
        pvd: { ...fivePercent, joinDate: "2026-11-16" },
      }).pvdEmployee,
    ).toBe(8 * 2_500);
  });
});

describe("fixed items in a part month", () => {
  const allowance = {
    id: "a",
    code: "ALLOWANCE",
    name: "Allowance",
    direction: "EARNING" as const,
    amountSatang: 300_000,
    recurring: true,
    taxable: true,
    ssoWage: true,
    perfectAttendance: false,
  };
  const joined = (date: string) => date >= "2026-11-24";

  it("pays an allowance by employed days, as salary is paid", () => {
    const pay = calculatePay({
      ...base,
      employedOn: joined,
      items: [
        allowance,
        { ...allowance, id: "w", code: "WHOLE", fullMonth: true },
      ],
    });
    const items = pay.lines.filter((line) => line.category === "ITEM");
    expect(items.map((line) => [line.code, line.amountSatang])).toEqual([
      ["ALLOWANCE", Math.round((300_000 * 2) / 31)],
      ["WHOLE", 300_000],
    ]);
    expect(items[0]!.note).toContain("2/31 days");
  });

  it("prorates a deduction item and a second half over the whole month", () => {
    const uniform = {
      ...allowance,
      id: "u",
      code: "UNIFORM",
      direction: "DEDUCTION" as const,
      taxable: false,
      ssoWage: false,
    };
    const pay = calculatePay({
      ...base,
      parts: 2,
      part: 2,
      from: "2026-11-11",
      month: { from, to },
      employedOn: joined,
      items: [uniform],
    });
    expect(pay.lines.find((line) => line.code === "UNIFORM")).toMatchObject({
      amountSatang: Math.round((300_000 * 2) / 31),
    });
  });
});

describe("one-off deductions", () => {
  const repayment = (id: string, amountSatang: number) => ({
    id,
    kind: "ADVANCE_REPAYMENT",
    label: id,
    direction: "DEDUCTION" as const,
    amountSatang,
    taxable: false,
    ssoWage: false,
  });

  it("leaves a repayment the pay cannot cover for later, with a warning", () => {
    const pay = calculatePay({
      ...base,
      adjustments: [repayment("big", 3_000_001), repayment("small", 1_000)],
    });
    expect(pay).toMatchObject({
      issues: [],
      net: 3_000_000 - 1_000,
      unrecovered: 3_000_001,
      takenAdjustmentIds: ["small"],
    });
  });

  it("brings later repayments into a final pay up to one fifth of it", () => {
    // Employed 26 Oct to 20 Nov: 26 of 31 days of 30,000.
    const pay = calculatePay({
      ...base,
      employedOn: (date) => date <= "2026-11-20",
      adjustments: [repayment("nov", 100_000)],
      laterDeductions: [
        repayment("dec", 100_000),
        repayment("jan", 100_000),
        repayment("feb", 500_000),
        repayment("mar", 100_000),
      ],
    });
    const earnings = Math.round((3_000_000 * 26) / 31);
    expect(pay.earnings).toBe(earnings);
    // One fifth is 5,032.26: November, December and January fit, then
    // February's 5,000 does not, while March's 1,000 still does.
    expect(pay.takenAdjustmentIds).toEqual(["nov", "dec", "jan", "mar"]);
    expect(pay.unrecovered).toBe(500_000);
    expect(pay.net).toBe(earnings - 400_000);
    expect(
      pay.lines
        .filter((line) => line.category === "ADJUSTMENT")
        .map((line) => line.note),
    ).toEqual([
      "One-off, not taxable",
      "Brought forward to the final pay",
      "Brought forward to the final pay",
      "Brought forward to the final pay",
    ]);
  });
});

describe("day-off overtime rates", () => {
  const sunday: DayPlan = {
    kind: "NONWORKING",
    reason: "OFF",
    breakMinutes: 0,
  } as DayPlan;
  const at = (hour: number) => Date.UTC(2026, 10, 22, hour - 7);
  const derive = (payType: "MONTHLY" | "DAILY" | null) =>
    deriveOvertime({
      plan: sunday,
      actual: { startAt: at(8), endAt: at(17) },
      requests: [{ id: "r", spans: [{ startAt: at(8), endAt: at(17) }] }],
      automatic: false,
      rules: undefined,
      normalDay: { minutes: 480, breakMinutes: 60 },
      payType,
    })[0];

  it("keeps both rates whatever the pay type is when the entry is made", () => {
    for (const payType of ["MONTHLY", "DAILY", null] as const)
      expect(derive(payType)).toMatchObject({
        rateClass: "HOLIDAY_WORK",
        paidDayMultiplierBasisPoints: 10_000,
        unpaidDayMultiplierBasisPoints: 20_000,
      });
  });
});
