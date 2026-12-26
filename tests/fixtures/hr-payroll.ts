import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as bonuses from "../../convex/hr/bonuses";
import * as payItems from "../../convex/hr/payItems";
import * as files from "../../convex/hr/payrollFiles";
import * as payments from "../../convex/hr/payrollPayments";
import * as provision from "../../convex/hr/payrollProvision";
import * as reads from "../../convex/hr/payrollReads";
import * as runs from "../../convex/hr/payrollRuns";
import * as settings from "../../convex/hr/payrollSettings";
import * as slips from "../../convex/hr/payrollSlips";
import * as salary from "../../convex/hr/salary";
import { datesInRange, isoWeekday } from "../../convex/model/hr/calendar";
import { HR_USER, hrRequestId, hrWorld, ready, saved } from "./hr-backend";

/** The November 2026 pay range of the settings below. */
export const FROM = "2026-10-26";
export const TO = "2026-11-25";
const HOUR = 3_600_000;

/** What the test company answered. */
export const PAY_SETTINGS = {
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

type Day = { disposition?: string; result?: Record<string, unknown> };

/**
 * `hrWorld` with every payroll module, a second payroll administrator who may
 * approve, and shortcuts for closed attendance, pay and runs of the range.
 */
export async function payrollWorld(
  modules: Parameters<typeof hrWorld>[0] = {},
  options: {
    readonly settings?: false;
    /** Let the company pay from here, as an operator does. */
    readonly payments?: true;
  } = {},
) {
  const hr = await hrWorld({
    ...modules,
    "hr/bonuses": bonuses,
    "hr/payItems": payItems,
    "hr/payrollFiles": files,
    "hr/payrollPayments": payments,
    "hr/payrollProvision": provision,
    "hr/payrollReads": reads,
    "hr/payrollRuns": runs,
    "hr/payrollSettings": settings,
    "hr/payrollSlips": slips,
    "hr/salary": salary,
  });
  const { world, call } = hr;
  const approver = await hr.member("approver", "ORG_ADMIN");
  // Nothing calculates before the company has said how it pays.
  if (options.settings !== false)
    saved(
      await call(HR_USER, settings.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        settings: PAY_SETTINGS,
      }),
    );
  const payFromHere = (enabled: boolean) =>
    world.t.mutation(internal.hr.payrollProvision.setPayments, {
      orgId: world.orgA,
      enabled,
    });
  if (options.payments) await payFromHere(true);
  const insert = (table: string, fields: Record<string, unknown>) =>
    world.t.run((ctx) =>
      ctx.db.insert(table as never, { orgId: world.orgA, ...fields } as never),
    ) as Promise<string>;
  const audit = {
    version: 1,
    createdAt: 0,
    createdByUserId: world.userA,
    updatedAt: 0,
    updatedByUserId: world.userA,
  };
  /** A closed site period with one frozen row per day for each employee. */
  const close = async (
    people: Record<string, Record<string, Day>>,
    version = 1,
    period?: string,
    [from, to]: readonly [string, string] = [FROM, TO],
  ) => {
    const periodId =
      period ??
      (await insert("hrPeriods", {
        warehouseId: world.warehouses.alphaA,
        startDate: from,
        endDate: to,
        status: "CLOSED",
        draftVersion: version + 1,
        latestClosedVersion: version,
        ...audit,
        version: undefined,
      }));
    const versionId = await insert("hrPeriodVersions", {
      periodId,
      warehouseId: world.warehouses.alphaA,
      version,
      startDate: from,
      endDate: to,
      timezone: "Asia/Bangkok",
      siteCode: "A",
      siteName: "Alpha",
      fingerprint: "x",
      totals: {
        employees: 1,
        days: 31,
        workedMinutes: 0,
        outsideShiftMinutes: 0,
        absentDays: 0,
        leaveDays: 0,
        nonworkingDays: 0,
      },
      closedByUserId: world.userA,
      closedAt: version,
    });
    const rows: Record<string, unknown>[] = [];
    for (const [employeeId, days] of Object.entries(people))
      for (const date of datesInRange(from, to)) {
        const scheduled = isoWeekday(date) <= 5;
        const startAt = Date.parse(`${date}T01:00:00Z`);
        rows.push({
          orgId: world.orgA,
          versionId,
          employeeId,
          employeeCode: "x",
          employeeName: "x",
          businessDate: date,
          plan: scheduled
            ? {
                kind: "SCHEDULED",
                startAt,
                endAt: startAt + 9 * HOUR,
                breakMinutes: 60,
              }
            : { kind: "NONWORKING", reason: "OFF", breakMinutes: 0 },
          workedMinutes: 0,
          outsideShiftMinutes: 0,
          disposition: scheduled ? "WORKED" : "NONWORKING",
          ...(scheduled
            ? {
                result: {
                  classification: "ON_TIME",
                  lateMinutes: 0,
                  earlyLeaveMinutes: 0,
                  penaltyPoints: 0,
                },
              }
            : {}),
          ...days[date],
        });
      }
    await world.t.run(async (ctx) => {
      for (const row of rows) await ctx.db.insert("hrPeriodRows", row as never);
    });
    return periodId;
  };
  const pay = async (
    employeeId: string,
    amountSatang: number,
    payType: "MONTHLY" | "DAILY" = "MONTHLY",
  ) =>
    saved(
      await call(HR_USER, salary.saveMany, {
        requestId: hrRequestId(),
        rows: [
          {
            employeeId,
            effectiveDate: "2026-01-01",
            payType,
            amountSatang,
            reason: "Start",
            expectedVersion: 0,
          },
        ],
      }),
    );
  const profile = async (
    employeeId: string,
    tax: Record<string, unknown> = { mode: "AUTOMATIC" },
  ) =>
    saved(
      await call(HR_USER, salary.saveProfile, {
        requestId: hrRequestId(),
        employeeId,
        expectedVersion: 0,
        profile: { tax: tax as never, ssoMember: true },
      }),
    );
  const overtime = (
    employeeId: string,
    rateClass: string,
    multiplierBasisPoints: number,
    payableMinutes: number,
    businessDate = "2026-11-10",
  ) =>
    insert("hrOvertimeEntries", {
      employeeId,
      warehouseId: world.warehouses.alphaA,
      businessDate,
      rateClass,
      multiplierBasisPoints,
      requestedMinutes: payableMinutes,
      actualMinutes: payableMinutes,
      payableMinutes,
      source: "AUTOMATIC",
      status: "READY",
      createdAt: 0,
      updatedAt: 0,
    });
  const bank = (employeeId: string, accountNumber: string) =>
    insert("hrEmployeePayments", {
      employeeId,
      method: "BANK",
      bankName: "Bank",
      accountNumber,
      accountName: "Holder",
      ...audit,
    });
  const create = async (fields: Record<string, unknown> = {}) =>
    saved(
      await call(HR_USER, runs.create, {
        requestId: hrRequestId(),
        kind: "REGULAR",
        payMonth: "2026-11",
        payType: "ALL",
        ...fields,
      } as never),
    ).documentId as Id<"hrPayrollRuns">;
  const calculate = async (runId: string) =>
    saved(
      await call(HR_USER, runs.calculate, { requestId: hrRequestId(), runId }),
    );
  const version = async (runId: string) =>
    ready(await call(HR_USER, reads.run, { runId })).run.version as number;
  const confirm = async (runId: string, subject = approver.subject) =>
    call(subject, runs.confirm, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await version(runId),
    });
  const rowsOf = async (runId: string) =>
    (await hr.look(HR_USER, reads.rows, { runId })).items!;
  const all = (table: string) =>
    world.t.run((ctx) =>
      ctx.db.query(table as never).collect(),
    ) as unknown as Promise<Record<string, unknown>[]>;
  return {
    ...hr,
    approver,
    payFromHere,
    insert,
    close,
    pay,
    profile,
    overtime,
    bank,
    create,
    calculate,
    confirm,
    version,
    rowsOf,
    all,
  };
}
