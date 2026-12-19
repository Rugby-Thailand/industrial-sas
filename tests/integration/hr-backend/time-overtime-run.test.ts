import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as documentNumbers from "../../../convex/hr/documentNumbers";
import * as requests from "../../../convex/hr/requests";
import * as timeReports from "../../../convex/hr/timeReports";
import { HR_USER, hrRequestId, saved } from "../../fixtures/hr-backend";
import { meteredCall } from "../../fixtures/hr-read-meter";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

it("reports what a payroll run paid by run, without a year of reads", async () => {
  const hr = await timeWorld(
    {
      "hr/requests": requests,
      "hr/approvalFlows": approvalFlows,
      "hr/documentNumbers": documentNumbers,
      "hr/timeReports": timeReports,
    },
    { people: 1 },
  );
  const requestId = saved(
    await hr.call(hr.person().subject, requests.submit, {
      requestId: hrRequestId(),
      details: {
        kind: "OVERTIME",
        date: dec(21),
        intervals: [
          { startTime: "17:00", endTime: "19:00", endsNextDay: false },
        ],
      },
      reason: "Month end stock count",
    }),
  ).documentId as Id<"hrRequests">;
  const version = (await hr.world.t.run((ctx) => ctx.db.get(requestId)))!
    .version;
  saved(
    await hr.call(HR_USER, requests.decide, {
      requestId: hrRequestId(),
      id: requestId,
      outcome: "APPROVED",
      expectedVersion: version,
    }),
  );
  await hr.work("E001", at(21, 8), at(21, 19));
  const { orgA, userA } = hr.world;
  const runId = await hr.world.t.run(async (ctx) => {
    const zero = { employees: 1, blocked: 0, warned: 0, paid: 0 };
    const id = await ctx.db.insert("hrPayrollRuns", {
      orgId: orgA,
      number: "PR-2026-12",
      kind: "REGULAR",
      status: "CONFIRMED",
      payMonth: "2026-12",
      payType: "ALL",
      part: 1,
      parts: 1,
      from: dec(1),
      to: dec(31),
      payDate: dec(31),
      excludedEmployeeIds: [],
      totals: {
        ...zero,
        earnings: 0,
        deductions: 0,
        net: 0,
        tax: 0,
        ssoEmployee: 0,
        ssoEmployer: 0,
        pvdEmployee: 0,
        pvdEmployer: 0,
      },
      version: 1,
      createdAt: 0,
      createdByUserId: userA,
      updatedAt: 0,
      updatedByUserId: userA,
    } as never);
    const [entry] = await ctx.db.query("hrOvertimeEntries").collect();
    await ctx.db.patch(entry!._id, { status: "CONSUMED", runId: id });
    // A year of overtime other runs paid, which a run report never needs.
    for (let month = 1; month <= 11; month += 1)
      await ctx.db.insert("hrOvertimeEntries", {
        ...entry!,
        _id: undefined,
        _creationTime: undefined,
        businessDate: `2026-${String(month).padStart(2, "0")}-10`,
        requestId: undefined,
        source: "AUTOMATIC",
        status: "CONSUMED",
        runId: undefined,
      } as never);
    return id;
  });
  // Every read of every page the report takes, counted per table.
  const ranges: Record<string, number> = {};
  const docs: Record<string, number> = {};
  const page: { rows: Record<string, unknown>[] }[] = [];
  let next: Record<string, string> = {};
  for (let guard = 0; guard < 20; guard += 1) {
    const { outcome, meter } = await meteredCall<{
      value: {
        status: string;
        page: { rows: Record<string, unknown>[] }[];
        isDone: boolean;
        continueCursor: string;
        scanCursor?: string;
      };
    }>(
      hr.world,
      timeReports.overtime,
      { from: dec(1), to: dec(31), runId, ...next },
      { subject: HR_USER, org_id: "org_fixture_a" },
    );
    for (const [table, count] of Object.entries(meter.ranges))
      ranges[table] = (ranges[table] ?? 0) + count;
    for (const [table, count] of Object.entries(meter.docs))
      docs[table] = (docs[table] ?? 0) + count;
    const answer = outcome.value;
    if (answer.status === "scanning") {
      next = { ...next, scanCursor: answer.scanCursor! };
      continue;
    }
    page.push(...answer.page);
    if (answer.isDone) break;
    next = { cursor: answer.continueCursor };
  }
  expect(page).toMatchObject([
    {
      rows: [
        {
          date: dec(21),
          requestId,
          requestStatus: "APPROVED",
          requestedMinutes: 120,
          payableMinutes: 120,
          paid: true,
        },
      ],
    },
  ]);
  // No request ranges, and each entry read returns the run's one entry.
  expect(ranges.hrRequests ?? 0).toBe(0);
  expect(ranges.hrOvertimeEntries).toBeGreaterThan(0);
  expect(docs.hrOvertimeEntries).toBe(ranges.hrOvertimeEntries);
});
