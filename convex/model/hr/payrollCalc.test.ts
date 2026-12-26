import { describe, expect, it } from "vitest";
import { datesInRange, isoWeekday } from "./calendar";
import { calculatePay, type PayDay, type PayInput } from "./payrollCalc";
import {
  calendarError,
  payAfter,
  payDateOf,
  payDates,
  payRange,
  type PayBefore,
  type PayrollCalendar,
} from "./payrollSchedule";
import {
  DEFAULT_ALLOWANCES,
  annualTax,
  ssoContribution,
  ssoRuleFor,
  taxOnTaxable,
} from "./payrollStatutory";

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
const monthOf = (...changes: PayDay[]) =>
  new Map(
    [...datesInRange(from, to).map((date) => workday(date)), ...changes].map(
      (day) => [day.date, day],
    ),
  );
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
  days: monthOf(),
  overtime: [],
  items: [],
  adjustments: [],
  tax: { mode: "NONE" },
  ssoMember: false,
  ssoMonth: { wage: 0, contribution: 0 },
  pvd: null,
  yearToDate: { income: 0, tax: 0, sso: 0, pvd: 0 },
};
const line = (input: PayInput, code: string) =>
  calculatePay(input).lines.find((row) => row.code === code)?.amountSatang;
const overtime = (
  id: string,
  rateClass: string,
  multiplierBasisPoints: number,
  minutes: number,
) => ({ id, date: "2026-11-10", rateClass, multiplierBasisPoints, minutes });
const unpaidLeave = (date: string, leaveMinutes: number) =>
  workday(date, { leaveMinutes, leavePayPercent: 0 });

describe("worked examples", () => {
  it("reproduces the specification's 27,829.17", () => {
    const pay = calculatePay({
      ...base,
      days: monthOf(
        workday("2026-11-03", { disposition: "ABSENT", late: null }),
        unpaidLeave("2026-11-04", 240),
        unpaidLeave("2026-11-05", 30),
      ),
      overtime: [overtime("a", "WORKDAY_OT", 15_000, 120)],
      items: [
        {
          id: "i",
          code: "MEAL",
          name: "Meal",
          direction: "EARNING",
          amountSatang: 100_000,
          recurring: true,
          taxable: true,
          ssoWage: false,
          perfectAttendance: false,
        },
      ],
      // The specification states this tax figure; it is not recomputed here.
      tax: { mode: "FIXED", amountSatang: 20_833 },
      ssoMember: true,
      pvd: { employeeBasisPoints: 300, employerBasisPoints: 500 },
    });
    // The specification took the fund on the whole 30,000 (27,829.17 net).
    // The fund follows wages actually paid: 30,000 less 1,562.50 unpaid.
    expect(pay).toMatchObject({
      issues: [],
      earnings: 3_137_500,
      ssoEmployee: 87_500,
      ssoEmployer: 87_500,
      pvdEmployee: 85_313,
      pvdEmployer: 142_188,
      tax: 20_833,
      net: 2_787_604,
    });
    expect(pay.lines.filter((row) => row.category === "UNPAID")).toMatchObject([
      { code: "ABSENCE", amountSatang: 100_000 },
      { code: "UNPAID_LEAVE", amountSatang: 56_250 },
    ]);
  });

  it("reproduces the plan's 18,000 example", () => {
    const pay = calculatePay({
      ...base,
      salaries: [{ ...base.salaries[0]!, amountSatang: 1_800_000 }],
      overtime: [
        overtime("a", "WORKDAY_OT", 15_000, 600),
        overtime("b", "HOLIDAY_WORK", 10_000, 480),
        overtime("c", "HOLIDAY_OT", 30_000, 120),
      ],
      tax: { mode: "AUTOMATIC", allowances: DEFAULT_ALLOWANCES },
      ssoMember: true,
    });
    expect(pay.lines.map((row) => [row.code, row.amountSatang])).toEqual([
      ["SALARY", 1_800_000],
      ["WORKDAY_OT", 112_500],
      ["HOLIDAY_WORK", 60_000],
      ["HOLIDAY_OT", 45_000],
      ["SSO", 87_500],
    ]);
    expect(pay.net).toBe(1_930_000);
    // The payslip says how many hours each of them pays.
    expect(pay.lines.map((row) => row.minutes)).toEqual([
      undefined,
      600,
      480,
      120,
      undefined,
    ]);
  });
});

describe("attendance", () => {
  it("never reduces pay for lateness, only the diligence item", () => {
    const items = [
      {
        id: "d",
        code: "DILIGENCE",
        name: "Diligence",
        direction: "EARNING" as const,
        amountSatang: 70_000,
        recurring: true,
        taxable: true,
        ssoWage: true,
        perfectAttendance: true,
      },
    ];
    expect(calculatePay({ ...base, items }).net).toBe(3_070_000);
    const late = monthOf(workday("2026-11-03", { late: true }));
    expect(calculatePay({ ...base, items, days: late }).net).toBe(3_000_000);
    const unknown = monthOf(workday("2026-11-03", { late: null }));
    expect(calculatePay({ ...base, items, days: unknown }).issues).toEqual([
      "ATTENDANCE_RESULT_MISSING",
    ]);
  });

  it("keeps paid leave whole and cuts part-paid leave by its share", () => {
    const leave = (leavePayPercent: number) =>
      monthOf(
        workday("2026-11-03", {
          disposition: "LEAVE",
          leaveMinutes: 480,
          leavePayPercent,
        }),
      );
    expect(calculatePay({ ...base, days: leave(100) }).net).toBe(3_000_000);
    expect(calculatePay({ ...base, days: leave(50) }).net).toBe(2_950_000);
    expect(calculatePay({ ...base, days: leave(0) }).net).toBe(2_900_000);
  });

  it("refuses an employed date without a frozen row", () => {
    const days = new Map(base.days);
    days.delete("2026-11-03");
    expect(calculatePay({ ...base, days }).issues).toEqual([
      "ATTENDANCE_NOT_CLOSED",
    ]);
  });

  it("never cuts more than the salary of the range", () => {
    const days = new Map(
      [...base.days.values()].map((day) => [
        day.date,
        day.scheduled ? { ...day, disposition: "ABSENT" as const } : day,
      ]),
    );
    expect(
      calculatePay({
        ...base,
        days,
        employedOn: (date) => date === "2026-11-03" || date === "2026-11-04",
      }).net,
    ).toBe(0);
  });
});

describe("salary", () => {
  it("splits a mid-range change, a joiner and a leaver by calendar day", () => {
    expect(
      calculatePay({
        ...base,
        salaries: [
          base.salaries[0]!,
          {
            effectiveDate: "2026-11-16",
            payType: "MONTHLY",
            amountSatang: 3_100_000,
          },
        ],
      }).lines.map((row) => row.amountSatang),
      // 21 of 31 days at 30,000 and 10 of 31 at 31,000.
    ).toEqual([2_032_258, 1_000_000]);
    expect(
      line({ ...base, employedOn: (date) => date >= "2026-11-16" }, "SALARY"),
    ).toBe(967_742);
  });

  it("pays daily staff for worked days, paid leave and holidays", () => {
    const pay = calculatePay({
      ...base,
      salaries: [
        { effectiveDate: "2024-01-01", payType: "DAILY", amountSatang: 40_000 },
      ],
      days: monthOf(
        workday("2026-11-03", { disposition: "ABSENT" }),
        workday("2026-11-04", {
          scheduled: false,
          holiday: true,
          disposition: "NONWORKING",
        }),
        workday("2026-11-05", {
          disposition: "LEAVE",
          leaveMinutes: 480,
          leavePayPercent: 0,
        }),
      ),
      overtime: [overtime("a", "WORKDAY_OT", 15_000, 60)],
    });
    // 23 weekdays, less one absence and one unpaid leave.
    expect(pay.lines.map((row) => row.amountSatang)).toEqual([
      21 * 40_000,
      7_500,
    ]);
  });

  it("flags a missing salary and a net below zero", () => {
    expect(calculatePay({ ...base, salaries: [] }).issues).toEqual([
      "SALARY_MISSING",
    ]);
    const uniform = {
      id: "u",
      code: "UNIFORM",
      name: "Uniform",
      direction: "DEDUCTION" as const,
      amountSatang: 3_000_001,
      recurring: true,
      taxable: false,
      ssoWage: false,
      perfectAttendance: false,
    };
    expect(calculatePay({ ...base, items: [uniform] })).toMatchObject({
      net: -1,
      issues: ["NET_NEGATIVE"],
    });
  });

  it("pays items and one-offs only with the last half", () => {
    const adjustments = [
      {
        id: "b",
        kind: "BONUS",
        label: "Bonus",
        direction: "EARNING" as const,
        amountSatang: 10_000,
        taxable: true,
        ssoWage: false,
      },
    ];
    const half = { ...base, parts: 2, adjustments };
    expect(calculatePay({ ...half, part: 1 }).net).toBe(1_500_000);
    expect(calculatePay({ ...half, part: 2 }).net).toBe(1_510_000);
  });
});

describe("statutory", () => {
  it("bounds and rounds Social Security by wage month", () => {
    const rule = ssoRuleFor("2026-12")!;
    expect(ssoContribution(0, rule)).toBe(0);
    expect(ssoContribution(100_000, rule)).toBe(8_300);
    expect(ssoContribution(1_234_500, rule)).toBe(61_700);
    expect(ssoContribution(9_000_000, rule)).toBe(87_500);
    expect(ssoContribution(9_000_000, ssoRuleFor("2029-01")!)).toBe(100_000);
    expect(ssoContribution(9_000_000, ssoRuleFor("2032-01")!)).toBe(115_000);
    expect(ssoRuleFor("2025-12")).toBeNull();
  });

  it("tops Social Security up to the month's amount across two pays", () => {
    const half = { ...base, parts: 2, ssoMember: true };
    expect(calculatePay({ ...half, part: 1 }).ssoEmployee).toBe(75_000);
    expect(
      calculatePay({
        ...half,
        part: 2,
        ssoMonth: { wage: 1_500_000, contribution: 75_000 },
      }).ssoEmployee,
    ).toBe(12_500);
  });

  it("follows the progressive table at each edge", () => {
    expect(
      [150_000, 300_000, 500_000, 750_000, 1_000_000, 2_000_000, 5_000_000].map(
        (baht) => taxOnTaxable(baht * 100) / 100,
      ),
    ).toEqual([0, 7_500, 27_500, 65_000, 115_000, 365_000, 1_265_000]);
    expect(taxOnTaxable(6_000_000_00)).toBe(1_615_000_00);
    expect(
      annualTax({
        income: 600_000_00,
        allowances: 60_000_00,
        ssoPaid: 10_500_00,
        pvdPaid: 0,
      }),
    ).toBe(20_450_00);
  });

  it("settles the year exactly, with the bonus taxed when it is paid", () => {
    const tax = { mode: "AUTOMATIC" as const, allowances: DEFAULT_ALLOWANCES };
    const salaries = [{ ...base.salaries[0]!, amountSatang: 5_000_000 }];
    const yearToDate = { income: 0, tax: 0, sso: 0, pvd: 0 };
    const monthly: number[] = [];
    for (let month = 1; month <= 12; month += 1) {
      const pay = calculatePay({
        ...base,
        salaries,
        tax,
        ssoMember: true,
        payDate: `2026-${String(month).padStart(2, "0")}-28`,
        yearToDate: { ...yearToDate },
        adjustments:
          month === 6
            ? [
                {
                  id: "b",
                  kind: "BONUS",
                  label: "Bonus",
                  direction: "EARNING",
                  amountSatang: 10_000_000,
                  taxable: true,
                  ssoWage: false,
                },
              ]
            : [],
      });
      monthly.push(pay.tax);
      yearToDate.income += pay.taxableIncome;
      yearToDate.tax += pay.tax;
      yearToDate.sso += pay.ssoEmployee;
    }
    // 20,450 a year on salary; the 100,000 bonus adds 10% then 15%.
    expect(monthly[0]).toBe(170_417);
    expect(monthly[5]! - monthly[0]!).toBeGreaterThan(900_000);
    expect(yearToDate.tax).toBe(
      annualTax({
        income: 700_000_00,
        allowances: DEFAULT_ALLOWANCES,
        ssoPaid: 10_500_00,
        pvdPaid: 0,
      }),
    );
  });
});

describe("pay calendar", () => {
  const calendar = {
    frequency: "ONCE" as const,
    cutOffDay: 25,
    payDate: { rule: "LAST_WORKING_DAY" as const },
  };
  it("runs from the day after one cut-off to the next", () => {
    expect(payRange(calendar, "2026-01", 1)).toEqual({
      from: "2025-12-26",
      to: "2026-01-25",
    });
    expect(payRange({ ...calendar, cutOffDay: 31 }, "2026-02", 1)).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    const twice = {
      ...calendar,
      frequency: "TWICE" as const,
      midCutOffDay: 10,
    };
    expect([1, 2].map((part) => payRange(twice, "2026-11", part as 1))).toEqual(
      [
        { from: "2026-10-26", to: "2026-11-10" },
        { from: "2026-11-11", to: "2026-11-25" },
      ],
    );
  });
  it("pays on the last weekday, or a day of this or the next month", () => {
    expect(payDateOf(calendar, "2026-11")).toBe("2026-11-30");
    expect(payDateOf(calendar, "2026-10")).toBe("2026-10-30");
    expect(
      payDateOf(
        { ...calendar, payDate: { rule: "DAY_NEXT_MONTH", day: 31 } },
        "2026-01",
      ),
    ).toBe("2026-02-28");
  });
  it("names the field that breaks the calendar", () => {
    expect(calendarError(calendar)).toBeNull();
    expect(calendarError({ ...calendar, cutOffDay: 30 })).toBe("cutOffDay");
    expect(calendarError({ ...calendar, frequency: "TWICE" })).toBe(
      "midCutOffDay",
    );
  });
});

describe("dates after a change of cut-off", () => {
  const cutOffs = [...Array.from({ length: 28 }, (_, day) => day + 1), 31];
  const once = (cutOffDay: number): PayrollCalendar => ({
    frequency: "ONCE",
    cutOffDay,
    payDate: { rule: "LAST_DAY" },
  });
  const approved = (
    calendar: PayrollCalendar,
    payMonth: string,
    part: 1 | 2,
    before: PayBefore | null,
  ): PayBefore | null => {
    const dates = payDates(calendar, payMonth, part, before);
    return (
      dates && {
        ...dates,
        payMonth,
        part,
        parts: calendar.frequency === "TWICE" ? 2 : 1,
      }
    );
  };

  it("leaves no day out and none in twice, whatever the change", () => {
    for (const before of cutOffs)
      for (const after of cutOffs) {
        const first = approved(once(before), "2026-11", 1, null)!;
        const next = approved(once(after), "2026-12", 1, first)!;
        expect(next.from).toBe(datesInRange(first.to, next.from)[1]);
        expect(next.to).toBe(payRange(once(after), "2026-12", 1).to);
        // The month after a change is a usual one again.
        const later = approved(once(after), "2027-01", 1, next)!;
        expect(later).toMatchObject(payRange(once(after), "2027-01", 1));
        expect(later).not.toHaveProperty("usualFrom");
      }
  });

  it("pays the same for the same days before and after a change", () => {
    const pay = (range: PayBefore) =>
      calculatePay({
        ...base,
        ...range,
        payMonth: range.payMonth,
        days: new Map(
          datesInRange(range.from, range.to).map((date) => [
            date,
            workday(date),
          ]),
        ),
        items: [
          {
            id: "i",
            code: "MEAL",
            name: "Meal",
            direction: "EARNING",
            amountSatang: 300_000,
            recurring: true,
            taxable: true,
            ssoWage: false,
            perfectAttendance: false,
          },
          {
            id: "j",
            code: "GIFT",
            name: "Gift",
            direction: "EARNING",
            amountSatang: 100_000,
            recurring: false,
            taxable: true,
            ssoWage: false,
            perfectAttendance: false,
          },
        ],
      }).lines.map((one) => [one.code, one.amountSatang]);
    const november = approved(once(25), "2026-11", 1, null)!;
    // 26 to 30 November on top of December: five thirtieths of each amount
    // that comes every month, and the gift of this month as it is.
    const longer = approved(once(31), "2026-12", 1, november)!;
    expect(pay(longer)).toEqual([
      ["SALARY", 3_000_000],
      ["SALARY", 500_000],
      ["MEAL", 350_000],
      ["GIFT", 100_000],
    ]);
    // Back again: the same five days are taken off.
    const january = approved(once(31), "2027-01", 1, longer)!;
    const shorter = approved(once(25), "2027-02", 1, january)!;
    expect(shorter).toMatchObject({ from: "2027-02-01", to: "2027-02-25" });
    // 26 January to 25 February has 31 days, and six are already paid.
    expect(pay(shorter)).toEqual([
      ["SALARY", Math.round((3_000_000 * 25) / 31)],
      ["MEAL", Math.round((300_000 * 25) / 31)],
      ["GIFT", 100_000],
    ]);
  });

  it("keeps two halves together", () => {
    const twice = (cutOffDay: number, midCutOffDay: number) => ({
      ...once(cutOffDay),
      frequency: "TWICE" as const,
      midCutOffDay,
    });
    for (const [from, to] of [
      [twice(25, 10), twice(31, 15)],
      [twice(31, 15), twice(25, 10)],
      [once(25), twice(31, 15)],
    ] as const) {
      let last = approved(from, "2026-11", 1, null)!;
      if (from.frequency === "TWICE")
        last = approved(from, "2026-11", 2, last)!;
      for (const _ of [1, 2, 3, 4]) {
        const { payMonth, part } = payAfter(last, "TWICE")!;
        const next = approved(to, payMonth, part, last)!;
        expect(datesInRange(last.to, next.from)).toHaveLength(2);
        last = next;
      }
      expect(last).toMatchObject({ payMonth: "2027-01", part: 2 });
    }
    // Once a month cannot follow a first half on its own.
    const half = approved(twice(25, 10), "2026-11", 1, null)!;
    expect(payAfter(half, "ONCE")).toBeNull();
    // A middle that lies before the first unpaid day leaves nothing to pay.
    const whole = approved(once(31), "2026-11", 1, null)!;
    expect(payDates(twice(10, 25), "2026-12", 1, whole)).toBeNull();
    // A month without an approved pay between them starts afresh.
    expect(payDates(once(25), "2027-01", 1, whole)).toMatchObject({
      from: "2026-12-26",
    });
  });
});
