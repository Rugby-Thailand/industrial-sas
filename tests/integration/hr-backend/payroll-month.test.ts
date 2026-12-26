/** The pay run page's reads: one month, and what changed since the last. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import * as settings from "../../../convex/hr/payrollSettings";
import { largestChange } from "../../../convex/hr/payrollCompare";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { PAY_SETTINGS, payrollWorld } from "../../fixtures/hr-payroll";

const DECEMBER = ["2026-11-26", "2026-12-25"] as const;

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 28, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const monthOf = async (
  f: Awaited<ReturnType<typeof payrollWorld>>,
  payMonth?: string,
  subject = HR_USER,
) =>
  ready(
    await f.call(subject, reads.month, {
      fallback: "2026-12",
      ...(payMonth === undefined ? {} : { payMonth }),
    }),
  );

it("calculates nothing until the company has said how it pays", async () => {
  const f = await payrollWorld({}, { settings: false });
  const id = await f.employee("E001");
  await f.pay(id, 1_800_000);
  expect(ready(await f.call(HR_USER, settings.get, {}))).toMatchObject({
    settings: null,
    version: 0,
    workRulesFrom: null,
  });
  expect(
    await f.call(HR_USER, settings.proposal, { payMonth: "2026-11" }),
  ).toEqual({ ok: false, code: "PAYROLL_SETTINGS_REQUIRED" });
  const create = () =>
    f.call(HR_USER, runs.create, {
      requestId: hrRequestId(),
      kind: "REGULAR",
      payMonth: "2026-11",
      payType: "ALL",
    });
  expect(await create()).toMatchObject({
    error: { code: "PAYROLL_SETTINGS_REQUIRED" },
  });
  expect(await f.all("hrPayrollRuns")).toEqual([]);
  // The first answer cannot drop the second person either.
  const save = (change: object = {}) =>
    f.call(HR_USER, settings.save, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      settings: { ...PAY_SETTINGS, ...change },
    });
  // Nor show payslips before anybody is paid. Neither is a choice.
  for (const change of [
    { requireSeparateApprover: false },
    { payslipRelease: "CONFIRMED" },
  ])
    expect(await save(change)).toMatchObject({
      error: { code: "PAYROLL_SETTING_INVALID", field: Object.keys(change)[0] },
    });
  await f.close({ [id]: {} });
  saved(await save());
  expect(ready(await f.call(HR_USER, settings.get, {})).settings).toMatchObject(
    PAY_SETTINGS,
  );
  expect(saved(await create())).toMatchObject({ status: "DRAFT" });
});

it("names the periods of active sites where somebody works", async () => {
  const f = await payrollWorld();
  const id = await f.employee("E001");
  await f.close({ [id]: {} });
  const proposal = ready(
    await f.call(HR_USER, settings.proposal, { payMonth: "2026-11" }),
  );
  // The fixture has more sites; nobody works there.
  expect(proposal.sites).toMatchObject([
    {
      id: f.world.warehouses.alphaA,
      periods: [{ from: "2026-10-26", to: "2026-11-25", status: "CLOSED" }],
    },
  ]);
});

it("compares a month with the confirmed month before it", async () => {
  const f = await payrollWorld();
  const same = await f.employee("E001");
  const overtime = await f.employee("E002");
  const leaver = await f.employee("E003");
  const gone = await f.employee("E004");
  const blocked = await f.employee("E005");
  const everybody = [same, overtime, leaver, gone, blocked];
  for (const id of everybody) {
    await f.pay(id, 1_800_000);
    await f.profile(id, { mode: "NONE" });
  }
  await f.close(Object.fromEntries(everybody.map((id) => [id, {}])));
  const november = await f.create();
  await f.calculate(november);
  // The first month here has nothing to be compared with.
  const [first] = (await monthOf(f, "2026-11")).runs;
  expect(first).toMatchObject({
    totals: { employees: 5 },
    status: "CALCULATED",
  });
  expect(first).not.toHaveProperty("changes");
  expect(
    (await f.look(HR_USER, reads.changes, { runId: november })).items,
  ).toEqual([]);
  expect(await f.confirm(november)).toMatchObject({ status: "CONFIRMED" });

  await f.world.t.run(async (ctx) => {
    await ctx.db.patch(leaver, { employmentEndDate: "2026-12-15" });
    await ctx.db.patch(gone, { employmentEndDate: "2026-11-25" });
  });
  const hired = await f.employee("E006", { employmentStartDate: "2026-12-16" });
  await f.pay(hired, 1_800_000);
  await f.profile(hired, { mode: "NONE" });
  // E005's days of December are closed by nobody.
  await f.close(
    Object.fromEntries([same, overtime, leaver, hired].map((id) => [id, {}])),
    1,
    undefined,
    DECEMBER,
  );
  await f.overtime(overtime, "WORKDAY_OT", 15_000, 600, "2026-12-10");
  const december = await f.create({ payMonth: "2026-12" });
  await f.calculate(december);

  // November is confirmed and not paid; December is the newest.
  const page = await monthOf(f);
  expect(page.payMonth).toBe("2026-12");
  const [run] = page.runs;
  expect(run).toMatchObject({
    status: "CALCULATED",
    calculatedByMe: true,
    totals: { employees: 5, blocked: 1, warned: 5, paid: 0 },
    changes: {
      since: "2026-11",
      changed: 3,
      gone: [{ employeeId: gone, code: "E004" }],
    },
    cautions: [{ code: "PAYMENT_DETAILS_MISSING", people: 5 }],
  });
  // The page before the sign-in says how many people, never how much.
  const nets = (await f.rowsOf(december)).flatMap((row) => [
    row.net,
    row.earnings,
  ]);
  for (const amount of nets)
    if (amount !== 0) expect(JSON.stringify(page)).not.toContain(`${amount}`);

  await f.world.t.run(async (ctx) => {
    for (const view of await ctx.db.query("hrPayViews").collect())
      await ctx.db.delete(view._id);
  });
  // Neither an old sign-in nor a member without payroll gets any of it.
  const ask = (subject: string) =>
    f.call(subject, reads.changes, {
      requestId: hrRequestId(),
      runId: december,
    });
  expect(await ask(HR_USER)).toMatchObject({
    error: { code: "REVERIFICATION_REQUIRED" },
  });
  const officer = await f.member("officer", "HR_OFFICER");
  await expect(ask(officer.subject)).rejects.toThrow("AUTHORIZATION_DENIED");
  await expect(monthOf(f, "2026-12", officer.subject)).rejects.toThrow(
    "AUTHORIZATION_DENIED",
  );
  expect(await f.all("hrPayViews")).toEqual([]);
  const look = await f.look(HR_USER, reads.changes, { runId: december });
  expect(
    look.items!.map(({ employeeCode, attention, change }) => ({
      employeeCode,
      attention,
      change,
    })),
  ).toMatchObject([
    { employeeCode: "E005", attention: "BLOCKED", change: undefined },
    {
      employeeCode: "E002",
      attention: "CHANGED",
      change: { netBefore: 1_712_500, cause: { category: "OVERTIME" } },
    },
    {
      employeeCode: "E003",
      attention: "CHANGED",
      change: { netBefore: 1_712_500, leftOn: "2026-12-15" },
    },
    {
      employeeCode: "E006",
      attention: "CHANGED",
      change: { startedOn: "2026-12-16" },
    },
  ]);
  expect(look.items![3]!.change).not.toHaveProperty("netBefore");
  // Opening the check records the people it showed, and nobody else.
  const seen = (await f.all("hrPayViews")).map((view) => view.employeeId);
  expect(new Set(seen)).toEqual(new Set([overtime, leaver, blocked, hired]));

  // A second calculation counts again from nothing.
  await f.calculate(december);
  expect((await monthOf(f)).runs[0]).toMatchObject({
    changes: { changed: 3, gone: [{ employeeId: gone }] },
    cautions: [{ people: 5 }],
  });
});

it("opens on the month to work on", async () => {
  const f = await payrollWorld();
  expect(await monthOf(f)).toMatchObject({ payMonth: "2026-12", runs: [] });
  const id = await f.employee("E001");
  await f.pay(id, 1_800_000);
  await f.close({ [id]: {} });
  const runId = await f.create();
  expect(await monthOf(f)).toMatchObject({
    payMonth: "2026-11",
    runs: [{ _id: runId, status: "DRAFT", leftOut: [] }],
  });
  await f.world.t.run((ctx) => ctx.db.patch(runId, { status: "PAID" }));
  expect((await monthOf(f)).payMonth).toBe("2026-12");
  // A run for chosen people is not the month's run.
  await f.world.t.run((ctx) =>
    ctx.db.patch(runId, { status: "DRAFT", employeeIds: [id] }),
  );
  expect(await monthOf(f)).toMatchObject({ payMonth: "2026-12", runs: [] });
  expect(await f.call(HR_USER, reads.month, { fallback: "December" })).toEqual({
    ok: false,
    code: "PAY_MONTH_INVALID",
  });
});

it("names who is left out of a run", async () => {
  const f = await payrollWorld();
  const [first, second] = [await f.employee("E001"), await f.employee("E002")];
  await f.pay(first, 1_800_000);
  await f.close({ [first]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  expect((await monthOf(f)).runs[0]!.totals).toMatchObject({ blocked: 1 });
  saved(
    await f.call(HR_USER, runs.update, {
      requestId: hrRequestId(),
      runId,
      expectedVersion: await f.version(runId),
      payDate: "2026-11-30",
      excludedEmployeeIds: [second],
    }),
  );
  await f.calculate(runId);
  expect((await monthOf(f)).runs[0]).toMatchObject({
    totals: { employees: 1, blocked: 0 },
    leftOut: [{ employeeId: second, code: "E002", name: "Employee E002" }],
  });
});

it("tells a real change from tax that only rounds differently", () => {
  const line = (
    category: "SALARY" | "TAX" | "ITEM",
    amountSatang: number,
    label = category as string,
  ) => ({
    category,
    code: category,
    label,
    direction:
      category === "TAX" ? ("DEDUCTION" as const) : ("EARNING" as const),
    amountSatang,
    note: "",
  });
  const base = [line("SALARY", 5_000_000), line("TAX", 120_033)];
  expect(largestChange(base, base)).toBeNull();
  expect(
    largestChange(base, [line("SALARY", 5_000_000), line("TAX", 120_034)]),
  ).toBeNull();
  expect(
    largestChange(base, [line("SALARY", 5_000_000), line("TAX", 120_133)]),
  ).toEqual({ category: "TAX", label: "TAX" });
  // Two own items are told apart by name.
  expect(
    largestChange(
      [...base, line("ITEM", 100_000, "Shift")],
      [...base, line("ITEM", 100_000, "Phone")],
    ),
  ).toMatchObject({ category: "ITEM" });
  expect(
    largestChange(base, [line("SALARY", 5_200_000), line("TAX", 140_000)]),
  ).toEqual({ category: "SALARY", label: "SALARY" });
});
