/** Employed days that no approved run paid, and what becomes of them. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as payItems from "../../../convex/hr/payItems";
import * as payrollRuns from "../../../convex/hr/payrollRuns";
import * as reads from "../../../convex/hr/payrollReads";
import * as settings from "../../../convex/hr/payrollSettings";
import * as unpaid from "../../../convex/hr/payrollUnpaid";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { PAY_SETTINGS, payrollWorld } from "../../fixtures/hr-payroll";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 28, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const NOVEMBER = ["2026-10-26", "2026-11-25"] as const;
const DECEMBER = ["2026-11-26", "2026-12-25"] as const;
const JANUARY = ["2026-12-26", "2027-01-25"] as const;
type Line = { code: string; amountSatang: number };

/** November is approved for E001; `late` people are missing from it. */
async function world(options: Parameters<typeof payrollWorld>[1] = {}) {
  const f = await payrollWorld({ "hr/payrollUnpaid": unpaid }, options);
  const person = async (code: string, fields: Record<string, unknown> = {}) => {
    const id = await f.employee(code, fields);
    await f.pay(id, 3_100_000);
    await f.profile(id, { mode: "NONE" });
    return id;
  };
  const paid = await person("E001");
  const months = async (...people: string[]) => {
    for (const range of [NOVEMBER, DECEMBER, JANUARY])
      await f.close(
        Object.fromEntries(people.map((id) => [id, {}])),
        1,
        undefined,
        range,
      );
  };
  const list = async (runId: string, subject = HR_USER) =>
    ready(await f.call(subject, unpaid.list, { runId })).items;
  const settle = async (
    runId: string,
    fields: Record<string, unknown>,
    subject = HR_USER,
  ) =>
    f.call(subject, unpaid.settle, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      ...fields,
    } as never);
  const calculated = async (fields: Record<string, unknown> = {}) => {
    const runId = await f.create(fields);
    await f.calculate(runId);
    return runId;
  };
  const approved = async (fields: Record<string, unknown> = {}) => {
    const runId = await calculated(fields);
    expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
    return runId;
  };
  const rowOf = async (runId: string, employeeId: string) =>
    (await f.rowsOf(runId)).find((row) => row.employeeId === employeeId);
  const monthOf = async (payMonth?: string) =>
    ready(
      await f.call(HR_USER, reads.month, {
        fallback: "2026-12",
        ...(payMonth === undefined ? {} : { payMonth }),
      }),
    );
  return {
    ...f,
    paid,
    person,
    months,
    list,
    settle,
    calculated,
    approved,
    rowOf,
    monthOf,
  };
}
const OPEN = { error: { code: "PAYROLL_DAYS_OPEN" } };
const amounts = (row: { lines: readonly Line[] } | undefined, code: string) =>
  row!.lines
    .filter((line) => line.code === code)
    .map((line) => line.amountSatang);

describe("days no approved run paid", () => {
  it("stand on the next run by name and keep it from being approved", async () => {
    const f = await world();
    const leftOut = await f.person("E002");
    await f.months(f.paid, leftOut);
    await f.approved({ excludedEmployeeIds: [leftOut] });
    // Entered after November was approved.
    const late = await f.person("E003", { employmentStartDate: "2026-11-16" });
    const gone = await f.person("E004", {
      employmentStartDate: "2026-11-02",
      employmentEndDate: "2026-11-20",
    });
    await f.months(late, gone);
    const december = await f.calculated({ payMonth: "2026-12" });
    expect(await f.list(december)).toMatchObject([
      {
        employeeId: leftOut,
        name: "Employee E002",
        from: "2026-10-26",
        to: "2026-11-25",
        days: 31,
        status: "OPEN",
      },
      { employeeId: late, from: "2026-11-16", to: "2026-11-25", days: 10 },
      // Gone before December began, so nothing else would name them.
      { employeeId: gone, from: "2026-11-02", to: "2026-11-20", days: 19 },
    ]);
    expect((await f.monthOf("2026-12")).runs[0]).toMatchObject({
      daysOpen: true,
    });
    expect(await f.confirm(december)).toMatchObject(OPEN);
    // Whoever is in no way owed anything is not on it.
    expect((await f.list(december)).map((one) => one.employeeId)).not.toContain(
      f.paid,
    );
  });

  it("are not looked for before the first month approved here", async () => {
    const f = await world();
    await f.months(f.paid);
    const first = await f.calculated();
    expect(await f.list(first)).toEqual([]);
    expect(await f.confirm(first)).toMatchObject({ status: "CONFIRMED" });
  });

  it("wait for the next run when the person is left out again", async () => {
    const f = await world();
    const other = await f.person("E002");
    await f.months(f.paid, other);
    await f.approved({ excludedEmployeeIds: [other] });
    await f.approved({ payMonth: "2026-12", excludedEmployeeIds: [other] });
    const january = await f.calculated({ payMonth: "2027-01" });
    expect(await f.list(january)).toMatchObject([
      { employeeId: other, from: "2026-10-26", to: "2026-12-25", days: 61 },
    ]);
  });

  it("send an approval back when they come up after the calculation", async () => {
    const f = await world();
    await f.months(f.paid);
    await f.approved();
    const december = await f.calculated({ payMonth: "2026-12" });
    const late = await f.person("E002", {
      employmentStartDate: "2026-11-16",
      employmentEndDate: "2026-11-25",
    });
    await f.months(late);
    expect(await f.confirm(december)).toMatchObject({
      status: "DRAFT",
      failure: { code: "PAYROLL_STALE", employeeId: late },
    });
  });
});

describe("paying them in the run at hand", () => {
  it("adds each day as the month it belongs to would have paid it", async () => {
    const f = await world();
    const leftOut = await f.person("E002");
    await f.months(f.paid, leftOut);
    saved(
      await f.call(HR_USER, payItems.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        item: {
          code: "MEAL",
          name: "Meal",
          direction: "EARNING",
          amountSatang: 310_000,
          taxable: true,
          ssoWage: false,
          perfectAttendance: false,
          eligibility: "ALL",
          active: true,
        },
      }),
    );
    await f.approved({ excludedEmployeeIds: [leftOut] });
    const late = await f.person("E003", { employmentStartDate: "2026-11-16" });
    const gone = await f.person("E004", {
      employmentStartDate: "2026-11-02",
      employmentEndDate: "2026-11-20",
    });
    await f.months(late, gone);
    const december = await f.calculated({ payMonth: "2026-12" });
    const answer = await f.settle(december, {
      employeeIds: [leftOut, late, gone],
      choice: "HERE",
    });
    expect(answer).toMatchObject({ status: "DRAFT" });
    await f.calculate(december);
    expect(await f.list(december)).toMatchObject([
      { status: "HERE", by: "Fixture A" },
      { status: "HERE" },
      { status: "HERE" },
    ]);
    const rows = {
      leftOut: await f.rowOf(december, leftOut),
      late: await f.rowOf(december, late),
      gone: await f.rowOf(december, gone),
    };
    expect(rows.leftOut).toMatchObject({
      from: "2026-10-26",
      to: "2026-12-25",
      issues: [],
    });
    expect(amounts(rows.leftOut, "SALARY")).toEqual([3_100_000, 3_100_000]);
    expect(amounts(rows.leftOut, "MEAL")).toEqual([310_000, 310_000]);
    // 10 of the 31 days of November, then December.
    expect(amounts(rows.late, "SALARY")).toEqual([1_000_000, 3_100_000]);
    expect(amounts(rows.late, "MEAL")).toEqual([100_000, 310_000]);
    expect(amounts(rows.gone, "SALARY")).toEqual([1_900_000]);
    expect(amounts(rows.gone, "MEAL")).toEqual([190_000]);
    expect(await f.confirm(december)).toMatchObject({ status: "CONFIRMED" });
    // Paid once: January asks about nobody.
    const january = await f.calculated({ payMonth: "2027-01" });
    expect(await f.list(january)).toEqual([]);
    expect(await f.rowOf(january, gone)).toBeUndefined();
  });

  it("asks again when the days are others than those agreed on", async () => {
    const f = await world();
    await f.months(f.paid);
    await f.approved();
    const late = await f.person("E002", { employmentStartDate: "2026-11-16" });
    await f.months(late);
    const december = await f.calculated({ payMonth: "2026-12" });
    saved(await f.settle(december, { employeeIds: [late], choice: "HERE" }));
    await f.world.t.run((ctx) =>
      ctx.db.patch(late, { employmentStartDate: "2026-11-02" }),
    );
    await f.calculate(december);
    expect(await f.list(december)).toMatchObject([
      { from: "2026-11-02", days: 24, status: "OPEN" },
    ]);
    expect(await f.confirm(december)).toMatchObject(OPEN);
  });

  it("finds days before some that were paid, when a start date moves", async () => {
    const f = await world();
    await f.months(f.paid);
    await f.approved();
    const late = await f.person("E002", { employmentStartDate: "2026-11-26" });
    await f.months(late);
    await f.approved({ payMonth: "2026-12" });
    await f.world.t.run((ctx) =>
      ctx.db.patch(late, { employmentStartDate: "2026-11-16" }),
    );
    const january = await f.calculated({ payMonth: "2027-01" });
    expect(await f.list(january)).toMatchObject([
      { employeeId: late, from: "2026-11-16", to: "2026-11-25", days: 10 },
    ]);
    saved(await f.settle(january, { choice: "HERE" }));
    await f.calculate(january);
    const row = await f.rowOf(january, late);
    // December lies between them and is not paid again.
    expect(row).toMatchObject({ issues: [], earnings: 1_000_000 + 3_100_000 });
    expect(await f.confirm(january)).toMatchObject({ status: "CONFIRMED" });
  });

  it("does not take more than three months of days along", async () => {
    const f = await world();
    const other = await f.person("E002");
    await f.months(f.paid, other);
    await f.approved({ excludedEmployeeIds: [other] });
    const december = await f.calculated({ payMonth: "2026-12" });
    await f.world.t.run(async (ctx) => {
      const [entry] = await ctx.db.query("hrUnpaidDays").collect();
      await ctx.db.patch(entry!._id, { days: 94 });
    });
    expect(await f.settle(december, { choice: "HERE" })).toMatchObject({
      error: { code: "PAYROLL_DAYS_MANY", field: "employeeIds" },
    });
  });

  it("takes the first half along in the second", async () => {
    const f = await world();
    saved(
      await f.call(HR_USER, settings.save, {
        requestId: hrRequestId(),
        expectedVersion: 1,
        settings: { ...PAY_SETTINGS, frequency: "TWICE", midCutOffDay: 10 },
      }),
    );
    const other = await f.person("E002");
    await f.months(f.paid, other);
    await f.approved({ part: 1, excludedEmployeeIds: [other] });
    const second = await f.calculated({ part: 2 });
    expect(await f.list(second)).toMatchObject([
      { employeeId: other, from: "2026-10-26", to: "2026-11-10", days: 16 },
    ]);
    saved(await f.settle(second, { employeeIds: [other], choice: "HERE" }));
    await f.calculate(second);
    expect(amounts(await f.rowOf(second, other), "SALARY")).toEqual([
      1_550_000, 1_550_000,
    ]);
  });
});

describe("paying them in a run of their own", () => {
  it("pays the month they missed, before the run at hand is approved", async () => {
    const f = await world();
    const leftOut = await f.person("E002");
    await f.months(f.paid, leftOut);
    await f.approved({ excludedEmployeeIds: [leftOut] });
    const december = await f.calculated({ payMonth: "2026-12" });
    const choice = { employeeIds: [leftOut], choice: "OWN_RUN" };
    saved(await f.settle(december, choice));
    // The run at hand still waits, and says where the days are worked on.
    const [waiting] = await f.list(december);
    expect(waiting).toMatchObject({
      status: "OPEN",
      own: [{ payMonth: "2026-11", status: "DRAFT" }],
    });
    const own = waiting!.own[0]!.runId as string;
    // One run is enough, and it goes before any other choice.
    for (const again of [choice, { ...choice, choice: "HERE" }])
      expect(await f.settle(december, again)).toMatchObject({
        error: { code: "PAYROLL_RUN_EXISTS", field: "employeeIds" },
      });
    expect(await f.confirm(december)).toMatchObject(OPEN);
    expect((await f.monthOf("2026-11")).own).toMatchObject([
      {
        _id: own,
        payMonth: "2026-11",
        from: "2026-10-26",
        to: "2026-11-25",
        payDate: "2026-12-31",
        people: [{ employeeId: leftOut, name: "Employee E002" }],
      },
    ]);
    // It also stands on the month that waits for it.
    expect((await f.monthOf()).own).toMatchObject([{ _id: own }]);
    await f.calculate(own);
    expect(await f.rowsOf(own)).toMatchObject([
      {
        employeeId: leftOut,
        payMonth: "2026-11",
        payDateMonth: "2026-12",
        from: "2026-10-26",
        to: "2026-11-25",
        earnings: 3_100_000,
      },
    ]);
    expect(await f.confirm(own, HR_USER)).toMatchObject({
      error: { code: "PAYROLL_APPROVER_REQUIRED" },
    });
    expect(await f.confirm(own)).toMatchObject({ status: "CONFIRMED" });
    await f.calculate(december);
    expect(await f.list(december)).toEqual([]);
    expect(await f.confirm(december)).toMatchObject({ status: "CONFIRMED" });
    // The company's own dates do not move because of it.
    expect((await f.monthOf("2026-12")).runs).toHaveLength(1);
  });

  it("compare a run of its own with last month for its people only", async () => {
    const f = await world();
    const late = await f.person("E002", { employmentStartDate: "2026-12-07" });
    await f.months(f.paid, late);
    await f.approved();
    await f.approved({ payMonth: "2026-12", excludedEmployeeIds: [late] });
    const own = await f.calculated({
      payMonth: "2026-12",
      employeeIds: [late],
    });
    const run = (await f.monthOf("2026-12")).own.find(
      (one: { _id: string }) => one._id === own,
    );
    // Nobody expects the others in it, though November paid them.
    expect(run).toMatchObject({ changes: { changed: 1, gone: [] } });
  });
});

describe("opening the run at hand again", () => {
  /** November's missed days of E002, approved after December was. */
  const after = async (payDate?: string) => {
    const f = await world();
    const late = await f.person("E002", { employmentStartDate: "2026-11-26" });
    await f.months(f.paid, late);
    const november = await f.approved();
    const december = await f.approved({ payMonth: "2026-12" });
    await f.world.t.run((ctx) =>
      ctx.db.patch(late, { employmentStartDate: "2026-11-16" }),
    );
    vi.setSystemTime(Date.now() + 60_000);
    const own = await f.approved({
      employeeIds: [late],
      ...(payDate === undefined ? {} : { payDate }),
    });
    const reopen = async (runId: string) =>
      f.call(f.approver.subject, payrollRuns.reopen, {
        requestId: hrRequestId(),
        runId,
        expectedVersion: await f.version(runId),
        reason: "Wrong",
      });
    return { ...f, late, november, december, own, reopen };
  };
  const LATER = { error: { code: "PAYROLL_LATER_RUN_CONFIRMED" } };

  it("waits for an earlier month's own run that counted its tax", async () => {
    const f = await after();
    expect(await f.reopen(f.december)).toMatchObject(LATER);
    // That one counted December and nothing counted it, so it goes first.
    expect(await f.reopen(f.own)).toMatchObject({ status: "DRAFT" });
    expect(await f.reopen(f.december)).toMatchObject({ status: "DRAFT" });
    expect(await f.reopen(f.november)).toMatchObject({ status: "DRAFT" });
  });

  it("does not wait for one of another tax year", async () => {
    const f = await after("2027-01-05");
    expect(await f.reopen(f.december)).toMatchObject({ status: "DRAFT" });
  });

  it("does not wait for one of people it did not pay", async () => {
    const f = await after();
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("hrPayrollRows").collect())
        if (row.runId === f.december && row.employeeId === f.late)
          await ctx.db.delete(row._id);
    });
    expect(await f.reopen(f.december)).toMatchObject({ status: "DRAFT" });
  });

  it("keeps an own run whose people a later month was worked out on", async () => {
    const f = await after();
    vi.setSystemTime(Date.now() + 60_000);
    await f.approved({ payMonth: "2027-01" });
    expect(await f.reopen(f.own)).toMatchObject(LATER);
  });
});

it("asks again after the run for these people was dropped", async () => {
  const f = await world();
  const other = await f.person("E002");
  await f.months(f.paid, other);
  await f.approved({ excludedEmployeeIds: [other] });
  const december = await f.calculated({ payMonth: "2026-12" });
  saved(await f.settle(december, { choice: "OWN_RUN" }));
  // Everybody open is being paid already.
  expect(await f.settle(december, { choice: "OWN_RUN" })).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  const own = (await f.list(december))[0]!.own;
  saved(
    await f.call(HR_USER, payrollRuns.cancel, {
      requestId: hrRequestId(),
      runId: own[0]!.runId,
      expectedVersion: await f.version(own[0]!.runId),
    }),
  );
  expect(await f.list(december)).toMatchObject([{ status: "OPEN", own: [] }]);
  expect((await f.monthOf("2026-11")).own).toEqual([]);
  saved(await f.settle(december, { choice: "HERE" }));
});

describe("saying that nothing is owed", () => {
  it("keeps the reason, who said it and when", async () => {
    const f = await world();
    const other = await f.person("E002");
    await f.months(f.paid, other);
    await f.approved({ excludedEmployeeIds: [other] });
    const december = await f.calculated({ payMonth: "2026-12" });
    for (const reason of [undefined, "  ", "x".repeat(301)])
      expect(
        await f.settle(december, {
          employeeIds: [other],
          choice: "NOTHING",
          reason,
        }),
      ).toMatchObject({ error: { code: "REASON_REQUIRED", field: "reason" } });
    const reason = "Unpaid trial weeks, agreed in writing";
    saved(
      await f.settle(december, {
        employeeIds: [other],
        choice: "NOTHING",
        reason,
      }),
    );
    await f.calculate(december);
    expect(await f.list(december)).toMatchObject([
      { status: "NOTHING", reason, by: "Fixture A", at: expect.any(Number) },
    ]);
    expect(amounts(await f.rowOf(december, other), "SALARY")).toEqual([
      3_100_000,
    ]);
    expect(await f.confirm(december)).toMatchObject({ status: "CONFIRMED" });
    expect(JSON.stringify(await f.all("auditEvents"))).toContain(reason);
    const january = await f.calculated({ payMonth: "2027-01" });
    expect(await f.list(january)).toEqual([]);
    // It can no longer be changed under an approved run.
    expect(
      await f.settle(december, { employeeIds: [other], choice: "ASK" }),
    ).toMatchObject({ error: { code: "PAYROLL_STATUS_INVALID" } });
  });

  it("can be taken back while the run is not approved", async () => {
    const f = await world();
    const other = await f.person("E002");
    await f.months(f.paid, other);
    await f.approved({ excludedEmployeeIds: [other] });
    const december = await f.calculated({ payMonth: "2026-12" });
    saved(
      await f.settle(december, {
        employeeIds: [other],
        choice: "NOTHING",
        reason: "By mistake",
      }),
    );
    await f.calculate(december);
    saved(await f.settle(december, { employeeIds: [other], choice: "ASK" }));
    await f.calculate(december);
    expect(await f.list(december)).toMatchObject([
      { employeeId: other, status: "OPEN" },
    ]);
  });
});

it("is settled by whoever prepares pay for the whole company", async () => {
  const f = await world();
  const other = await f.person("E002");
  await f.months(f.paid, other);
  await f.approved({ excludedEmployeeIds: [other] });
  const december = await f.calculated({ payMonth: "2026-12" });
  const here = { employeeIds: [other], choice: "HERE" };
  const payApprover = await f.member("payApprover", "PAYROLL_APPROVER");
  await expect(f.settle(december, here, payApprover.subject)).rejects.toThrow(
    "AUTHORIZATION_DENIED",
  );
  // The approver sees who is on it, and only the approver and the preparer.
  expect(await f.list(december, payApprover.subject)).toHaveLength(1);
  const officer = await f.member("officer", "HR_OFFICER");
  await expect(f.list(december, officer.subject)).rejects.toThrow(
    "AUTHORIZATION_DENIED",
  );
  expect(
    await f.call(HR_USER, unpaid.settle, {
      requestId: hrRequestId(),
      runId: december,
      expectedVersion: 0,
      employeeIds: [other],
      choice: "HERE",
    }),
  ).toMatchObject({ error: { code: "VERSION_CONFLICT" } });
  // Nobody without open days can be put on it.
  expect(
    await f.settle(december, { employeeIds: [f.paid], choice: "HERE" }),
  ).toMatchObject({ error: { code: "NOT_FOUND", field: "employeeIds" } });
});
