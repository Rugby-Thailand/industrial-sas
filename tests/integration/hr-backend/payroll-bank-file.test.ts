/** What a downloaded bank file means for opening a run again and for paying. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as employeeProfile from "../../../convex/hr/employeeProfile";
import * as bankFiles from "../../../convex/hr/payrollBankFiles";
import * as files from "../../../convex/hr/payrollFiles";
import * as payments from "../../../convex/hr/payrollPayments";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { payrollWorld } from "../../fixtures/hr-payroll";

const MINUTE = 60_000;
beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 28, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** An approved November: two with an account, one in cash, one with neither. */
async function approved() {
  const f = await payrollWorld(
    {
      "hr/payrollBankFiles": bankFiles,
      "hr/employeeProfile": employeeProfile,
    },
    { payments: true },
  );
  const people: string[] = [];
  for (const code of ["E001", "E002", "E003", "E004"]) {
    const id = await f.employee(code);
    await f.pay(id, 2_000_000);
    people.push(id);
  }
  const [first, second, cash] = people as [string, string, string, string];
  await f.bank(first, "1112223334");
  await f.bank(second, "5556667778");
  await f.insert("hrEmployeePayments", {
    employeeId: cash,
    method: "CASH",
    version: 1,
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
    updatedByUserId: f.world.userA,
  });
  await f.close(Object.fromEntries(people.map((id) => [id, {}])));
  const runId = await f.create();
  await f.calculate(runId);
  expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
  const later = (minutes = 5) =>
    vi.setSystemTime(Date.now() + minutes * MINUTE);
  later();
  const download = async (requestId = hrRequestId(), subject = HR_USER) =>
    f.freshCall(subject, files.download, {
      requestId,
      file: "BANK",
      period: runId,
    });
  const reopen = async (fields: Record<string, unknown> = {}) =>
    f.call(f.approver.subject, runs.reopen, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      reason: "One bonus is missing",
      ...fields,
    });
  const run = async (subject = HR_USER) =>
    ready(
      await f.call(subject, reads.month, {
        payMonth: "2026-11",
        fallback: "2026-11",
      }),
    ).runs[0]!;
  const changeAccount = async (employeeId: string, accountNumber: string) => {
    const [before] = (await f.all("hrEmployeePayments")).filter(
      (one) => one.employeeId === employeeId,
    );
    saved(
      await f.call(HR_USER, employeeProfile.saveEmployeePayment, {
        requestId: hrRequestId(),
        employeeId: employeeId as never,
        expectedVersion: (before?.version as number | undefined) ?? 0,
        method: "BANK",
        bankName: "Bank",
        accountName: "Holder",
        accountNumber,
      }),
    );
  };
  const vias = async () =>
    Object.fromEntries(
      (await f.rowsOf(runId)).map((row) => [row.employeeCode, row.via]),
    );
  return {
    ...f,
    people: people as [string, string, string, string],
    runId,
    later,
    download,
    reopen,
    run,
    changeAccount,
    vias,
  };
}

describe("opening a run again after its bank file was made", () => {
  it("needs the word that the bank did not pay, and keeps it with the file", async () => {
    const f = await approved();
    saved(await f.download());
    expect((await f.run()).bankFiles).toMatchObject([
      { people: 2, by: "Fixture A", at: Date.now(), withdrawn: null },
    ]);
    for (const fields of [{}, { bankDidNotPay: false }])
      expect(await f.reopen(fields)).toMatchObject({
        error: { code: "PAYROLL_BANK_FILE_MADE", field: "bankDidNotPay" },
      });
    // Refused before anything moved.
    expect(await f.run()).toMatchObject({
      status: "CONFIRMED",
      bankFiles: [{ withdrawn: null }],
    });
    f.later();
    expect(await f.reopen({ bankDidNotPay: true })).toMatchObject({
      status: "DRAFT",
    });
    const withdrawn = {
      at: Date.now(),
      by: "approver",
      reason: "One bonus is missing",
    };
    const audit = (await f.all("auditEvents"))
      .filter((event) => event.action === "hr.payroll.run.reopen")
      .at(-1);
    expect(audit!.changes).toContainEqual({
      field: "bankDidNotPay",
      to: "true",
    });
    // The next approver has it before them, and the old file stays withdrawn.
    f.later();
    await f.calculate(f.runId);
    expect(await f.run(f.approver.subject)).toMatchObject({
      status: "CALCULATED",
      bankFiles: [{ people: 2, withdrawn }],
    });
    expect(await f.vias()).toMatchObject({ E001: "BANK", E002: "BANK" });
    await f.confirm(f.runId);
    f.later();
    saved(await f.download());
    expect((await f.run()).bankFiles).toMatchObject([
      { withdrawn: null },
      { withdrawn },
    ]);
  });

  it("asks nothing where no file was made, or only another one", async () => {
    const f = await approved();
    saved(
      await f.freshCall(HR_USER, files.download, {
        requestId: hrRequestId(),
        file: "REGISTER",
        period: f.runId,
      }),
    );
    expect((await f.run()).bankFiles).toEqual([]);
    expect(await f.reopen()).toMatchObject({ status: "DRAFT" });
  });

  it("counts a repeated request once, and one after a withdrawal again", async () => {
    const f = await approved();
    const requestId = hrRequestId();
    saved(await f.download(requestId));
    expect(await f.download(requestId)).toMatchObject({ replayed: true });
    expect((await f.run()).bankFiles).toHaveLength(1);
    await f.reopen({ bankDidNotPay: true });
    await f.calculate(f.runId);
    await f.confirm(f.runId);
    // The old request hands out the new run's file.
    expect(await f.download(requestId)).toMatchObject({ replayed: true });
    expect(await f.reopen()).toMatchObject({
      error: { code: "PAYROLL_BANK_FILE_MADE" },
    });
  });

  it("keeps a file made in several parts as one", async () => {
    const f = await approved();
    saved(await f.download());
    // As the second part of the same file asks for the people after the first.
    saved(
      await f.freshCall(HR_USER, files.download, {
        requestId: hrRequestId(),
        file: "BANK",
        period: f.runId,
        cursor: "E001",
      }),
    );
    expect((await f.run()).bankFiles).toMatchObject([{ people: 3 }]);
  });
});

describe("who the bank file does not pay", () => {
  it("is told apart for whoever records the payments", async () => {
    const f = await approved();
    expect(await f.vias()).toEqual({
      E001: "BANK",
      E002: "BANK",
      E003: "CASH",
      E004: "NO_ACCOUNT",
    });
    saved(await f.download());
    // An account added since does not put anybody into the file.
    await f.changeAccount(f.people[3], "9998887776");
    expect(await f.vias()).toEqual({
      E001: "FILE",
      E002: "FILE",
      E003: "CASH",
      E004: "BANK",
    });
  });
});

describe("an account changed after the approval", () => {
  const changed = async (
    f: Awaited<ReturnType<typeof approved>>,
    subject = HR_USER,
  ) =>
    ready(await f.call(subject, bankFiles.accounts, { runId: f.runId })).items;
  const approve = async (
    f: Awaited<ReturnType<typeof approved>>,
    subject: string,
    employeeIds: string[],
  ) =>
    f.call(subject, bankFiles.approveAccounts, {
      requestId: hrRequestId(),
      runId: f.runId,
      expectedVersion: await f.version(f.runId),
      employeeIds,
    });

  it("is named before the file is made, and left out until it is approved again", async () => {
    const f = await approved();
    expect(await changed(f)).toEqual([]);
    const [, second] = f.people;
    await f.changeAccount(second, "9998887776");
    const listed = await changed(f, f.approver.subject);
    expect(listed).toEqual([
      {
        employeeId: second,
        code: "E002",
        name: "Employee E002",
        at: Date.now(),
        by: "Fixture A",
        byMe: false,
      },
    ]);
    f.later();
    const before = saved(await f.download());
    expect(before.csv).toContain("1112223334");
    expect(before.csv).not.toContain("9998887776");
    expect(before.leftOut).toContainEqual(
      expect.objectContaining({
        employeeCode: "E002",
        reason: "ACCOUNT_CHANGED",
      }),
    );
    expect(saved(await approve(f, f.approver.subject, [second]))).toMatchObject(
      { status: "CONFIRMED" },
    );
    expect(await changed(f)).toEqual([]);
    const after = saved(await f.download());
    expect(after.csv).toContain("9998887776");
    // Changed once more: asked once more.
    f.later();
    await f.changeAccount(second, "1231231231");
    expect(await changed(f)).toHaveLength(1);
  });

  it("is approved by neither who changed it nor who calculated the run", async () => {
    const f = await approved();
    const [, second] = f.people;
    await f.changeAccount(second, "9998887776");
    // The first administrator calculated the run and changed the account.
    expect(await approve(f, HR_USER, [second])).toMatchObject({
      error: { code: "PAYROLL_APPROVER_REQUIRED" },
    });
    await f.world.t.run(async (ctx) => {
      await ctx.db.patch(f.runId, { calculatedByUserId: f.approver.userId });
    });
    expect(await approve(f, HR_USER, [second])).toMatchObject({
      error: { code: "PAY_ACCOUNT_OWN_CHANGE", field: "employeeIds" },
    });
    const officer = await f.member("payOfficer", "PAYROLL_OFFICER");
    await expect(approve(f, officer.subject, [second])).rejects.toThrow(
      "AUTHORIZATION_DENIED",
    );
  });

  it("concerns only people the run still has to pay by bank", async () => {
    const f = await approved();
    const [first, second, cash] = f.people;
    await f.changeAccount(cash, "9998887776");
    await f.changeAccount(first, "9998887776");
    const row = (await f.rowsOf(f.runId)).find(
      (one) => one.employeeId === first,
    )!;
    saved(
      await f.call(HR_USER, payments.record, {
        requestId: hrRequestId(),
        runId: f.runId,
        results: [{ rowId: row._id, status: "PAID" }],
      }),
    );
    // Paid in cash when it was approved; an account of theirs is new too.
    expect((await changed(f)).map((one) => one.employeeId)).toEqual([cash]);
    expect(await approve(f, f.approver.subject, [second])).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });
});
