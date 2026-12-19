import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as corrections from "../../../convex/hr/corrections";
import * as leave from "../../../convex/hr/leave";
import * as leaveFlow from "../../../convex/hr/leaveFlow";
import * as requestEvents from "../../../convex/hr/requestEvents";
import * as requestSettings from "../../../convex/hr/requestSettings";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  saved,
} from "../../fixtures/hr-backend";

const MONDAY = "2026-12-21";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => vi.useRealTimers());

async function fixture() {
  const hr = await hrWorld({
    "hr/leave": leave,
    "hr/leaveFlow": leaveFlow,
    "hr/corrections": corrections,
    "hr/approvalFlows": approvalFlows,
    "hr/requestSettings": requestSettings,
    "hr/requestEvents": requestEvents,
  });
  const boss = await hr.member("boss", "HR_SUPERVISOR");
  const director = await hr.member("director");
  const staff = await hr.member("staff");
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  await hr.world.t.run(async (ctx) => {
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
    });
    for (const [type, granted] of [
      ["ANNUAL", 6],
      ["SICK", 30],
      ["PERSONAL", 3],
    ] as const)
      await ctx.db.insert("hrLeaveAccounts", {
        orgId: hr.world.orgA,
        employeeId: staffId,
        warehouseId: hr.world.warehouses.alphaA,
        type,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        granted,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        asOf: "2026-01-01",
        sourceReference: "Opening",
        version: 1,
        reconciledByUserId: hr.world.userA,
        reconciledAt: 0,
      });
  });
  const draft = (fields: object = {}) => ({
    type: "ANNUAL" as const,
    from: MONDAY,
    to: MONDAY,
    reason: "Family matter",
    ...fields,
  });
  const submit = async (fields: object = {}) => {
    const args = draft(fields);
    const prepared = await hr.call(staff.subject, leave.preview, args);
    return await hr.call(staff.subject, leave.submit, {
      requestId: hrRequestId(),
      ...args,
      expectedPreviewHash:
        ("previewHash" in prepared && prepared.previewHash) || "x",
    });
  };
  const decide = async (
    subject: string,
    id: string,
    decision: "APPROVE" | "RETURN" | "REJECT" | "CONFIRM_CANCEL" = "APPROVE",
    fn: typeof leave.decide | typeof leaveFlow.decide = leave.decide,
  ) => {
    const row = await hr.world.t.run((ctx) =>
      ctx.db.get(id as Id<"hrLeaveRequests">),
    );
    return await hr.call(subject, fn, {
      requestId: hrRequestId(),
      leaveRequestId: id,
      expectedVersion: row!.version,
      decision,
      ...(decision === "RETURN" || decision === "REJECT"
        ? { reason: "Too busy" }
        : {}),
    });
  };
  const account = (type = "ANNUAL") =>
    hr.world.t.run((ctx) =>
      ctx.db
        .query("hrLeaveAccounts")
        .filter((q) => q.eq(q.field("type"), type))
        .unique(),
    );
  const twoSteps = async () =>
    saved(
      await hr.call(HR_USER, approvalFlows.saveFlow, {
        requestId: hrRequestId(),
        kind: "LEAVE",
        nodes: [
          { type: "SUPERVISOR" },
          { type: "USERS", userIds: [director.userId] },
        ],
        active: true,
        expectedVersion: 0,
      }),
    );
  return {
    ...hr,
    boss,
    director,
    staff,
    staffId,
    submit,
    decide,
    account,
    twoSteps,
  };
}

it("keeps one decision by default and can reject for good", async () => {
  const f = await fixture();
  const { documentId: id } = saved(await f.submit());
  expect(await f.account()).toMatchObject({ reserved: 1 });
  expect(await f.decide(f.boss.subject, id, "REJECT")).toMatchObject({
    written: true,
    status: "REJECTED",
  });
  expect(await f.account()).toMatchObject({ reserved: 0, used: 0 });
  // The date is free again; the rejected request itself is closed.
  saved(await f.submit());
  expect(await f.decide(f.boss.subject, id)).toMatchObject({ written: false });
});

it("tells approvers about plain leave only once HR switches the notice on", async () => {
  const f = await fixture();
  const bossId = await f.employee("B001", { userId: f.boss.userId });
  const waiting = () =>
    f.world.t.run((ctx) =>
      ctx.db
        .query("hrNotifications")
        .filter((q) => q.eq(q.field("event"), "REQUEST_WAITING"))
        .collect(),
    );
  saved(await f.submit());
  expect(await waiting()).toEqual([]);
  saved(
    await f.call(HR_USER, requestEvents.saveSwitch, {
      requestId: hrRequestId(),
      event: "SUBMITTED",
      inApp: true,
      external: false,
      expectedVersion: 0,
    }),
  );
  const { documentId } = saved(
    await f.submit({ from: "2026-12-22", to: "2026-12-22" }),
  );
  expect(await waiting()).toMatchObject([
    { employeeId: bossId, resourceId: documentId },
  ]);
});

it("charges leave only after the last configured step", async () => {
  const f = await fixture();
  await f.twoSteps();
  const { documentId: id } = saved(await f.submit());
  expect(
    await f.decide(f.director.subject, id, "APPROVE", leaveFlow.decide),
  ).toMatchObject({ error: { code: "NOT_CURRENT_APPROVER" } });
  expect(await f.decide(f.boss.subject, id)).toMatchObject({
    status: "PENDING",
  });
  expect(await f.account()).toMatchObject({ reserved: 1, used: 0 });
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrAttendanceDays").collect()),
  ).toEqual([]);
  expect(
    (await f.call(f.director.subject, leaveFlow.queue, {})).items,
  ).toMatchObject([{ id, currentStep: 1, stepCount: 2 }]);
  expect(
    await f.decide(f.director.subject, id, "APPROVE", leaveFlow.decide),
  ).toMatchObject({ status: "APPROVED" });
  expect(await f.account()).toMatchObject({ reserved: 0, used: 1 });
  expect((await f.call(f.director.subject, leaveFlow.queue, {})).items).toEqual(
    [],
  );
});

it("uses an exact share of a day for hourly leave and leaves the day open", async () => {
  const f = await fixture();
  const hours = (startTime: string, endTime: string) => ({
    partial: { startTime, endTime, endsNextDay: false },
  });
  expect(await f.submit(hours("06:00", "09:00"))).toMatchObject({
    written: false,
  });
  expect(
    await f.submit({ ...hours("08:00", "10:00"), to: "2026-12-22" }),
  ).toMatchObject({ written: false });
  const { documentId: id } = saved(await f.submit(hours("08:00", "10:00")));
  expect(
    await f.world.t.run((ctx) => ctx.db.get(id as Id<"hrLeaveRequests">)),
  ).toMatchObject({ partial: { minutes: 120 }, days: 0.25 });
  saved(await f.decide(f.boss.subject, id));
  expect(await f.account()).toMatchObject({ used: 0.25, reserved: 0 });
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrAttendanceDays").collect()),
  ).toEqual([]);
  saved(
    await f.call(f.staff.subject, leave.cancel, {
      requestId: hrRequestId(),
      leaveRequestId: id,
      expectedVersion: 2,
      reason: "No longer needed",
    } as never),
  );
  saved(await f.decide(f.boss.subject, id, "CONFIRM_CANCEL"));
  expect(await f.account()).toMatchObject({ used: 0, reserved: 0 });
});

it("offers extra leave types only once HR switches them on", async () => {
  const f = await fixture();
  expect(await f.submit({ type: "UNPAID_PERSONAL" })).toMatchObject({
    written: false,
  });
  saved(
    await f.call(HR_USER, requestSettings.save, {
      requestId: hrRequestId(),
      key: "LEAVE:UNPAID_PERSONAL",
      enabled: true,
      reasonRequired: true,
      attachmentRequired: false,
      expectedVersion: 0,
    }),
  );
  const { documentId: id } = saved(await f.submit({ type: "UNPAID_PERSONAL" }));
  expect(
    await f.world.t.run((ctx) => ctx.db.get(id as Id<"hrLeaveRequests">)),
  ).toMatchObject({ days: 1, paidDays: 0 });
  // Statutory leave cannot be switched off.
  expect(
    await f.call(HR_USER, requestSettings.save, {
      requestId: hrRequestId(),
      key: "LEAVE:SICK",
      enabled: false,
      reasonRequired: true,
      attachmentRequired: false,
      expectedVersion: 0,
    }),
  ).toMatchObject({ error: { code: "STATUTORY_LEAVE_PROTECTED" } });
});

it("accepts a medical certificate after the request was sent", async () => {
  const f = await fixture();
  const { documentId: id } = saved(
    await f.submit({ type: "SICK", certificateLater: true }),
  );
  const get = () =>
    f.world.t.run((ctx) => ctx.db.get(id as Id<"hrLeaveRequests">));
  expect(await get()).toMatchObject({ certificate: "DEFERRED" });
  const attachmentId = await f.world.t.run((ctx) =>
    ctx.db.insert("hrAttachments", {
      orgId: f.world.orgA,
      objectKey: "k",
      fileName: "certificate.pdf",
      contentType: "application/pdf",
      size: 10,
      purpose: "REQUEST",
      uploadedByUserId: f.staff.userId,
      createdAt: 0,
    }),
  );
  const add = (subject: string) =>
    f.call(subject, leaveFlow.addAttachments, {
      requestId: hrRequestId(),
      leaveRequestId: id as Id<"hrLeaveRequests">,
      attachmentIds: [attachmentId],
    });
  expect(await add(f.boss.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  saved(await add(f.staff.subject));
  expect(await get()).toMatchObject({
    certificate: "PROVIDED",
    attachmentIds: [attachmentId],
    version: 2,
  });
});

it("lets an employee withdraw an undecided correction", async () => {
  const f = await fixture();
  const [dayId, correctionId] = await f.world.t.run(async (ctx) => {
    const day = await ctx.db.insert("hrAttendanceDays", {
      orgId: f.world.orgA,
      employeeId: f.staffId,
      warehouseId: f.world.warehouses.alphaA,
      businessDate: "2026-12-18",
      plan: { kind: "NONWORKING", reason: "NO_SCHEDULE", breakMinutes: 0 },
      open: false,
      revision: 1,
      createdAt: 0,
      updatedAt: 0,
    } as never);
    const correction = await ctx.db.insert("hrCorrectionRequests", {
      orgId: f.world.orgA,
      employeeId: f.staffId,
      warehouseId: f.world.warehouses.alphaA,
      dayId: day,
      businessDate: "2026-12-18",
      baseRevision: 1,
      proposedStartAt: 1,
      proposedEndAt: 2,
      reason: "Forgot",
      status: "PENDING",
      version: 1,
      submittedByUserId: f.staff.userId,
      submittedAt: 0,
      history: [{ action: "SUBMITTED", actorUserId: f.staff.userId, at: 0 }],
    } as never);
    await ctx.db.patch(day, { pendingCorrectionId: correction } as never);
    return [day, correction] as const;
  });
  const withdraw = (subject: string) =>
    f.call(subject, corrections.withdraw, {
      requestId: hrRequestId(),
      correctionId,
      expectedVersion: 1,
    });
  expect(await withdraw(f.boss.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  saved(await withdraw(f.staff.subject));
  const [day, correction] = await f.world.t.run(
    async (ctx) =>
      [await ctx.db.get(dayId), await ctx.db.get(correctionId)] as const,
  );
  expect(day).not.toHaveProperty("pendingCorrectionId");
  expect(correction).toMatchObject({ status: "RETURNED", version: 2 });
});
