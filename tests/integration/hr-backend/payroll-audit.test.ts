/** Regressions from the payroll audit, through the real payroll commands. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as payItems from "../../../convex/hr/payItems";
import * as payments from "../../../convex/hr/payrollPayments";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import * as salary from "../../../convex/hr/salary";
import * as slips from "../../../convex/hr/payrollSlips";
import { datesInRange, isoWeekday } from "../../../convex/model/hr/calendar";
import en from "../../../messages/en/hr.json";
import th from "../../../messages/th/hr.json";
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

type World = Awaited<ReturnType<typeof payrollWorld>>;

/** Follow a staged command to its end. */
async function settle(f: World, runId: string, first: object) {
  let answer = first as { work?: { step: number } | null };
  while (answer.work)
    answer = saved(
      await f.call(HR_USER, runs.advance, {
        requestId: hrRequestId(),
        runId,
        step: answer.work.step,
      }),
    );
  return answer as Record<string, unknown>;
}
const runOf = async (f: World, runId: string) =>
  ready(await f.call(HR_USER, reads.run, { runId })).run;
const rowsOf = (f: World, runId: string) => f.rowsOf(runId);
/** The amounts of a run, which only an audited command answers. */
const opened = (f: World, runId: string) =>
  f.look(HR_USER, reads.totals, { runId });
const owed = (
  f: World,
  employeeId: string,
  payMonth: string,
  amountSatang: number,
  part = 1,
) =>
  f.insert("hrPayAdjustments", {
    employeeId,
    payMonth,
    direction: "DEDUCTION",
    kind: "ADVANCE_REPAYMENT",
    label: `Advance ${part}`,
    amountSatang,
    taxable: false,
    ssoWage: false,
    sourceTable: "hrRequests",
    sourceId: "advance",
    part,
    status: "READY",
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
  });
const ABSENT = {
  disposition: "ABSENT",
  result: {
    classification: "ABSENT",
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    penaltyPoints: 0,
  },
};

it("takes the fund on salary less unpaid days, for the membership days", async () => {
  const f = await payrollWorld();
  const unpaid = await f.employee("E001");
  const leaving = await f.employee("E002");
  for (const id of [unpaid, leaving]) {
    await f.pay(id, 3_000_000);
    await f.profile(id, { mode: "NONE" });
  }
  const tenWeekdays = datesInRange(FROM, TO)
    .filter((date) => isoWeekday(date) <= 5)
    .slice(0, 10);
  await f.close({
    [unpaid]: Object.fromEntries(tenWeekdays.map((date) => [date, ABSENT])),
    [leaving]: {},
  });
  const fund = (employeeId: string, leaveDate?: string) =>
    f.call(HR_USER, salary.saveProvident, {
      requestId: hrRequestId(),
      employeeId,
      expectedVersion: 0,
      membership: {
        joinDate: "2026-01-01",
        ...(leaveDate === undefined ? {} : { leaveDate }),
        employeeBasisPoints: 500,
        employerBasisPoints: 500,
        openingEmployeeSatang: 0,
        openingEmployerSatang: 0,
      },
    });
  saved(await fund(unpaid));
  saved(await fund(leaving, "2026-11-15"));
  const runId = await f.create();
  await f.calculate(runId);
  const [first, second] = await rowsOf(f, runId);
  // 30,000 less ten unpaid days is 20,000: 5% is 1,000 each.
  expect(first).toMatchObject({ pvdEmployee: 100_000, pvdEmployer: 100_000 });
  // Left the fund on 15 November: 21 of 31 days are in it.
  const share = Math.round((3_000_000 * 21) / 31);
  expect(second).toMatchObject({
    pvdEmployee: Math.round(share / 20),
    pvdEmployer: Math.round(share / 20),
  });
});

it("keeps run totals equal to its rows when people change mid-calculation", async () => {
  const f = await payrollWorld({}, { payments: true });
  const people: Id<"hrEmployees">[] = [];
  for (let index = 0; index < 21; index += 1)
    people.push(await f.employee(`E${String(index).padStart(3, "0")}`));
  for (const id of people) {
    await f.pay(id, 2_000_000);
    await f.profile(id, { mode: "NONE" });
  }
  await f.close(Object.fromEntries(people.map((id) => [id, {}])));
  const runId = await f.create();
  const begun = await f.calculate(runId);
  expect(begun).toMatchObject({ work: { kind: "CALCULATING" } });
  // Between two steps: one person is renamed past the people still to
  // come, and someone is hired back-dated with a code already passed.
  await f.world.t.run((ctx) => ctx.db.patch(people[5]!, { code: "E999" }));
  const hired = await f.employee("E0055");
  await f.pay(hired, 2_000_000);
  await f.profile(hired, { mode: "NONE" });
  await f.close({ [hired]: {} });
  await settle(f, runId, begun);
  const rows = await rowsOf(f, runId);
  const run = await runOf(f, runId);
  expect(rows).toHaveLength(22);
  expect(new Set(rows.map((row) => row.employeeId)).size).toBe(22);
  expect(run.totals).toMatchObject({ employees: rows.length });
  expect((await opened(f, runId)).totals).toMatchObject({
    employees: rows.length,
    net: rows.reduce((sum, row) => sum + row.net, 0),
  });

  const confirmed = await settle(f, runId, await f.confirm(runId));
  expect(confirmed).toMatchObject({ status: "CONFIRMED", employees: 22 });
  for (let at = 0; at < rows.length; at += 10)
    saved(
      await f.call(HR_USER, payments.record, {
        requestId: hrRequestId(),
        runId,
        results: rows.slice(at, at + 10).map((row) => ({
          rowId: row._id,
          status: "PAID" as const,
        })),
      }),
    );
  expect((await runOf(f, runId)).status).toBe("PAID");
});

it("sends a confirm back when the rows no longer match the people", async () => {
  const f = await payrollWorld();
  const first = await f.employee("E001");
  await f.pay(first, 2_000_000);
  await f.profile(first, { mode: "NONE" });
  await f.close({ [first]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  // Hired after the calculation: the run would leave them unpaid.
  const late = await f.employee("E002");
  await f.pay(late, 2_000_000);
  await f.profile(late, { mode: "NONE" });
  await f.close({ [late]: {} });
  expect(await settle(f, runId, await f.confirm(runId))).toMatchObject({
    status: "DRAFT",
    failure: { code: "PAYROLL_STALE" },
  });
  await f.calculate(runId);
  // Totals that disagree with the rows never confirm.
  await f.world.t.run(async (ctx) => {
    const run = (await ctx.db.get(runId))!;
    await ctx.db.patch(runId, {
      totals: { ...run.totals, employees: run.totals.employees + 1 },
    });
  });
  expect(await settle(f, runId, await f.confirm(runId))).toMatchObject({
    status: "DRAFT",
    failure: { code: "PAYROLL_STALE" },
  });
  await f.calculate(runId);
  expect(await settle(f, runId, await f.confirm(runId))).toMatchObject({
    status: "CONFIRMED",
    employees: 2,
  });
});

it("prices day-off work by the salary in force after a back-dated change", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.profile(id, { mode: "NONE" });
  // Daily 500 when the Sunday was worked, so the entry was made at 2×.
  const entry = await f.overtime(id, "HOLIDAY_WORK", 20_000, 480, "2026-11-08");
  await f.world.t.run((ctx) =>
    ctx.db.patch(
      entry as Id<"hrOvertimeEntries">,
      {
        unpaidDayMultiplierBasisPoints: 20_000,
        paidDayMultiplierBasisPoints: 10_000,
      } as never,
    ),
  );
  // Then made monthly 15,000 from before that Sunday: the salary already
  // pays the day off, so the work earns 1× (s.62(1)): 500, not 1,000.
  await f.pay(id, 1_500_000);
  await f.close({ [id]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  const [row] = await rowsOf(f, runId);
  expect(row!.lines.find((line) => line.code === "HOLIDAY_WORK")).toMatchObject(
    { amountSatang: 50_000 },
  );
});

it("carries a leaver's repayments as a notice, and a final pay brings them forward", async () => {
  const f = await payrollWorld();
  const staying = await f.employee("E001");
  const gone = await f.employee("E002", {
    status: "INACTIVE",
    employmentEndDate: "2026-10-20",
  });
  const leaving = await f.employee("E003", { employmentEndDate: "2026-11-20" });
  for (const id of [staying, gone, leaving]) {
    await f.pay(id, 3_000_000);
    await f.profile(id, { mode: "NONE" });
  }
  await f.close({ [staying]: {}, [leaving]: {} });
  await owed(f, gone, "2026-11", 100_000);
  await owed(f, gone, "2026-12", 100_000, 2);
  const parts = [
    await owed(f, leaving, "2026-11", 100_000),
    await owed(f, leaving, "2026-12", 100_000, 2),
    await owed(f, leaving, "2027-01", 100_000, 3),
    await owed(f, leaving, "2027-02", 500_000, 4),
  ];
  const runId = await f.create();
  expect(await f.calculate(runId)).toMatchObject({ employees: 2, blocked: 0 });
  const rows = await rowsOf(f, runId);
  expect(rows.map((row) => row.employeeId)).toEqual([staying, leaving]);
  // Left before the range: no row and no block, a notice with what is owed.
  const notice = {
    employeeId: gone,
    employeeCode: "E002",
    code: "UNRECOVERED_BALANCE",
  };
  expect((await runOf(f, runId)).notices).toEqual([notice]);
  expect((await opened(f, runId)).notices).toEqual([
    { ...notice, amountSatang: 200_000 },
  ]);
  // The final pay takes November and brings December and January
  // forward; February's 5,000 would pass one fifth of 25,161.29.
  expect(rows[1]).toMatchObject({
    issues: [],
    warnings: expect.arrayContaining(["UNRECOVERED_BALANCE"]),
    unrecoveredSatang: 500_000,
    adjustmentIds: parts.slice(0, 3),
  });
  expect(await settle(f, runId, await f.confirm(runId))).toMatchObject({
    status: "CONFIRMED",
  });
  const statuses = new Map(
    (await f.all("hrPayAdjustments")).map((row) => [row._id, row.status]),
  );
  expect(parts.map((id) => statuses.get(id))).toEqual([
    "CONSUMED",
    "CONSUMED",
    "CONSUMED",
    "READY",
  ]);
});

it("insures someone without a payroll profile and still warns", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  await f.close({ [id]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  const [row] = await rowsOf(f, runId);
  expect(row!.lines.find((line) => line.code === "SSO")).toMatchObject({
    amountSatang: 87_500,
  });
  expect(row!.warnings).toContain("PAYROLL_PROFILE_MISSING");
});

it("prorates a fixed allowance for someone who joined late in the range", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001", { employmentStartDate: "2026-11-24" });
  await f.pay(id, 3_000_000);
  await f.profile(id, { mode: "NONE" });
  await f.close({ [id]: {} });
  const item = (code: string, fullMonth?: boolean) =>
    f.call(HR_USER, payItems.save, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      item: {
        code,
        name: code,
        direction: "EARNING",
        amountSatang: 300_000,
        taxable: true,
        ssoWage: false,
        perfectAttendance: false,
        eligibility: "ALL",
        active: true,
        ...(fullMonth === undefined ? {} : { fullMonth }),
      },
    });
  saved(await item("ALLOWANCE"));
  saved(await item("PHONE", true));
  const runId = await f.create();
  await f.calculate(runId);
  const [row] = await rowsOf(f, runId);
  // 24 and 25 November: 2 of 31 days.
  expect(
    row!.lines
      .filter((line) => ["ALLOWANCE", "PHONE"].includes(line.code))
      .map((line) => [line.code, line.amountSatang]),
  ).toEqual([
    ["ALLOWANCE", Math.round((300_000 * 2) / 31)],
    ["PHONE", 300_000],
  ]);
});

it("tells the employee about a payroll slip with its own notice", async () => {
  const f = await payrollWorld({}, { payments: true });
  const staff = await f.member("staff");
  const id = await f.employee("E001", { userId: staff.userId });
  await f.pay(id, 2_000_000);
  await f.profile(id);
  await f.close({ [id]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  await f.confirm(runId);
  const [row] = await rowsOf(f, runId);
  saved(
    await f.call(HR_USER, payments.record, {
      requestId: hrRequestId(),
      runId,
      results: [{ rowId: row!._id, status: "PAID" as const }],
    }),
  );
  expect(ready(await f.call(staff.subject, slips.self, {})).items).toHaveLength(
    1,
  );
  // Not PAYSLIP_PUBLISHED: that names an imported payslip and its page.
  expect(await f.all("hrNotifications")).toMatchObject([
    { event: "PAYROLL_SLIP_RELEASED", resourceId: row!._id },
  ]);
  const label = (messages: typeof en) =>
    (messages.Hr.notifications.event as Record<string, string>)
      .PAYROLL_SLIP_RELEASED;
  expect(label(en)).toBeTruthy();
  expect(label(th as typeof en)).toBeTruthy();
});

it("keeps every person of a large save in the history", async () => {
  const f = await payrollWorld();
  const ids = [];
  for (let index = 0; index < 50; index += 1)
    ids.push(await f.employee(`E${String(index).padStart(3, "0")}`));
  const requestId = hrRequestId();
  saved(
    await f.call(HR_USER, salary.saveMany, {
      requestId,
      rows: ids.map((employeeId) => ({
        employeeId,
        effectiveDate: "2026-01-01",
        payType: "MONTHLY" as const,
        amountSatang: 2_000_000,
        reason: "Start",
        expectedVersion: 0,
      })),
    }),
  );
  const entries = (
    (await f.all("auditEvents")) as {
      action: string;
      requestId: string;
      outcome: string;
      changes?: { field: string }[];
    }[]
  ).filter(
    (row) => row.requestId === requestId && row.action === "hr.salary.save",
  );
  // One entry holds 40 changes, so this took two.
  expect(entries.map((entry) => entry.changes!.length)).toEqual([40, 10]);
  expect(
    entries.flatMap((entry) => entry.changes!.map(({ field }) => field)).sort(),
  ).toEqual(ids.map((id) => `salary:${id}`).sort());
});
