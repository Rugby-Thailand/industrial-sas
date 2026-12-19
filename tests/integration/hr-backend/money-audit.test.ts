/** Regressions from the payroll audit: advances, instalments, self-dealing. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as claimPayments from "../../../convex/hr/claimPayments";
import * as claims from "../../../convex/hr/claims";
import * as requests from "../../../convex/hr/requests";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  saved,
} from "../../fixtures/hr-backend";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => vi.useRealTimers());

async function fixture() {
  const hr = await hrWorld({
    "hr/requests": requests,
    "hr/claims": claims,
    "hr/claimPayments": claimPayments,
  });
  const boss = await hr.member("boss");
  const staff = await hr.member("staff");
  // Every HR code but no payroll grant: may not learn anyone's pay.
  const hrAdmin = await hr.member("hradmin", "HR_ADMIN");
  // Holds the payroll grant, like the fixture user.
  const payroll = await hr.member("payroll", "ORG_ADMIN");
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
  const salary = (employeeId: string, amountSatang: number) =>
    insert("hrSalaries", {
      employeeId,
      effectiveDate: "2024-01-01",
      payType: "MONTHLY",
      amountSatang,
      reason: "Hired",
      version: 1,
      createdAt: 0,
      createdByUserId: hr.world.userA,
      updatedAt: 0,
      updatedByUserId: hr.world.userA,
    });
  saved(
    await hr.call(HR_USER, claims.saveAdvanceSettings, {
      requestId: hrRequestId(),
      enabled: true,
      maxSalaryBasisPoints: 5_000,
      maxInstallments: 3,
      maxMonthsAhead: 2,
      minWorkedDays: 0,
      approvalDocumentRequired: false,
      expectedVersion: 0,
    }),
  );
  const submit = (subject: string, amountSatang: number, employeeId?: string) =>
    hr.call(subject, requests.submit, {
      requestId: hrRequestId(),
      details: {
        kind: "ADVANCE",
        amountSatang,
        installments: 3,
        firstPayMonth: "2027-01",
      } as never,
      reason: "Rent",
      ...(employeeId === undefined
        ? {}
        : { employeeId: employeeId as Id<"hrEmployees"> }),
    });
  const approve = (id: string) =>
    hr.call(boss.subject, requests.decide, {
      requestId: hrRequestId(),
      id: id as Id<"hrRequests">,
      outcome: "APPROVED",
      expectedVersion: 1,
    });
  const pay = (subject: string, id: string) =>
    hr.call(subject, claimPayments.record, {
      requestId: hrRequestId(),
      claimId: id as Id<"hrRequests">,
      paidDate: "2026-12-19",
      reference: "TRF-1",
    });
  const undo = (subject: string, id: string, unpaidRepaymentsOnly?: boolean) =>
    hr.call(subject, claimPayments.undo, {
      requestId: hrRequestId(),
      claimId: id as Id<"hrRequests">,
      reason: "Left the company",
      ...(unpaidRepaymentsOnly === undefined ? {} : { unpaidRepaymentsOnly }),
    });
  const plan = (subject: string, employeeId: string) =>
    hr.call(subject, claims.createInstallments, {
      requestId: hrRequestId(),
      employeeId: employeeId as Id<"hrEmployees">,
      title: "Phone",
      totalSatang: 900,
      installments: 3,
      firstPayMonth: "2027-01",
      consentReference: "Form 12",
    });
  const cancel = (subject: string, planId: string) =>
    hr.call(subject, claims.cancelInstallments, {
      requestId: hrRequestId(),
      planId: planId as Id<"hrInstallmentPlans">,
      reason: "Left the company",
      expectedVersion: 1,
    });
  const adjustments = () =>
    hr.world.t.run((ctx) => ctx.db.query("hrPayAdjustments").collect());
  const consumeFirst = async () => {
    const [first] = await adjustments();
    await hr.world.t.run((ctx) =>
      ctx.db.patch(first!._id, { status: "CONSUMED" }),
    );
  };
  return {
    ...hr,
    boss,
    staff,
    hrAdmin,
    payroll,
    staffId,
    salary,
    submit,
    approve,
    pay,
    undo,
    plan,
    cancel,
    adjustments,
    consumeFirst,
  };
}

const outcome = (answer: unknown) => {
  const { written, error } = answer as {
    written: boolean;
    error?: { code: string };
  };
  return written ? "SAVED" : error?.code;
};

it("gives someone without the payroll grant no way to find a salary by amounts", async () => {
  const f = await fixture();
  const unpaid = await f.employee("E002", { supervisorUserId: f.boss.userId });
  await f.salary(f.staffId, 2_000_000);
  // Half of 20,000 is the limit, yet the answers for the staff member and
  // for someone with no salary on file are the same at every amount.
  const amounts = [300, 999_999, 1_000_000, 1_000_001, 5_000_000];
  const known = [];
  const unknown = [];
  for (const amount of amounts) {
    known.push(outcome(await f.submit(f.hrAdmin.subject, amount, f.staffId)));
    unknown.push(outcome(await f.submit(f.hrAdmin.subject, amount, unpaid)));
  }
  expect(known).toEqual(amounts.map(() => "SAVED"));
  expect(unknown).toEqual(known);

  // The employee and the payroll grant still see the limit at once.
  expect(await f.submit(f.staff.subject, 1_000_001)).toMatchObject({
    error: { code: "ADVANCE_OVER_LIMIT" },
  });
  expect(await f.submit(f.payroll.subject, 300, unpaid)).toMatchObject({
    error: { code: "ADVANCE_SALARY_UNKNOWN" },
  });
});

it("checks the salary share when payroll pays the advance", async () => {
  const f = await fixture();
  const unpaid = await f.employee("E002", { supervisorUserId: f.boss.userId });
  await f.salary(f.staffId, 2_000_000);
  const over = saved(await f.submit(f.hrAdmin.subject, 1_000_001, f.staffId));
  const blind = saved(await f.submit(f.hrAdmin.subject, 100_000, unpaid));
  // The supervisor approves without seeing pay either.
  saved(await f.approve(over.documentId));
  saved(await f.approve(blind.documentId));
  const refused = await f.pay(HR_USER, over.documentId);
  expect(refused).toMatchObject({ error: { code: "ADVANCE_OVER_LIMIT" } });
  expect(JSON.stringify(refused)).not.toContain("2000000");
  expect(await f.pay(HR_USER, blind.documentId)).toMatchObject({
    error: { code: "ADVANCE_SALARY_UNKNOWN" },
  });
  expect(await f.adjustments()).toEqual([]);
});

it("stops only the unpaid instalments of a plan payroll has started", async () => {
  const f = await fixture();
  const { documentId: planId } = saved(await f.plan(HR_USER, f.staffId));
  await f.consumeFirst();
  saved(await f.cancel(HR_USER, planId));
  expect((await f.adjustments()).map((part) => part.status)).toEqual([
    "CONSUMED",
    "VOID",
    "VOID",
  ]);
});

it("stops a leaver's unpaid advance repayments while the payment stands", async () => {
  const f = await fixture();
  await f.salary(f.staffId, 5_000_000);
  const { documentId: id } = saved(await f.submit(f.staff.subject, 90_000));
  saved(await f.approve(id));
  saved(await f.pay(HR_USER, id));
  await f.consumeFirst();
  // A plain undo would take back money payroll already deducted.
  expect(await f.undo(HR_USER, id)).toMatchObject({
    error: { code: "PAYROLL_LOCKED" },
  });
  saved(await f.undo(HR_USER, id, true));
  expect((await f.adjustments()).map((part) => part.status)).toEqual([
    "CONSUMED",
    "VOID",
    "VOID",
  ]);
  const [payment] = await f.world.t.run((ctx) =>
    ctx.db.query("hrClaimPayments").collect(),
  );
  expect(payment).toMatchObject({
    status: "PAID",
    repaymentsStoppedReason: "Left the company",
  });
  expect(await f.undo(HR_USER, id, true)).toMatchObject({
    error: { code: "NOTHING_UNPAID" },
  });
});

it("refuses deductions set up, stopped or undone on one's own pay", async () => {
  const f = await fixture();
  // The fixture user, who holds every HR and payroll grant, is employed too.
  const ownId = await f.employee("E002", {
    userId: f.world.userA,
    supervisorUserId: f.boss.userId,
  });
  await f.salary(ownId, 5_000_000);
  expect(await f.plan(HR_USER, ownId)).toMatchObject({
    error: { code: "SELF_REVIEW" },
  });
  const { documentId: planId } = saved(await f.plan(f.payroll.subject, ownId));
  expect(await f.cancel(HR_USER, planId)).toMatchObject({
    error: { code: "SELF_REVIEW" },
  });

  const { documentId: id } = saved(await f.submit(HR_USER, 90_000));
  saved(await f.approve(id));
  saved(await f.pay(f.payroll.subject, id));
  for (const flag of [undefined, true])
    expect(await f.undo(HR_USER, id, flag)).toMatchObject({
      error: { code: "SELF_REVIEW" },
    });
  saved(await f.undo(f.payroll.subject, id));
});
