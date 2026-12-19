import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as leave from "../../../convex/hr/leave";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, saved } from "../../fixtures/hr-backend";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

it("places part-day leave after midnight on the night shift's morning", async () => {
  const hr = await timeWorld(
    { "hr/leave": leave },
    {
      people: 1,
      rules: {
        attendance: { lateAfterMinutes: 5 },
        points: { late: -0.25, veryLate: -0.5, absent: -1, earlyLeave: -0.25 },
      },
    },
  );
  const employeeId = hr.person().id;
  await hr.world.t.run(async (ctx) => {
    await ctx.db.patch(employeeId, {
      schedule: {
        workDays: [1, 2, 3, 4, 5, 6, 7],
        startTime: "22:00",
        endTime: "06:00",
        endsNextDay: true,
        breakMinutes: 60,
      },
    } as never);
    await ctx.db.insert("hrPolicyVersions", {
      orgId: hr.world.orgA,
      capability: "LEAVE",
      config: thailandDefaults(),
      effectiveDate: "2026-01-01",
      version: 1,
      draftVersion: 1,
      preset: "TEST",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 0,
      activatedByUserId: hr.world.userA,
    } as never);
    await ctx.db.insert("hrLeaveAccounts", {
      orgId: hr.world.orgA,
      employeeId,
      warehouseId: hr.siteId,
      type: "ANNUAL",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      granted: 6,
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      asOf: "2026-01-01",
      sourceReference: "Opening",
      version: 1,
      reconciledByUserId: hr.world.userA,
      reconciledAt: 0,
    } as never);
  });
  // The last four hours of the 21st's shift: 02:00–06:00 on the 22nd.
  const draft = {
    type: "ANNUAL" as const,
    from: dec(21),
    to: dec(21),
    reason: "Doctor in the morning",
    partial: { startTime: "02:00", endTime: "06:00", endsNextDay: false },
  };
  const prepared = (await hr.call(
    hr.person().subject,
    leave.preview,
    draft,
  )) as {
    previewHash?: string;
  };
  expect(prepared.previewHash).toBeDefined();
  const leaveRequestId = saved(
    await hr.call(hr.person().subject, leave.submit, {
      requestId: hrRequestId(),
      ...draft,
      expectedPreviewHash: prepared.previewHash!,
    }),
  ).documentId as Id<"hrLeaveRequests">;
  saved(
    await hr.call(HR_USER, leave.decide, {
      requestId: hrRequestId(),
      leaveRequestId,
      expectedVersion: 1,
      decision: "APPROVE",
    }),
  );
  await hr.work("E001", at(21, 21, 58), at(22, 2));
  vi.setSystemTime(at(23, 9));
  await hr.close(21, 21);
  const [row] = await hr.rows<{ businessDate: string; result?: object }>(
    "hrPeriodRows",
  );
  expect(row).toMatchObject({
    businessDate: dec(21),
    result: {
      classification: "ON_TIME",
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      penaltyPoints: 0,
      leaveMinutes: 240,
    },
  });
});
