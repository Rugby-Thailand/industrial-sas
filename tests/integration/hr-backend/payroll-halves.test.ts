/** Paid twice a month: what belongs to the month and not to one half of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as payItems from "../../../convex/hr/payItems";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import * as settings from "../../../convex/hr/payrollSettings";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { PAY_SETTINGS, payrollWorld } from "../../fixtures/hr-payroll";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 27, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const TWICE = {
  ...PAY_SETTINGS,
  frequency: "TWICE" as const,
  midCutOffDay: 10,
};
type Line = { code: string; label: string; amountSatang: number };
/** The amounts of a row, by code. */
const lines = (row: { lines: readonly Line[] } | undefined) =>
  Object.fromEntries(
    (row?.lines ?? []).map((line) => [line.code, line.amountSatang]),
  );

/** 26 Oct to 10 Nov, then 11 to 25 Nov: 16 and 15 days of 31. */
async function halves(options: Parameters<typeof payrollWorld>[1] = {}) {
  const f = await payrollWorld({}, options);
  saved(
    await f.call(HR_USER, settings.save, {
      requestId: hrRequestId(),
      expectedVersion: 1,
      settings: TWICE,
    }),
  );
  const item = async (code: string, fields: Record<string, unknown> = {}) =>
    saved(
      await f.call(HR_USER, payItems.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        item: {
          code,
          name: code,
          direction: "EARNING",
          amountSatang: 310_000,
          taxable: true,
          ssoWage: false,
          perfectAttendance: false,
          eligibility: "ALL",
          active: true,
          ...fields,
        } as never,
      }),
    );
  const half = async (part: 1 | 2, confirm = true) => {
    const runId = await f.create({ part });
    await f.calculate(runId);
    if (confirm)
      expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
    return { runId, rows: await f.rowsOf(runId) };
  };
  const ends = (id: string, employmentEndDate?: string) =>
    f.world.t.run((ctx) =>
      ctx.db.patch(id as never, { employmentEndDate } as never),
    );
  const owes = (
    employeeId: string,
    amountSatang: number,
    payMonth = "2026-11",
  ) =>
    f.insert("hrPayAdjustments", {
      employeeId,
      sourceTable: "hrAdvances",
      sourceId: `advance-${payMonth}`,
      part: 1,
      payMonth,
      direction: "DEDUCTION",
      kind: "ADVANCE_REPAYMENT",
      label: "Advance",
      amountSatang,
      taxable: false,
      ssoWage: false,
      status: "READY",
      createdAt: 0,
      createdByUserId: f.world.userA,
      updatedAt: 0,
    });
  return { ...f, item, half, ends, owes };
}

describe("somebody who leaves in the first half", () => {
  it("gets everything of the month with that half", async () => {
    const f = await halves();
    const id = await f.employee("E001");
    await f.pay(id, 3_100_000);
    await f.profile(id, { mode: "FIXED", amountSatang: 50_000 });
    await f.close({ [id]: {} });
    await f.item("MEAL");
    await f.owes(id, 100_000);
    await f.owes(id, 20_000, "2026-12");
    await f.ends(id, "2026-11-04");
    const first = await f.half(1);
    expect(lines(first.rows[0])).toMatchObject({
      // 10 of the 16 days of the half.
      SALARY: Math.round((3_100_000 / 2) * (10 / 16)),
      // 10 of the 31 days of the month.
      MEAL: 100_000,
      TAX: 50_000,
    });
    expect(
      first.rows[0]!.lines.filter(
        (line: Line) => line.code === "ADVANCE_REPAYMENT",
      ).map((line: Line) => line.amountSatang),
    ).toEqual([100_000, 20_000]);
    // Nothing is left for the second half.
    expect((await f.half(2, false)).rows).toEqual([]);
  });

  it("is taxed as if no more pay follows", async () => {
    const f = await halves();
    const [leaver, stays] = [
      await f.employee("E001"),
      await f.employee("E002"),
    ];
    for (const id of [leaver, stays]) {
      await f.pay(id, 200_000_000);
      await f.profile(id);
    }
    await f.close({ [leaver]: {}, [stays]: {} });
    await f.ends(leaver, "2026-11-10");
    const { rows } = await f.half(1);
    const note = (row: (typeof rows)[number] | undefined) =>
      row!.lines.find((line: Line) => line.code === "TAX")!.note;
    expect(note(rows[0])).toContain("0 more pays");
    // This month's second half and both of December.
    expect(note(rows[1])).toContain("3 more pays");
  });

  it("still gets it with the second half when the leaving was entered late", async () => {
    const f = await halves();
    const id = await f.employee("E001");
    await f.pay(id, 3_100_000);
    await f.profile(id, { mode: "FIXED", amountSatang: 50_000 });
    await f.close({ [id]: {} });
    await f.item("MEAL");
    await f.half(1);
    await f.ends(id, "2026-11-04");
    const { rows } = await f.half(2);
    expect(lines(rows[0])).toEqual({ MEAL: 100_000, TAX: 50_000 });
  });

  it("gets nothing twice when the leaving is taken back", async () => {
    const f = await halves();
    const id = await f.employee("E001");
    await f.pay(id, 3_100_000);
    await f.profile(id, { mode: "FIXED", amountSatang: 50_000 });
    await f.close({ [id]: {} });
    await f.item("MEAL");
    await f.ends(id, "2026-11-10");
    // 16 of the 31 days of the month.
    expect(lines((await f.half(1)).rows[0])).toMatchObject({
      MEAL: 160_000,
      TAX: 50_000,
    });
    await f.ends(id, undefined);
    const second = lines((await f.half(2)).rows[0]);
    // The other 15 days, and no second fixed tax.
    expect(second).toMatchObject({ MEAL: 150_000 });
    expect(second).not.toHaveProperty("TAX");
  });
});

describe("the allowance for no absence or lateness", () => {
  const late = {
    result: {
      classification: "LATE",
      lateMinutes: 20,
      earlyLeaveMinutes: 0,
      penaltyPoints: 1,
    },
  };
  it("looks at the whole month, not at the half it is paid with", async () => {
    const f = await halves();
    const people = {
      onTime: await f.employee("E001"),
      lateFirst: await f.employee("E002"),
      absentFirst: await f.employee("E003"),
      lateSecond: await f.employee("E004"),
    };
    for (const id of Object.values(people)) await f.pay(id, 3_100_000);
    await f.item("DILIGENCE", { perfectAttendance: true });
    await f.close({
      [people.onTime]: {},
      [people.lateFirst]: { "2026-11-03": late },
      [people.absentFirst]: { "2026-11-03": { disposition: "ABSENT" } },
      [people.lateSecond]: { "2026-11-17": late },
    });
    await f.half(1);
    const { rows } = await f.half(2);
    expect(rows.map((row) => lines(row).DILIGENCE)).toEqual([
      310_000,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

it("is not opened again once the second half is approved", async () => {
  const f = await halves();
  const id = await f.employee("E001");
  await f.pay(id, 3_100_000);
  await f.close({ [id]: {} });
  const first = await f.half(1);
  const second = await f.half(2);
  const reopen = async (runId: string) =>
    f.call(f.approver.subject, runs.reopen, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      reason: "Correction",
    });
  expect(await reopen(first.runId)).toMatchObject({
    error: { code: "PAYROLL_LATER_RUN_CONFIRMED" },
  });
  expect(await reopen(second.runId)).toMatchObject({ status: "DRAFT" });
  expect(await reopen(first.runId)).toMatchObject({ status: "DRAFT" });
});

it("stays on the month until every half of it is paid", async () => {
  const f = await halves({ payments: true });
  const id = await f.employee("E001");
  await f.pay(id, 3_100_000);
  await f.close({ [id]: {} });
  const opens = async () =>
    ready(await f.call(HR_USER, reads.month, { fallback: "2026-09" })).payMonth;
  const first = await f.half(1);
  const paid = (runId: string) =>
    f.world.t.run((ctx) =>
      ctx.db.patch(runId as never, { status: "PAID" } as never),
    );
  await paid(first.runId);
  expect(await opens()).toBe("2026-11");
  const second = await f.half(2);
  expect(await opens()).toBe("2026-11");
  await paid(second.runId);
  expect(await opens()).toBe("2026-12");
});

it("goes to the next part and month after approval while nobody is paid from here", async () => {
  const f = await halves();
  const id = await f.employee("E001");
  await f.pay(id, 3_100_000);
  await f.close({ [id]: {} });
  const page = async (payMonth?: string) =>
    ready(
      await f.call(HR_USER, reads.month, {
        fallback: "2026-09",
        ...(payMonth === undefined ? {} : { payMonth }),
      }),
    );
  await f.half(1);
  expect((await page()).payMonth).toBe("2026-11");
  await f.half(2);
  expect((await page()).payMonth).toBe("2026-12");
  // One step back it is still there, with both halves approved.
  expect((await page("2026-11")).runs).toMatchObject([
    { part: 1, status: "CONFIRMED" },
    { part: 2, status: "CONFIRMED" },
  ]);
  // Paying from here is turned on later: what nobody recorded comes back.
  await f.payFromHere(true);
  expect((await page()).payMonth).toBe("2026-11");
});

it("refuses once a month between two halves, and takes it once both are approved", async () => {
  const f = await halves();
  const id = await f.employee("E001");
  await f.pay(id, 3_100_000);
  await f.close({ [id]: {} });
  await f.half(1);
  const once = () =>
    f.call(HR_USER, settings.save, {
      requestId: hrRequestId(),
      expectedVersion: 2,
      settings: PAY_SETTINGS,
    });
  expect(await once()).toMatchObject({
    error: { code: "PAY_MONTH_HALF_DONE", field: "frequency" },
  });
  // Nothing was saved, so the second half is still there to be paid.
  await f.half(2);
  saved(await once());
  expect(
    ready(await f.call(HR_USER, settings.proposal, { payMonth: "2026-12" })),
  ).toMatchObject({ from: "2026-11-26", to: "2026-12-25", parts: 1 });
});
