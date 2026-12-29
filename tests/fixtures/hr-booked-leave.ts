import type { Id } from "../../convex/_generated/dataModel";
import { thailandDefaults } from "../../convex/model/hr/policy";
import type { ConvexTenantWorld } from "./convex-tenant-world";

export async function approvedLeave(
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
  date: string,
) {
  return await world.t.run(async ({ db }) => {
    const config = thailandDefaults();
    const policyVersionId = await db.insert("hrPolicyVersions", {
      orgId: world.orgA,
      capability: "LEAVE",
      config,
      effectiveDate: "2026-01-01",
      version: 1,
      draftVersion: 1,
      preset: "test",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 1,
      activatedByUserId: world.userA,
    });
    return await db.insert("hrLeaveRequests", {
      orgId: world.orgA,
      employeeId,
      warehouseId: world.warehouses.alphaA,
      type: "ANNUAL",
      from: date,
      to: date,
      dates: [date],
      days: 1,
      paidDays: 1,
      payPercent: 100,
      reason: "Family leave",
      policyVersionId,
      policyConfig: config,
      daySnapshots: [
        {
          date,
          revision: 0,
          scheduled: false,
          plan: { kind: "NONWORKING", reason: "UNSCHEDULED", breakMinutes: 0 },
        },
      ],
      status: "APPROVED",
      version: 1,
      history: [{ action: "SUBMITTED", actorUserId: world.userA, at: 1 }],
      submittedAt: 1,
      updatedAt: 1,
    });
  });
}

/** A day that is booked off with approved leave. */
export async function bookedLeave(
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
  date: string,
): Promise<Id<"hrAttendanceDays">> {
  const approvedLeaveRequestId = await approvedLeave(world, employeeId, date);
  return await world.t.run(({ db }) =>
    db.insert("hrAttendanceDays", {
      orgId: world.orgA,
      employeeId,
      warehouseId: world.warehouses.alphaA,
      businessDate: date,
      open: false,
      revision: 1,
      plan: { kind: "NONWORKING", reason: "UNSCHEDULED", breakMinutes: 0 },
      approvedLeaveRequestId,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
}
