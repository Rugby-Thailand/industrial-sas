/** Which days a pay run covers, also after the company changes its cut-off. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as reads from "../../../convex/hr/payrollReads";
import * as settings from "../../../convex/hr/payrollSettings";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { PAY_SETTINGS, payrollWorld } from "../../fixtures/hr-payroll";

type World = Awaited<ReturnType<typeof payrollWorld>>;

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 28, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const change = async (f: World, fields: Record<string, unknown>) =>
  f.call(HR_USER, settings.save, {
    requestId: hrRequestId(),
    expectedVersion: ready(await f.call(HR_USER, settings.get, {})).version,
    settings: { ...PAY_SETTINGS, ...fields } as never,
  });
/** One person on 30,000 a month whose time from October on is closed. */
async function world(cutOffDay = 25) {
  const f = await payrollWorld();
  if (cutOffDay !== 25) saved(await change(f, { cutOffDay }));
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  await f.profile(id, { mode: "NONE" });
  for (const range of [
    ["2026-10-01", "2026-10-31"],
    ["2026-11-01", "2026-11-30"],
    ["2026-12-01", "2026-12-31"],
    ["2027-01-01", "2027-01-31"],
  ] as const)
    await f.close({ [id]: {} }, 1, undefined, range);
  const approved = async (fields: Record<string, unknown> = {}) => {
    const runId = await f.create(fields);
    await f.calculate(runId);
    expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
    return (await f.rowsOf(runId))[0]!;
  };
  const dates = async (payMonth: string, part?: number) =>
    f.call(HR_USER, settings.proposal, {
      payMonth,
      ...(part === undefined ? {} : { part }),
    });
  return { ...f, id, approved, dates };
}

describe("a cut-off day that changes", () => {
  it("pays the days between the last approved run and the new month", async () => {
    const f = await world();
    expect(await f.approved()).toMatchObject({ to: "2026-11-25" });
    saved(await change(f, { cutOffDay: 31 }));
    expect(ready(await f.dates("2026-12"))).toMatchObject({
      from: "2026-11-26",
      to: "2026-12-31",
    });
    const december = await f.approved({ payMonth: "2026-12" });
    // December, and the five days of November at a thirtieth of a month each.
    expect(december).toMatchObject({
      from: "2026-11-26",
      to: "2026-12-31",
      issues: [],
      earnings: 3_000_000 + 500_000,
    });
    // From then on every month has its usual length again.
    expect(await f.approved({ payMonth: "2027-01" })).toMatchObject({
      from: "2027-01-01",
      to: "2027-01-31",
      earnings: 3_000_000,
    });
  });

  it("pays a shorter month by its days, and blocks nobody", async () => {
    const f = await world(31);
    expect(await f.approved()).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    saved(await change(f, { cutOffDay: 25 }));
    // 26 to 30 November were paid with November: 25 of December's 30 days.
    expect(await f.approved({ payMonth: "2026-12" })).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-25",
      issues: [],
      earnings: 2_500_000,
    });
  });

  it("moves a run that is not approved when it is calculated again", async () => {
    const f = await world();
    await f.approved();
    const runId = await f.create({ payMonth: "2026-12" });
    await f.calculate(runId);
    saved(await change(f, { cutOffDay: 31 }));
    // What is on the page stays until somebody calculates again.
    const run = async () =>
      ready(await f.call(HR_USER, reads.run, { runId })).run;
    expect(await run()).toMatchObject({ to: "2026-12-25" });
    await f.calculate(runId);
    expect(await run()).toMatchObject({
      from: "2026-11-26",
      to: "2026-12-31",
      status: "CALCULATED",
    });
  });

  it("keeps whoever was left out when the dates move", async () => {
    const f = await world();
    const other = await f.employee("E002");
    const runId = await f.create({ excludedEmployeeIds: [other] });
    saved(await change(f, { cutOffDay: 31 }));
    await f.calculate(runId);
    expect(await f.rowsOf(runId)).toMatchObject([
      { employeeId: f.id, from: "2026-11-01", to: "2026-11-30" },
    ]);
    expect(
      ready(
        await f.call(HR_USER, reads.month, {
          payMonth: "2026-11",
          fallback: "2026-11",
        }),
      ).runs,
    ).toMatchObject([{ leftOut: [{ employeeId: other }] }]);
  });

  it("keeps dates somebody gave the run", async () => {
    const f = await world();
    const runId = await f.create({ from: "2026-11-01", to: "2026-11-10" });
    saved(await change(f, { cutOffDay: 31 }));
    await f.calculate(runId);
    expect(
      ready(await f.call(HR_USER, reads.run, { runId })).run,
    ).toMatchObject({ from: "2026-11-01", to: "2026-11-10" });
  });

  it("goes on between two halves, and pays the month once", async () => {
    const f = await world();
    saved(await change(f, { frequency: "TWICE", midCutOffDay: 10 }));
    expect(await f.approved({ part: 1 })).toMatchObject({
      from: "2026-10-26",
      to: "2026-11-10",
      earnings: 1_500_000,
    });
    // Only the middle moves: the second half is still half a month.
    saved(await change(f, { frequency: "TWICE", midCutOffDay: 15 }));
    expect(await f.approved({ part: 2 })).toMatchObject({
      from: "2026-11-11",
      to: "2026-11-25",
      earnings: 1_500_000,
    });
    expect(ready(await f.dates("2026-12", 1))).toMatchObject({
      from: "2026-11-26",
      to: "2026-12-15",
    });
    await f.approved({ payMonth: "2026-12", part: 1 });
    // The month was to start on 26 November and now starts on 1 December:
    // those five days come on top of its second half.
    saved(
      await change(f, {
        frequency: "TWICE",
        midCutOffDay: 15,
        cutOffDay: 31,
      }),
    );
    expect(await f.approved({ payMonth: "2026-12", part: 2 })).toMatchObject({
      from: "2026-12-16",
      to: "2026-12-31",
      earnings: 1_500_000 + 500_000,
    });
  });

  it("is refused when a pay would have no days left", async () => {
    const f = await world(31);
    await f.approved();
    // The first half of December would end on 25 November.
    expect(
      await change(f, { frequency: "TWICE", cutOffDay: 10, midCutOffDay: 25 }),
    ).toMatchObject({
      error: { code: "PAY_DAYS_NONE", field: "midCutOffDay" },
    });
    expect(
      ready(await f.call(HR_USER, settings.get, {})).settings,
    ).toMatchObject({ frequency: "ONCE", cutOffDay: 31 });
  });

  it("shows the next dates before anything is saved", async () => {
    const f = await world();
    const preview = async (fields: Record<string, unknown> = {}) =>
      ready(
        await f.call(HR_USER, settings.preview, {
          payMonth: "2026-11",
          calendar: {
            frequency: "ONCE",
            cutOffDay: 31,
            payDate: { rule: "LAST_DAY" },
            ...fields,
          } as never,
        }),
      );
    // Nothing is approved yet: the month asked for, on the new cut-off.
    expect(await preview()).toMatchObject({
      payMonth: "2026-11",
      after: null,
      parts: [{ from: "2026-11-01", to: "2026-11-30", days: 30 }],
      payDate: "2026-11-30",
    });
    await f.approved();
    expect(await preview()).toMatchObject({
      payMonth: "2026-12",
      after: "2026-11-25",
      parts: [{ from: "2026-11-26", to: "2026-12-31", days: 36, usual: 31 }],
      payDate: "2026-12-31",
    });
    expect(
      (await preview({ frequency: "TWICE", midCutOffDay: 15 })).parts,
    ).toMatchObject([
      { from: "2026-11-26", to: "2026-12-15" },
      { from: "2026-12-16", to: "2026-12-31" },
    ]);
    expect(
      await f.call(HR_USER, settings.preview, {
        payMonth: "2026-11",
        calendar: {
          frequency: "ONCE",
          cutOffDay: 30,
          payDate: { rule: "LAST_DAY" },
        },
      }),
    ).toEqual({ ok: false, code: "PAYROLL_SETTING_INVALID" });
    const officer = await f.member("officer", "HR_OFFICER");
    await expect(
      f.call(officer.subject, settings.preview, {
        payMonth: "2026-11",
        calendar: {
          frequency: "ONCE",
          cutOffDay: 31,
          payDate: { rule: "LAST_DAY" },
        },
      }),
    ).rejects.toThrow("AUTHORIZATION_DENIED");
  });
});
