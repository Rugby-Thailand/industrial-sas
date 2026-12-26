import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as payItems from "../../../convex/hr/payItems";
import * as payments from "../../../convex/hr/payrollPayments";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import * as settings from "../../../convex/hr/payrollSettings";
import * as slips from "../../../convex/hr/payrollSlips";
import * as salary from "../../../convex/hr/salary";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { FROM, payrollWorld, TO } from "../../fixtures/hr-payroll";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 27, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const DEFAULTS = {
  frequency: "ONCE" as const,
  cutOffDay: 25,
  payDate: { rule: "LAST_WORKING_DAY" as const },
  monthDays: 30,
  hoursPerDay: 8,
  requireSeparateApprover: true,
  payslipRelease: "PAID" as const,
  pvdEmployeeBasisPoints: 0,
  pvdEmployerBasisPoints: 0,
};
const ITEM = {
  code: "MEAL",
  name: "Meal",
  direction: "EARNING" as const,
  amountSatang: 100_000,
  taxable: true,
  ssoWage: true,
  perfectAttendance: false,
  eligibility: "CHOSEN" as const,
  active: true,
};
type World = Awaited<ReturnType<typeof payrollWorld>>;
const saveSettings = (
  f: World,
  change: {
    frequency?: "TWICE";
    midCutOffDay?: number;
    cutOffDay?: number;
  },
  expectedVersion = 1,
) =>
  f.call(HR_USER, settings.save, {
    requestId: hrRequestId(),
    expectedVersion,
    settings: { ...DEFAULTS, ...change },
  });

it("splits a month in two pays with one Social Security contribution", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  await f.profile(id, { mode: "FIXED", amountSatang: 50_000 });
  await f.close({ [id]: {} });
  saved(await saveSettings(f, { frequency: "TWICE", midCutOffDay: 10 }));
  expect(
    ready(await f.call(HR_USER, settings.proposal, { payMonth: "2026-11" })),
  ).toMatchObject({ from: FROM, to: "2026-11-10", parts: 2 });
  const rows = [];
  for (const part of [1, 2]) {
    const runId = await f.create({ part });
    await f.calculate(runId);
    expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
    rows.push((await f.rowsOf(runId))[0]!);
  }
  expect(rows).toMatchObject([
    { earnings: 1_500_000, ssoEmployee: 75_000, tax: 0 },
    { earnings: 1_500_000, ssoEmployee: 12_500, tax: 50_000 },
  ]);
});

it("takes leave pay from the request when a period has no day results", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  const leave = (date: string) => ({
    [date]: { disposition: "LEAVE", result: undefined },
  });
  await f.close({
    [id]: {
      ...leave("2026-11-03"),
      ...leave("2026-11-04"),
      ...leave("2026-11-05"),
    },
  } as never);
  const config = thailandDefaults();
  const policyVersionId = await f.insert("hrPolicyVersions", {
    capability: "LEAVE",
    config,
    effectiveDate: "2026-01-01",
    version: 1,
    draftVersion: 1,
    preset: "TH_TEST",
    coverageConfirmed: true,
    existingBenefitsReviewed: true,
    activatedAt: 1,
    activatedByUserId: f.world.userA,
  });
  const claim = async (
    status: string,
    dates: string[],
    fields: Record<string, unknown>,
  ) => {
    const leaveRequestId = await f.insert("hrLeaveRequests", {
      employeeId: id,
      warehouseId: f.world.warehouses.alphaA,
      policyVersionId,
      policyConfig: config,
      type: "SICK",
      from: dates[0],
      to: dates.at(-1),
      dates,
      days: dates.length,
      reason: "x",
      daySnapshots: [],
      status,
      version: 1,
      history: [],
      submittedAt: 1,
      updatedAt: 1,
      ...fields,
    });
    for (const businessDate of dates)
      await f.insert("hrLeaveDayClaims", {
        employeeId: id,
        businessDate,
        leaveRequestId,
      });
  };
  // One day at half pay, then one unpaid: 50,000 and 100,000 satang.
  await claim("APPROVED", ["2026-11-03", "2026-11-04"], {
    paidDays: 1,
    payPercent: 50,
  });
  // Two unpaid hours of an eight-hour day: 25,000 satang.
  await claim("APPROVED", ["2026-11-09"], {
    days: 0.25,
    paidDays: 0,
    payPercent: 0,
    partial: {
      startTime: "08:00",
      endTime: "10:00",
      endsNextDay: false,
      minutes: 120,
    },
  });
  const runId = await f.create();
  await f.calculate(runId);
  const [row] = await f.rowsOf(runId);
  // No payroll profile: Social Security is still taken, 875 baht.
  expect(row).toMatchObject({
    issues: ["LEAVE_PAY_UNKNOWN"],
    net: 3_000_000 - 175_000 - 87_500,
  });
  await claim("APPROVED", ["2026-11-05"], { paidDays: 1, payPercent: 100 });
  await f.calculate(runId);
  expect((await f.rowsOf(runId))[0]).toMatchObject({
    issues: [],
    net: 3_000_000 - 175_000 - 87_500,
  });
});

it("pays a daily wage, and day-off work at the rate that wage needs", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 40_000, "DAILY");
  const result = (classification: string) => ({
    classification,
    lateMinutes: 60,
    earlyLeaveMinutes: 0,
    penaltyPoints: 1,
  });
  await f.close({
    [id]: {
      // Scored absent for lateness, but worked: the day is still paid.
      "2026-11-03": { result: result("ABSENT") },
      "2026-11-04": { disposition: "ABSENT", result: result("ABSENT") },
    },
  });
  const entry = await f.overtime(id, "HOLIDAY_WORK", 10_000, 480, "2026-11-07");
  await f.world.t.run((ctx) =>
    ctx.db.patch(
      entry as never,
      { unpaidDayMultiplierBasisPoints: 20_000 } as never,
    ),
  );
  // Approved after the previous payroll was paid: it joins this one.
  await f.overtime(id, "WORKDAY_OT", 15_000, 60, "2026-10-20");
  saved(
    await f.call(HR_USER, payItems.save, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      item: {
        ...ITEM,
        code: "DILIGENCE",
        eligibility: "ALL",
        perfectAttendance: true,
      },
    }),
  );
  const runId = await f.create({ payType: "DAILY" });
  await f.calculate(runId);
  expect(
    (await f.rowsOf(runId))[0]!.lines.map(
      (line: { code: string; amountSatang: number }) => [
        line.code,
        line.amountSatang,
      ],
    ),
  ).toEqual([
    ["DAILY_WAGE", 22 * 40_000],
    ["WORKDAY_OT", 7_500],
    ["HOLIDAY_WORK", 80_000],
    // No payroll profile: insured by default, 5% of the 8,800 wage.
    ["SSO", 44_000],
  ]);
  const monthly = await f.create({ payType: "MONTHLY" });
  expect(await f.calculate(monthly)).toMatchObject({ employees: 0 });
});

it("gives chosen items to their people at their own amount", async () => {
  const f = await payrollWorld();
  const [one, two] = [await f.employee("E001"), await f.employee("E002")];
  for (const id of [one, two]) await f.pay(id, 2_000_000);
  await f.close({ [one]: {}, [two]: {} });
  const itemId = saved(
    await f.call(HR_USER, payItems.save, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      item: ITEM,
    }),
  ).documentId;
  const set = (rows: { employeeId: string; amountSatang?: number }[]) =>
    f.call(HR_USER, payItems.setEmployees, {
      requestId: hrRequestId(),
      itemId,
      set: rows,
      remove: [],
    });
  saved(await set([{ employeeId: two, amountSatang: 250_000 }]));
  const runId = await f.create();
  await f.calculate(runId);
  expect(
    (await f.rowsOf(runId)).map((row: { net: number }) => row.net),
    // Less Social Security, the default without a payroll profile.
  ).toEqual([2_000_000 - 87_500, 2_250_000 - 87_500]);
  for (const [item, code] of [
    [{ ...ITEM, code: "meal" }, "PAY_ITEM_CODE_USED"],
    [{ ...ITEM, code: "X", amountSatang: 0.5 }, "AMOUNT_INVALID"],
    [
      { ...ITEM, code: "LATE", direction: "DEDUCTION" as const },
      "PAY_ITEM_DEDUCTION_INVALID",
    ],
  ] as const)
    expect(
      await f.call(HR_USER, payItems.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        item,
      }),
    ).toMatchObject({ error: { code } });
});

it("treats a switch stored before both were fixed as if it were not there", async () => {
  const f = await payrollWorld({}, { payments: true });
  await f.world.t.run(async (ctx) => {
    const stored = await ctx.db.query("hrPayrollSettings").unique();
    await ctx.db.patch("hrPayrollSettings", stored!._id, {
      requireSeparateApprover: false,
      payslipRelease: "CONFIRMED",
    });
  });
  expect(ready(await f.call(HR_USER, settings.get, {})).settings).toMatchObject(
    { requireSeparateApprover: true, payslipRelease: "PAID" },
  );
  const staff = await f.member("staff");
  const id = await f.employee("E001", { userId: staff.userId });
  await f.pay(id, 2_000_000);
  await f.close({ [id]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  expect(await f.confirm(runId, HR_USER)).toMatchObject({
    error: { code: "PAYROLL_APPROVER_REQUIRED" },
  });
  expect(await f.confirm(runId)).toMatchObject({
    status: "CONFIRMED",
    work: null,
  });
  const listed = async () =>
    ready(await f.call(staff.subject, slips.self, {})).items;
  expect(await listed()).toEqual([]);
  // An approval from before that was still sending payslips just ends.
  await f.world.t.run(async (ctx) => {
    await ctx.db.patch("hrPayrollRuns", runId, {
      work: { kind: "PUBLISHING", step: 9, actorUserId: f.world.userA },
    });
  });
  saved(
    await f.call(HR_USER, runs.advance, {
      requestId: hrRequestId(),
      runId,
      step: 9,
    }),
  );
  expect(await listed()).toEqual([]);
  const [row] = await f.rowsOf(runId);
  saved(
    await f.call(HR_USER, payments.record, {
      requestId: hrRequestId(),
      runId,
      results: [{ rowId: row!._id, status: "PAID" }],
    }),
  );
  expect(await listed()).toHaveLength(1);
});

it("replays commands, and refuses stale versions and bad values", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  const row = {
    employeeId: id as string,
    effectiveDate: "2026-01-01",
    payType: "MONTHLY" as const,
    amountSatang: 2_000_000,
    reason: "Start",
    expectedVersion: 0,
  };
  const save = (change: Partial<typeof row>, requestId = hrRequestId()) =>
    f.call(HR_USER, salary.saveMany, {
      requestId,
      rows: [{ ...row, ...change }],
    });
  const requestId = hrRequestId();
  const first = saved(await save({}, requestId));
  expect(await save({}, requestId)).toMatchObject({
    replayed: true,
    documentId: first.documentId,
  });
  expect(await f.all("hrSalaries")).toHaveLength(1);
  for (const [change, code] of [
    [{}, "VERSION_CONFLICT"],
    [{ expectedVersion: 1, amountSatang: -1 }, "AMOUNT_INVALID"],
    [{ expectedVersion: 1, reason: " " }, "REASON_REQUIRED"],
    [{ effectiveDate: "2026-02-30" }, "DATE_INVALID"],
  ] as const)
    expect(await save(change)).toMatchObject({ error: { code } });
  saved(
    await f.call(HR_USER, salary.remove, {
      requestId: hrRequestId(),
      id: first.documentId,
      expectedVersion: 1,
    }),
  );
  expect(await f.all("hrSalaries")).toHaveLength(0);
  expect(await saveSettings(f, { cutOffDay: 30 })).toMatchObject({
    error: { code: "PAYROLL_SETTING_INVALID", field: "cutOffDay" },
  });

  const create = {
    requestId: hrRequestId(),
    kind: "REGULAR" as const,
    payMonth: "2026-11",
    payType: "ALL" as const,
  };
  const run = saved(await f.call(HR_USER, runs.create, create));
  expect(await f.call(HR_USER, runs.create, create)).toMatchObject({
    replayed: true,
    documentId: run.documentId,
  });
  expect(
    await f.call(HR_USER, runs.create, {
      ...create,
      requestId: hrRequestId(),
      from: FROM,
      to: "2026-11-30",
    }),
  ).toMatchObject({ error: { code: "PAY_RANGE_INVALID" } });
  saved(
    await f.call(HR_USER, runs.cancel, {
      requestId: hrRequestId(),
      runId: run.documentId,
      expectedVersion: 1,
    }),
  );
  expect(
    ready(await f.call(HR_USER, reads.runs, { status: "CANCELLED" })).items,
  ).toHaveLength(1);
  // A cancelled run no longer holds the month.
  await f.create();
});

it("waits until every covered day is closed at its latest version", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 2_000_000);
  const periodId = await f.close({ [id]: {} });
  await f.world.t.run((ctx) =>
    ctx.db.patch(periodId as never, { status: "DRAFT" } as never),
  );
  const runId = await f.create();
  await f.calculate(runId);
  expect((await f.rowsOf(runId))[0]!.issues).toEqual(["ATTENDANCE_NOT_CLOSED"]);
  expect(TO).toBe("2026-11-25");
});
