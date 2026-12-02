import { makeFunctionReference } from "convex/server";
import type { GenericId } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { TenantFunctionOutcome } from "../../convex/lib/tenantFunctions";
import { fromLocal } from "../../convex/model/hr/calendar";
import { ACCOUNT_TYPES, thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const SCHEDULE = {
  workDays: [1, 2, 3, 4, 5],
  startTime: "08:30",
  endTime: "17:30",
  endsNextDay: false,
  breakMinutes: 60,
};

let seq = 0;
const rid = (prefix = "wl") => `workplace-${prefix}-${++seq}`;

async function createWorld() {
  const world = await createConvexTenantWorld({
    "../convex/hr/setup.ts": () => import("../../convex/hr/setup"),
    "../convex/hr/policies.ts": () => import("../../convex/hr/policies"),
    "../convex/hr/leave.ts": () => import("../../convex/hr/leave"),
    "../convex/hr/announcements.ts": () =>
      import("../../convex/hr/announcements"),
    "../convex/hr/self.ts": () => import("../../convex/hr/self"),
    "../convex/hr/periods.ts": () => import("../../convex/hr/periods"),
    "../convex/hr/periodClose.ts": () => import("../../convex/hr/periodClose"),
    "../convex/hr/review.ts": () => import("../../convex/hr/review"),
  });
  const auth = await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
  await world.t.run((ctx) =>
    ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" }),
  );
  return { world, auth };
}

async function query<R = Record<string, unknown>>(
  world: ConvexTenantWorld,
  name: string,
  args: Record<string, unknown>,
  identity = ADMIN,
): Promise<R> {
  const outcome = (await world.t
    .withIdentity(identity)
    .query(
      makeFunctionReference<"query">(name),
      args,
    )) as TenantFunctionOutcome<R>;
  expect(outcome.ok, `${name}: ${JSON.stringify(outcome)}`).toBe(true);
  if (!outcome.ok) throw new Error(`Denied: ${name}`);
  return outcome.value;
}

async function mutate<R = Record<string, unknown>>(
  world: ConvexTenantWorld,
  name: string,
  args: Record<string, unknown>,
  identity = ADMIN,
): Promise<R> {
  const outcome = (await world.t
    .withIdentity(identity)
    .mutation(
      makeFunctionReference<"mutation">(name),
      args,
    )) as TenantFunctionOutcome<R>;
  expect(outcome.ok, `${name}: ${JSON.stringify(outcome)}`).toBe(true);
  if (!outcome.ok) throw new Error(`Denied: ${name}`);
  return outcome.value;
}

function written<T extends { written?: boolean }>(
  result: T,
): T & { written: true } {
  expect(result, JSON.stringify(result)).toMatchObject({ written: true });
  return result as T & { written: true };
}

function refused(
  result: { written?: boolean; error?: { code: string; field?: string } },
  code: string,
  field?: string,
) {
  expect(result, JSON.stringify(result)).toMatchObject({
    written: false,
    error: field === undefined ? { code } : { code, field },
  });
}

async function seedYearHolidays(
  world: ConvexTenantWorld,
  warehouseId: Id<"warehouses">,
  year: number,
) {
  const dates = [
    `${year}-01-01`,
    `${year}-02-12`,
    `${year}-04-06`,
    `${year}-04-13`,
    `${year}-04-14`,
    `${year}-04-15`,
    `${year}-05-01`,
    `${year}-05-04`,
    `${year}-06-03`,
    `${year}-07-28`,
    `${year}-08-12`,
    `${year}-10-23`,
    `${year}-12-05`,
  ];
  for (const [index, date] of dates.entries()) {
    written(
      await mutate(world, "hr/setup:saveHoliday", {
        requestId: rid("hol"),
        warehouseId,
        date,
        name: `Holiday ${year}-${index + 1}`,
      }),
    );
  }
}

async function reconcileAllTypes(
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
  asOf: string,
) {
  const grants = { ANNUAL: 6, SICK: 30, PERSONAL: 3, MILITARY: 60 } as const;
  for (const type of ACCOUNT_TYPES) {
    written(
      await mutate(world, "hr/policies:reconcileOpening", {
        requestId: rid("open"),
        employeeId,
        type,
        asOf,
        granted: grants[type],
        baseGrant: grants[type],
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        sourceReference: "Signed HR opening register",
        expectedVersion: 0,
      }),
    );
  }
}

async function activatePolicy(
  world: ConvexTenantWorld,
  capability: "LEAVE" | "ANNOUNCEMENTS",
  effectiveDate: string,
  expectedVersion = 0,
  config = thailandDefaults(),
) {
  const saved = written(
    await mutate<{ written: boolean; version?: number }>(
      world,
      "hr/policies:saveDraft",
      {
        requestId: rid("p-draft"),
        capability,
        expectedVersion,
        effectiveDate,
        config,
      },
    ),
  );
  written(
    await mutate(world, "hr/policies:activate", {
      requestId: rid("p-act"),
      capability,
      expectedVersion: saved.version!,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
  return saved.version!;
}

async function seedEmployee(
  world: ConvexTenantWorld,
  opts: {
    warehouseId: Id<"warehouses">;
    code: string;
    displayName: string;
    userId?: Id<"users">;
    employmentStartDate?: string;
  },
) {
  const saved = written(
    await mutate<{ written: boolean; documentId?: string }>(
      world,
      "hr/setup:saveEmployee",
      {
        requestId: rid("emp"),
        warehouseId: opts.warehouseId,
        code: opts.code,
        displayName: opts.displayName,
        ...(opts.userId ? { userId: opts.userId } : {}),
        employmentStartDate: opts.employmentStartDate ?? "2020-01-01",
        status: "ACTIVE",
        schedule: SCHEDULE,
      },
    ),
  );
  return saved.documentId as Id<"hrEmployees">;
}

async function seedActor(
  world: ConvexTenantWorld,
  clerkUserId: string,
  displayName: string,
  roleKey: "HR_EMPLOYEE" | "HR_ADMIN",
  scopedWarehouseId?: Id<"warehouses">,
) {
  const created = await world.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      clerkUserId,
      displayName,
      status: "ACTIVE",
    });
    const membershipId = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId,
      clerkMembershipId: `orgmem_${clerkUserId}`,
      status: "ACTIVE",
      scopeMode: scopedWarehouseId ? "WAREHOUSE_SCOPED" : "ORG_WIDE",
      effectiveFrom: 0,
    });
    const role = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (q) =>
        q.eq("orgId", world.orgA).eq("key", roleKey),
      )
      .unique();
    if (!role) throw new Error(`Missing role ${roleKey}`);
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgA,
      membershipId,
      roleId: role._id,
      grantedAt: 0,
    });
    if (scopedWarehouseId) {
      await ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId,
        warehouseId: scopedWarehouseId,
      });
    }
    return { userId, membershipId };
  });
  return {
    ...created,
    identity: { subject: clerkUserId, org_id: "org_fixture_a" },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(fromLocal("2026-10-12", 9 * 60, 420));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("deactivating a workplace with active policies, people and pending work", () => {
  it("does not deadlock org-wide leave policy activation on a deactivated site while active sites remain guarded", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;
    const workerB = await seedActor(
      world,
      "worker_bravo_policy",
      "Bravo Worker",
      "HR_EMPLOYEE",
    );

    const empA = await seedEmployee(world, {
      warehouseId: alphaA,
      code: "EMP-A1",
      displayName: "Alpha Worker",
    });
    const empB = await seedEmployee(world, {
      warehouseId: bravoA,
      code: "EMP-B1",
      displayName: "Bravo Worker",
      userId: workerB.userId,
    });

    await seedYearHolidays(world, alphaA, 2026);
    await seedYearHolidays(world, bravoA, 2026);
    await reconcileAllTypes(world, empA, "2026-10-12");
    await reconcileAllTypes(world, empB, "2026-10-12");
    const v1 = await activatePolicy(world, "LEAVE", "2026-10-12", 0);

    // Record attendance for empB so empB is site-locked at bravoA.
    written(
      await mutate(
        world,
        "hr/self:clockIn",
        { requestId: rid("ci"), expectedBusinessDate: "2026-10-12" },
        { subject: "worker_bravo_policy", org_id: "org_fixture_a" },
      ),
    );

    // Deactivate bravoA; HR cannot add 2027 holidays to bravoA or open empB in the editor.
    await world.t.run((ctx) => ctx.db.patch(bravoA, { status: "INACTIVE" }));

    // Control: active alphaA missing 2027 holidays MUST still block 2027 policy activation.
    const draftV2 = written(
      await mutate<{ written: boolean; version?: number }>(
        world,
        "hr/policies:saveDraft",
        {
          requestId: rid("p-draft-2027"),
          capability: "LEAVE",
          expectedVersion: v1,
          effectiveDate: "2027-01-01",
          config: { ...thailandDefaults(), annualDays: 10 },
        },
      ),
    );
    const blocked = await query<{
      blockers: string[];
      employees: { id: string }[];
    }>(world, "hr/policies:current", { capability: "LEAVE" });
    expect(blocked.blockers).toContain(`HOLIDAYS_REQUIRED:${alphaA}`);
    expect(blocked.blockers).not.toContain(`HOLIDAYS_REQUIRED:${bravoA}`);
    expect(blocked.employees.map((e) => e.id)).toEqual([empA]);

    // Satisfy active alphaA's 2027 holidays; deactivated bravoA must not deadlock activation.
    await seedYearHolidays(world, alphaA, 2027);
    const ready = await query<{
      blockers: string[];
      employees: { id: string }[];
    }>(world, "hr/policies:current", { capability: "LEAVE" });
    expect(ready.blockers).toEqual([]);
    expect(ready.employees.map((e) => e.id)).toEqual([empA]);

    written(
      await mutate(world, "hr/policies:activate", {
        requestId: rid("p-act-2027"),
        capability: "LEAVE",
        expectedVersion: draftV2.version!,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
      }),
    );
  });

  it("excludes employees at deactivated workplaces from organization-wide announcements while active staff still receive them", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;
    const workerA = await seedActor(
      world,
      "worker_alpha_ann",
      "Alpha Ann",
      "HR_EMPLOYEE",
    );
    const workerB = await seedActor(
      world,
      "worker_bravo_ann",
      "Bravo Ann",
      "HR_EMPLOYEE",
    );

    await seedEmployee(world, {
      warehouseId: alphaA,
      code: "ANN-A1",
      displayName: "Alpha Ann",
      userId: workerA.userId,
    });
    await seedEmployee(world, {
      warehouseId: bravoA,
      code: "ANN-B1",
      displayName: "Bravo Ann",
      userId: workerB.userId,
    });
    await activatePolicy(world, "ANNOUNCEMENTS", "2026-10-12", 0);

    await world.t.run((ctx) => ctx.db.patch(bravoA, { status: "INACTIVE" }));

    // 501 active records stranded on deactivated bravoA must not exhaust the org-wide cap.
    await world.t.run(async (ctx) => {
      for (let i = 0; i < 501; i += 1) {
        await ctx.db.insert("hrEmployees", {
          orgId: world.orgA,
          warehouseId: bravoA,
          code: `CLOSED-${String(i).padStart(3, "0")}`,
          displayName: `Closed Worker ${i}`,
          employmentStartDate: "2020-01-01",
          status: "ACTIVE",
          version: 1,
          createdAt: 1,
          createdByUserId: world.userA,
          updatedAt: 1,
          updatedByUserId: world.userA,
        });
      }
    });

    const draft = written(
      await mutate<{ written: boolean; documentId?: string; version?: number }>(
        world,
        "hr/announcements:saveDraft",
        {
          requestId: rid("ann-draft"),
          expectedVersion: 0,
          title: "Company-wide safety update",
          body: "Active workplaces follow the updated shift handover checklist.",
          audience: { mode: "ORGANIZATION", warehouseIds: [] },
          acknowledgmentRequired: false,
        },
      ),
    );
    const pub = written(
      await mutate<{ written: boolean; recipientCount?: number }>(
        world,
        "hr/announcements:publish",
        {
          requestId: rid("ann-pub"),
          announcementId: draft.documentId!,
          expectedVersion: draft.version!,
        },
      ),
    );
    expect(pub.recipientCount).toBe(1);

    // Control: active alphaA employee receives it; deactivated bravoA employee does not.
    const alphaSelf = await query<{ items: unknown[] }>(
      world,
      "hr/announcements:self",
      {},
      { subject: "worker_alpha_ann", org_id: "org_fixture_a" },
    );
    const bravoSelf = await query<{ items: unknown[] }>(
      world,
      "hr/announcements:self",
      {},
      { subject: "worker_bravo_ann", org_id: "org_fixture_a" },
    );
    expect(alphaSelf.items).toHaveLength(1);
    expect(bravoSelf.items).toHaveLength(0);
  });

  it("blocks new clock-ins and leave submissions at a deactivated workplace while preserving in-flight clock-out, corrections, and leave withdrawal", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;

    const workerA = await seedActor(
      world,
      "worker_active_site",
      "Active Worker",
      "HR_EMPLOYEE",
    );
    const workerB = await seedActor(
      world,
      "worker_closed_site",
      "Closed Site Worker",
      "HR_EMPLOYEE",
    );
    const workerOpen = await seedActor(
      world,
      "worker_closed_open",
      "Open Shift Worker",
      "HR_EMPLOYEE",
    );

    const empA = await seedEmployee(world, {
      warehouseId: alphaA,
      code: "ACT-1",
      displayName: "Active Worker",
      userId: workerA.userId,
    });
    const empB = await seedEmployee(world, {
      warehouseId: bravoA,
      code: "CLS-1",
      displayName: "Closed Site Worker",
      userId: workerB.userId,
    });
    const empOpen = await seedEmployee(world, {
      warehouseId: bravoA,
      code: "CLS-2",
      displayName: "Open Shift Worker",
      userId: workerOpen.userId,
    });

    await seedYearHolidays(world, alphaA, 2026);
    await seedYearHolidays(world, bravoA, 2026);
    await reconcileAllTypes(world, empA, "2026-10-12");
    await reconcileAllTypes(world, empB, "2026-10-12");
    await reconcileAllTypes(world, empOpen, "2026-10-12");
    await activatePolicy(world, "LEAVE", "2026-10-12", 0);

    const idA = { subject: "worker_active_site", org_id: "org_fixture_a" };
    const idB = { subject: "worker_closed_site", org_id: "org_fixture_a" };
    const idOpen = { subject: "worker_closed_open", org_id: "org_fixture_a" };

    // Before deactivation: empOpen clocks in; empB submits a pending leave request.
    written(
      await mutate(
        world,
        "hr/self:clockIn",
        { requestId: rid("open-ci"), expectedBusinessDate: "2026-10-12" },
        idOpen,
      ),
    );
    const previewB = await query<{ ok: boolean; previewHash?: string }>(
      world,
      "hr/leave:preview",
      {
        type: "ANNUAL",
        from: "2026-10-14",
        to: "2026-10-14",
        reason: "Planned annual leave before closure",
      },
      idB,
    );
    expect(previewB.ok).toBe(true);
    const leaveB = written(
      await mutate<{ written: boolean; documentId?: string }>(
        world,
        "hr/leave:submit",
        {
          requestId: rid("leave-b"),
          expectedPreviewHash: previewB.previewHash!,
          type: "ANNUAL",
          from: "2026-10-14",
          to: "2026-10-14",
          reason: "Planned annual leave before closure",
        },
        idB,
      ),
    );

    // Deactivate bravoA.
    await world.t.run((ctx) => ctx.db.patch(bravoA, { status: "INACTIVE" }));

    // New clock-in and new leave preview/submit on deactivated bravoA are refused.
    refused(
      await mutate(
        world,
        "hr/self:clockIn",
        { requestId: rid("closed-ci"), expectedBusinessDate: "2026-10-12" },
        idB,
      ),
      "SITE_UNAVAILABLE",
    );
    expect(
      await query(
        world,
        "hr/leave:preview",
        {
          type: "ANNUAL",
          from: "2026-10-15",
          to: "2026-10-15",
          reason: "New leave after closure",
        },
        idB,
      ),
    ).toEqual({ ok: false, code: "SITE_UNAVAILABLE" });
    refused(
      await mutate(
        world,
        "hr/leave:submit",
        {
          requestId: rid("closed-leave"),
          expectedPreviewHash: "ignored-refused-before-hash",
          type: "ANNUAL",
          from: "2026-10-15",
          to: "2026-10-15",
          reason: "New leave after closure",
        },
        idB,
      ),
      "SITE_UNAVAILABLE",
    );

    refused(
      await mutate(
        world,
        "hr/leave:renewEntitlements",
        { requestId: rid("closed-renew") },
        idB,
      ),
      "SITE_UNAVAILABLE",
    );

    // Controls: in-flight clock-out, historical correction, and withdrawing existing pending leave still work.
    vi.setSystemTime(fromLocal("2026-10-12", 17 * 60 + 30, 420));
    written(
      await mutate(
        world,
        "hr/self:clockOut",
        { requestId: rid("open-co"), expectedBusinessDate: "2026-10-12" },
        idOpen,
      ),
    );
    written(
      await mutate(
        world,
        "hr/self:submitCorrection",
        {
          requestId: rid("closed-corr"),
          businessDate: "2026-10-12",
          start: { minute: 8 * 60 + 30, nextDay: false },
          end: { minute: 17 * 60 + 30, nextDay: false },
          reason: "Correcting final shift before site closure",
        },
        idOpen,
      ),
    );
    written(
      await mutate(
        world,
        "hr/leave:cancel",
        {
          requestId: rid("cancel-b"),
          leaveRequestId: leaveB.documentId!,
          expectedVersion: 1,
          reason: "Withdrawing after workplace closure",
        },
        idB,
      ),
    );

    // Control: active alphaA employee still clocks in and submits leave normally.
    written(
      await mutate(
        world,
        "hr/self:clockIn",
        { requestId: rid("active-ci"), expectedBusinessDate: "2026-10-12" },
        idA,
      ),
    );
    const previewA = await query<{ ok: boolean; previewHash?: string }>(
      world,
      "hr/leave:preview",
      {
        type: "ANNUAL",
        from: "2026-10-15",
        to: "2026-10-15",
        reason: "Active workplace leave",
      },
      idA,
    );
    expect(previewA.ok).toBe(true);
    written(
      await mutate(
        world,
        "hr/leave:submit",
        {
          requestId: rid("leave-a"),
          expectedPreviewHash: previewA.previewHash!,
          type: "ANNUAL",
          from: "2026-10-15",
          to: "2026-10-15",
          reason: "Active workplace leave",
        },
        idA,
      ),
    );
  });

  it("refuses deleting holidays from a deactivated workplace while active workplace holiday deletion still succeeds", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;

    const holA = written(
      await mutate<{ written: boolean; documentId?: string }>(
        world,
        "hr/setup:saveHoliday",
        {
          requestId: rid("hol-a"),
          warehouseId: alphaA,
          date: "2026-10-20",
          name: "Alpha Day",
        },
      ),
    );
    const holB = written(
      await mutate<{ written: boolean; documentId?: string }>(
        world,
        "hr/setup:saveHoliday",
        {
          requestId: rid("hol-b"),
          warehouseId: bravoA,
          date: "2026-10-20",
          name: "Bravo Day",
        },
      ),
    );

    await world.t.run((ctx) => ctx.db.patch(bravoA, { status: "INACTIVE" }));

    refused(
      await mutate(world, "hr/setup:deleteHoliday", {
        requestId: rid("del-b"),
        holidayId: holB.documentId!,
      }),
      "SITE_UNAVAILABLE",
      "holidayId",
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.get(holB.documentId as GenericId<"hrHolidays">),
      ),
    ).not.toBeNull();

    // Control: deleting a holiday on active alphaA still succeeds.
    written(
      await mutate(world, "hr/setup:deleteHoliday", {
        requestId: rid("del-a"),
        holidayId: holA.documentId!,
      }),
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.get(holA.documentId as GenericId<"hrHolidays">),
      ),
    ).toBeNull();
  });
});

describe("changing an employee workplace with active policies, pending work, and history", () => {
  it("refuses changing workplace while a leave request is pending so period revision guards stay intact, and allows transfer once withdrawn", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;
    const worker = await seedActor(
      world,
      "worker_move_leave",
      "Move Leave Worker",
      "HR_EMPLOYEE",
    );

    const empId = await seedEmployee(world, {
      warehouseId: alphaA,
      code: "MOV-1",
      displayName: "Move Leave Worker",
      userId: worker.userId,
    });
    await seedYearHolidays(world, alphaA, 2026);
    await seedYearHolidays(world, bravoA, 2026);
    await reconcileAllTypes(world, empId, "2026-10-12");
    await activatePolicy(world, "LEAVE", "2026-10-12", 0);

    const workerId = { subject: "worker_move_leave", org_id: "org_fixture_a" };
    const preview = await query<{ ok: boolean; previewHash?: string }>(
      world,
      "hr/leave:preview",
      {
        type: "ANNUAL",
        from: "2026-10-15",
        to: "2026-10-15",
        reason: "Leave request before transfer",
      },
      workerId,
    );
    const submitted = written(
      await mutate<{ written: boolean; documentId?: string }>(
        world,
        "hr/leave:submit",
        {
          requestId: rid("leave-mov"),
          expectedPreviewHash: preview.previewHash!,
          type: "ANNUAL",
          from: "2026-10-15",
          to: "2026-10-15",
          reason: "Leave request before transfer",
        },
        workerId,
      ),
    );

    // Moving workplace while leave is PENDING must be refused.
    refused(
      await mutate(world, "hr/setup:saveEmployee", {
        requestId: rid("move-blocked"),
        employeeId: empId,
        expectedVersion: 1,
        warehouseId: bravoA,
        code: "MOV-1",
        displayName: "Move Leave Worker",
        userId: worker.userId,
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        schedule: SCHEDULE,
      }),
      "EMPLOYEE_SITE_LOCKED",
      "warehouseId",
    );

    // Control: once the pending request is withdrawn, changing workplace succeeds.
    written(
      await mutate(
        world,
        "hr/leave:cancel",
        {
          requestId: rid("leave-withdraw"),
          leaveRequestId: submitted.documentId!,
          expectedVersion: 1,
          reason: "Withdrawing before site transfer",
        },
        workerId,
      ),
    );
    written(
      await mutate(world, "hr/setup:saveEmployee", {
        requestId: rid("move-after-withdraw"),
        employeeId: empId,
        expectedVersion: 1,
        warehouseId: bravoA,
        code: "MOV-1",
        displayName: "Move Leave Worker",
        userId: worker.userId,
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        schedule: SCHEDULE,
      }),
    );
  });

  it("refuses changing workplace once frozen payroll period rows exist even without recorded attendance days", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;

    const empId = await seedEmployee(world, {
      warehouseId: alphaA,
      code: "FRZ-1",
      displayName: "Frozen Period Worker",
    });

    // Close a past weekend period (2026-10-10..2026-10-11): produces frozen hrPeriodRows with 0 hrAttendanceDays.
    const period = written(
      await mutate<{ written: boolean; documentId?: string }>(
        world,
        "hr/periods:create",
        {
          requestId: rid("per-create"),
          warehouseId: alphaA,
          startDate: "2026-10-10",
          endDate: "2026-10-11",
        },
      ),
    );
    const preview = await query<{ view: { fingerprint: string } }>(
      world,
      "hr/periods:preview",
      { periodId: period.documentId! },
    );
    written(
      await mutate(world, "hr/periodClose:begin", {
        requestId: rid("per-close"),
        periodId: period.documentId!,
        expectedFingerprint: preview.view.fingerprint,
      }),
    );

    refused(
      await mutate(world, "hr/setup:saveEmployee", {
        requestId: rid("move-frozen"),
        employeeId: empId,
        expectedVersion: 1,
        warehouseId: bravoA,
        code: "FRZ-1",
        displayName: "Frozen Period Worker",
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        schedule: SCHEDULE,
      }),
      "EMPLOYEE_SITE_LOCKED",
      "warehouseId",
    );
  });

  it("preserves signed account scope across a transfer and allows HR with access to both workplaces to confirm carryover", async () => {
    const { world } = await createWorld();
    const { alphaA, bravoA } = world.warehouses;

    const empId = await seedEmployee(world, {
      warehouseId: alphaA,
      code: "CARRY-1",
      displayName: "Carryover Transfer Worker",
      employmentStartDate: "2024-01-01",
    });

    // Reconcile prior year (unused 2 days) and current year annual openings at alphaA.
    written(
      await mutate(world, "hr/policies:reconcileOpening", {
        requestId: rid("open-prev"),
        employeeId: empId,
        type: "ANNUAL",
        asOf: "2025-12-31",
        granted: 6,
        baseGrant: 6,
        used: 4,
        reserved: 0,
        paidUsed: 4,
        paidReserved: 0,
        sourceReference: "2025 signed register",
        expectedVersion: 0,
      }),
    );
    written(
      await mutate(world, "hr/policies:reconcileOpening", {
        requestId: rid("open-curr"),
        employeeId: empId,
        type: "ANNUAL",
        asOf: "2026-10-12",
        granted: 8,
        baseGrant: 8,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        sourceReference: "2026 signed register",
        expectedVersion: 0,
      }),
    );

    // Move empId to bravoA (no attendance days, no active leave, no frozen periods).
    written(
      await mutate(world, "hr/setup:saveEmployee", {
        requestId: rid("move-clean"),
        employeeId: empId,
        expectedVersion: 1,
        warehouseId: bravoA,
        code: "CARRY-1",
        displayName: "Carryover Transfer Worker",
        employmentStartDate: "2024-01-01",
        status: "ACTIVE",
        schedule: SCHEDULE,
      }),
    );

    const alphaAdmin = await seedActor(
      world,
      "admin_alpha_only",
      "Admin Alpha",
      "HR_ADMIN",
      alphaA,
    );
    const bravoAdmin = await seedActor(
      world,
      "admin_bravo_only",
      "Admin Bravo",
      "HR_ADMIN",
      bravoA,
    );

    // Control: old-site admin can no longer inspect moved employee's carryover.
    expect(
      await query(
        world,
        "hr/policies:carryoverReview",
        { employeeId: empId },
        alphaAdmin.identity,
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });

    // The signed opening still belongs to Alpha, even after the employee moves.
    const destinationReview = await query(
      world,
      "hr/policies:carryoverReview",
      { employeeId: empId },
      bravoAdmin.identity,
    );
    expect(destinationReview).toMatchObject({ ok: true, review: null });

    // The organization-wide reviewer can still reconcile the original accounts.
    const review = await query<{
      ok: boolean;
      review: {
        accountId: Id<"hrLeaveAccounts">;
        previousId: Id<"hrLeaveAccounts">;
        version: number;
        previousVersion: number;
        unused: number;
      } | null;
    }>(world, "hr/policies:carryoverReview", { employeeId: empId });
    expect(review.ok).toBe(true);
    expect(review.review).not.toBeNull();
    expect(review.review!.unused).toBe(2);

    written(
      await mutate(world, "hr/policies:confirmCarryover", {
        requestId: rid("carry-confirm"),
        employeeId: empId,
        accountId: review.review!.accountId,
        previousId: review.review!.previousId,
        expectedVersion: review.review!.version,
        expectedPreviousVersion: review.review!.previousVersion,
        included: true,
      }),
    );
  });
});
