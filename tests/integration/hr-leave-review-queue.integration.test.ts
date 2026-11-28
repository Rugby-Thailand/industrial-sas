import type { GenericMutationCtx } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as leave from "../../convex/hr/leave";
import * as policies from "../../convex/hr/policies";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

/**
 * UX-141 / UX-142: the leave review queue lists the soonest leave first
 * with site, type and search filters, and each request's review context
 * shows the balance after the decision and same-site overlap within the
 * reviewer's scope.
 */
type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
type Outcome = { ok: boolean; value?: any };
const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const EMPLOYEE = { subject: "user_queue_employee", org_id: "org_fixture_a" };
let sequence = 0;
const rid = () => `leave-queue-test-${++sequence}`;
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  identity = ADMIN,
) {
  return (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
    )) as Outcome;
}
function result(outcome: Outcome) {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  return outcome.value!;
}
function written(outcome: Outcome) {
  const value = result(outcome);
  expect(value, JSON.stringify(value)).toMatchObject({ written: true });
  return value;
}
const today = "2026-10-12";

async function fixture() {
  const world = await createConvexTenantWorld();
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

async function submit(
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

/** A colleague (no account) whose request copies `source` with new dates. */
async function colleagueRequest(
  world: ConvexTenantWorld,
  source: Id<"hrLeaveRequests">,
  input: {
    code: string;
    warehouseId?: Id<"warehouses">;
    status?: Doc<"hrLeaveRequests">["status"];
    from: string;
    dates: string[];
    supervisorUserId?: Id<"users"> | null;
  },
) {
  return await world.t.run(async (ctx) => {
    const request = (await ctx.db.get(source))!;
    const employee = (await ctx.db.get(request.employeeId))!;
    const {
      _id: _eid,
      _creationTime: _ect,
      userId: _uid,
      supervisorUserId,
      ...employeeFields
    } = employee;
    const colleague = await ctx.db.insert("hrEmployees", {
      ...employeeFields,
      code: input.code,
      displayName: `Colleague ${input.code}`,
      ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
      ...(input.supervisorUserId === null
        ? {}
        : { supervisorUserId: input.supervisorUserId ?? supervisorUserId }),
    });
    const { _id: _rid, _creationTime: _rct, ...fields } = request;
    const id = await ctx.db.insert("hrLeaveRequests", {
      ...fields,
      employeeId: colleague,
      warehouseId: input.warehouseId ?? request.warehouseId,
      status: input.status ?? "PENDING",
      from: input.from,
      to: input.dates[input.dates.length - 1]!,
      dates: input.dates,
      days: input.dates.length,
    });
    if (
      input.status === undefined ||
      input.status === "PENDING" ||
      input.status === "APPROVED" ||
      input.status === "CANCELLATION_REQUESTED"
    )
      for (const date of input.dates)
        await ctx.db.insert("hrLeaveDayClaims", {
          orgId: request.orgId,
          employeeId: colleague,
          businessDate: date,
          leaveRequestId: id,
        });
    return { id, colleague };
  });
}

async function readAll(world: ConvexTenantWorld, args: object = {}) {
  const seen: any[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 20; guard += 1) {
    let scanCursor: string | undefined;
    let page: any;
    do {
      page = result(
        await call(world, leave.queuePage, {
          ...args,
          ...(cursor ? { cursor } : {}),
          ...(scanCursor ? { scanCursor } : {}),
        }),
      );
      if (page.ok === false) return page;
      scanCursor = page.scanCursor;
    } while (page.status === "scanning");
    seen.push(...page.page);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("leave review queue order and filters", () => {
  it("lists the soonest leave first regardless of submission time", async () => {
    const { world } = await fixture();
    // Submitted first, but starts next month.
    const later = await submit(world, "ANNUAL", "2026-11-16");
    // Submitted later, but starts tomorrow.
    const sooner = await submit(world, "SICK", "2026-10-13");
    const between = await submit(world, "PERSONAL", "2026-10-20");
    const cancellation = await colleagueRequest(world, sooner, {
      code: "CAN",
      status: "CANCELLATION_REQUESTED",
      from: "2026-10-14",
      dates: ["2026-10-14"],
    });
    const rows = await readAll(world);
    expect(rows.map((row: any) => row._id)).toEqual([
      sooner,
      between,
      later,
      // Cancellation requests follow the pending requests.
      cancellation.id,
    ]);
  });

  it("filters by site, leave type and employee search on the whole set", async () => {
    const { world } = await fixture();
    const annual = await submit(world, "ANNUAL", "2026-10-13");
    const sick = await submit(world, "SICK", "2026-10-20");
    const bravo = await colleagueRequest(world, annual, {
      code: "BRV",
      warehouseId: world.warehouses.bravoA,
      from: "2026-10-15",
      dates: ["2026-10-15"],
    });
    const ids = (rows: any) => rows.map((row: any) => row._id);
    expect(ids(await readAll(world, { type: "SICK" }))).toEqual([sick]);
    expect(
      ids(await readAll(world, { warehouseId: world.warehouses.bravoA })),
    ).toEqual([bravo.id]);
    expect(
      ids(
        await readAll(world, {
          warehouseId: world.warehouses.alphaA,
          type: "ANNUAL",
        }),
      ),
    ).toEqual([annual]);
    expect(ids(await readAll(world, { search: "brv" }))).toEqual([bravo.id]);
    expect(await readAll(world, { type: "HOLIDAY" })).toEqual({
      ok: false,
      code: "LEAVE_TYPE_INVALID",
    });
    expect(
      await readAll(world, { warehouseId: world.warehouses.deltaA }),
    ).toEqual({ ok: false, code: "SITE_UNAVAILABLE" });
  });
});

describe("leave review context", () => {
  it("shows the account balance and same-site overlap within scope", async () => {
    const { world } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13", "2026-10-14");
    // Same site, approved, overlapping one date.
    await colleagueRequest(world, request, {
      code: "APP",
      status: "APPROVED",
      from: "2026-10-14",
      dates: ["2026-10-14"],
    });
    // Same site, pending, overlapping.
    await colleagueRequest(world, request, {
      code: "PEN",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // Another site: never counted.
    await colleagueRequest(world, request, {
      code: "OTH",
      warehouseId: world.warehouses.bravoA,
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // Returned leave releases its claims: not off.
    await colleagueRequest(world, request, {
      code: "RET",
      status: "RETURNED",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // Same site, no overlap.
    await colleagueRequest(world, request, {
      code: "LTR",
      from: "2026-10-20",
      dates: ["2026-10-20"],
    });
    const context = result(
      await call(world, leave.reviewContext, { leaveRequestId: request }),
    );
    expect(context).toMatchObject({
      ok: true,
      today,
      balance: { type: "ANNUAL", granted: 6, used: 0, reserved: 2 },
      overlap: { approved: 1, pending: 1, complete: true },
    });
  });

  it("counts only employees the supervisor may review", async () => {
    const { world, membershipA } = await fixture();
    const request = await submit(world, "SICK", "2026-10-13");
    // A colleague reporting to someone else at the same site.
    await colleagueRequest(world, request, {
      code: "OTR",
      from: "2026-10-13",
      dates: ["2026-10-13"],
      supervisorUserId: null,
    });
    await colleagueRequest(world, request, {
      code: "MINE",
      status: "APPROVED",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // The reviewer becomes a supervisor without HR administration.
    await world.t.run(async (ctx) => {
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membershipA),
        )
        .collect();
      for (const grant of grants) await ctx.db.delete(grant._id);
      const supervisor = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "HR_SUPERVISOR"),
        )
        .unique();
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: membershipA,
        roleId: supervisor!._id,
        grantedAt: 0,
      });
    });
    expect(
      result(
        await call(world, leave.reviewContext, { leaveRequestId: request }),
      ),
    ).toMatchObject({
      ok: true,
      overlap: { approved: 1, pending: 0, complete: true },
    });
  });

  it("answers NOT_FOUND for a request the actor may not review", async () => {
    const { world } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    // Without review permission the call itself is denied.
    expect(
      await call(
        world,
        leave.reviewContext,
        { leaveRequestId: request },
        EMPLOYEE,
      ),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
    expect(
      result(
        await call(world, leave.reviewContext, { leaveRequestId: "bogus" }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
