import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as bonuses from "../../../convex/hr/bonuses";
import * as payItems from "../../../convex/hr/payItems";
import * as files from "../../../convex/hr/payrollFiles";
import * as payments from "../../../convex/hr/payrollPayments";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import * as settings from "../../../convex/hr/payrollSettings";
import * as slips from "../../../convex/hr/payrollSlips";
import * as salary from "../../../convex/hr/salary";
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

it("pays the 18,000 example from salary to slip, once", async () => {
  const f = await payrollWorld({}, { payments: true });
  const staff = await f.member("staff");
  const id = await f.employee("E001", { userId: staff.userId });
  await f.pay(id, 1_800_000);
  await f.profile(id);
  await f.bank(id, "0012345678");
  await f.close({ [id]: {} });
  await f.overtime(id, "WORKDAY_OT", 15_000, 600);
  await f.overtime(id, "HOLIDAY_WORK", 10_000, 480);
  await f.overtime(id, "HOLIDAY_OT", 30_000, 120);
  const runId = await f.create();
  expect(await f.calculate(runId)).toMatchObject({
    status: "CALCULATED",
    work: null,
    employees: 1,
    blocked: 0,
  });
  const [row] = await f.rowsOf(runId);
  expect(row).toMatchObject({
    earnings: 2_017_500,
    ssoEmployee: 87_500,
    ssoEmployer: 87_500,
    tax: 0,
    net: 1_930_000,
    issues: [],
    // Earlier months of the year were never entered for this employee.
    warnings: ["TAX_OPENING_MISSING"],
  });

  expect(await f.confirm(runId, HR_USER)).toMatchObject({
    error: { code: "PAYROLL_APPROVER_REQUIRED" },
  });
  expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
  expect(await f.all("hrOvertimeEntries")).toMatchObject([
    { status: "CONSUMED", runId },
    { status: "CONSUMED", runId },
    { status: "CONSUMED", runId },
  ]);
  const slipsOf = async () =>
    ready(await f.call(staff.subject, slips.self, {})).items;
  expect(await slipsOf()).toEqual([]);

  const file = saved(
    await f.freshCall(HR_USER, files.download, {
      requestId: hrRequestId(),
      file: "BANK",
      period: runId,
    }),
  );
  expect(file.csv).toContain(",0012345678,Holder,19300.00\r\n");
  expect(file.totals).toEqual({ rows: 1, net: file.runTotals!.net });

  const requestId = hrRequestId();
  const payment = {
    requestId,
    runId,
    results: [{ rowId: row!._id, status: "PAID" as const, reference: "T1" }],
  };
  expect(await f.call(HR_USER, payments.record, payment)).toMatchObject({
    status: "PAID",
    replayed: false,
  });
  expect(await f.call(HR_USER, payments.record, payment)).toMatchObject({
    status: "PAID",
    replayed: true,
  });
  expect(
    await f.call(HR_USER, payments.record, {
      ...payment,
      requestId: hrRequestId(),
    }),
  ).toMatchObject({ error: { code: "PAYMENT_ALREADY_RECORDED" } });

  const listed = await slipsOf();
  expect(listed).toMatchObject([
    { payMonth: "2026-11", payDate: "2026-11-30" },
  ]);
  expect(JSON.stringify(listed)).not.toContain("1930000");
  expect(await f.all("hrNotifications")).toHaveLength(1);
  expect(
    await f.call(staff.subject, slips.open, {
      requestId: hrRequestId(),
      rowId: row!._id,
    }),
  ).toMatchObject({ error: { code: "REVERIFICATION_REQUIRED" } });

  const trail = JSON.stringify(await f.all("auditEvents"));
  for (const amount of ["1800000", "1930000", "19300", "2017500"])
    expect(trail).not.toContain(amount);
});

it("opens a slip only for its owner with a fresh sign-in", async () => {
  const f = await payrollWorld();
  const staff = await f.member("staff");
  const other = await f.member("other");
  const id = await f.employee("E001", { userId: staff.userId });
  await f.employee("E002", {
    userId: other.userId,
    employmentStartDate: "2026-12-01",
  });
  await f.pay(id, 1_800_000);
  await f.profile(id);
  await f.close({ [id]: {} });
  saved(
    await f.call(HR_USER, settings.save, {
      requestId: hrRequestId(),
      expectedVersion: 1,
      settings: {
        frequency: "ONCE",
        cutOffDay: 25,
        payDate: { rule: "LAST_WORKING_DAY" },
        monthDays: 30,
        hoursPerDay: 8,
        requireSeparateApprover: false,
        payslipRelease: "CONFIRMED",
        pvdEmployeeBasisPoints: 0,
        pvdEmployerBasisPoints: 0,
      },
    }),
  );
  const runId = await f.create();
  await f.calculate(runId);
  expect(await f.confirm(runId, HR_USER)).toMatchObject({
    status: "CONFIRMED",
    work: null,
  });
  const [row] = await f.rowsOf(runId);
  const open = async (subject: string) => {
    const out = (await f.world.t
      .withIdentity({
        subject,
        org_id: "org_fixture_a",
        fva: [0, -1],
        iat: Math.floor(Date.now() / 1000),
        sid: "sess",
      } as never)
      .mutation(makeFunctionReference<"mutation">("hr/payrollSlips:open"), {
        requestId: hrRequestId(),
        rowId: row!._id,
      })) as { ok: boolean; value: Record<string, unknown> };
    return out.value;
  };
  expect(await open(staff.subject)).toMatchObject({
    written: true,
    net: 1_712_500,
    lines: [{ code: "SALARY" }, { code: "SSO", amountSatang: 87_500 }],
  });
  expect(await open(other.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
});

it("cuts unpaid absence and leave once, and never for lateness", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  await f.profile(id, { mode: "NONE" });
  saved(
    await f.call(HR_USER, payItems.save, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      item: {
        code: "diligence",
        name: "Diligence",
        direction: "EARNING",
        amountSatang: 70_000,
        taxable: true,
        ssoWage: false,
        perfectAttendance: true,
        eligibility: "ALL",
        active: true,
      },
    }),
  );
  const outcome = (
    classification: string,
    extra: Record<string, unknown> = {},
  ) => ({
    classification,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    penaltyPoints: 0,
    ...extra,
  });
  const periodId = await f.close({
    [id]: { "2026-11-03": { result: outcome("LATE", { lateMinutes: 45 }) } },
  });
  const runId = await f.create();
  await f.calculate(runId);
  expect((await f.rowsOf(runId))[0]).toMatchObject({
    net: 3_000_000 - 87_500,
    lines: [{ code: "SALARY" }, { code: "SSO" }],
  });

  // A revised period: one absence, one unpaid and one paid leave day.
  await f.world.t.run((ctx) =>
    ctx.db.patch(periodId as Id<"hrPeriods">, { latestClosedVersion: 2 }),
  );
  await f.close(
    {
      [id]: {
        "2026-11-03": { disposition: "ABSENT", result: outcome("ABSENT") },
        "2026-11-04": {
          disposition: "LEAVE",
          result: outcome("LEAVE", { leavePayPercent: 0 }),
        },
        "2026-11-05": {
          disposition: "LEAVE",
          result: outcome("LEAVE", { leavePayPercent: 100 }),
        },
      },
    },
    2,
    periodId,
  );
  expect(await f.confirm(runId)).toMatchObject({
    status: "DRAFT",
    failure: { code: "PAYROLL_STALE" },
  });
  await f.calculate(runId);
  expect((await f.rowsOf(runId))[0]).toMatchObject({
    net: 3_000_000 - 200_000 - 87_500,
  });
});

it("blocks a run with missing salary, open attendance or negative net", async () => {
  const f = await payrollWorld();
  const noSalary = await f.employee("E001");
  const noPeriod = await f.employee("E002");
  const indebted = await f.employee("E003");
  await f.pay(noPeriod, 2_000_000);
  await f.pay(indebted, 2_000_000);
  await f.close({ [noSalary]: {}, [indebted]: {} });
  await f.insert("hrPayAdjustments", {
    employeeId: indebted,
    payMonth: "2026-11",
    direction: "DEDUCTION",
    kind: "ADVANCE_REPAYMENT",
    label: "Advance",
    amountSatang: 2_000_001,
    taxable: false,
    ssoWage: false,
    sourceTable: "hrRequests",
    sourceId: "x",
    part: 1,
    status: "READY",
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
  });
  const runId = await f.create();
  // A repayment larger than the pay waits for a later pay: a warning on
  // that row, never a block on everyone's payroll.
  expect(await f.calculate(runId)).toMatchObject({ employees: 3, blocked: 2 });
  expect(
    (await f.rowsOf(runId)).map((row: { issues: string[] }) => row.issues),
  ).toEqual([["SALARY_MISSING"], ["ATTENDANCE_NOT_CLOSED"], []]);
  expect(await f.confirm(runId)).toMatchObject({
    error: { code: "PAYROLL_HAS_ISSUES" },
  });

  const { items: due } = await f.look(HR_USER, reads.waiting, {
    payMonth: "2026-11",
  });
  const [waiting] = due!;
  saved(
    await f.call(HR_USER, reads.defer, {
      requestId: hrRequestId(),
      id: waiting!.id,
      payMonth: "2026-12",
      expectedUpdatedAt: waiting!.updatedAt,
    }),
  );
  saved(
    await f.call(HR_USER, runs.update, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      payDate: "2026-11-30",
      excludedEmployeeIds: [noSalary, noPeriod],
    }),
  );
  expect(await f.calculate(runId)).toMatchObject({ employees: 1, blocked: 0 });
  expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
});

it("refuses a second run of the same people and range", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 2_000_000);
  await f.close({ [id]: {} });
  const runId = await f.create();
  expect(
    await f.call(HR_USER, runs.create, {
      requestId: hrRequestId(),
      kind: "REGULAR",
      payMonth: "2026-11",
      payType: "MONTHLY",
    }),
  ).toMatchObject({ error: { code: "PAYROLL_RUN_EXISTS" } });
  await f.calculate(runId);
  await f.confirm(runId);
  const again = await f.create({ employeeIds: [id] });
  expect(await f.calculate(again)).toMatchObject({ blocked: 1 });
  expect((await f.rowsOf(again))[0]!.issues).toEqual(["ALREADY_PAID"]);
  // Nor may the salary behind paid history change.
  expect(
    await f.call(HR_USER, salary.saveMany, {
      requestId: hrRequestId(),
      rows: [
        {
          employeeId: id,
          effectiveDate: TO,
          payType: "MONTHLY",
          amountSatang: 1,
          reason: "x",
          expectedVersion: 0,
        },
      ],
    }),
  ).toMatchObject({ error: { code: "SALARY_DATE_LOCKED" } });
});

it("returns to draft when a bonus arrives after the calculation", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 2_000_000);
  await f.close({ [id]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  const batch = saved(
    await f.call(HR_USER, bonuses.create, {
      requestId: hrRequestId(),
      kind: "BONUS",
      direction: "EARNING",
      payMonth: "2026-11",
      label: "Year-end bonus",
      taxable: true,
      ssoWage: false,
      lines: [{ employeeId: id, salaryBasisPoints: 15_000 }],
    }),
  ).documentId;
  const decide = (subject: string) =>
    f.call(subject, bonuses.decide, {
      requestId: hrRequestId(),
      id: batch,
      expectedVersion: 1,
      outcome: "APPROVED",
    });
  expect(await decide(HR_USER)).toMatchObject({
    error: { code: "PAYROLL_APPROVER_REQUIRED" },
  });
  saved(await decide(f.approver.subject));
  expect(await decide(f.approver.subject)).toMatchObject({
    error: { code: "VERSION_CONFLICT" },
  });
  expect(await f.confirm(runId)).toMatchObject({ status: "DRAFT" });
  expect(await f.all("hrPayAdjustments")).toMatchObject([{ status: "READY" }]);

  await f.calculate(runId);
  expect((await f.rowsOf(runId))[0]!.lines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: "BONUS", amountSatang: 3_000_000 }),
    ]),
  );
  await f.confirm(runId);
  expect(
    await f.call(f.approver.subject, bonuses.cancel, {
      requestId: hrRequestId(),
      id: batch,
      expectedVersion: 2,
    }),
  ).toMatchObject({ error: { code: "PAYROLL_LOCKED" } });

  // Reopening gives the bonus back and withdraws the confirmation.
  expect(
    await f.call(f.approver.subject, runs.reopen, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      reason: "Wrong bonus",
    }),
  ).toMatchObject({ status: "DRAFT" });
  expect(await f.all("hrPayAdjustments")).toMatchObject([{ status: "READY" }]);
  saved(
    await f.call(f.approver.subject, bonuses.cancel, {
      requestId: hrRequestId(),
      id: batch,
      expectedVersion: 2,
    }),
  );
  expect(await f.all("hrPayAdjustments")).toMatchObject([{ status: "VOID" }]);
});

it("pays a bonus on its own with a supplementary run", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.employee("E002");
  await f.pay(id, 5_000_000);
  await f.profile(id);
  const batch = saved(
    await f.call(HR_USER, bonuses.create, {
      requestId: hrRequestId(),
      kind: "BONUS",
      direction: "EARNING",
      payMonth: "2026-11",
      label: "Bonus",
      taxable: true,
      ssoWage: false,
      lines: [{ employeeId: id, amountSatang: 10_000_000 }],
    }),
  ).documentId;
  saved(
    await f.call(f.approver.subject, bonuses.decide, {
      requestId: hrRequestId(),
      id: batch,
      expectedVersion: 1,
      outcome: "APPROVED",
    }),
  );
  const runId = await f.create({ kind: "SUPPLEMENTARY" });
  expect(await f.calculate(runId)).toMatchObject({ employees: 1, blocked: 0 });
  expect((await f.rowsOf(runId))[0]).toMatchObject({
    earnings: 10_000_000,
    ssoEmployee: 0,
  });
});

it("keeps a run confirmed until every transfer succeeds", async () => {
  const f = await payrollWorld({}, { payments: true });
  const people = [await f.employee("E001"), await f.employee("E002")];
  for (const id of people) await f.pay(id, 2_000_000);
  await f.close(Object.fromEntries(people.map((id) => [id, {}])));
  const runId = await f.create();
  await f.calculate(runId);
  await f.confirm(runId);
  const rows = await f.rowsOf(runId);
  const record = (index: number, status: "PAID" | "FAILED", reason?: string) =>
    f.call(HR_USER, payments.record, {
      requestId: hrRequestId(),
      runId,
      results: [
        { rowId: rows[index]!._id, status, ...(reason ? { reason } : {}) },
      ],
    });
  expect(await record(0, "PAID")).toMatchObject({
    status: "CONFIRMED",
    paid: 1,
  });
  expect(await record(1, "FAILED")).toMatchObject({
    error: { code: "REASON_REQUIRED" },
  });
  expect(await record(1, "FAILED", "Closed account")).toMatchObject({
    status: "CONFIRMED",
  });
  expect(
    await f.call(f.approver.subject, runs.reopen, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      reason: "x",
    }),
  ).toMatchObject({ error: { code: "PAYROLL_ALREADY_PAID" } });
  expect(await record(1, "PAID")).toMatchObject({ status: "PAID", paid: 2 });
  expect(await record(0, "FAILED", "Returned")).toMatchObject({
    status: "CONFIRMED",
    paid: 1,
  });
  expect(await record(0, "PAID")).toMatchObject({ status: "PAID" });
});

it("calculates and confirms a large run in exact steps", async () => {
  const f = await payrollWorld();
  const people: string[] = [];
  for (let index = 0; index < 45; index += 1)
    people.push(await f.employee(`E${String(index).padStart(3, "0")}`));
  for (let at = 0; at < people.length; at += 40)
    saved(
      await f.call(HR_USER, salary.saveMany, {
        requestId: hrRequestId(),
        rows: people.slice(at, at + 40).map((employeeId) => ({
          employeeId,
          effectiveDate: "2026-01-01",
          payType: "MONTHLY" as const,
          amountSatang: 2_000_000,
          reason: "Start",
          expectedVersion: 0,
        })),
      }),
    );
  await f.close(Object.fromEntries(people.map((id) => [id, {}])));
  const runId = await f.create();
  const finish = async (first: { work?: { step: number } | null }) => {
    let answer = first;
    let steps = 1;
    while (answer.work) {
      const { step } = answer.work;
      const go = () =>
        f.call(HR_USER, runs.advance, {
          requestId: hrRequestId(),
          runId,
          step,
        });
      answer = saved(await go());
      expect(await go()).toMatchObject({
        error: { code: "PAYROLL_STEP_STALE" },
      });
      steps += 1;
    }
    return { answer, steps };
  };
  const calculated = await finish(await f.calculate(runId));
  expect(calculated).toMatchObject({
    steps: 3,
    answer: { status: "CALCULATED", employees: 45 },
  });
  const begun = await f.confirm(runId);
  expect(begun).toMatchObject({ work: { kind: "CONFIRMING" } });
  expect(
    await f.call(HR_USER, runs.cancel, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
    }),
  ).toMatchObject({ error: { code: "PAYROLL_BUSY" } });
  expect((await finish(begun as never)).answer).toMatchObject({
    status: "CONFIRMED",
  });
  expect(
    (await f.all("hrPayrollRows")).filter((row) => row.posted),
  ).toHaveLength(45);
  expect(
    (await f.look(HR_USER, reads.totals, { runId })).totals,
    // No payroll profile: insured by default, 875 baht each.
  ).toMatchObject({ employees: 45, net: 45 * (2_000_000 - 87_500) });
});

it("reconciles the SSO, tax and register files with the payroll", async () => {
  const f = await payrollWorld();
  const monthly = await f.employee("E001");
  const daily = await f.employee("E002", { employmentEndDate: "2026-11-20" });
  await f.pay(monthly, 6_000_000);
  await f.pay(daily, 50_000, "DAILY");
  saved(
    await f.call(HR_USER, salary.saveProfile, {
      requestId: hrRequestId(),
      employeeId: monthly,
      expectedVersion: 0,
      profile: {
        tax: { mode: "AUTOMATIC", allowancesSatang: 6_000_000 },
        ssoMember: true,
        opening: {
          taxYear: "2026",
          incomeSatang: 60_000_000,
          taxSatang: 3_000_000,
          ssoSatang: 875_000,
          pvdSatang: 0,
        },
      },
    }),
  );
  await f.profile(daily);
  await f.insert("hrEmployeeProfiles", {
    employeeId: monthly,
    nationalId: "1101700203451",
    firstName: "=Somchai",
    lastName: "Jaidee",
    version: 1,
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
    updatedByUserId: f.world.userA,
  });
  await f.close({ [monthly]: {}, [daily]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  await f.confirm(runId);
  const rows = await f.rowsOf(runId);
  // 20 weekdays from 26 October to 20 November.
  expect(rows[1]).toMatchObject({ earnings: 1_000_000, ssoEmployee: 50_000 });
  const download = async (file: string, period: string) =>
    saved(
      await f.freshCall(HR_USER, files.download, {
        requestId: hrRequestId(),
        file: file as never,
        period,
      }),
    );
  const sso = await download("SSO", "2026-11");
  expect(sso.totals).toEqual({ rows: 2, employee: 137_500, employer: 137_500 });
  expect(sso.csv).toContain("1101700203451,,'=Somchai,Jaidee,60000.00,875.00");
  expect(sso.leftOut).toMatchObject([
    { employeeCode: "E002", reason: "NATIONAL_ID_MISSING" },
  ]);
  const tax = rows[0]!.tax;
  // 720,000 less 100,000, 60,000 and 10,500 is taxed 34,925; 30,000 is
  // withheld already and two pays are left.
  expect(tax).toBe(246_250);
  expect((await download("PND1", "2026-11")).totals).toEqual({
    rows: 2,
    income: 7_000_000,
    tax,
  });
  expect((await download("PND1KOR", "2026")).totals).toMatchObject({ tax });
  expect((await download("TAWI50", "2026")).csv).toContain("2026-12-20\r\n");
  const register = await download("REGISTER", runId);
  expect(register.totals!.net).toBe(register.runTotals!.net);
  expect(register.csv!.split("\r\n")).toHaveLength(4);
  expect(
    (await f.look(HR_USER, reads.yearSummary, { year: "2026" })).months,
  ).toMatchObject([
    { payMonth: "2026-11", runs: 1, companyCost: 7_000_000 + 137_500 },
  ]);
});

it("keeps fund savings apart from pay and adds up the balance", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  await f.close({ [id]: {} });
  saved(
    await f.call(HR_USER, salary.saveProvident, {
      requestId: hrRequestId(),
      employeeId: id,
      expectedVersion: 0,
      membership: {
        joinDate: "2026-01-01",
        employeeBasisPoints: 300,
        employerBasisPoints: 500,
        openingEmployeeSatang: 10_000,
        openingEmployerSatang: 20_000,
      },
    }),
  );
  const runId = await f.create();
  await f.calculate(runId);
  await f.confirm(runId);
  expect((await f.rowsOf(runId))[0]).toMatchObject({
    pvdEmployee: 90_000,
    pvdEmployer: 150_000,
    // With Social Security, the default without a payroll profile.
    deductions: 90_000 + 87_500,
  });
  expect(
    (await f.look(HR_USER, salary.employeePay, { employeeId: id })).provident,
  ).toMatchObject({
    balance: { employeeSatang: 100_000, employerSatang: 170_000 },
  });
});

it("keeps payroll away from other roles, sites, people and tenants", async () => {
  const f = await payrollWorld();
  const hrAdmin = await f.member("hradmin", "HR_ADMIN");
  const own = await f.employee("E001", { userId: f.world.userA });
  await expect(
    f.look(hrAdmin.subject, salary.employeePay, { employeeId: own }),
  ).rejects.toThrow("DENIED");
  await expect(f.call(hrAdmin.subject, reads.runs, {})).rejects.toThrow(
    "DENIED",
  );
  expect(
    await f.call(HR_USER, salary.saveMany, {
      requestId: hrRequestId(),
      rows: [
        {
          employeeId: own,
          effectiveDate: "2026-01-01",
          payType: "MONTHLY",
          amountSatang: 1_000,
          reason: "Raise",
          expectedVersion: 0,
        },
      ],
    }),
  ).toMatchObject({ error: { code: "OWN_PAY_FORBIDDEN" } });

  const foreign = (await f.world.t.run((ctx) =>
    ctx.db.insert("hrPayrollRuns", {
      orgId: f.world.orgB,
      number: "PR-1",
      kind: "REGULAR",
      status: "CALCULATED",
      payMonth: "2026-11",
      payType: "ALL",
      part: 1,
      parts: 1,
      from: FROM,
      to: TO,
      payDate: "2026-11-30",
      excludedEmployeeIds: [],
      totals: {
        employees: 1,
        blocked: 0,
        warned: 0,
        paid: 0,
        earnings: 1,
        deductions: 0,
        net: 1,
        tax: 0,
        ssoEmployee: 0,
        ssoEmployer: 0,
        pvdEmployee: 0,
        pvdEmployer: 0,
      },
      version: 1,
      createdAt: 0,
      createdByUserId: f.world.userA,
      updatedAt: 0,
      updatedByUserId: f.world.userA,
    } as never),
  )) as string;
  expect(await f.call(HR_USER, reads.run, { runId: foreign })).toMatchObject({
    code: "NOT_FOUND",
  });
  expect(
    await f.call(HR_USER, runs.confirm, {
      requestId: hrRequestId(),
      runId: foreign,
      expectedVersion: 1,
    }),
  ).toMatchObject({ error: { code: "NOT_FOUND" } });

  await f.world.t.run(async (ctx) => {
    const memberships = await ctx.db.query("memberships").collect();
    const mine = memberships.find((row) => row.userId === f.approver.userId)!;
    await ctx.db.patch(mine._id, { scopeMode: "WAREHOUSE_SCOPED" as never });
  });
  expect(await f.call(f.approver.subject, reads.runs, {})).toMatchObject({
    code: "PAYROLL_SCOPE_REQUIRED",
  });
});
