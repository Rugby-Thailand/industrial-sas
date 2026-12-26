import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as claimPayments from "../../../convex/hr/claimPayments";
import * as claims from "../../../convex/hr/claims";
import * as leaveSettlements from "../../../convex/hr/leaveSettlements";
import * as myRequests from "../../../convex/hr/myRequests";
import * as peopleReports from "../../../convex/hr/peopleReports";
import * as requests from "../../../convex/hr/requests";
import { MAX_EXPENSE_LINES } from "../../../convex/model/hr/claims";
import { csvRecords } from "../../../convex/model/hr/employeeCsv";
import { EXPENSE_FILES } from "../../../convex/model/hr/files";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";
import { PAY_SETTINGS } from "../../fixtures/hr-payroll";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function fixture() {
  const hr = await hrWorld({
    "hr/requests": requests,
    "hr/claims": claims,
    "hr/claimPayments": claimPayments,
    "hr/myRequests": myRequests,
    "hr/peopleReports": peopleReports,
    "hr/leaveSettlements": leaveSettlements,
  });
  const boss = await hr.member("boss");
  const staff = await hr.member("staff");
  const approver = await hr.member("approver", "ORG_ADMIN");
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  const insert = (table: string, fields: object) =>
    hr.world.t.run((ctx) =>
      ctx.db.insert(
        table as never,
        { orgId: hr.world.orgA, ...fields } as never,
      ),
    ) as Promise<string>;
  const audit = {
    version: 1,
    createdAt: 0,
    createdByUserId: hr.world.userA,
    updatedAt: 0,
    updatedByUserId: hr.world.userA,
  };
  const salary = (
    amountSatang: number,
    payType: "MONTHLY" | "DAILY" = "MONTHLY",
  ) =>
    insert("hrSalaries", {
      employeeId: staffId,
      effectiveDate: "2024-01-01",
      payType,
      amountSatang,
      reason: "Hired",
      ...audit,
    });
  const category = async (name: string, fields: object = {}) =>
    saved(
      await hr.call(HR_USER, claims.saveCategory, {
        requestId: hrRequestId(),
        name,
        taxable: false,
        receiptRequired: false,
        active: true,
        expectedVersion: 0,
        ...fields,
      }),
    ).documentId as Id<"hrExpenseCategories">;
  const submit = (details: object) =>
    hr.call(staff.subject, requests.submit, {
      requestId: hrRequestId(),
      details: details as never,
      reason: "Work trip",
    });
  const approve = (id: string) =>
    hr.call(boss.subject, requests.decide, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      outcome: "APPROVED",
      expectedVersion: 1,
    });
  const pay = (id: string) =>
    hr.call(HR_USER, claimPayments.record, {
      requestId: hrRequestId(),
      claimId: id as Id<"hrRequests">,
      paidDate: "2026-12-19",
      reference: "TRF-1",
    });
  const adjustments = () =>
    hr.world.t.run((ctx) => ctx.db.query("hrPayAdjustments").collect());
  return {
    ...hr,
    boss,
    staff,
    approver,
    staffId,
    insert,
    audit,
    salary,
    category,
    submit,
    approve,
    pay,
    adjustments,
  };
}

const line = (categoryId: string, amountSatang: number) => ({
  categoryId,
  amountSatang,
  attachmentIds: [],
});
const expense = (lines: ReturnType<typeof line>[], fields: object = {}) => ({
  kind: "EXPENSE",
  title: "Visit",
  expenseDate: "2026-12-18",
  lines,
  totalSatang: lines.reduce((sum, item) => sum + item.amountSatang, 0),
  settlement: "PAYROLL",
  payMonth: "2026-12",
  ...fields,
});

it("pays an approved expense with salary, split by tax treatment, once", async () => {
  const f = await fixture();
  const travel = await f.category("Travel", { maxPerLineSatang: 100_000 });
  const gym = await f.category("Gym", { taxable: true });
  const receipt = await f.category("Meals", { receiptRequired: true });
  expect(await f.submit(expense([line(travel, 100_001)]))).toMatchObject({
    error: { code: "EXPENSE_OVER_CATEGORY_LIMIT" },
  });
  expect(await f.submit(expense([line(receipt, 5_000)]))).toMatchObject({
    error: { code: "RECEIPT_REQUIRED" },
  });
  expect(
    await f.submit(expense([line(travel, 10)], { totalSatang: 11 })),
  ).toMatchObject({ error: { code: "EXPENSE_TOTAL_MISMATCH" } });
  expect(await f.submit(expense([line(travel, 0)]))).toMatchObject({
    error: { code: "AMOUNT_INVALID" },
  });
  const { documentId: id } = saved(
    await f.submit(
      expense([line(travel, 50_000), line(gym, 30_000), line(travel, 1)]),
    ),
  );
  expect(await f.adjustments()).toEqual([]);
  saved(await f.approve(id));
  expect(await f.adjustments()).toMatchObject([
    { amountSatang: 50_001, taxable: false, kind: "EXPENSE", part: 1 },
    { amountSatang: 30_000, taxable: true, payMonth: "2026-12", part: 2 },
  ]);
  // Payroll pays it, so a separate payment is refused.
  expect(await f.pay(id)).toMatchObject({
    error: { code: "CLAIM_NOT_PAYABLE" },
  });
});

it("shows its sender the receipts to correct, and later the day it was paid", async () => {
  const f = await fixture();
  const travel = await f.category("Travel", { receiptRequired: true });
  const receipt = await f.insert("hrAttachments", {
    objectKey: "k",
    fileName: "taxi.jpg",
    contentType: "image/jpeg",
    size: 10,
    purpose: "REQUEST",
    uploadedByUserId: f.staff.userId,
    createdAt: Date.now(),
  });
  const own = async () => {
    const answer = ready(
      await f.call(f.staff.subject, myRequests.list, {}),
    ) as { employeeId: string; items: Record<string, unknown>[] };
    expect(answer.employeeId).toBe(f.staffId);
    return answer.items[0]!;
  };
  const details = expense(
    [{ ...line(travel, 12_345), attachmentIds: [receipt] as never[] }],
    { settlement: "SEPARATE", payMonth: undefined },
  );
  const { documentId: id } = saved(await f.submit(details));
  expect(await own()).not.toHaveProperty("files");
  saved(
    await f.call(f.boss.subject, requests.decide, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      outcome: "RETURNED",
      reason: "Which customer?",
      expectedVersion: 1,
    }),
  );
  expect(await own()).toMatchObject({
    status: "RETURNED",
    note: "Which customer?",
    files: [{ id: receipt, name: "taxi.jpg" }],
  });
  saved(
    await f.call(f.staff.subject, requests.resubmit, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      expectedVersion: 2,
      details: details as never,
      reason: "ABC",
    }),
  );
  saved(
    await f.call(f.boss.subject, requests.decide, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      outcome: "APPROVED",
      expectedVersion: 3,
    }),
  );
  expect(await own()).not.toHaveProperty("paidDate");
  saved(await f.pay(id));
  expect(await own()).toMatchObject({
    status: "APPROVED",
    paidDate: "2026-12-19",
  });
});

it("takes a receipt for each of the most lines, and says when there are too many", async () => {
  const f = await fixture();
  const travel = await f.category("Travel", { receiptRequired: true });
  const receipts = await Promise.all(
    Array.from({ length: EXPENSE_FILES.most + 1 }, (_, index) =>
      f.insert("hrAttachments", {
        objectKey: `k${index}`,
        fileName: `taxi-${index}.jpg`,
        contentType: "image/jpeg",
        size: 10,
        purpose: "REQUEST",
        uploadedByUserId: f.staff.userId,
        createdAt: Date.now(),
      }),
    ),
  );
  const claim = (files: readonly unknown[]) =>
    f.submit(
      expense(
        Array.from({ length: MAX_EXPENSE_LINES }, (_, index) => ({
          ...line(travel, 1_000),
          attachmentIds: files.filter(
            (_id, at) => at % MAX_EXPENSE_LINES === index,
          ) as never[],
        })),
      ),
    );
  expect(EXPENSE_FILES.most).toBeGreaterThanOrEqual(MAX_EXPENSE_LINES);
  expect(await claim(receipts)).toMatchObject({
    written: false,
    error: { code: "EXPENSE_FILES_LIMIT" },
  });
  saved(await claim(receipts.slice(1)));
});

it("records a separate expense payment and reports it", async () => {
  const f = await fixture();
  const travel = await f.category("Travel");
  const { documentId: id } = saved(
    await f.submit(
      expense([line(travel, 12_345)], {
        settlement: "SEPARATE",
        payMonth: undefined,
        title: "=SUM(A1)",
      }),
    ),
  );
  saved(await f.approve(id));
  expect(await f.adjustments()).toEqual([]);
  saved(await f.pay(id));
  expect(await f.pay(id)).toMatchObject({
    error: { code: "CLAIM_ALREADY_PAID" },
  });
  const range = { from: "2026-12-01", to: "2026-12-31" };
  expect(
    ready(
      await f.call(HR_USER, peopleReports.report, {
        report: "EXPENSES",
        ...range,
      }),
    ),
  ).toMatchObject({
    rows: [{ employee_code: "E001", amount: 12_345, paid_date: "2026-12-19" }],
    totals: { rows: 1, amount: 12_345 },
  });
  const file = saved(
    await f.call(HR_USER, peopleReports.download, {
      requestId: hrRequestId(),
      report: "EXPENSES",
      ...range,
    }),
  );
  const [header, row] = csvRecords(file.content!)!;
  expect(row![header!.indexOf("amount")]).toBe("123.45");
  expect(row![header!.indexOf("title")]).toBe("'=SUM(A1)");
});

it("enters one expense for several people at once", async () => {
  const f = await fixture();
  const travel = await f.category("Travel");
  const second = await f.employee("E002", { supervisorUserId: f.boss.userId });
  const create = (employeeIds: Id<"hrEmployees">[]) =>
    f.call(HR_USER, claims.createExpenses, {
      requestId: hrRequestId(),
      employeeIds,
      details: expense([line(travel, 10_000)]) as never,
      reason: "Team event",
    });
  expect(await create([second, second])).toMatchObject({ written: false });
  saved(await create([f.staffId, second]));
  const rows = await f.world.t.run((ctx) =>
    ctx.db.query("hrRequests").collect(),
  );
  expect(rows.map((row) => [row.employeeId, row.status])).toEqual([
    [f.staffId, "PENDING"],
    [second, "PENDING"],
  ]);
  expect(new Set(rows.map((row) => row.number)).size).toBe(2);
});

async function advances(f: Awaited<ReturnType<typeof fixture>>, limits = {}) {
  saved(
    await f.call(HR_USER, claims.saveAdvanceSettings, {
      requestId: hrRequestId(),
      enabled: true,
      maxSalaryBasisPoints: 5_000,
      maxInstallments: 3,
      maxMonthsAhead: 2,
      minWorkedDays: 0,
      approvalDocumentRequired: false,
      expectedVersion: 0,
      ...limits,
    }),
  );
}
const advance = (amountSatang: number, installments = 3) => ({
  kind: "ADVANCE",
  amountSatang,
  installments,
  firstPayMonth: "2027-01",
});

it("limits an advance to a share of salary without showing the salary", async () => {
  const f = await fixture();
  expect(await f.submit(advance(1))).toMatchObject({
    error: { code: "ADVANCE_NOT_CONFIGURED" },
  });
  await advances(f);
  const unknown = await f.submit(advance(100_000));
  expect(unknown).toMatchObject({ error: { code: "ADVANCE_SALARY_UNKNOWN" } });
  await f.salary(2_000_000);
  const over = await f.submit(advance(1_000_001));
  expect(over).toMatchObject({ error: { code: "ADVANCE_OVER_LIMIT" } });
  expect(JSON.stringify(over)).not.toContain("2000000");
  saved(await f.submit(advance(600_000)));
  // The open request already uses part of the limit.
  expect(await f.submit(advance(400_001))).toMatchObject({
    error: { code: "ADVANCE_OVER_LIMIT" },
  });
});

it("requires worked days before the first advance", async () => {
  const f = await fixture();
  await advances(f, {
    maxAmountSatang: 100_000,
    maxSalaryBasisPoints: undefined,
    minWorkedDays: 1,
  });
  expect(await f.submit(advance(50_000))).toMatchObject({
    error: { code: "ADVANCE_WORKED_DAYS_REQUIRED" },
  });
  await f.insert("hrAttendanceDays", {
    employeeId: f.staffId,
    warehouseId: f.world.warehouses.alphaA,
    businessDate: "2026-12-18",
    plan: { kind: "NONWORKING", reason: "NO_SCHEDULE", breakMinutes: 0 },
    clockInAt: 1,
    clockOutAt: 2,
    open: false,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
  });
  saved(await f.submit(advance(50_000)));
});

it("starts repayments when the advance is paid and tracks what is owed", async () => {
  const f = await fixture();
  await advances(f, { maxAmountSatang: 1_000_000 });
  await f.salary(5_000_000);
  const { documentId: id } = saved(await f.submit(advance(100_000)));
  saved(await f.approve(id));
  expect(await f.adjustments()).toEqual([]);
  saved(await f.pay(id));
  const parts = await f.adjustments();
  expect(
    parts.map((part) => [part.payMonth, part.amountSatang, part.direction]),
  ).toEqual([
    ["2027-01", 33_334, "DEDUCTION"],
    ["2027-02", 33_333, "DEDUCTION"],
    ["2027-03", 33_333, "DEDUCTION"],
  ]);
  await f.world.t.run((ctx) =>
    ctx.db.patch(parts[0]!._id, { status: "CONSUMED" }),
  );
  const range = {
    report: "ADVANCES",
    from: "2026-12-01",
    to: "2026-12-31",
  } as const;
  // The page names who borrowed; what is still owed is in the file only.
  const page = ready(await f.call(HR_USER, peopleReports.report, range));
  expect(page.rows).toMatchObject([
    { employee_code: "E001", installments: 3, status: "APPROVED" },
  ]);
  expect(page.totals).toEqual({ rows: 1 });
  expect(JSON.stringify(page)).not.toMatch(
    /amount|repaid|outstanding|100000|33334|66666/,
  );
  const requestId = hrRequestId();
  expect(
    await f.call(HR_USER, peopleReports.download, { requestId, ...range }),
  ).toMatchObject({ error: { code: "REVERIFICATION_REQUIRED" } });
  const file = await f.look(HR_USER, peopleReports.download, range);
  const [header, row] = csvRecords(file.content!)!;
  expect(
    ["amount", "repaid", "outstanding"].map(
      (name) => row![header!.indexOf(name)],
    ),
  ).toEqual(["1000.00", "333.34", "666.66"]);
  // Payroll already deducted a part, so the payment can no longer be undone.
  expect(
    await f.call(HR_USER, claimPayments.undo, {
      requestId: hrRequestId(),
      claimId: id as Id<"hrRequests">,
      reason: "Wrong person",
    }),
  ).toMatchObject({ error: { code: "PAYROLL_LOCKED" } });
});

it("deducts an agreed instalment plan and can stop it before payroll", async () => {
  const f = await fixture();
  const create = (consentReference: string) =>
    f.call(HR_USER, claims.createInstallments, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      title: "Phone",
      totalSatang: 1_000,
      installments: 3,
      firstPayMonth: "2027-01",
      consentReference,
    });
  expect(await create(" ")).toMatchObject({ written: false });
  const { documentId: planId } = saved(await create("Form 12"));
  expect((await f.adjustments()).map((part) => part.amountSatang)).toEqual([
    334, 333, 333,
  ]);
  saved(
    await f.call(HR_USER, claims.cancelInstallments, {
      requestId: hrRequestId(),
      planId: planId as Id<"hrInstallmentPlans">,
      reason: "Returned",
      expectedVersion: 1,
    }),
  );
  expect((await f.adjustments()).map((part) => part.status)).toEqual([
    "VOID",
    "VOID",
    "VOID",
  ]);
});

it("pays a leaver's unused annual leave after a second person approves", async () => {
  const f = await fixture();
  await f.salary(3_000_000);
  const accountId = await f.insert("hrLeaveAccounts", {
    employeeId: f.staffId,
    warehouseId: f.world.warehouses.alphaA,
    type: "ANNUAL",
    periodStart: "2026-01-01",
    periodEnd: "2026-12-31",
    granted: 6,
    used: 2,
    reserved: 0,
    paidUsed: 2,
    paidReserved: 0,
    asOf: "2026-01-01",
    sourceReference: "Opening",
    version: 1,
    reconciledByUserId: f.world.userA,
    reconciledAt: 0,
  });
  const propose = (days: number) =>
    f.call(HR_USER, leaveSettlements.propose, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      days,
      payMonth: "2026-12",
    });
  expect(await propose(4)).toMatchObject({
    error: { code: "EMPLOYEE_NOT_SEPARATED" },
  });
  await f.world.t.run((ctx) =>
    ctx.db.patch(f.staffId, {
      status: "INACTIVE",
      employmentEndDate: "2026-12-18",
      separation: {
        type: "TERMINATION",
        lastWorkingDate: "2026-12-18",
        reason: "Closed line",
      },
    }),
  );
  expect(await propose(4.5)).toMatchObject({
    error: { code: "LEAVE_INSUFFICIENT" },
  });
  // A day of a monthly salary is a share the company has to name.
  expect(await propose(3.5)).toMatchObject({
    error: { code: "PAYROLL_SETTINGS_REQUIRED" },
  });
  await f.insert("hrPayrollSettings", {
    ...PAY_SETTINGS,
    version: 1,
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
    updatedByUserId: f.world.userA,
  });
  const { documentId } = saved(await propose(3.5));
  const settlementId = documentId as Id<"hrLeaveSettlements">;
  const decide = (subject: string, expectedVersion = 1) =>
    f.call(subject, leaveSettlements.approve, {
      requestId: hrRequestId(),
      settlementId,
      expectedVersion,
    });
  expect(await decide(HR_USER)).toMatchObject({
    error: { code: "SEPARATE_APPROVER_REQUIRED" },
  });
  saved(await decide(f.approver.subject));
  // 30,000 ÷ 30 × 3.5 days.
  expect(await f.adjustments()).toMatchObject([
    { kind: "LEAVE_PAYOUT", amountSatang: 350_000, direction: "EARNING" },
  ]);
  const account = () =>
    f.world.t.run((ctx) => ctx.db.get(accountId as Id<"hrLeaveAccounts">));
  expect(await account()).toMatchObject({ used: 5.5, paidUsed: 5.5 });
  expect(await propose(0.5)).toMatchObject({
    error: { code: "SETTLEMENT_EXISTS" },
  });
  saved(
    await f.call(f.approver.subject, leaveSettlements.cancel, {
      requestId: hrRequestId(),
      settlementId,
      expectedVersion: 2,
    }),
  );
  expect(await account()).toMatchObject({ used: 2, paidUsed: 2 });
  expect(await f.adjustments()).toMatchObject([{ status: "VOID" }]);
});
