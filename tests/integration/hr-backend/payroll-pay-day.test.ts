/** The day a run pays: from the settings, or set by whoever prepares it. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import * as settings from "../../../convex/hr/payrollSettings";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { PAY_SETTINGS, payrollWorld } from "../../fixtures/hr-payroll";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 27, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** December for one person: 26 November to 25 December. */
async function december() {
  const f = await payrollWorld({}, { payments: true });
  const id = await f.employee("E001");
  await f.pay(id, 3_000_000);
  await f.profile(id);
  await f.close({ [id]: {} }, 1, undefined, ["2026-11-26", "2026-12-25"]);
  const runId = await f.create({ payMonth: "2026-12" });
  let version = 1;
  return {
    ...f,
    id,
    runId,
    payOn: async (day: number) => {
      saved(
        await f.call(HR_USER, settings.save, {
          requestId: hrRequestId(),
          expectedVersion: version,
          settings: {
            ...PAY_SETTINGS,
            payDate: { rule: "DAY_NEXT_MONTH", day },
          },
        }),
      );
      version += 1;
    },
    set: async (change: object, subject = HR_USER) =>
      f.call(subject, runs.update, {
        requestId: hrRequestId(),
        runId,
        expectedVersion: await f.version(runId),
        ...change,
      }),
    /** The day the run has, and the one it would get. */
    days: async () => {
      const run = ready(
        await f.call(HR_USER, reads.month, {
          payMonth: "2026-12",
          fallback: "2026-12",
        }),
      ).runs[0] as { payDate: string };
      const next = ready(
        await f.call(HR_USER, settings.proposal, {
          payMonth: "2026-12",
          runId,
        }),
      ) as unknown as { payDate: string };
      return [run.payDate, next.payDate];
    },
  };
}

it("moves a run nobody approved to a new pay day, and the tax year with it", async () => {
  const f = await december();
  await f.calculate(f.runId);
  expect(await f.days()).toEqual(["2026-12-31", "2026-12-31"]);
  await f.payOn(5);
  // The page can say so before anybody calculates again.
  expect(await f.days()).toEqual(["2026-12-31", "2027-01-05"]);
  await f.calculate(f.runId);
  expect(await f.days()).toEqual(["2027-01-05", "2027-01-05"]);
  expect(await f.rowsOf(f.runId)).toMatchObject([
    { payDate: "2027-01-05", payDateMonth: "2027-01", taxYear: "2027" },
  ]);
  expect(JSON.stringify(await f.all("auditEvents"))).toContain("2027-01-05");
});

it("keeps the day somebody set for this run, whatever the settings say", async () => {
  const f = await december();
  saved(await f.set({ payDate: "2026-12-29" }));
  await f.payOn(5);
  await f.calculate(f.runId);
  expect(await f.days()).toEqual(["2026-12-29", "2026-12-29"]);
  // Leaving somebody out says nothing about the day.
  saved(await f.set({ excludedEmployeeIds: [f.id] }));
  saved(await f.set({ excludedEmployeeIds: [] }));
  await f.calculate(f.runId);
  expect(await f.days()).toEqual(["2026-12-29", "2026-12-29"]);
  // The company's own day again: from now on the run follows it.
  saved(await f.set({ payDate: "2027-01-05" }));
  await f.payOn(8);
  await f.calculate(f.runId);
  expect(await f.days()).toEqual(["2027-01-08", "2027-01-08"]);
});

it("answers a run its own dates, also after a new cut-off", async () => {
  const f = await payrollWorld();
  const own = { from: "2026-12-01", to: "2026-12-20" };
  const runId = await f.create({ payMonth: "2026-12", ...own });
  const dates = async (args: object) =>
    ready(
      await f.call(HR_USER, settings.proposal, {
        payMonth: "2026-12",
        ...args,
      }),
    );
  expect(await dates({ runId })).toMatchObject(own);
  expect(await dates({})).toMatchObject({ to: "2026-12-25" });
});

it("takes only a day of the pay month or the two after, before approval", async () => {
  const f = await december();
  const invalid = { error: { code: "PAY_DATE_INVALID", field: "payDate" } };
  for (const payDate of ["2026-11-30", "2027-03-01", "2026-12-32", ""])
    expect(await f.set({ payDate })).toMatchObject(invalid);
  const staff = await f.member("staff");
  await expect(f.set({ payDate: "2026-12-30" }, staff.subject)).rejects.toThrow(
    "DENIED:AUTHORIZATION_DENIED",
  );
  await f.calculate(f.runId);
  await f.confirm(f.runId);
  expect(await f.set({ payDate: "2026-12-30" })).toMatchObject({
    error: { code: "PAYROLL_STATUS_INVALID" },
  });
});
