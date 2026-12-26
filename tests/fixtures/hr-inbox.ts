/** A company with everything the approvals inbox can hold, dated 22 December. */
import { expect, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as approvalFlows from "../../convex/hr/approvalFlows";
import * as inbox from "../../convex/hr/inbox";
import * as leave from "../../convex/hr/leave";
import * as requestReads from "../../convex/hr/requestReads";
import * as requests from "../../convex/hr/requests";
import * as ownStandIns from "../../convex/hr/ownStandIns";
import { thailandDefaults } from "../../convex/model/hr/policy";
import { hrRequestId, hrWorld, ready, saved } from "./hr-backend";
import { memberChanges } from "./hr-members";
import { at, dec } from "./hr-time";

export type Row = {
  source: "REQUEST" | "LEAVE" | "CORRECTION" | "ACCESS";
  id: string;
  submittedAt: number;
};
type Request = Doc<"hrRequests">;
export type Answer = {
  ok: true;
  status: "ready" | "scanning" | "reset";
  page: Row[];
  isDone: boolean;
  continueCursor: string;
  scanCursor?: string;
};
export const TODAY = dec(22);

/** Call in `beforeEach`; the clock is set back with `vi.useRealTimers()`. */
export function inboxClock() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(22, 10));
}

export async function inboxWorld(modules: Parameters<typeof hrWorld>[0] = {}) {
  const hr = await hrWorld({
    ...modules,
    "hr/approvalFlows": approvalFlows,
    "hr/inbox": inbox,
    "hr/leave": leave,
    "hr/requestReads": requestReads,
    "hr/requests": requests,
    "hr/ownStandIns": ownStandIns,
  });
  const { world, call } = hr;
  const boss = await hr.member("boss", "HR_SUPERVISOR");
  const helper = await hr.member("helper");
  const staff = await hr.member("staff");
  await hr.employee("B001", { userId: boss.userId });
  await hr.employee("H001", { userId: helper.userId });
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  const siteA = world.warehouses.alphaA as Id<"warehouses">;
  const siteB = world.warehouses.alphaB as Id<"warehouses">;
  const orgId = world.orgA;
  let clock = 0;
  /** Later rows were asked for later, whatever their kind. */
  const asked = () => at(1, 8) + ++clock * 60_000;

  const policyVersionId = await world.t.run((ctx) =>
    ctx.db.insert("hrPolicyVersions", {
      orgId,
      capability: "LEAVE",
      config: thailandDefaults(),
      effectiveDate: "2026-01-01",
      version: 1,
      draftVersion: 1,
      preset: "TEST",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 0,
      activatedByUserId: world.userA,
    }),
  );

  /** A waiting request with one step, for these people or for HR. */
  const request = (
    approvers: readonly Id<"users">[] | "HR",
    fields: {
      employeeId?: Id<"hrEmployees">;
      warehouseId?: Id<"warehouses">;
      details?: Request["details"];
      attachmentIds?: Id<"hrAttachments">[];
      /** Steps already taken before the one that waits. */
      before?: Request["steps"];
      label?: string;
    } = {},
  ) =>
    world.t.run(async (ctx) => {
      const submittedAt = asked();
      const warehouseId = fields.warehouseId ?? siteA;
      const details = fields.details ?? {
        kind: "OFFSITE" as const,
        place: "HOME" as const,
        from: dec(28),
        to: dec(28),
      };
      const { kind } = details;
      const before = fields.before ?? [];
      const requestId = await ctx.db.insert("hrRequests", {
        orgId,
        number: `OF-202612-${String(clock).padStart(4, "0")}`,
        kind,
        employeeId: fields.employeeId ?? staffId,
        warehouseId,
        submittedByUserId: staff.userId,
        status: "PENDING",
        fromDate: dec(28),
        toDate: dec(28),
        reason: "Visit",
        details,
        attachmentIds: fields.attachmentIds ?? [],
        steps: [
          ...before,
          {
            label: fields.label ?? (approvers === "HR" ? "HR" : "USERS"),
            lane: approvers === "HR" ? "HR" : "USERS",
            approverUserIds: approvers === "HR" ? [] : [...approvers],
          },
        ],
        currentStep: before.length,
        revision: 1,
        version: 1,
        history: [],
        submittedAt,
        updatedAt: submittedAt,
      });
      for (const approverKey of approvers === "HR" ? ["HR"] : approvers)
        await ctx.db.insert("hrRequestAssignments", {
          orgId,
          requestId,
          kind,
          approverKey,
          purpose: "DECISION",
          submittedAt,
          warehouseId,
        });
      return requestId;
    });
  const leaveRequest = (
    employeeId: Id<"hrEmployees">,
    fields: object = {},
  ): Promise<Id<"hrLeaveRequests">> =>
    world.t.run((ctx) => {
      const submittedAt = asked();
      return ctx.db.insert("hrLeaveRequests", {
        orgId,
        employeeId,
        warehouseId: siteA,
        type: "SICK",
        from: dec(28),
        to: dec(28),
        dates: [dec(28)],
        days: 1,
        paidDays: 1,
        payPercent: 100,
        reason: "Operation",
        policyVersionId,
        policyConfig: thailandDefaults(),
        status: "PENDING",
        version: 1,
        history: [],
        daySnapshots: [],
        submittedAt,
        updatedAt: submittedAt,
        ...fields,
      });
    });
  const correction = (employeeId: Id<"hrEmployees">) =>
    world.t.run(async (ctx) => {
      const submittedAt = asked();
      const dayId = await ctx.db.insert("hrAttendanceDays", {
        orgId,
        employeeId,
        warehouseId: siteA,
        businessDate: dec(21),
        plan: {
          kind: "SCHEDULED",
          startAt: at(21, 8),
          endAt: at(21, 17),
          breakMinutes: 60,
        },
        clockInAt: at(21, 8, 2),
        open: false,
        revision: 1,
        createdAt: 0,
        updatedAt: 0,
      });
      return await ctx.db.insert("hrCorrectionRequests", {
        orgId,
        dayId,
        employeeId,
        warehouseId: siteA,
        businessDate: dec(21),
        status: "PENDING",
        proposedStartAt: at(21, 8, 2),
        proposedEndAt: at(21, 17, 30),
        reason: "Forgot",
        baseRevision: 1,
        version: 1,
        submittedByUserId: staff.userId,
        submittedAt,
        history: [],
      });
    });
  const accessChange = (
    requestedByUserId: Id<"users">,
    requestedAt = at(22, 9),
  ) =>
    world.t.run(async (ctx) => {
      const role = await ctx.db.query("roles").first();
      return await ctx.db.insert("roleChangeApprovals", {
        orgId,
        kind: "ROLE_EDIT",
        roleId: role!._id,
        requestedByUserId,
        requestedAt,
        expiresAt: requestedAt + 48 * 3_600_000,
        status: "PENDING",
        addedCodes: ["hr.payroll.read"],
      });
    });

  const page = async (subject: string, args: object = {}) =>
    ready(
      (await call(subject, inbox.page, { today: TODAY, ...args })) as Answer,
    );
  return {
    ...hr,
    ...memberChanges(world),
    boss,
    helper,
    staff,
    staffId,
    siteA,
    siteB,
    request,
    leaveRequest,
    correction,
    accessChange,
    page,
    /** Every row, how many requests it took, and how many found nothing yet. */
    all: async (subject: string, first: object = {}) => {
      const rows: Row[] = [];
      let next: object = first;
      let looking = 0;
      for (let asks = 1; asks < 60; asks += 1) {
        const answer = await page(subject, next);
        expect(answer.status).not.toBe("reset");
        rows.push(...answer.page);
        if (answer.isDone) return { rows, looking, asks };
        if (answer.status === "scanning") {
          // Nothing yet is never shown as an empty list.
          expect(answer.page).toEqual([]);
          looking += 1;
          next = { ...next, scanCursor: answer.scanCursor };
        } else next = { ...first, cursor: answer.continueCursor };
      }
      throw new Error("the inbox did not end");
    },
    waiting: async (subject: string) =>
      (
        ready(
          (await call(subject, inbox.count, { today: TODAY })) as {
            ok: true;
            waiting: unknown;
          },
        ) as { waiting: unknown }
      ).waiting,
    standIn: async (
      kinds?: ("TIME" | "LEAVE" | "OFFSITE" | "OVERTIME")[],
      toDate = TODAY,
    ) =>
      saved(
        await call(boss.subject, approvalFlows.createDelegation, {
          requestId: hrRequestId(),
          delegateUserId: helper.userId,
          fromDate: TODAY,
          toDate,
          reason: "Away",
          ...(kinds ? { kinds } : {}),
        }),
      ),
  };
}
export const ids = (rows: readonly Row[]) => rows.map((row) => row.id);
