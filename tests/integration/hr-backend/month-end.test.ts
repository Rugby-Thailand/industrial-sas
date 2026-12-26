/** One month through the real commands: clock, request, close, pay, slip. */
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as bonuses from "../../../convex/hr/bonuses";
import * as claims from "../../../convex/hr/claims";
import * as claimPayments from "../../../convex/hr/claimPayments";
import * as leave from "../../../convex/hr/leave";
import * as leavePay from "../../../convex/hr/leavePay";
import * as files from "../../../convex/hr/payrollFiles";
import * as payments from "../../../convex/hr/payrollPayments";
import * as periods from "../../../convex/hr/periods";
import * as reads from "../../../convex/hr/payrollReads";
import * as requests from "../../../convex/hr/requests";
import * as review from "../../../convex/hr/review";
import * as runs from "../../../convex/hr/payrollRuns";
import * as payrollSettings from "../../../convex/hr/payrollSettings";
import * as salary from "../../../convex/hr/salary";
import * as slips from "../../../convex/hr/payrollSlips";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { PAY_SETTINGS } from "../../fixtures/hr-payroll";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

const MONTH = "2026-12";
const START = "2026-11-26";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(-4, 7));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("turns a month of clocking into correct, paid salaries", async () => {
  const f = await timeWorld(
    {
      "hr/bonuses": bonuses,
      "hr/claims": claims,
      "hr/claimPayments": claimPayments,
      "hr/leave": leave,
      "hr/leavePay": leavePay,
      "hr/payrollFiles": files,
      "hr/payrollPayments": payments,
      "hr/payrollReads": reads,
      "hr/payrollRuns": runs,
      "hr/payrollSettings": payrollSettings,
      "hr/payrollSlips": slips,
      "hr/requests": requests,
      "hr/review": review,
      "hr/salary": salary,
    },
    { rules: { attendance: { lateAfterMinutes: 5 } } },
  );
  const approver = await f.member("approver", "ORG_ADMIN");
  const people = ["E001", "E002", "E003"].map((code) => f.person(code));
  const [first, second, third] = people;
  const command = () => ({ requestId: hrRequestId() });
  const insert = (table: string, fields: object) =>
    f.world.t.run((ctx) =>
      ctx.db.insert(
        table as never,
        { orgId: f.world.orgA, ...fields } as never,
      ),
    ) as Promise<string>;

  saved(
    await f.call(HR_USER, salary.saveMany, {
      ...command(),
      rows: people.map(({ id }) => ({
        employeeId: id,
        effectiveDate: "2026-01-01",
        payType: "MONTHLY" as const,
        amountSatang: 1_800_000,
        reason: "Hired",
        expectedVersion: 0,
      })),
    }),
  );
  for (const { id, code } of people) {
    saved(
      await f.call(HR_USER, salary.saveProfile, {
        ...command(),
        employeeId: id,
        expectedVersion: 0,
        profile: { tax: { mode: "AUTOMATIC" }, ssoMember: true },
      }),
    );
    await insert("hrEmployeePayments", {
      employeeId: id,
      method: "BANK",
      bankName: "Bank",
      accountNumber: `0000${code}`,
      accountName: code,
      version: 1,
      createdAt: 0,
      createdByUserId: f.world.userA,
      updatedAt: 0,
      updatedByUserId: f.world.userA,
    });
  }

  // The requests, each approved by someone other than the person asking.
  const ask = async (details: object) => {
    const id = saved(
      await f.call(first!.subject, requests.submit, {
        ...command(),
        details: details as never,
        reason: "Month end stock count",
      }),
    ).documentId as Id<"hrRequests">;
    saved(
      await f.call(HR_USER, requests.decide, {
        ...command(),
        id,
        outcome: "APPROVED",
        expectedVersion: 1,
      }),
    );
    return id;
  };
  const travel = saved(
    await f.call(HR_USER, claims.saveCategory, {
      ...command(),
      name: "Travel",
      taxable: false,
      receiptRequired: false,
      active: true,
      expectedVersion: 0,
    }),
  ).documentId;
  saved(
    await f.call(HR_USER, claims.saveAdvanceSettings, {
      ...command(),
      enabled: true,
      maxAmountSatang: 500_000,
      maxInstallments: 3,
      maxMonthsAhead: 3,
      minWorkedDays: 0,
      approvalDocumentRequired: false,
      expectedVersion: 0,
    }),
  );
  vi.setSystemTime(at(1, 7));
  await ask({
    kind: "EXPENSE",
    title: "Visit",
    expenseDate: dec(1),
    lines: [{ categoryId: travel, amountSatang: 50_000, attachmentIds: [] }],
    totalSatang: 50_000,
    settlement: "PAYROLL",
    payMonth: MONTH,
  });
  const advance = await ask({
    kind: "ADVANCE",
    amountSatang: 300_000,
    installments: 1,
    firstPayMonth: MONTH,
  });
  saved(
    await f.call(HR_USER, claimPayments.record, {
      ...command(),
      claimId: advance,
      paidDate: dec(1),
      reference: "TRF-1",
    }),
  );
  await ask({
    kind: "OVERTIME",
    date: dec(21),
    intervals: [{ startTime: "18:00", endTime: "20:00", endsNextDay: false }],
  });

  // One and a half of E003's two leave days are paid.
  await insert("hrPolicyVersions", {
    capability: "LEAVE",
    config: thailandDefaults(),
    effectiveDate: "2026-01-01",
    version: 1,
    draftVersion: 1,
    preset: "TEST",
    coverageConfirmed: true,
    existingBenefitsReviewed: true,
    activatedAt: 0,
    activatedByUserId: f.world.userA,
  });
  await insert("hrLeaveAccounts", {
    employeeId: third!.id,
    warehouseId: f.siteId,
    type: "SICK",
    periodStart: "2026-01-01",
    periodEnd: "2026-12-31",
    granted: 30,
    used: 28.5,
    reserved: 0,
    paidUsed: 28.5,
    paidReserved: 0,
    asOf: "2026-01-01",
    sourceReference: "Opening",
    version: 1,
    reconciledByUserId: f.world.userA,
    reconciledAt: 0,
  });
  const sick = {
    type: "SICK" as const,
    from: dec(22),
    to: dec(23),
    reason: "Planned treatment",
  };
  const prepared = await f.call(third!.subject, leave.preview, sick);
  const leaveRequestId = saved(
    await f.call(third!.subject, leave.submit, {
      ...command(),
      ...sick,
      expectedPreviewHash:
        ("previewHash" in prepared && prepared.previewHash) || "x",
    }),
  ).documentId as string;
  saved(
    await f.call(HR_USER, leave.decide, {
      ...command(),
      leaveRequestId,
      expectedVersion: 1,
      decision: "APPROVE",
    }),
  );

  // Everyone clocks every weekday. E002 misses the 10th without a reason and
  // the 11th with a paper leave form; E001 is half an hour late on the 3rd,
  // which must cost nothing.
  for (let day = -4; day <= 25; day += 1) {
    const weekday = new Date(at(day, 12)).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const { code } of people) {
      if (code === "E002" && (day === 10 || day === 11)) continue;
      if (code === "E003" && (day === 22 || day === 23)) continue;
      const start = code === "E001" && day === 3 ? at(day, 8, 30) : at(day, 8);
      const end = code === "E001" && day === 21 ? at(day, 20) : at(day, 17);
      vi.setSystemTime(start);
      saved(await f.clockIn(code, start));
      saved(await f.clockOut(code, end));
    }
  }

  vi.setSystemTime(at(26, 9));
  // A missed day must be settled by a person before the month can close.
  for (const [day, disposition] of [
    [10, "ABSENT"],
    [11, "LEAVE"],
  ] as const)
    saved(
      await f.call(HR_USER, review.disposeDay, {
        ...command(),
        employeeId: second!.id,
        businessDate: dec(day),
        expectedRevision: 0,
        disposition,
        reason: "Settled by HR",
      }),
    );
  const periodId = await f.close(START, 25);
  const batch = saved(
    await f.call(HR_USER, bonuses.create, {
      ...command(),
      kind: "BONUS",
      direction: "EARNING",
      payMonth: MONTH,
      label: "Year-end bonus",
      taxable: true,
      ssoWage: false,
      lines: [{ employeeId: first!.id, amountSatang: 500_000 }],
    }),
  ).documentId;
  saved(
    await f.call(approver.subject, bonuses.decide, {
      ...command(),
      id: batch,
      expectedVersion: 1,
      outcome: "APPROVED",
    }),
  );

  saved(
    await f.call(HR_USER, payrollSettings.save, {
      ...command(),
      expectedVersion: 0,
      settings: PAY_SETTINGS,
    }),
  );
  const runId = saved(
    await f.call(HR_USER, runs.create, {
      ...command(),
      kind: "REGULAR",
      payMonth: MONTH,
      payType: "ALL",
    }),
  ).documentId;
  const version = async () =>
    ready(await f.call(HR_USER, reads.run, { runId })).run.version as number;
  const confirm = async () =>
    saved(
      await f.call(approver.subject, runs.confirm, {
        ...command(),
        runId,
        expectedVersion: await version(),
      }),
    );
  const revise = () =>
    f.call(HR_USER, periods.startRevision, {
      ...command(),
      periodId,
      reason: "Wrong punch",
    });
  const calculate = async () =>
    saved(await f.call(HR_USER, runs.calculate, { ...command(), runId }));
  // Nobody has said whether the paper leave is paid, so nothing is guessed.
  expect(await calculate()).toMatchObject({
    status: "CALCULATED",
    employees: 3,
    blocked: 1,
  });
  const paperLeave = () =>
    f.call(HR_USER, leavePay.save, {
      ...command(),
      employeeId: second!.id,
      dates: [dec(11)],
      payPercent: 50,
    });
  const undecided = { employeeId: second!.id, from: START, to: dec(25) };
  expect(
    ready(await f.call(HR_USER, leavePay.list, undecided)).items,
  ).toMatchObject([{ date: dec(11), payPercent: null }]);
  expect(
    await f.call(HR_USER, leavePay.save, {
      ...command(),
      employeeId: second!.id,
      dates: [dec(10)],
      payPercent: 100,
    }),
  ).toMatchObject({ error: { code: "LEAVE_DAY_REQUIRED" } });
  saved(await paperLeave());
  expect(await calculate()).toMatchObject({ employees: 3, blocked: 0 });
  const rows = (await f.look(HR_USER, reads.rows, { runId })).items!;
  expect(
    rows.map((row) => [
      row.employeeCode,
      Object.fromEntries(
        row.lines.map((line: { code: string; amountSatang: number }) => [
          line.code,
          line.amountSatang,
        ]),
      ),
      row.net,
    ]),
  ).toEqual([
    // 18,000 + 2 h × 75 × 1.5 + 5,000 + 500 − 3,000 − 875
    ["E001", expect.objectContaining({ SALARY: 1_800_000 }), 1_985_000],
    // 18,000 − 600 for the missed day − 300 for half the leave − 5% of 17,100
    ["E002", expect.objectContaining({ SALARY: 1_800_000 }), 1_624_500],
    // 18,000 − 300 for the unpaid half day − 5% of 17,500, the ceiling
    ["E003", expect.objectContaining({ SALARY: 1_800_000 }), 1_682_500],
  ]);

  // The attendance behind confirmed pay cannot be reopened under it…
  expect(await confirm()).toMatchObject({ status: "CONFIRMED" });
  expect(await revise()).toMatchObject({
    error: { code: "PERIOD_USED_BY_PAYROLL" },
  });
  expect(await paperLeave()).toMatchObject({
    error: { code: "PAYROLL_LOCKED" },
  });
  // …until that payroll itself is reopened.
  saved(
    await f.call(approver.subject, runs.reopen, {
      ...command(),
      runId,
      expectedVersion: await version(),
      reason: "Wrong punch",
    }),
  );
  saved(await revise());
  await calculate();
  expect(
    (await f.look(HR_USER, reads.rows, { runId })).items![0]!.issues,
  ).toContain("ATTENDANCE_NOT_CLOSED");
  await f.publish(periodId);
  expect(await calculate()).toMatchObject({ employees: 3, blocked: 0 });
  expect(await confirm()).toMatchObject({ status: "CONFIRMED" });

  await insert("entitlements", { key: "hr.payrollPayments", enabled: true });
  const file = saved(
    await f.freshCall(HR_USER, files.download, {
      ...command(),
      file: "BANK",
      period: runId,
    }),
  );
  for (const amount of ["19850.00", "16245.00", "16825.00"])
    expect(file.csv).toContain(amount);
  const paid = (await f.look(HR_USER, reads.rows, { runId })).items!;
  expect(
    await f.call(HR_USER, payments.record, {
      ...command(),
      runId,
      results: paid.map((row) => ({
        rowId: row._id,
        status: "PAID" as const,
        reference: "T1",
      })),
    }),
  ).toMatchObject({ status: "PAID" });
  expect(await revise()).toMatchObject({
    error: { code: "PERIOD_USED_BY_PAYROLL" },
  });

  const [slip] = ready(await f.call(first!.subject, slips.self, {})).items;
  const open = async (subject: string) =>
    (
      (await f.world.t
        .withIdentity({
          subject,
          org_id: "org_fixture_a",
          fva: [0, -1],
          iat: Math.floor(Date.now() / 1000),
          sid: "sess",
        } as never)
        .mutation(makeFunctionReference<"mutation">("hr/payrollSlips:open"), {
          ...command(),
          rowId: slip!.id,
        })) as { value: Record<string, unknown> }
    ).value;
  expect(await open(first!.subject)).toMatchObject({ net: 1_985_000 });
  expect(await open(third!.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
});
