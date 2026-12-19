import { describe, expect, it } from "vitest";
import { advanceCeiling, groupByTax, splitEvenly } from "./claims";
import { csvRecords, parseEmployeeCsv } from "./employeeCsv";
import { dueMilestone } from "./milestones";
import { paidShare, partialDays } from "./policy";
import { limitWindows, rangeMinutes, ruleViolation } from "./requestRules";

describe("request rules", () => {
  const rules = { reasonRequired: true, attachmentRequired: false };
  const input = {
    fromDate: "2026-12-21",
    today: "2026-12-19",
    hasReason: true,
    hasAttachment: false,
    counts: { maxPerDay: 0, maxPerWeek: 0, maxPerMonth: 0 },
    onBehalf: false,
  };
  it("binds employees to notice but not HR entering for them", () => {
    const strict = { ...rules, minAdvanceDays: 3 };
    expect(ruleViolation(strict, input)?.code).toBe("REQUEST_NOTICE_REQUIRED");
    expect(ruleViolation(strict, { ...input, onBehalf: true })).toBeNull();
    expect(ruleViolation({ ...rules, minAdvanceDays: 2 }, input)).toBeNull();
  });
  it("counts backdating, limits and gender at their edges", () => {
    const late = { ...input, fromDate: "2026-12-16" };
    expect(ruleViolation({ ...rules, maxBackdateDays: 3 }, late)).toBeNull();
    expect(ruleViolation({ ...rules, maxBackdateDays: 2 }, late)?.code).toBe(
      "REQUEST_TOO_LATE",
    );
    const used = { ...input, counts: { ...input.counts, maxPerWeek: 1 } };
    expect(ruleViolation({ ...rules, maxPerWeek: 2 }, used)).toBeNull();
    expect(ruleViolation({ ...rules, maxPerWeek: 1 }, used)?.code).toBe(
      "REQUEST_LIMIT_REACHED",
    );
    expect(ruleViolation({ ...rules, gender: "FEMALE" }, input)?.code).toBe(
      "REQUEST_GENDER_NOT_ELIGIBLE",
    );
  });
  it("uses Monday weeks and refuses empty or reversed hours", () => {
    expect(limitWindows("2026-12-20").maxPerWeek).toEqual([
      "2026-12-14",
      "2026-12-20",
    ]);
    const hours = (startTime: string, endTime: string, endsNextDay = false) =>
      rangeMinutes({ startTime, endTime, endsNextDay });
    expect(hours("22:00", "02:00", true)).toBe(240);
    expect(hours("22:00", "02:00")).toBeNull();
    expect(hours("09:00", "09:00")).toBeNull();
  });
});

describe("claims", () => {
  it("splits to the last satang and separates tax treatments", () => {
    expect(splitEvenly(100, 3)).toEqual([34, 33, 33]);
    const lines = [{ amountSatang: 5 }, { amountSatang: 7 }];
    expect(groupByTax(lines, (line) => line.amountSatang > 5)).toEqual([
      { taxable: false, amountSatang: 5 },
      { taxable: true, amountSatang: 7 },
    ]);
  });
  it("takes the lowest cap that applies to the pay type", () => {
    const limits = { maxAmountSatang: 900_000, maxSalaryBasisPoints: 5_000 };
    const monthly = (amountSatang: number) =>
      ({ payType: "MONTHLY", amountSatang }) as const;
    expect(advanceCeiling(limits, monthly(1_500_000))).toBe(750_000);
    expect(advanceCeiling(limits, monthly(3_000_000))).toBe(900_000);
    expect(advanceCeiling({}, null)).toBeUndefined();
  });
});

describe("hourly leave", () => {
  it("adds and subtracts day shares without drift", () => {
    const third = partialDays(160, 480);
    expect(6 - third - third - third + third + third + third).toBe(6);
    expect(third).toBeLessThanOrEqual(1 / 3);
    expect(partialDays(120, 480)).toBe(0.25);
  });
  it("pays the leading days first", () => {
    const dates = ["2026-12-21", "2026-12-22", "2026-12-23"];
    const leave = { dates, days: 3, paidDays: 1.5 };
    expect(dates.map((date) => paidShare(leave, date))).toEqual([1, 0.5, 0]);
    expect(
      paidShare({ dates: [dates[0]!], days: 0.25, paidDays: 0.25 }, dates[0]!),
    ).toBe(1);
  });
});

describe("milestones", () => {
  const policy = {
    probationDays: 119,
    maleRetirementAge: 60,
    femaleRetirementAge: 55,
    socialSecurityAge: 60,
  };
  const employee = { employmentStartDate: "2026-01-01" };
  it("prefers the employee's own probation date and skips confirmed ones", () => {
    expect(dueMilestone("PROBATION", policy, employee, null)).toBe(
      "2026-04-29",
    );
    const own = { ...employee, probationEndDate: "2026-05-31" };
    expect(dueMilestone("PROBATION", policy, own, null)).toBe("2026-05-31");
    expect(
      dueMilestone(
        "PROBATION",
        policy,
        { ...own, probationConfirmedDate: "2026-05-01" },
        null,
      ),
    ).toBeNull();
  });
  it("retires by gender, handles leap birthdays and unknown birth dates", () => {
    const retire = (profile: object | null) =>
      dueMilestone("RETIREMENT", policy, employee, profile);
    expect(retire({ birthDate: "1972-02-29", gender: "FEMALE" })).toBe(
      "2027-02-28",
    );
    expect(retire({ birthDate: "1972-02-29", gender: "MALE" })).toBe(
      "2032-02-29",
    );
    expect(retire({ gender: "MALE" })).toBeNull();
  });
});

describe("employee CSV", () => {
  it("reads quotes, line breaks and a byte-order mark", () => {
    expect(csvRecords('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n')).toEqual([
      ["a", "b"],
      ['x, "y"', "1\n2"],
    ]);
    expect(csvRecords('a\n"open')).toBeNull();
  });
  it("names the bad line and refuses unknown or repeated columns", () => {
    const errors = (text: string) => parseEmployeeCsv(text).errors;
    expect(errors("employee_code,salary\nE1,5")).toMatchObject([
      { code: "CSV_COLUMN_UNKNOWN", field: "salary" },
    ]);
    expect(errors("employee_code,phone\nE1,1\ne1,2\nE2")).toMatchObject([
      { row: 3, code: "CSV_CODE_TWICE" },
      { row: 4, code: "CSV_CELL_COUNT" },
    ]);
    expect(errors("display_name\nSom")).toMatchObject([
      { code: "CSV_COLUMN_MISSING" },
    ]);
  });
  it("undoes the apostrophe an export adds and ignores the status column", () => {
    expect(
      parseEmployeeCsv("employee_code,phone,status\ne1,'+66812345678,ACTIVE")
        .rows,
    ).toEqual([
      { row: 2, cells: { employee_code: "E1", phone: "+66812345678" } },
    ]);
  });
});
