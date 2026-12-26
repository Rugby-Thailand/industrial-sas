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
  const ask = async (
    fields: { requestId?: string; cursor?: string; afterFileId?: string } = {},
    subject = HR_USER,
  ) =>
    f.freshCall(subject, files.download, {
      requestId: hrRequestId(),
      file: "BANK",
      period: runId,
      ...fields,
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
  const changeAccount = async (
    employeeId: string,
    accountNumber: string,
    subject = HR_USER,
    fields: Record<string, unknown> = {},
  ) => {
    const [before] = (await f.all("hrEmployeePayments")).filter(
      (one) => one.employeeId === employeeId,
    );
    saved(
      await f.call(subject, employeeProfile.saveEmployeePayment, {
        requestId: hrRequestId(),
        employeeId: employeeId as never,
        expectedVersion: (before?.version as number | undefined) ?? 0,
        method: "BANK",
        bankName: "Bank",
        accountName: "Holder",
        accountNumber,
        ...fields,
      }),
    );
  };
  /** As the page does: whoever asks has seen the newest file there is. */
  const download = async () => {
    const newest = (await run()).bankFiles.find((file) => !file.withdrawn);
    return ask(newest ? { afterFileId: newest.id } : {});
  };
  /** Which of the files each person stands in, the oldest file first. */
  const standsIn = async () => {
    const made = (await run()).bankFiles.map((file) => file.id).reverse();
    return Object.fromEntries(
      (await f.rowsOf(runId)).map((row) => [
        row.employeeCode,
        row.files.map((id) => made.indexOf(id) + 1),
      ]),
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
    ask,
    download,
    standsIn,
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

  it("counts a repeated request once, and refuses one after a withdrawal", async () => {
    const f = await approved();
    const requestId = hrRequestId();
    saved(await f.ask({ requestId }));
    expect(await f.ask({ requestId })).toMatchObject({ replayed: true });
    expect((await f.run()).bankFiles).toHaveLength(1);
    await f.reopen({ bankDidNotPay: true });
    await f.calculate(f.runId);
    await f.confirm(f.runId);
    // The old request made a file that was withdrawn: a new one makes another.
    expect(await f.ask({ requestId })).toMatchObject({
      error: { code: "PAYROLL_FILE_INCOMPLETE" },
    });
    expect(await f.reopen()).toMatchObject({ status: "DRAFT" });
  });

  it("makes no file from the middle of one nobody began", async () => {
    const f = await approved();
    saved(await f.download());
    expect(await f.ask({ cursor: "E001" })).toMatchObject({
      error: { code: "PAYROLL_FILE_INCOMPLETE", field: "cursor" },
    });
    expect((await f.run()).bankFiles).toMatchObject([{ people: 2 }]);
  });

  it("keeps no file that nobody is in", async () => {
    const f = await approved();
    for (const id of f.people.slice(0, 2))
      await f.changeAccount(id, "9998887776");
    const requestId = hrRequestId();
    expect(saved(await f.ask({ requestId }))).toMatchObject({
      totals: { rows: 0 },
    });
    expect(await f.ask({ requestId })).toMatchObject({ replayed: true });
    expect((await f.run()).bankFiles).toEqual([]);
  });
});

describe("a second bank file", () => {
  it("leaves everybody in the files that name them", async () => {
    const f = await approved();
    const [, second, , fourth] = f.people;
    saved(await f.download());
    f.later();
    await f.changeAccount(second, "9998887776");
    await f.changeAccount(fourth, "4445556667");
    f.later();
    expect(
      await f.call(f.approver.subject, bankFiles.approveAccounts, {
        requestId: hrRequestId(),
        runId: f.runId,
        expectedVersion: await f.version(f.runId),
        accounts: [{ employeeId: fourth, version: 1 }],
      }),
    ).toMatchObject({ status: "CONFIRMED" });
    saved(await f.download());
    // Whichever of the two the bank was given, the page can tell who is in it.
    expect(await f.standsIn()).toEqual({
      E001: [1, 2],
      E002: [1],
      E003: [],
      E004: [2],
    });
    expect((await f.run()).bankFiles).toMatchObject([
      { people: 2 },
      { people: 2 },
    ]);
  });

  it("tells a file from before this was kept apart by the last one", async () => {
    const f = await approved();
    saved(await f.download());
    const [file] = (await f.run()).bankFiles;
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("hrPayrollRows").collect())
        if (row.bankFileIds !== undefined)
          await ctx.db.patch(row._id, {
            bankFileIds: undefined,
            bankFileId: file!.id,
          });
    });
    expect(await f.standsIn()).toMatchObject({ E001: [1], E002: [1] });
    expect(await f.vias()).toMatchObject({ E001: "FILE", E004: "NO_ACCOUNT" });
    f.later();
    saved(await f.download());
    expect(await f.standsIn()).toMatchObject({ E001: [1, 2], E002: [1, 2] });
  });

  it("needs to know of the newest one there is", async () => {
    const f = await approved();
    const first = saved(await f.ask());
    expect(first.csv).toContain("1112223334");
    const refusal = {
      written: false,
      error: { code: "PAYROLL_BANK_FILE_EXISTS", field: "afterFileId" },
    };
    expect(await f.ask()).toMatchObject(refusal);
    const [made] = (await f.run()).bankFiles;
    f.later();
    saved(await f.ask({ afterFileId: made!.id }, f.approver.subject));
    // Somebody else made that one meanwhile.
    expect(await f.ask({ afterFileId: made!.id })).toMatchObject(refusal);
    expect((await f.run()).bankFiles).toMatchObject([
      { by: "approver" },
      { by: "Fixture A" },
    ]);
    await f.reopen({ bankDidNotPay: true });
    await f.calculate(f.runId);
    await f.confirm(f.runId);
    // Both were withdrawn, so nothing is out any more.
    saved(await f.ask());
  });

  it("is not made by an old request that would hold other people now", async () => {
    const f = await approved();
    const [, second, , fourth] = f.people;
    const requestId = hrRequestId();
    saved(await f.ask({ requestId }));
    f.later();
    await f.changeAccount(second, "9998887776");
    // One fewer than the record says.
    const refusal = { error: { code: "PAYROLL_FILE_INCOMPLETE" } };
    expect(await f.ask({ requestId })).toMatchObject(refusal);
    f.later();
    const approve = async (employeeId: string, version: number) =>
      f.call(f.approver.subject, bankFiles.approveAccounts, {
        requestId: hrRequestId(),
        runId: f.runId,
        expectedVersion: await f.version(f.runId),
        accounts: [{ employeeId, version }],
      });
    await approve(second, 2);
    expect(await f.ask({ requestId })).toMatchObject({ replayed: true });
    // One more than the record says.
    await f.changeAccount(fourth, "4445556667");
    f.later();
    await approve(fourth, 1);
    expect(await f.ask({ requestId })).toMatchObject(refusal);
    expect(await f.standsIn()).toMatchObject({ E002: [1], E004: [] });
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
  /** Approves the account as it is now, or as it was at `version`. */
  const approve = async (
    f: Awaited<ReturnType<typeof approved>>,
    subject: string,
    employeeId: string,
    version?: number,
  ) => {
    const now = (await f.all("hrEmployeePayments")).find(
      (one) => one.employeeId === employeeId,
    );
    return f.call(subject, bankFiles.approveAccounts, {
      requestId: hrRequestId(),
      runId: f.runId,
      expectedVersion: await f.version(f.runId),
      accounts: [{ employeeId, version: version ?? (now!.version as number) }],
    });
  };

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
        version: 2,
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
    expect(saved(await approve(f, f.approver.subject, second))).toMatchObject({
      status: "CONFIRMED",
    });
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
    expect(await approve(f, HR_USER, second)).toMatchObject({
      error: { code: "PAYROLL_APPROVER_REQUIRED" },
    });
    await f.world.t.run(async (ctx) => {
      await ctx.db.patch(f.runId, { calculatedByUserId: f.approver.userId });
    });
    expect(await approve(f, HR_USER, second)).toMatchObject({
      error: { code: "PAY_ACCOUNT_OWN_CHANGE", field: "accounts" },
    });
    const officer = await f.member("payOfficer", "PAYROLL_OFFICER");
    await expect(approve(f, officer.subject, second)).rejects.toThrow(
      "AUTHORIZATION_DENIED",
    );
  });

  it("is not approved by who entered it, whoever changed something since", async () => {
    const f = await approved();
    const [, second] = f.people;
    await f.changeAccount(second, "9998887776", f.approver.subject);
    f.later();
    // A colleague only puts the branch right.
    await f.changeAccount(second, "9998887776", HR_USER, {
      bankBranchCode: "0123",
    });
    expect(await changed(f, f.approver.subject)).toMatchObject([
      { by: "Fixture A", byMe: true, version: 3 },
    ]);
    expect(await approve(f, f.approver.subject, second)).toMatchObject({
      error: { code: "PAY_ACCOUNT_OWN_CHANGE", field: "accounts" },
    });
    const other = await f.member("second", "ORG_ADMIN");
    expect(await changed(f, other.subject)).toMatchObject([{ byMe: false }]);
    expect(await approve(f, other.subject, second)).toMatchObject({
      status: "CONFIRMED",
    });
    // What was approved since then is not theirs any more.
    f.later();
    await f.changeAccount(second, "1231231231");
    expect(await approve(f, f.approver.subject, second)).toMatchObject({
      status: "CONFIRMED",
    });
  });

  it("is approved as it was seen, not as it was changed since", async () => {
    const f = await approved();
    const [, second] = f.people;
    await f.changeAccount(second, "9998887776");
    const [seen] = await changed(f, f.approver.subject);
    f.later();
    await f.changeAccount(second, "1231231231");
    expect(
      await approve(f, f.approver.subject, second, seen!.version),
    ).toMatchObject({
      error: { code: "PAYMENT_STALE", field: "accounts" },
    });
    expect(await changed(f)).toHaveLength(1);
  });

  it("is found and approved behind any number of others", async () => {
    const f = await approved();
    const [, second] = f.people;
    // A new account for 510 people this run does not pay, then this one.
    await f.world.t.run(async (ctx) => {
      const { _id, _creationTime, ...like } = (await ctx.db.get(
        second as never,
      )) as unknown as Record<string, unknown>;
      for (let index = 0; index < 510; index += 1) {
        const employeeId = await ctx.db.insert("hrEmployees", {
          ...like,
          code: `X${index}`,
          userId: undefined,
        } as never);
        await ctx.db.insert("hrEmployeePayments", {
          orgId: f.world.orgA,
          employeeId,
          method: "BANK",
          accountNumber: "1234567890",
          version: 1,
          createdAt: Date.now(),
          createdByUserId: f.world.userA,
          updatedAt: Date.now(),
          updatedByUserId: f.world.userA,
        });
      }
    });
    f.later();
    await f.changeAccount(second, "9998887776");
    const found: string[] = [];
    let cursor: string | null | undefined;
    while (cursor !== null) {
      const page = ready(
        await f.call(HR_USER, bankFiles.accounts, {
          runId: f.runId,
          ...(cursor === undefined ? {} : { cursor }),
        }),
      );
      found.push(...page.items.map((one) => one.employeeId as string));
      cursor = page.nextCursor;
    }
    expect(found).toEqual([second]);
    expect(await approve(f, f.approver.subject, second)).toMatchObject({
      status: "CONFIRMED",
    });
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
    expect(await approve(f, f.approver.subject, second)).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });
});
