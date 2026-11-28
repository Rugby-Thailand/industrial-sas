import { expect } from "vitest";

import * as leave from "../../convex/hr/leave";
import * as notifications from "../../convex/hr/notifications";
import * as policies from "../../convex/hr/policies";
import * as recovery from "../../convex/hr/recovery";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import type { Id } from "../../convex/_generated/dataModel";
import { thailandDefaults } from "../../convex/model/hr/policy";
import { callRegistered, registeredModules } from "./convex-registered";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "./convex-tenant-world";

/** Every HR module these scenarios call, by its registered path. */
const MODULES = {
  "hr/leave": leave,
  "hr/notifications": notifications,
  "hr/policies": policies,
  "hr/recovery": recovery,
  "hr/review": review,
  "hr/self": self,
};

/**
 * One HR admin (user_fixture_a, org-wide) and one linked employee with an
 * active Thai leave policy and opening balances on 2026-10-12, for leave
 * review and reviewer-notification integration tests.
 */
export type Outcome = { ok: boolean; value?: any };
export const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
export const EMPLOYEE = {
  subject: "user_queue_employee",
  org_id: "org_fixture_a",
};
let sequence = 0;
export const rid = () => `leave-queue-test-${++sequence}`;
/**
 * Calls the function through its registered query or mutation, so argument
 * and return validator drift fails these scenarios.
 */
export async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  identity = ADMIN,
) {
  return (await callRegistered(world, MODULES, fn, args, identity)) as Outcome;
}
export function result(outcome: Outcome) {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  return outcome.value!;
}
export function written(outcome: Outcome) {
  const value = result(outcome);
  expect(value, JSON.stringify(value)).toMatchObject({ written: true });
  return value;
}
export const today = "2026-10-12";

export async function fixture() {
  const world = await createConvexTenantWorld(
    registeredModules({
      "hr/leave": () => import("../../convex/hr/leave"),
      "hr/notifications": () => import("../../convex/hr/notifications"),
      "hr/policies": () => import("../../convex/hr/policies"),
      "hr/recovery": () => import("../../convex/hr/recovery"),
      "hr/review": () => import("../../convex/hr/review"),
      "hr/self": () => import("../../convex/hr/self"),
    }),
  );
  const auth = await seedConvexAuthorization(world, {
    roleA: "HR_ADMIN",
    roleB: "HR_ADMIN",
  });
  const seeded = await world.t.run(async (ctx) => {
    await ctx.db.patch("memberships", auth.identities.membershipA, {
      scopeMode: "ORG_WIDE",
    });
    const employeeUser = await ctx.db.insert("users", {
      clerkUserId: EMPLOYEE.subject,
      displayName: "Employee",
      status: "ACTIVE",
    });
    const membership = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId: employeeUser,
      clerkMembershipId: "member_queue_employee",
      status: "ACTIVE",
      scopeMode: "ORG_WIDE",
      effectiveFrom: 0,
    });
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgA,
      membershipId: membership,
      roleId: auth.rolesA.get("HR_EMPLOYEE")!,
      grantedAt: 0,
    });
    const employeeId = await ctx.db.insert("hrEmployees", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      code: "EMP1",
      displayName: "Employee 1",
      userId: employeeUser,
      supervisorUserId: world.userA,
      employmentStartDate: "2020-01-01",
      status: "ACTIVE",
      schedule: {
        workDays: [1, 2, 3, 4, 5],
        startTime: "08:30",
        endTime: "17:30",
        endsNextDay: false,
        breakMinutes: 60,
      },
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    // Activation needs the statutory holiday count for the employee's site.
    for (const date of [
      "2026-01-01",
      "2026-01-02",
      "2026-02-02",
      "2026-03-02",
      "2026-04-06",
      "2026-04-13",
      "2026-04-14",
      "2026-04-15",
      "2026-05-01",
      "2026-05-04",
      "2026-06-03",
      "2026-07-28",
      "2026-08-12",
    ])
      await ctx.db.insert("hrHolidays", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        date,
        name: "Company holiday",
        createdAt: 1,
        createdByUserId: world.userA,
      });
    return { employeeId, membershipA: auth.identities.membershipA };
  });
  written(
    await call(world, policies.saveDraft, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 0,
      effectiveDate: today,
      config: thailandDefaults(),
    }),
  );
  for (const [type, granted] of [
    ["ANNUAL", 6],
    ["SICK", 30],
    ["PERSONAL", 3],
    ["MILITARY", 60],
  ] as const)
    written(
      await call(world, policies.reconcileOpening, {
        requestId: rid(),
        employeeId: seeded.employeeId,
        type,
        asOf: today,
        granted,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        sourceReference: "Signed HR source register 2026",
        expectedVersion: 0,
      }),
    );
  written(
    await call(world, policies.activate, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
  return { world, ...seeded };
}

export async function submit(
  world: ConvexTenantWorld,
  type: string,
  from: string,
  to = from,
) {
  const fields = { type, from, to, reason: "Real employee request" };
  const prepared = result(await call(world, leave.preview, fields, EMPLOYEE));
  return written(
    await call(
      world,
      leave.submit,
      {
        requestId: rid(),
        ...fields,
        expectedPreviewHash: prepared.ok ? prepared.previewHash : "",
      },
      EMPLOYEE,
    ),
  ).documentId as Id<"hrLeaveRequests">;
}

/** Replace a membership's roles with exactly one seeded role. */
export async function setRole(
  world: ConvexTenantWorld,
  membershipId: Id<"memberships">,
  roleKey: string,
) {
  await world.t.run(async (ctx) => {
    const grants = await ctx.db
      .query("membershipRoles")
      .withIndex("by_orgId_membershipId_roleId", (q) =>
        q.eq("orgId", world.orgA).eq("membershipId", membershipId),
      )
      .collect();
    for (const grant of grants) await ctx.db.delete(grant._id);
    const role = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (q) =>
        q.eq("orgId", world.orgA).eq("key", roleKey),
      )
      .unique();
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgA,
      membershipId,
      roleId: role!._id,
      grantedAt: 0,
    });
  });
}

/**
 * Another active member of tenant A with one seeded role, org-wide or
 * scoped to the given sites. Returns its user and membership.
 */
export async function member(
  world: ConvexTenantWorld,
  clerkUserId: string,
  roleKey: string,
  sites?: readonly Id<"warehouses">[],
) {
  const ids = await world.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      clerkUserId,
      displayName: clerkUserId,
      status: "ACTIVE",
    });
    const membershipId = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId,
      clerkMembershipId: `member_${clerkUserId}`,
      status: "ACTIVE",
      scopeMode: sites === undefined ? "ORG_WIDE" : "WAREHOUSE_SCOPED",
      effectiveFrom: 0,
    });
    for (const warehouseId of sites ?? [])
      await ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId,
        warehouseId,
      });
    return { userId, membershipId };
  });
  await setRole(world, ids.membershipId, roleKey);
  return {
    ...ids,
    identity: { subject: clerkUserId, org_id: "org_fixture_a" },
  };
}
