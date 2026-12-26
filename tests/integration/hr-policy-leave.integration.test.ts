import type { GenericMutationCtx } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as roster from "../../convex/hr/roster";
import * as periods from "../../convex/hr/periods";
import * as setup from "../../convex/hr/setup";
import * as policies from "../../convex/hr/policies";
import * as leave from "../../convex/hr/leave";
import { meteredCall } from "../fixtures/hr-read-meter";
import * as self from "../../convex/hr/self";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import {
  type ACCOUNT_TYPES,
  accountPeriod,
  thailandDefaults,
} from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
type Outcome = {
  ok: boolean;
  value?: Record<string, unknown> & {
    written?: boolean;
    error?: { code: string };
  };
};
const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const EMPLOYEE = { subject: "user_leave_employee", org_id: "org_fixture_a" };
const OTHER = { subject: "user_fixture_a", org_id: "org_fixture_b" };
let sequence = 0;
const rid = () => `leave-policy-test-${++sequence}`;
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
function refused(outcome: Outcome, code: string) {
  expect(result(outcome)).toMatchObject({ written: false, error: { code } });
}
const today = "2026-10-12";
async function fixture(transactionLimits = false) {
  const world = await createConvexTenantWorld(
    { "../convex/hr/leave.ts": () => import("../../convex/hr/leave") },
    { transactionLimits },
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
      clerkMembershipId: "member_leave_employee",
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
    ]) {
      await ctx.db.insert("hrHolidays", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        date,
        name: "Company holiday",
        createdAt: 1,
        createdByUserId: world.userA,
      });
    }
    return { employeeId, employeeUser };
  });
  return { world, ...seeded };
}
async function save(
  world: ConvexTenantWorld,
  expectedVersion = 0,
  config = thailandDefaults(),
) {
  return await call(world, policies.saveDraft, {
    requestId: rid(),
    capability: "LEAVE",
    expectedVersion,
    effectiveDate: today,
    config,
  });
}
async function opening(
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
  type: (typeof ACCOUNT_TYPES)[number],
  granted: number,
  used = 0,
) {
  return await call(world, policies.reconcileOpening, {
    requestId: rid(),
    employeeId,
    type,
    asOf: today,
    granted,
    used,
    reserved: 0,
    paidUsed: used,
    paidReserved: 0,
    sourceReference: "Signed HR source register 2026",
    expectedVersion: 0,
  });
}
async function activate(
  world: ConvexTenantWorld,
  employeeId: Id<"hrEmployees">,
) {
  written(await save(world));
  for (const [type, grant] of [
    ["ANNUAL", 6],
    ["SICK", 30],
    ["PERSONAL", 3],
    ["MILITARY", 60],
  ] as const)
    written(await opening(world, employeeId, type, grant));
  return written(
    await call(world, policies.activate, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
}
const preview = async (
  world: ConvexTenantWorld,
  args: Record<string, unknown>,
  identity = EMPLOYEE,
) => result(await call(world, leave.preview, args, identity));
const submit = async (
  world: ConvexTenantWorld,
  type = "ANNUAL",
  from = "2026-10-13",
  to = from,
  extra: Record<string, unknown> = {},
) => {
  const fields = { type, from, to, reason: "Real employee request", ...extra };
  const prepared = await preview(world, fields);
  return await call(
    world,
    leave.submit,
    {
      requestId: rid(),
      ...fields,
      expectedPreviewHash: prepared.ok ? prepared.previewHash : "",
    },
    EMPLOYEE,
  );
};
const account = (world: ConvexTenantWorld, type = "ANNUAL") =>
  world.t.run((ctx) =>
    ctx.db
      .query("hrLeaveAccounts")
      .filter((q) => q.eq(q.field("type"), type))
      .first(),
  );
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());
describe("HR Home leave balance", () => {
  function oldHomeValue(full: ReturnType<typeof result>) {
    if (!full.ok) return full;
    const accounts = full.accounts as (Doc<"hrLeaveAccounts"> & {
      available: number;
    })[];
    return {
      ok: true,
      gate: full.gate,
      annualAvailable: full.gate
        ? null
        : (accounts.find((row) => row.type === "ANNUAL")?.available ?? null),
    };
  }

  it("reads no request history for the same card value on an employee with 51 requests", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const request = written(await submit(world));
    await world.t.run(async (ctx) => {
      const row = await ctx.db.get(request.documentId as Id<"hrLeaveRequests">);
      if (!row) throw new Error("Missing fixture request");
      const { _id, _creationTime, ...fields } = row;
      for (let index = 1; index <= 50; index++)
        await ctx.db.insert("hrLeaveRequests", {
          ...fields,
          submittedAt: row.submittedAt + index,
          status: "WITHDRAWN",
        });
    });

    const full = await meteredCall<Outcome>(world, leave.self, {}, EMPLOYEE);
    const home = await meteredCall<Outcome>(
      world,
      leave.homeBalance,
      {},
      EMPLOYEE,
    );
    expect(result(home.outcome)).toEqual(oldHomeValue(result(full.outcome)));
    expect(result(home.outcome)).toEqual({
      ok: true,
      gate: null,
      annualAvailable: 5,
    });
    expect(result(full.outcome)).toMatchObject({ requestsComplete: false });
    expect(full.meter.ranges.hrLeaveRequests).toBe(1);
    expect(full.meter.docs.hrLeaveRequests).toBe(50);
    expect(home.meter.ranges.hrLeaveRequests).toBeUndefined();
    expect(home.meter.docs.hrLeaveRequests).toBeUndefined();
    for (const { meter } of [full, home]) {
      expect(meter.ranges.hrLeaveAccounts).toBe(4);
      expect(meter.docs.hrLeaveAccounts).toBe(4);
    }

    const fullBytes = Buffer.byteLength(JSON.stringify(full.outcome));
    const homeBytes = Buffer.byteLength(JSON.stringify(home.outcome));
    expect(homeBytes).toBeLessThan(fullBytes);
    if (process.env.MEASURE_HR_HOME_LEAVE === "1") {
      console.info("HR Home leave fixture UTF-8 JSON response bytes", {
        full: fullBytes,
        home: homeBytes,
      });
    }
  });

  it("tracks reservations, cancellations, policy dates and all account types", async () => {
    const { world, employeeId } = await fixture();
    const read = async (expected: unknown) => {
      const home = await world.t
        .withIdentity(EMPLOYEE)
        .query(api.hr.leave.homeBalance, {});
      expect(home).toMatchObject({ ok: true, value: expected });
      if (!home.ok) throw new Error("Home query denied");
      expect(home.value).toEqual(
        oldHomeValue(result(await call(world, leave.self, {}, EMPLOYEE))),
      );
    };
    const balance = (annualAvailable: number) => ({
      ok: true,
      gate: null,
      annualAvailable,
    });
    const gated = (gate: string) => ({ ok: true, gate, annualAvailable: null });
    await read(gated("POLICY_NOT_ACTIVE"));
    const { meter } = await meteredCall(world, leave.homeBalance, {}, EMPLOYEE);
    expect(meter.ranges.hrLeaveAccounts).toBeUndefined();

    await activate(world, employeeId);
    await read(balance(6));
    const requested = written(await submit(world));
    await read(balance(5));
    written(
      await call(
        world,
        leave.cancel,
        {
          requestId: rid(),
          leaveRequestId: requested.documentId,
          expectedVersion: 1,
        },
        EMPLOYEE,
      ),
    );
    await read(balance(6));

    const personal = await account(world, "PERSONAL");
    const annual = await account(world);
    if (!personal || !annual) throw new Error("Missing fixture accounts");
    await world.t.run((ctx) =>
      ctx.db.patch(personal._id, {
        benefitSchedule: [
          { from: today, base: 2 },
          { from: "2026-10-13", base: 3 },
        ],
      }),
    );
    await read(gated("OPENING_BALANCE_REQUIRED"));

    vi.setSystemTime(new Date("2026-10-12T18:00:00Z"));
    await read(balance(6));
    await world.t.run((ctx) =>
      ctx.db.patch(annual._id, {
        granted: 10,
        baseGrant: 10,
        benefitSchedule: [
          { from: today, base: 6 },
          { from: "2026-10-14", base: 10 },
        ],
        used: 6,
      }),
    );
    await read(balance(0));
    vi.setSystemTime(new Date("2026-10-13T18:00:00Z"));
    await read(balance(4));

    const active = await world.t.run((ctx) =>
      ctx.db.query("hrPolicyVersions").first(),
    );
    if (!active) throw new Error("Missing active leave policy");
    await world.t.run((ctx) =>
      ctx.db.patch(active._id, {
        config: { ...active.config, personalDays: 4 },
      }),
    );
    await read(gated("OPENING_BALANCE_REQUIRED"));
    await world.t.run((ctx) =>
      ctx.db.patch(personal._id, {
        benefitSchedule: [{ from: today, base: 4 }],
      }),
    );
    await read(balance(4));
    await world.t.run((ctx) => ctx.db.delete(personal._id));
    await read(gated("OPENING_BALANCE_REQUIRED"));
    await world.t.run(async (ctx) => {
      await ctx.db.delete(annual._id);
      await ctx.db.delete(active._id);
    });
    await read(gated("POLICY_NOT_ACTIVE"));
  });

  it("preserves linked inactive and ended employees, actor grants and organization isolation", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const query = (identity: typeof EMPLOYEE) =>
      world.t.withIdentity(identity).query(api.hr.leave.homeBalance, {});
    const linked = {
      ok: true,
      value: { ok: true, gate: null, annualAvailable: 6 },
    };
    await expect(query(EMPLOYEE)).resolves.toMatchObject(linked);
    await world.t.run((ctx) =>
      ctx.db.patch(employeeId, {
        status: "INACTIVE",
        employmentEndDate: "2026-10-10",
      }),
    );
    await expect(query(EMPLOYEE)).resolves.toMatchObject(linked);
    await expect(query(ADMIN)).resolves.toMatchObject({
      ok: true,
      value: { ok: false, code: "HR_NOT_LINKED" },
    });

    const row = await world.t.run((ctx) => ctx.db.get(employeeId));
    if (!row) throw new Error("Missing fixture employee");
    const { _id, _creationTime, ...employee } = row;
    await world.t.run(async (ctx) => {
      await ctx.db.patch(employeeId, { userId: world.userA });
      await ctx.db.insert("hrEmployees", {
        ...employee,
        orgId: world.orgB,
        userId: world.userA,
        warehouseId: world.warehouses.alphaB,
      });
    });
    await expect(query(ADMIN)).resolves.toMatchObject(linked);
    await expect(query(OTHER)).resolves.toMatchObject({
      ok: true,
      value: { ok: true, gate: "POLICY_NOT_ACTIVE", annualAvailable: null },
    });
    await expect(query(EMPLOYEE)).resolves.toMatchObject({
      ok: true,
      value: { ok: false, code: "HR_NOT_LINKED" },
    });
    await world.t.run(async (ctx) => {
      const org = await ctx.db.get(world.orgA);
      if (!org) throw new Error("Missing fixture organization");
      await ctx.db.patch(world.orgA, {
        settings: { ...org.settings, timezone: "America/New_York" },
      });
    });
    await expect(query(ADMIN)).resolves.toMatchObject({
      ok: true,
      value: { ok: false, code: "TIMEZONE_UNSUPPORTED" },
    });
    const denied = await seedSecondActorForOrgA(world, "WAREHOUSE_MANAGER");
    await expect(
      query({ ...ADMIN, subject: denied.clerkUserId }),
    ).resolves.toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
    await expect(
      query({ ...EMPLOYEE, org_id: OTHER.org_id }),
    ).rejects.toMatchObject({
      data: { kind: "TENANT_CONTEXT_DENIED", code: "MEMBERSHIP_MISSING" },
    });
  });
});

describe("policy gate, legal floors and real opening migration", () => {
  it("prefills a draft without inventing employee accounts and keeps employee writes gated", async () => {
    const { world } = await fixture();
    expect(
      result(await call(world, policies.current, { capability: "LEAVE" })),
    ).toMatchObject({
      ok: true,
      draft: { version: 0, config: { annualDays: 6, maternityDays: 120 } },
      active: null,
    });
    expect(await account(world)).toBeNull();
    refused(await submit(world), "POLICY_NOT_ACTIVE");
  });
  it("rejects below-minimum drafts and requires real opening balances before activation", async () => {
    const { world } = await fixture();
    refused(
      await save(world, 0, { ...thailandDefaults(), annualDays: 5 }),
      "POLICY_INVALID",
    );
    written(await save(world));
    refused(
      await call(world, policies.activate, {
        requestId: rid(),
        capability: "LEAVE",
        expectedVersion: 1,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
      }),
      "POLICY_NOT_READY",
    );
  });
  it("activates an immutable policy exactly once and rejects reducing a higher benefit", async () => {
    const { world, employeeId } = await fixture();
    written(await save(world, 0, { ...thailandDefaults(), annualDays: 10 }));
    for (const [type, grant] of [
      ["ANNUAL", 10],
      ["SICK", 30],
      ["PERSONAL", 3],
      ["MILITARY", 60],
    ] as const)
      written(await opening(world, employeeId, type, grant));
    const args = {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    };
    written(await call(world, policies.activate, args));
    expect(written(await call(world, policies.activate, args))).toMatchObject({
      replayed: true,
    });
    refused(await save(world, 1), "POLICY_INVALID");
    expect(
      await world.t.run((ctx) => ctx.db.query("hrPolicyVersions").collect()),
    ).toHaveLength(1);
  });
  const reopen = (
    world: ConvexTenantWorld,
    employeeId: Id<"hrEmployees">,
    asOf: string,
    expectedVersion: number,
    granted = 6,
  ) =>
    call(world, policies.reconcileOpening, {
      requestId: rid(),
      employeeId,
      type: "ANNUAL",
      asOf,
      granted,
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      sourceReference: "Historical opening register before activation",
      expectedVersion,
    });
  it("refuses replacing a charged account even after several pre-activation opening corrections", async () => {
    const { world, employeeId } = await fixture();
    written(await save(world));
    written(await opening(world, employeeId, "ANNUAL", 6));
    written(await reopen(world, employeeId, today, 1));
    for (const [type, grant] of [
      ["SICK", 30],
      ["PERSONAL", 3],
      ["MILITARY", 60],
    ] as const)
      written(await opening(world, employeeId, type, grant));
    written(
      await call(world, policies.activate, {
        requestId: rid(),
        capability: "LEAVE",
        expectedVersion: 1,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
      }),
    );
    const request = written(
      await submit(world, "ANNUAL", "2026-10-13", "2026-10-14"),
    );
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: request.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    const before = (await account(world))!;
    expect(before).toMatchObject({ used: 2, paidUsed: 2 });
    refused(
      await reopen(world, employeeId, "2026-10-11", before.version),
      "OPENING_ALREADY_IN_USE",
    );
    expect(await account(world)).toEqual(before);
  });
  it("locks an active uncharged opening even when asOf predates activation", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const before = (await account(world))!;
    refused(
      await reopen(world, employeeId, "2026-10-11", before.version, 30),
      "OPENING_ACTIVE_POLICY_LOCKED",
    );
    expect(await account(world)).toEqual(before);
  });
  it("cannot edit another organization's employee or expose policies to an employee", async () => {
    const { world, employeeId } = await fixture();
    const out = await call(
      world,
      policies.reconcileOpening,
      {
        requestId: rid(),
        employeeId,
        type: "ANNUAL",
        asOf: today,
        granted: 6,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        sourceReference: "Foreign fake source",
        expectedVersion: 0,
      },
      OTHER,
    );
    refused(out, "NOT_FOUND");
    expect(
      (await call(world, policies.current, { capability: "LEAVE" }, EMPLOYEE))
        .ok,
    ).toBe(false);
  });
  it("leaves unsupported payslip capability blocked independently from attendance", async () => {
    const { world } = await fixture();
    const args = {
      requestId: rid(),
      capability: "PAYSLIPS",
      expectedVersion: 0,
      effectiveDate: today,
      config: thailandDefaults(),
    };
    written(await call(world, policies.saveDraft, args));
    refused(
      await call(world, policies.activate, {
        requestId: rid(),
        capability: "PAYSLIPS",
        expectedVersion: 1,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
      }),
      "POLICY_NOT_READY",
    );
    expect(result(await call(world, self.today, {}, EMPLOYEE))).toHaveProperty(
      "nextAction",
    );
  });
});
describe("atomic leave reservation, evidence and decisions", () => {
  it("reserves once across retries and releases a withdrawn request exactly once", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const args = {
      requestId: rid(),
      type: "ANNUAL",
      from: "2026-10-13",
      to: "2026-10-14",
      reason: "Annual family leave",
    };
    Object.assign(args, {
      expectedPreviewHash: (
        await preview(world, {
          type: args.type,
          from: args.from,
          to: args.to,
          reason: args.reason,
        })
      ).previewHash,
    });
    const first = written(await call(world, leave.submit, args, EMPLOYEE));
    written(await call(world, leave.submit, args, EMPLOYEE));
    expect(await account(world)).toMatchObject({ reserved: 2, used: 0 });
    const cancelArgs = {
      requestId: rid(),
      leaveRequestId: first.documentId,
      expectedVersion: 1,
    };
    written(await call(world, leave.cancel, cancelArgs, EMPLOYEE));
    written(await call(world, leave.cancel, cancelArgs, EMPLOYEE));
    expect(await account(world)).toMatchObject({ reserved: 0, used: 0 });
  });
  it("approves into captured attendance, consumes once and confirms cancellation before restoring", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(await submit(world));
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    expect(await account(world)).toMatchObject({ used: 1, reserved: 0 });
    expect(
      await world.t.run((ctx) => ctx.db.query("hrAttendanceDays").first()),
    ).toMatchObject({
      approvedLeaveRequestId: created.documentId,
      certification: { disposition: "LEAVE" },
    });
    written(
      await call(
        world,
        leave.cancel,
        {
          requestId: rid(),
          leaveRequestId: created.documentId,
          expectedVersion: 2,
        },
        EMPLOYEE,
      ),
    );
    expect(await account(world)).toMatchObject({ used: 1 });
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 3,
        decision: "CONFIRM_CANCEL",
      }),
    );
    expect(await account(world)).toMatchObject({ used: 0, reserved: 0 });
  });
  it("accepts sickness beyond 30 working days while employer paid allowance remains exhausted", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    await world.t.run(async (ctx) => {
      const row = (await ctx.db
        .query("hrLeaveAccounts")
        .filter((q) => q.eq(q.field("type"), "SICK"))
        .first())!;
      await ctx.db.patch("hrLeaveAccounts", row._id, {
        used: 30,
        paidUsed: 30,
      });
    });
    const created = written(await submit(world, "SICK"));
    expect(created).toMatchObject({ paidDays: 0 });
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    expect(await account(world, "SICK")).toMatchObject({
      used: 31,
      paidUsed: 30,
    });
  });
  it("counts maternity holidays, enforces event limits and keeps newborn care conditional", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const maternity = written(
      await submit(world, "MATERNITY", "2026-10-13", "2026-10-19", {
        eventDate: "2026-10-13",
      }),
    );
    expect(maternity.days).toBe(7);
    refused(
      await submit(world, "MATERNITY", "2026-10-20", "2027-03-01", {
        eventDate: "2026-10-13",
      }),
      "LEAVE_EVENT_LIMIT",
    );
    refused(
      await submit(world, "NEWBORN_CARE", "2026-10-20", "2026-10-20", {
        eventDate: "2026-10-13",
        evidence: "Medical report for qualifying condition",
      }),
      "NEWBORN_CARE_AFTER_MATERNITY_REQUIRED",
    );
  });
  it("rejects out-of-window spouse leave and self review without altering reservations", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    refused(
      await submit(world, "SPOUSE", "2026-10-13", "2026-10-13", {
        eventDate: "2026-01-01",
      }),
      "SPOUSE_BIRTH_WINDOW_INVALID",
    );
    const created = written(await submit(world));
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, { userId: world.userA }),
    );
    refused(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
      "SELF_REVIEW",
    );
    expect(await account(world)).toMatchObject({ used: 0, reserved: 1 });
  });
  it("refuses approval after a conflicting clock event without partially certifying other dates", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(
      await submit(world, "ANNUAL", "2026-10-13", "2026-10-14"),
    );
    await world.t.run((ctx) =>
      ctx.db.insert("hrAttendanceDays", {
        orgId: world.orgA,
        employeeId,
        warehouseId: world.warehouses.alphaA,
        businessDate: "2026-10-14",
        plan: {
          kind: "SCHEDULED",
          startAt: Date.now(),
          endAt: Date.now() + 1000,
          breakMinutes: 0,
        },
        clockInAt: Date.now(),
        open: true,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    refused(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
      "LEAVE_ATTENDANCE_CONFLICT",
    );
    const rows = await world.t.run((ctx) =>
      ctx.db.query("hrAttendanceDays").collect(),
    );
    expect(rows).toHaveLength(1);
    expect(await account(world)).toMatchObject({ used: 0, reserved: 2 });
  });
  it("restores only specified started days through an audited HR adjustment", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(
      await submit(world, "ANNUAL", "2026-10-13", "2026-10-14"),
    );
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    vi.setSystemTime(new Date("2026-10-14T03:00:00Z"));
    refused(
      await call(
        world,
        leave.cancel,
        {
          requestId: rid(),
          leaveRequestId: created.documentId,
          expectedVersion: 2,
        },
        EMPLOYEE,
      ),
      "LEAVE_STARTED_HR_ADJUSTMENT_REQUIRED",
    );
    written(
      await call(world, leave.adjust, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 2,
        restoreDates: ["2026-10-14"],
        reason: "Employee returned to work; HR verified",
      }),
    );
    expect(await account(world)).toMatchObject({ used: 1, paidUsed: 1 });
  });
  it("preserves annual unused days across a new year without replay creating another grant", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    await world.t.run(async (ctx) => {
      const row = (await ctx.db
        .query("hrLeaveAccounts")
        .filter((q) => q.eq(q.field("type"), "ANNUAL"))
        .first())!;
      await ctx.db.patch("hrLeaveAccounts", row._id, { used: 2, paidUsed: 2 });
    });
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    const args = { requestId: rid() };
    written(await call(world, leave.renewEntitlements, args, EMPLOYEE));
    written(await call(world, leave.renewEntitlements, args, EMPLOYEE));
    const period = accountPeriod("ANNUAL", "2020-01-01", "2027-01-01");
    const rows = await world.t.run((ctx) =>
      ctx.db.query("hrLeaveAccounts").collect(),
    );
    expect(
      rows.filter(
        (row) => row.type === "ANNUAL" && row.periodStart === period.start,
      ),
    ).toMatchObject([{ granted: 10, used: 0, baseGrant: 6 }]);
    expect(rows.filter((row) => row.type === "ANNUAL")).toHaveLength(2);
  });
  it("pins the old request policy and day plan while a future benefit increase adds only a positive grant", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(
      await submit(world, "ANNUAL", "2026-10-13", "2026-10-14"),
    );
    written(
      await call(world, policies.saveDraft, {
        requestId: rid(),
        capability: "LEAVE",
        expectedVersion: 1,
        effectiveDate: "2026-10-13",
        config: { ...thailandDefaults(), annualDays: 10 },
      }),
    );
    written(
      await call(world, policies.activate, {
        requestId: rid(),
        capability: "LEAVE",
        expectedVersion: 2,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
      }),
    );
    vi.setSystemTime(new Date("2026-10-13T03:00:00Z"));
    expect(result(await call(world, leave.self, {}, EMPLOYEE))).toMatchObject({
      gate: "OPENING_BALANCE_REQUIRED",
    });
    const args = { requestId: rid() };
    written(await call(world, leave.renewEntitlements, args, EMPLOYEE));
    written(await call(world, leave.renewEntitlements, args, EMPLOYEE));
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, {
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime: "10:30",
          endTime: "19:30",
          endsNextDay: false,
          breakMinutes: 60,
        },
      }),
    );
    const decision = {
      requestId: rid(),
      leaveRequestId: created.documentId,
      expectedVersion: 1,
      decision: "APPROVE",
    };
    written(await call(world, leave.decide, decision));
    written(await call(world, leave.decide, decision));
    expect(await account(world)).toMatchObject({
      granted: 10,
      baseGrant: 10,
      used: 2,
      reserved: 0,
    });
    const stored = await world.t.run((ctx) =>
      ctx.db.query("hrLeaveRequests").first(),
    );
    expect(stored?.policyConfig.annualDays).toBe(6);
    const days = await world.t.run((ctx) =>
      ctx.db.query("hrAttendanceDays").collect(),
    );
    expect(days.every((day) => day.plan.startTime === "08:30")).toBe(true);
    expect(
      await world.t.run((ctx) => ctx.db.query("hrNotifications").collect()),
    ).toHaveLength(1);
  });
  it("refuses a closed-period request before reservation and allows HR adjustment only after revision reopens", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(await submit(world));
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    const periodId = await world.t.run((ctx) =>
      ctx.db.insert("hrPeriods", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        startDate: "2026-10-01",
        endDate: "2026-10-31",
        status: "CLOSED",
        draftVersion: 1,
        latestClosedVersion: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    refused(await submit(world, "PERSONAL", "2026-10-15"), "HR_PERIOD_CLOSED");
    const adjustment = {
      requestId: rid(),
      leaveRequestId: created.documentId,
      expectedVersion: 2,
      restoreDates: ["2026-10-13"],
      reason: "HR verified actual return; reopened revision",
    };
    refused(await call(world, leave.adjust, adjustment), "HR_PERIOD_CLOSED");
    expect(await account(world)).toMatchObject({ used: 1 });
    await world.t.run((ctx) =>
      ctx.db.patch("hrPeriods", periodId, {
        status: "DRAFT",
        draftVersion: 2,
        revisionReason: "Reviewed leave correction",
      }),
    );
    written(await call(world, leave.adjust, adjustment));
    expect(await account(world)).toMatchObject({ used: 0 });
  });
  it("releases the exact day claim on withdrawal so a corrected request can use the same date", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const first = written(await submit(world));
    refused(await submit(world, "PERSONAL"), "LEAVE_OVERLAP");
    written(
      await call(
        world,
        leave.cancel,
        {
          requestId: rid(),
          leaveRequestId: first.documentId,
          expectedVersion: 1,
        },
        EMPLOYEE,
      ),
    );
    written(await submit(world, "PERSONAL"));
    expect(
      await world.t.run((ctx) => ctx.db.query("hrLeaveDayClaims").collect()),
    ).toHaveLength(1);
  });
  it("makes a previous-year audited restoration available in the current annual account", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(
      await submit(world, "ANNUAL", "2026-12-30", "2026-12-31"),
    );
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    written(
      await call(
        world,
        leave.renewEntitlements,
        { requestId: rid() },
        EMPLOYEE,
      ),
    );
    written(
      await call(world, leave.adjust, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 2,
        restoreDates: ["2026-12-31"],
        reason: "HR verified actual worked day",
      }),
    );
    const accounts = await world.t.run((ctx) =>
      ctx.db.query("hrLeaveAccounts").collect(),
    );
    expect(
      accounts.find(
        (row) => row.type === "ANNUAL" && row.periodStart === "2027-01-01",
      ),
    ).toMatchObject({ granted: 11, used: 0 });
    expect(
      accounts.find(
        (row) => row.type === "ANNUAL" && row.periodStart === "2026-01-01",
      ),
    ).toMatchObject({ granted: 1, used: 1 });
  });
});

describe("exact employee leave notification destinations", () => {
  it("opens an owned retained request outside the first page even after current policy is unavailable", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(await submit(world));
    await world.t.run(async (ctx) => {
      const row = await ctx.db.get(created.documentId as Id<"hrLeaveRequests">);
      if (!row) throw new Error("Missing fixture request");
      const { _id: _requestId, _creationTime: _createdAt, ...fields } = row;
      for (let index = 1; index <= 55; index++)
        await ctx.db.insert("hrLeaveRequests", {
          ...fields,
          submittedAt: row.submittedAt + index,
          status: "WITHDRAWN",
        });
      for (const policy of await ctx.db.query("hrPolicyVersions").collect())
        await ctx.db.delete(policy._id);
    });
    expect(
      result(
        await call(
          world,
          leave.selfDetail,
          { leaveRequestId: created.documentId },
          EMPLOYEE,
        ),
      ),
    ).toMatchObject({
      ok: true,
      today,
      item: { _id: created.documentId, reason: "Real employee request" },
    });
  });
  it("does not expose a different employee or another organization's request", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(await submit(world));
    const foreign = await world.t.run(async (ctx) => {
      const employee = await ctx.db.get(employeeId);
      const row = await ctx.db.get(created.documentId as Id<"hrLeaveRequests">);
      if (!employee || !row) throw new Error("Missing fixture");
      const { _id: _eid, _creationTime: _eat, ...employeeFields } = employee;
      const otherA = await ctx.db.insert("hrEmployees", {
        ...employeeFields,
        code: "OTHER-A",
        userId: world.userA,
      });
      const otherB = await ctx.db.insert("hrEmployees", {
        ...employeeFields,
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        code: "OTHER-B",
        userId: world.userA,
      });
      const { _id: _rid, _creationTime: _rat, ...requestFields } = row;
      const otherRequest = await ctx.db.insert("hrLeaveRequests", {
        ...requestFields,
        employeeId: otherA,
      });
      return { otherRequest, otherB };
    });
    expect(
      result(
        await call(
          world,
          leave.selfDetail,
          { leaveRequestId: foreign.otherRequest },
          EMPLOYEE,
        ),
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(
      result(
        await call(
          world,
          leave.selfDetail,
          { leaveRequestId: created.documentId },
          OTHER,
        ),
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("server charge preview and retained returned resubmission", () => {
  const draft = (extra: Record<string, unknown> = {}) => ({
    type: "ANNUAL",
    from: "2026-10-13",
    to: "2026-10-18",
    reason: "Planned family absence",
    ...extra,
  });
  it("previews real holidays and schedules without financial writes, then persists exactly those charges", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    await world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        date: "2026-10-14",
        name: "Real company holiday",
        createdAt: 1,
        createdByUserId: world.userA,
      }),
    );
    const before = await world.t.run(async (ctx) => ({
      ledger: await ctx.db.query("hrLeaveLedger").collect(),
      requests: await ctx.db.query("hrLeaveRequests").collect(),
      claims: await ctx.db.query("hrLeaveDayClaims").collect(),
    }));
    const fields = draft();
    const prepared = await preview(world, fields);
    expect(prepared).toMatchObject({
      ok: true,
      days: 3,
      paidDays: 3,
      payPercent: 100,
      dates: ["2026-10-13", "2026-10-15", "2026-10-16"],
      daySnapshots: expect.arrayContaining([
        expect.objectContaining({
          date: "2026-10-14",
          holidayName: "Real company holiday",
          scheduled: false,
        }),
      ]),
    });
    expect(
      await world.t.run(async (ctx) => ({
        ledger: await ctx.db.query("hrLeaveLedger").collect(),
        requests: await ctx.db.query("hrLeaveRequests").collect(),
        claims: await ctx.db.query("hrLeaveDayClaims").collect(),
      })),
    ).toEqual(before);
    const created = written(
      await call(
        world,
        leave.submit,
        {
          requestId: rid(),
          ...fields,
          expectedPreviewHash: prepared.previewHash,
        },
        EMPLOYEE,
      ),
    );
    const row = await world.t.run((ctx) =>
      ctx.db.get(created.documentId as Id<"hrLeaveRequests">),
    );
    expect(row).toMatchObject({
      dates: prepared.dates,
      days: prepared.days,
      paidDays: prepared.paidDays,
      payPercent: prepared.payPercent,
      policyVersionId: prepared.policyVersionId,
      policyConfig: prepared.policyConfig,
      daySnapshots: prepared.daySnapshots,
    });
    expect(await account(world)).toMatchObject({
      reserved: 3,
      paidReserved: 3,
      used: 0,
    });
  });
  it("refuses missing preview and changed arguments or account state before any reservation", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const fields = draft({ to: "2026-10-13" });
    const prepared = await preview(world, fields);
    refused(
      await call(
        world,
        leave.submit,
        { requestId: rid(), ...fields, expectedPreviewHash: "" },
        EMPLOYEE,
      ),
      "LEAVE_PREVIEW_REQUIRED",
    );
    refused(
      await call(
        world,
        leave.submit,
        {
          requestId: rid(),
          ...fields,
          reason: "Different approved absence",
          expectedPreviewHash: prepared.previewHash,
        },
        EMPLOYEE,
      ),
      "LEAVE_PREVIEW_STALE",
    );
    written(await submit(world, "ANNUAL", "2026-10-20"));
    refused(
      await call(
        world,
        leave.submit,
        {
          requestId: rid(),
          ...fields,
          expectedPreviewHash: prepared.previewHash,
        },
        EMPLOYEE,
      ),
      "LEAVE_PREVIEW_STALE",
    );
    expect(await account(world)).toMatchObject({ reserved: 1 });
    expect(
      await world.t.run((ctx) => ctx.db.query("hrLeaveRequests").collect()),
    ).toHaveLength(1);
    expect(
      await world.t.run((ctx) => ctx.db.query("hrLeaveDayClaims").collect()),
    ).toHaveLength(1);
  });
  it("refuses a preview when a real policy activation or changed schedule alters its source", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const fields = draft();
    const prepared = await preview(world, fields);
    written(
      await call(world, policies.saveDraft, {
        requestId: rid(),
        capability: "LEAVE",
        expectedVersion: 1,
        effectiveDate: "2026-10-13",
        config: { ...thailandDefaults(), firstYearAnnualDays: 1 },
      }),
    );
    written(
      await call(world, policies.activate, {
        requestId: rid(),
        capability: "LEAVE",
        expectedVersion: 2,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
      }),
    );
    refused(
      await call(
        world,
        leave.submit,
        {
          requestId: rid(),
          ...fields,
          expectedPreviewHash: prepared.previewHash,
        },
        EMPLOYEE,
      ),
      "LEAVE_PREVIEW_STALE",
    );
    const refreshed = await preview(world, fields);
    await world.t.run(async (ctx) => {
      const employee = await ctx.db.get(employeeId);
      if (!employee?.schedule) throw new Error("Missing fixture schedule");
      await ctx.db.patch(employeeId, {
        schedule: { ...employee.schedule, workDays: [1, 2, 3, 4] },
        version: 2,
      });
    });
    refused(
      await call(
        world,
        leave.submit,
        {
          requestId: rid(),
          ...fields,
          expectedPreviewHash: refreshed.previewHash,
        },
        EMPLOYEE,
      ),
      "LEAVE_PREVIEW_STALE",
    );
    expect(await account(world)).toMatchObject({ reserved: 0 });
    expect(
      await world.t.run((ctx) => ctx.db.query("hrLeaveRequests").collect()),
    ).toHaveLength(0);
  });
  it("retains the returned request ID, archives immutable charges, and re-reserves exactly once", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const original = written(await submit(world));
    const returned = written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: original.documentId,
        expectedVersion: 1,
        decision: "RETURN",
        reason: "Please correct the dates and type",
      }),
    );
    expect(returned).toMatchObject({ status: "RETURNED", version: 2 });
    expect(await account(world)).toMatchObject({ reserved: 0 });
    const fields = draft({
      type: "PERSONAL",
      from: "2026-10-15",
      to: "2026-10-16",
      reason: "Corrected required personal absence",
      leaveRequestId: original.documentId,
      expectedVersion: 2,
    });
    const prepared = await preview(world, fields);
    expect(prepared).toMatchObject({ ok: true, days: 2, paidDays: 2 });
    const command = {
      ...fields,
      requestId: rid(),
      expectedPreviewHash: prepared.previewHash,
    };
    const resent = written(
      await call(world, leave.resubmit, command, EMPLOYEE),
    );
    expect(resent).toMatchObject({
      documentId: original.documentId,
      version: 3,
      status: "PENDING",
    });
    expect(
      written(await call(world, leave.resubmit, command, EMPLOYEE)),
    ).toMatchObject({ documentId: original.documentId, replayed: true });
    refused(
      await call(
        world,
        leave.resubmit,
        { ...command, requestId: rid() },
        EMPLOYEE,
      ),
      "LEAVE_STALE",
    );
    expect(await account(world, "PERSONAL")).toMatchObject({
      reserved: 2,
      paidReserved: 2,
    });
    expect(await account(world)).toMatchObject({ reserved: 0 });
    const detail = result(
      await call(
        world,
        leave.selfDetail,
        { leaveRequestId: original.documentId },
        EMPLOYEE,
      ),
    );
    expect(detail).toMatchObject({
      ok: true,
      item: {
        _id: original.documentId,
        version: 3,
        type: "PERSONAL",
        history: [
          { action: "SUBMITTED" },
          { action: "RETURNED" },
          { action: "RESUBMITTED" },
        ],
      },
      revisions: [
        {
          version: 2,
          snapshot: {
            type: "ANNUAL",
            from: "2026-10-13",
            days: 1,
            status: "RETURNED",
            version: 2,
            history: [{ action: "SUBMITTED" }, { action: "RETURNED" }],
          },
        },
      ],
    });
    const before = await world.t.run((ctx) =>
      ctx.db.query("hrLeaveRequestRevisions").collect(),
    );
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: original.documentId,
        expectedVersion: 3,
        decision: "APPROVE",
      }),
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("hrLeaveRequestRevisions").collect(),
      ),
    ).toEqual(before);
    expect(
      await world.t.run((ctx) => ctx.db.query("hrLeaveRequests").collect()),
    ).toHaveLength(1);
    const ledger = await world.t.run((ctx) =>
      ctx.db.query("hrLeaveLedger").collect(),
    );
    expect(
      ledger.filter(
        (entry) =>
          entry.leaveRequestId === original.documentId &&
          entry.kind === "RESERVE",
      ),
    ).toMatchObject([
      { leaveRequestVersion: 1, reservedDelta: 1 },
      { leaveRequestVersion: 3, reservedDelta: 2 },
    ]);
  });
  it("binds resubmit preview to the retained version and refuses unowned returned requests", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const original = written(await submit(world));
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: original.documentId,
        expectedVersion: 1,
        decision: "RETURN",
        reason: "Correct the requested dates",
      }),
    );
    const fields = draft({
      from: "2026-10-15",
      to: "2026-10-15",
      leaveRequestId: original.documentId,
      expectedVersion: 2,
    });
    const prepared = await preview(world, fields);
    written(await submit(world, "ANNUAL", "2026-10-20"));
    refused(
      await call(
        world,
        leave.resubmit,
        {
          ...fields,
          requestId: rid(),
          expectedPreviewHash: prepared.previewHash,
        },
        EMPLOYEE,
      ),
      "LEAVE_PREVIEW_STALE",
    );
    const foreignId = await world.t.run(async (ctx) => {
      const employee = await ctx.db.get(employeeId);
      const row = await ctx.db.get(
        original.documentId as Id<"hrLeaveRequests">,
      );
      if (!employee || !row) throw new Error("Missing fixture");
      const { _id: _eid, _creationTime: _eat, ...employeeFields } = employee;
      const other = await ctx.db.insert("hrEmployees", {
        ...employeeFields,
        code: "OTHER-RETURN",
        userId: world.userA,
      });
      const { _id: _rid, _creationTime: _rat, ...requestFields } = row;
      return await ctx.db.insert("hrLeaveRequests", {
        ...requestFields,
        employeeId: other,
      });
    });
    const foreignFields = { ...fields, leaveRequestId: foreignId };
    expect(await preview(world, foreignFields)).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    refused(
      await call(
        world,
        leave.resubmit,
        { ...foreignFields, requestId: rid(), expectedPreviewHash: "" },
        EMPLOYEE,
      ),
      "NOT_FOUND",
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("hrLeaveRequestRevisions").collect(),
      ),
    ).toHaveLength(0);
    expect(await account(world)).toMatchObject({ reserved: 1 });
  });
});

describe("paged leave review queue", () => {
  it("reaches every reviewable request beyond the former 500 refusal", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(await submit(world));
    const foreignEmployee = await world.t.run(async (ctx) => {
      const row = await ctx.db.get(created.documentId as Id<"hrLeaveRequests">);
      const employee = await ctx.db.get(employeeId);
      if (!row || !employee) throw new Error("Missing fixture request");
      const { _id: _rid, _creationTime: _rat, ...fields } = row;
      for (let index = 1; index <= 510; index++)
        await ctx.db.insert("hrLeaveRequests", {
          ...fields,
          submittedAt: row.submittedAt + index,
        });
      for (let index = 1; index <= 12; index++)
        await ctx.db.insert("hrLeaveRequests", {
          ...fields,
          submittedAt: row.submittedAt + 1000 + index,
          status: "CANCELLATION_REQUESTED",
        });
      // Decided requests are not part of the queue.
      await ctx.db.insert("hrLeaveRequests", { ...fields, status: "APPROVED" });
      const { _id: _eid, _creationTime: _eat, ...employeeFields } = employee;
      // The reviewer's own request is never reviewable by them.
      const own = await ctx.db.insert("hrEmployees", {
        ...employeeFields,
        code: "SELF",
        userId: world.userA,
      });
      await ctx.db.insert("hrLeaveRequests", { ...fields, employeeId: own });
      return own;
    });
    // The former queue fails outright beyond its bounded complete read.
    await expect(call(world, leave.queue, {})).rejects.toThrow(
      /CAPACITY_DATA_LIMIT/,
    );

    const seen: any[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 100; guard += 1) {
      let scanCursor: string | undefined;
      let page: any;
      do {
        page = result(
          await call(world, leave.queuePage, {
            pageSize: 50,
            ...(cursor ? { cursor } : {}),
            ...(scanCursor ? { scanCursor } : {}),
          }),
        );
        scanCursor = page.scanCursor;
      } while (page.status === "scanning");
      expect(page.status).toBe("ready");
      expect(page.page.length).toBeLessThanOrEqual(50);
      seen.push(...page.page);
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(seen).toHaveLength(523);
    expect(new Set(seen.map((item) => item._id)).size).toBe(523);
    expect(seen.every((item) => item.employeeId === employeeId)).toBe(true);
    expect(seen.some((item) => item.employeeId === foreignEmployee)).toBe(
      false,
    );
    // Pending first, then cancellation requests, newest first in each.
    const statuses = seen.map((item) => item.status);
    expect(statuses.indexOf("CANCELLATION_REQUESTED")).toBe(511);
    expect(seen[0].submittedAt).toBeGreaterThan(seen[510].submittedAt);
    expect(seen[0]).toMatchObject({
      employeeName: "Employee 1",
      employeeCode: "EMP1",
    });
    expect(
      result(await call(world, leave.queuePage, { pageSize: 100 })),
    ).toEqual({ ok: false, code: "PAGE_SIZE_INVALID" });
  });

  it("reaches a request at a warehouse grant beyond the first 50 and drops it on revocation", async () => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const created = written(await submit(world));
    // The reviewer is warehouse-scoped with 55 grants; the employee's site
    // is one of them, wherever it sorts. The former queue refused outright.
    const late = await world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", world.userA),
        )
        .unique();
      await ctx.db.patch("memberships", membership!._id, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
      const sites = [];
      for (let index = 0; index < 55; index += 1) {
        const site = await ctx.db.insert("warehouses", {
          orgId: world.orgA,
          code: `G-${String(index).padStart(2, "0")}`,
          name: `Granted ${index}`,
          status: "ACTIVE",
        });
        sites.push(site);
        await ctx.db.insert("membershipWarehouses", {
          orgId: world.orgA,
          membershipId: membership!._id,
          warehouseId: site,
        });
      }
      const [first] = await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_membershipId_warehouseId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membership!._id),
        )
        .collect()
        .then((rows) => rows.slice(-1));
      await ctx.db.patch("hrEmployees", employeeId, {
        warehouseId: first!.warehouseId,
      });
      await ctx.db.patch(
        "hrLeaveRequests",
        created.documentId as Id<"hrLeaveRequests">,
        { warehouseId: first!.warehouseId },
      );
      return { grant: first!._id, sites };
    });
    expect(late.sites).toHaveLength(55);
    const read = async () => {
      let scanCursor: string | undefined;
      let page: any;
      do {
        page = result(
          await call(world, leave.queuePage, {
            ...(scanCursor ? { scanCursor } : {}),
          }),
        );
        scanCursor = page.scanCursor;
      } while (page.status === "scanning");
      return page;
    };
    expect((await read()).page.map((row: any) => row._id)).toEqual([
      created.documentId,
    ]);
    expect(
      result(
        await call(world, leave.detail, {
          leaveRequestId: created.documentId,
        }),
      ),
    ).toMatchObject({ ok: true });

    await world.t.run((ctx) => ctx.db.delete(late.grant));
    expect((await read()).page).toEqual([]);
    expect(
      result(
        await call(world, leave.detail, {
          leaveRequestId: created.documentId,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("leave period reads within one command", () => {
  async function period(
    world: ConvexTenantWorld,
    startDate: string,
    endDate: string,
    status: "DRAFT" | "CLOSED" | "CLOSING",
  ) {
    return world.t.run((ctx) =>
      ctx.db.insert("hrPeriods", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        startDate,
        endDate,
        status,
        draftVersion: 1,
        latestClosedVersion: status === "CLOSED" ? 1 : 0,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
  }

  it.each(["cancellation", "restoration"] as const)(
    "reads relevant periods once per multi-day submission, approval and %s despite expired history",
    async (action) => {
      const { world, employeeId } = await fixture(true);
      await activate(world, employeeId);
      // More history than the site's collection guard, seeded in legal write batches.
      for (let batch = 0; batch < 6; batch++) {
        await world.t.run(async (ctx) => {
          for (let i = 0; i < 180; i++)
            await ctx.db.insert("hrPeriods", {
              orgId: world.orgA,
              warehouseId: world.warehouses.alphaA,
              startDate: "2025-01-01",
              endDate: "2025-01-07",
              status: "CLOSED",
              draftVersion: 1,
              latestClosedVersion: 1,
              createdAt: 1,
              createdByUserId: world.userA,
              updatedAt: 1,
              updatedByUserId: world.userA,
            });
        });
      }
      await period(world, "2026-10-01", "2026-10-31", "DRAFT");
      await period(world, "2027-01-01", "2027-01-31", "CLOSED");
      async function bounded(fn: unknown, args: unknown, identity = ADMIN) {
        const { outcome, meter } = await meteredCall<Outcome>(
          world,
          fn,
          args,
          identity,
        );
        expect(meter.ranges.hrPeriods).toBe(1);
        expect(meter.docs.hrPeriods).toBe(2);
        return outcome;
      }
      const fields = {
        type: "ANNUAL",
        from: "2026-10-13",
        to: "2026-10-15",
        reason: "Three days off",
      };
      const prepared = result(await bounded(leave.preview, fields, EMPLOYEE));
      const created = written(
        await bounded(
          leave.submit,
          {
            ...fields,
            requestId: rid(),
            expectedPreviewHash: prepared.previewHash,
          },
          EMPLOYEE,
        ),
      );
      written(
        await bounded(leave.decide, {
          requestId: rid(),
          leaveRequestId: created.documentId,
          expectedVersion: 1,
          decision: "APPROVE",
        }),
      );
      expect(await account(world)).toMatchObject({ used: 3, reserved: 0 });
      if (action === "cancellation") {
        written(
          await call(
            world,
            leave.cancel,
            {
              requestId: rid(),
              leaveRequestId: created.documentId,
              expectedVersion: 2,
            },
            EMPLOYEE,
          ),
        );
        written(
          await bounded(leave.decide, {
            requestId: rid(),
            leaveRequestId: created.documentId,
            expectedVersion: 3,
            decision: "CONFIRM_CANCEL",
          }),
        );
      } else {
        written(
          await bounded(leave.adjust, {
            requestId: rid(),
            leaveRequestId: created.documentId,
            expectedVersion: 2,
            restoreDates: ["2026-10-15", "2026-10-13", "2026-10-14"],
            reason: "HR verified all three days worked",
          }),
        );
      }
      expect(await account(world)).toMatchObject({ used: 0, reserved: 0 });
    },
  );

  it("keeps restore input order and finds older overlapping locks from its earliest date", async () => {
    const { world, employeeId } = await fixture(true);
    await activate(world, employeeId);
    const created = written(
      await submit(world, "ANNUAL", "2026-10-13", "2026-10-14"),
    );
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
    // Legacy, overlong overlapping periods; a recent draft must not hide either.
    await period(world, "2020-01-01", "2026-10-13", "CLOSED");
    const closing = await period(world, "2020-01-01", "2026-10-14", "CLOSING");
    await period(world, "2026-10-01", "2026-10-31", "DRAFT");
    const adjustment = {
      requestId: rid(),
      leaveRequestId: created.documentId,
      expectedVersion: 2,
      restoreDates: ["2026-10-14", "2026-10-13"],
      reason: "HR verified return",
    };
    const first = await meteredCall<Outcome>(
      world,
      leave.adjust,
      adjustment,
      ADMIN,
    );
    refused(first.outcome, "HR_PERIOD_CLOSING");
    expect(first.meter.ranges.hrPeriods).toBe(1);
    await world.t.run((ctx) =>
      ctx.db.patch("hrPeriods", closing, { status: "DRAFT" }),
    );
    const second = await meteredCall<Outcome>(
      world,
      leave.adjust,
      adjustment,
      ADMIN,
    );
    refused(second.outcome, "HR_PERIOD_CLOSED");
    expect(second.meter.ranges.hrPeriods).toBe(1);
    expect(second.meter.docs.hrPeriods).toBe(3);
    expect(await account(world)).toMatchObject({ used: 2, reserved: 0 });
  });

  it.each(["CLOSED", "CLOSING"] as const)(
    "retains first-date %s refusal when unsorted restore spans over-capacity earlier history",
    async (status) => {
      const { world, employeeId } = await fixture(true);
      await activate(world, employeeId);
      const created = written(
        await submit(world, "ANNUAL", "2026-10-13", "2026-10-14"),
      );
      written(
        await call(world, leave.decide, {
          requestId: rid(),
          leaveRequestId: created.documentId,
          expectedVersion: 1,
          decision: "APPROVE",
        }),
      );
      for (let start = 0; start < 1001; start += 200) {
        await world.t.run(async (ctx) => {
          for (let i = start; i < Math.min(start + 200, 1001); i++)
            await ctx.db.insert("hrPeriods", {
              orgId: world.orgA,
              warehouseId: world.warehouses.alphaA,
              startDate: "2020-01-01",
              endDate: "2026-10-13",
              status: "DRAFT",
              draftVersion: 1,
              latestClosedVersion: 0,
              createdAt: 1,
              createdByUserId: world.userA,
              updatedAt: 1,
              updatedByUserId: world.userA,
            });
        });
      }
      const lock = await period(world, "2026-10-14", "2026-10-14", status);
      const request = {
        requestId: rid(),
        leaveRequestId: created.documentId,
        expectedVersion: 2,
        restoreDates: ["2026-10-14", "2026-10-13"],
        reason: "HR verified return",
      };
      const { outcome, meter } = await meteredCall<Outcome>(
        world,
        leave.adjust,
        request,
        ADMIN,
      );
      refused(outcome, `HR_PERIOD_${status}`);
      expect(meter.ranges.hrPeriods).toBe(2);
      expect(meter.docs.hrPeriods).toBe(1002);
      expect(await account(world)).toMatchObject({ used: 2 });
      // If the first date is open, the earlier date must still enforce its cap.
      await world.t.run((ctx) =>
        ctx.db.patch("hrPeriods", lock, { status: "DRAFT" }),
      );
      await expect(call(world, leave.adjust, request)).rejects.toThrow(
        /CAPACITY_DATA_LIMIT/,
      );
      expect(await account(world)).toMatchObject({ used: 2 });
    },
  );

  it.each(["SUBMIT", "APPROVE", "CONFIRM_CANCEL", "RESTORE"] as const)(
    "preserves overlapping CLOSING refusal on the final date of %s without partial writes",
    async (action) => {
      const { world, employeeId } = await fixture(true);
      await activate(world, employeeId);
      const fields = {
        type: "ANNUAL",
        from: "2026-10-13",
        to: "2026-10-14",
        reason: "Two days off",
      };
      const prepared = await preview(world, fields);
      let request: Record<string, unknown> = {
        ...fields,
        requestId: rid(),
        expectedPreviewHash: prepared.previewHash,
      };
      let fn: unknown = leave.submit;
      if (action !== "SUBMIT") {
        const created = written(
          await call(world, leave.submit, request, EMPLOYEE),
        );
        request = {
          requestId: rid(),
          leaveRequestId: created.documentId,
          expectedVersion: 1,
          decision: "APPROVE",
        };
        fn = leave.decide;
        if (action !== "APPROVE") {
          written(await call(world, fn, request));
          if (action === "CONFIRM_CANCEL") {
            written(
              await call(
                world,
                leave.cancel,
                {
                  requestId: rid(),
                  leaveRequestId: created.documentId,
                  expectedVersion: 2,
                },
                EMPLOYEE,
              ),
            );
            request = {
              requestId: rid(),
              leaveRequestId: created.documentId,
              expectedVersion: 3,
              decision: "CONFIRM_CANCEL",
            };
          } else {
            fn = leave.adjust;
            request = {
              requestId: rid(),
              leaveRequestId: created.documentId,
              expectedVersion: 2,
              restoreDates: ["2026-10-13", "2026-10-14"],
              reason: "HR verified return",
            };
          }
        }
      }
      // Both cover the final date: retain the first lock in end-date index order.
      await period(world, "2026-10-14", "2026-10-14", "CLOSING");
      await period(world, "2026-10-14", "2026-10-31", "CLOSED");
      const before = await account(world);
      const { outcome, meter } = await meteredCall<Outcome>(
        world,
        fn,
        request,
        action === "SUBMIT" ? EMPLOYEE : ADMIN,
      );
      refused(outcome, "HR_PERIOD_CLOSING");
      expect(meter.ranges.hrPeriods).toBe(1);
      expect(meter.docs.hrPeriods).toBe(2);
      expect(await account(world)).toEqual(before);
      const days = await world.t.run((ctx) =>
        ctx.db.query("hrAttendanceDays").collect(),
      );
      expect(days).toHaveLength(
        action === "SUBMIT" || action === "APPROVE" ? 0 : 2,
      );
      for (const day of days)
        expect(day.certification?.disposition).toBe("LEAVE");
    },
  );

  it("keeps employment refusal ahead of period loading", async () => {
    const { world, employeeId } = await fixture(true);
    await activate(world, employeeId);
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, {
        employmentStartDate: "2026-10-14",
      }),
    );
    await period(world, "2020-01-01", "2026-10-31", "CLOSING");
    const { outcome, meter } = await meteredCall<Outcome>(
      world,
      leave.submit,
      {
        requestId: rid(),
        type: "ANNUAL",
        from: "2026-10-13",
        to: "2026-10-15",
        reason: "Three days off",
        expectedPreviewHash: "",
      },
      EMPLOYEE,
    );
    refused(outcome, "HR_OUTSIDE_EMPLOYMENT");
    expect(meter.ranges.hrPeriods ?? 0).toBe(0);
  });
});

it("excludes former employees from the leave policy workforce limit", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  await world.t.run(async ({ db }) => {
    for (let index = 0; index < 500; index += 1) {
      await db.insert("hrEmployees", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        code: `SEPARATED-${String(index).padStart(3, "0")}`,
        displayName: `Former worker ${index}`,
        employmentStartDate: "2020-01-01",
        employmentEndDate: "2025-10-10",
        status: "INACTIVE",
        version: 1,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
    }
  });
  written(
    await call(world, policies.saveDraft, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      effectiveDate: "2026-10-14",
      config: { ...thailandDefaults(), annualDays: 10 },
    }),
  );
  const readiness = async () =>
    result(await call(world, policies.current, { capability: "LEAVE" }));
  const publish = async () =>
    call(world, policies.activate, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 2,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    });
  expect(await readiness()).toMatchObject({
    blockers: [],
    employees: [{ id: employeeId, code: "EMP1" }],
  });
  written(await publish());
  vi.setSystemTime(new Date("2026-10-14T03:00:00Z"));
  expect((await readiness()).active).toMatchObject({
    version: 2,
    config: { annualDays: 10 },
  });
});

describe("multi-year annual leave restoration", () => {
  it.each([true, false])(
    "preserves one restored day in the latest allowance regardless of renewal order (restore first %s)",
    async (restoreFirst) => {
      const { world, employeeId } = await fixture();
      await activate(world, employeeId);
      const request = written(
        await submit(world, "ANNUAL", "2026-12-30", "2026-12-31"),
      );
      written(
        await call(world, leave.decide, {
          requestId: rid(),
          leaveRequestId: request.documentId,
          expectedVersion: 1,
          decision: "APPROVE",
        }),
      );
      const renew = async () =>
        written(
          await call(
            world,
            leave.renewEntitlements,
            { requestId: rid() },
            EMPLOYEE,
          ),
        );
      vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
      await renew();
      const annual = async (from: string) =>
        await world.t.run(async (ctx) =>
          (await ctx.db.query("hrLeaveAccounts").collect()).find(
            (account) =>
              account.type === "ANNUAL" && account.periodStart === from,
          ),
        );
      expect(await annual("2027-01-01")).toMatchObject({
        granted: 10,
        baseGrant: 6,
      });
      vi.setSystemTime(new Date("2028-01-01T03:00:00Z"));
      const restore = async () =>
        written(
          await call(world, leave.adjust, {
            requestId: rid(),
            leaveRequestId: request.documentId,
            expectedVersion: 2,
            restoreDates: ["2026-12-31"],
            reason: "Confirmed attendance on the original date",
          }),
        );
      if (restoreFirst) {
        expect(await annual("2028-01-01")).toBeNull();
        await restore();
        await renew();
      } else {
        await renew();
        await restore();
      }
      expect(await annual("2028-01-01")).toMatchObject({
        granted: 17,
        baseGrant: 6,
        used: 0,
      });
      expect(await annual("2026-01-01")).toMatchObject({
        granted: 1,
        used: 1,
      });
    },
  );
});
it.each([false, true])(
  "lets the live calendar plan an empty leave day after withdrawal or cancellation (approved %s)",
  async (approved) => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const date = "2026-10-16";
    const request = written(await submit(world, "ANNUAL", date, date));
    const decision = (
      decision: "APPROVE" | "CONFIRM_CANCEL",
      expectedVersion: number,
    ) =>
      call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: request.documentId,
        decision,
        expectedVersion,
      });
    if (approved) written(await decision("APPROVE", 1));
    const withdrawn = written(
      await call(
        world,
        leave.cancel,
        {
          requestId: rid(),
          leaveRequestId: request.documentId,
          expectedVersion: approved ? 2 : 1,
          reason: "Plans changed before leave starts.",
        },
        EMPLOYEE,
      ),
    );
    expect(withdrawn.status).toBe(
      approved ? "CANCELLATION_REQUESTED" : "WITHDRAWN",
    );
    if (approved)
      expect(written(await decision("CONFIRM_CANCEL", 3)).status).toBe(
        "CANCELLED",
      );
    expect(await account(world)).toMatchObject({ used: 0, reserved: 0 });
    const stored = await world.t.run(async ({ db }) => ({
      days: await db.query("hrAttendanceDays").collect(),
      claims: await db.query("hrLeaveDayClaims").collect(),
    }));
    expect(stored.claims).toEqual([]);
    if (approved) {
      expect(stored.days).toHaveLength(1);
      expect(stored.days[0]).toMatchObject({
        businessDate: date,
        plan: { kind: "SCHEDULED" },
      });
      expect(stored.days[0]?.certification).toBeUndefined();
      expect(stored.days[0]?.clockInAt).toBeUndefined();
    } else expect(stored.days).toEqual([]);
    const action = await call(world, roster.assignRoster, {
      requestId: rid(),
      warehouseId: world.warehouses.alphaA,
      action: { kind: "OFF" },
      cells: [{ employeeId, date, expectedRevision: 0 }],
    });
    written(action);
    written(
      await call(world, setup.saveHoliday, {
        requestId: rid(),
        warehouseId: world.warehouses.alphaA,
        date,
        name: "New company holiday",
      }),
    );
    // A second request spanning the new holiday must use the live plan at approval too.
    const next = written(await submit(world, "ANNUAL", "2026-10-15", date));
    written(
      await call(world, leave.decide, {
        requestId: rid(),
        leaveRequestId: next.documentId,
        decision: "APPROVE",
        expectedVersion: 1,
      }),
    );
    expect(await account(world)).toMatchObject({ used: 1, reserved: 0 });
    vi.setSystemTime(new Date("2026-10-17T03:00:00Z"));
    const history = result(
      await call(world, self.history, { from: date, to: date }, EMPLOYEE),
    );
    expect(history.rows).toMatchObject([
      {
        businessDate: date,
        plan: { kind: "NONWORKING", holidayName: "New company holiday" },
        status: "READY",
        disposition: "NONWORKING",
      },
    ]);
    if (approved)
      expect(stored.days[0]?.certificationHistory).toMatchObject([
        { disposition: "LEAVE" },
      ]);
    const period = written(
      await call(world, periods.create, {
        requestId: rid(),
        warehouseId: world.warehouses.alphaA,
        startDate: date,
        endDate: date,
      }),
    );
    const preview = result(
      await call(world, periods.preview, { periodId: period.documentId }),
    );
    expect(preview).toMatchObject({
      view: { blocker: null, totals: { nonworkingDays: 1, exceptions: 0 } },
    });
  },
);

it("finds an unlinked later hire and the exact balance period on the HR opening date", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  const hire = await world.t.run(async (ctx) => {
    const old = (await ctx.db.get(employeeId))!;
    return ctx.db.insert("hrEmployees", {
      orgId: world.orgA,
      warehouseId: old.warehouseId,
      code: "NEW",
      displayName: "Later hire",
      employmentStartDate: "2026-11-02",
      status: "ACTIVE",
      schedule: old.schedule!,
      supervisorUserId: world.userA,
      version: 1,
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    });
  });
  const input = { capability: "LEAVE", readinessAsOf: "2026-11-02" };
  expect(result(await call(world, policies.current, input)).employees).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: hire, accounts: [] }),
    ]),
  );
  written(
    await call(world, policies.reconcileOpening, {
      requestId: rid(),
      employeeId: hire,
      type: "SICK",
      asOf: input.readinessAsOf,
      granted: 30,
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      expectedVersion: 0,
      sourceReference: "Signed new hire register",
    }),
  );
  expect(result(await call(world, policies.current, input)).employees).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: hire,
        accounts: [expect.objectContaining({ version: 1 })],
      }),
    ]),
  );
  expect(
    result(
      await call(world, policies.current, {
        ...input,
        readinessAsOf: "2028-01-02",
      }),
    ).employees,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: hire, accounts: [] }),
    ]),
  );
});

it("keeps the reconciled service year and its charges when HR confirms a hire-date correction", async () => {
  const { world, employeeId, employeeUser } = await fixture();
  await activate(world, employeeId);
  const request = written(await submit(world, "ANNUAL", "2026-10-13"));
  const setup = await import("../../convex/hr/setup");
  const correction = {
    employeeId,
    expectedVersion: 1,
    warehouseId: world.warehouses.alphaA,
    code: "EMP1",
    displayName: "Employee 1",
    userId: employeeUser,
    supervisorUserId: world.userA,
    employmentStartDate: "2020-04-01",
    status: "ACTIVE",
    schedule: {
      workDays: [1, 2, 3, 4, 5],
      startTime: "08:30",
      endTime: "17:30",
      endsNextDay: false,
      breakMinutes: 60,
    },
  };
  refused(
    await call(world, setup.saveEmployee, { ...correction, requestId: rid() }),
    "LEAVE_ANNIVERSARY_CONFIRMATION_REQUIRED",
  );
  written(
    await call(world, setup.saveEmployee, {
      ...correction,
      requestId: rid(),
      preserveLeaveAnniversary: true,
    }),
  );
  expect(await world.t.run((ctx) => ctx.db.get(employeeId))).toMatchObject({
    employmentStartDate: "2020-04-01",
    leaveServiceStartDate: "2020-01-01",
  });
  // The dated opening screen must resolve the same retained service year.
  const readiness = result(
    await call(world, policies.current, {
      capability: "LEAVE",
      readinessAsOf: "2026-12-31",
    }),
  );
  expect(readiness.employees).toMatchObject([
    {
      id: employeeId,
      annualConflicts: [],
      accounts: expect.arrayContaining([
        expect.objectContaining({
          type: "ANNUAL",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          reserved: 1,
        }),
      ]),
    },
  ]);
  written(
    await call(world, leave.decide, {
      requestId: rid(),
      leaveRequestId: request.documentId,
      expectedVersion: 1,
      decision: "APPROVE",
    }),
  );
  expect(result(await call(world, leave.self, {}, EMPLOYEE))).toMatchObject({
    gate: null,
    accounts: expect.arrayContaining([
      expect.objectContaining({
        type: "ANNUAL",
        periodStart: "2026-01-01",
        used: 1,
        reserved: 0,
      }),
    ]),
  });

  vi.setSystemTime(new Date("2026-12-01T03:00:00Z"));
  const january = { requestId: rid(), asOf: "2027-01-04" };
  written(await call(world, leave.renewEntitlements, january, EMPLOYEE));
  // The form shows the days of the year asked for, not of today.
  expect(
    await preview(world, {
      type: "ANNUAL",
      from: january.asOf,
      to: january.asOf,
      reason: "Family trip",
    }),
  ).toMatchObject({ left: { available: 6, paidAvailable: 6 } });
  written(await submit(world, "ANNUAL", january.asOf));
  expect(await account(world)).toMatchObject({
    periodStart: "2026-01-01",
    granted: 6,
    used: 1,
    reserved: 0,
  });
  vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
  expect(
    result(await call(world, policies.carryoverReview, { employeeId })),
  ).toMatchObject({
    review: null,
  });
  const renew = { requestId: rid() };
  written(await call(world, leave.renewEntitlements, renew, EMPLOYEE));
  expect(
    written(await call(world, leave.renewEntitlements, renew, EMPLOYEE))
      .replayed,
  ).toBe(true);
  const balances = await world.t.run(async ({ db }) => ({
    annual: (await db.query("hrLeaveAccounts").collect())
      .filter((a) => a.type === "ANNUAL")
      .sort((a, b) => a.periodStart.localeCompare(b.periodStart)),
    transfers: (await db.query("hrLeaveLedger").collect()).filter(
      (e) => e.kind === "CARRYOVER",
    ),
  }));
  expect(balances.annual).toMatchObject([
    {
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      granted: 1,
      used: 1,
      reserved: 0,
    },
    {
      periodStart: "2027-01-01",
      periodEnd: "2027-12-31",
      granted: 11,
      used: 0,
      reserved: 1,
      rolloverPending: false,
    },
  ]);
  expect(balances.transfers.map((e) => [e.accountId, e.grantedDelta])).toEqual([
    [balances.annual[0]!._id, -5],
    [balances.annual[1]!._id, 5],
  ]);
});

it("refuses an overlapping ANNUAL opening left by a historical hire-date change", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  await world.t.run((ctx) =>
    ctx.db.patch(employeeId, { employmentStartDate: "2020-04-01" }),
  );
  expect(
    result(await call(world, policies.current, { capability: "LEAVE" })),
  ).toMatchObject({
    employees: [
      expect.objectContaining({
        annualConflicts: [
          { start: "2026-01-01", end: "2026-12-31", used: 0, reserved: 0 },
        ],
      }),
    ],
  });
  refused(
    await opening(world, employeeId, "ANNUAL", 6),
    "LEAVE_PERIOD_OVERLAP",
  );
  refused(
    await call(
      world,
      leave.renewEntitlements,
      { requestId: rid(), asOf: "2027-01-04" },
      EMPLOYEE,
    ),
    "LEAVE_PERIOD_OVERLAP",
  );
});

it("books the next entitlement year from the base and transfers the remaining prior days only at rollover", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  vi.setSystemTime(new Date("2026-12-01T03:00:00Z"));
  written(
    await call(
      world,
      leave.renewEntitlements,
      { requestId: rid(), asOf: "2027-01-04" },
      EMPLOYEE,
    ),
  );
  written(await submit(world, "ANNUAL", "2027-01-04"));
  written(await submit(world, "PERSONAL", "2027-01-05"));
  expect(await account(world)).toMatchObject({ granted: 6, reserved: 0 });
  const december = written(await submit(world, "ANNUAL", "2026-12-28"));
  vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
  refused(
    await call(world, leave.renewEntitlements, { requestId: rid() }, EMPLOYEE),
    "ANNUAL_ROLLOVER_PENDING_RESERVATIONS",
  );
  written(
    await call(world, leave.decide, {
      requestId: rid(),
      leaveRequestId: december.documentId,
      expectedVersion: 1,
      decision: "APPROVE",
    }),
  );
  for (let i = 0; i < 2; i++)
    written(
      await call(
        world,
        leave.renewEntitlements,
        { requestId: rid() },
        EMPLOYEE,
      ),
    );
  expect(
    result(await call(world, leave.self, {}, EMPLOYEE)).accounts,
  ).toContainEqual(
    expect.objectContaining({ type: "ANNUAL", granted: 11, reserved: 1 }),
  );
});

it("can reserve an effective increase in advance without exposing the extra days to earlier dates", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  written(
    await call(world, policies.saveDraft, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      effectiveDate: "2026-12-15",
      config: { ...thailandDefaults(), annualDays: 10 },
    }),
  );
  written(
    await call(world, policies.activate, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 2,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
  written(
    await call(
      world,
      leave.renewEntitlements,
      { requestId: rid(), asOf: "2026-12-15" },
      EMPLOYEE,
    ),
  );
  expect(
    result(await call(world, leave.self, {}, EMPLOYEE)).accounts,
  ).toContainEqual(expect.objectContaining({ type: "ANNUAL", available: 6 }));
  refused(
    await submit(world, "ANNUAL", "2026-11-02", "2026-11-11"),
    "LEAVE_INSUFFICIENT_BALANCE",
  );
  written(await submit(world, "ANNUAL", "2026-12-15", "2026-12-24"));
});

it.each([false, true])(
  "preserves an imported annual opening until HR confirms whether its carryover was included (%s)",
  async (included) => {
    const { world, employeeId } = await fixture();
    await activate(world, employeeId);
    const entered = written(
      await call(world, policies.reconcileOpening, {
        requestId: rid(),
        employeeId,
        type: "ANNUAL",
        asOf: "2027-01-01",
        granted: included ? 12 : 6,
        baseGrant: 6,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        sourceReference: "Signed advance opening register",
        expectedVersion: 0,
      }),
    );
    const advanceRenewal = { requestId: rid(), asOf: "2027-01-04" };
    written(
      await call(world, leave.renewEntitlements, advanceRenewal, EMPLOYEE),
    );
    written(
      await call(world, leave.renewEntitlements, advanceRenewal, EMPLOYEE),
    );
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    written(
      await call(
        world,
        leave.renewEntitlements,
        { requestId: rid() },
        EMPLOYEE,
      ),
    );
    const snapshot = result(
      await call(world, policies.carryoverReview, { employeeId }),
    );
    expect(snapshot).toMatchObject({
      ok: true,
      review: { unused: 6, currentGranted: included ? 12 : 6 },
    });
    const review = snapshot.review as {
      previousId: string;
      previousVersion: number;
      version: number;
    };
    const args = {
      requestId: rid(),
      employeeId,
      previousId: review.previousId,
      accountId: entered.documentId,
      expectedPreviousVersion: review.previousVersion,
      expectedVersion: review.version,
      included,
    };
    for (const invalid of [
      { expectedPreviousVersion: review.previousVersion + 1 },
      { expectedVersion: review.version + 1 },
      { previousId: entered.documentId },
      { accountId: review.previousId },
    ]) {
      refused(
        await call(world, policies.confirmCarryover, {
          ...args,
          ...invalid,
          requestId: rid(),
        }),
        "OPENING_STALE",
      );
    }
    expect(await account(world)).toMatchObject({ granted: 6 });
    written(await call(world, policies.confirmCarryover, args));
    expect(
      written(await call(world, policies.confirmCarryover, args)).replayed,
    ).toBe(true);
    written(
      await call(
        world,
        leave.renewEntitlements,
        { requestId: rid() },
        EMPLOYEE,
      ),
    );
    refused(
      await call(world, policies.confirmCarryover, {
        ...args,
        requestId: rid(),
      }),
      "OPENING_STALE",
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.get(entered.documentId as Id<"hrLeaveAccounts">),
      ),
    ).toMatchObject({ granted: 12, baseGrant: 6 });
    expect(await account(world)).toMatchObject({ granted: 0 });
    const ledger = await world.t.run((ctx) =>
      ctx.db.query("hrLeaveLedger").collect(),
    );
    expect(
      ledger.filter((x) => x.kind === "CARRYOVER").map((x) => x.grantedDelta),
    ).toEqual([-6, included ? 0 : 6]);
  },
);

async function activateNextLeavePolicy(
  world: ConvexTenantWorld,
  effectiveDate: string,
) {
  await world.t.run(async (ctx) => {
    const holidays = await ctx.db.query("hrHolidays").collect();
    for (const holiday of holidays)
      await ctx.db.insert("hrHolidays", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        date: holiday.date.replace("2026", "2027"),
        name: "Company holiday",
        createdAt: 1,
        createdByUserId: world.userA,
      });
  });
  written(
    await call(world, policies.saveDraft, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      effectiveDate,
      config: { ...thailandDefaults(), annualDays: 8 },
    }),
  );
  written(
    await call(world, policies.activate, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 2,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
}

it("activates the next policy using reconciled adjacent periods without creating accounts or moving days", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  await activateNextLeavePolicy(world, "2027-01-01");
  expect(await account(world)).toMatchObject({ granted: 6 });
  expect(
    await world.t.run((ctx) => ctx.db.query("hrLeaveAccounts").collect()),
  ).toHaveLength(4);
});

it("keeps a signed opening intact through advance renewal and applies the dated increase after confirmation", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  const entered = written(
    await call(world, policies.reconcileOpening, {
      requestId: rid(),
      employeeId,
      type: "ANNUAL",
      asOf: "2027-01-01",
      granted: 12,
      baseGrant: 6,
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      sourceReference: "Signed yearly register",
      expectedVersion: 0,
    }),
  );
  const readOpening = () =>
    world.t.run((ctx) =>
      ctx.db.get(entered.documentId as Id<"hrLeaveAccounts">),
    );
  const signed = await readOpening();
  await activateNextLeavePolicy(world, "2027-01-15");
  const renew = () =>
    call(
      world,
      leave.renewEntitlements,
      { requestId: rid(), asOf: "2027-01-15" },
      EMPLOYEE,
    );
  written(await renew());
  expect(await readOpening()).toEqual(signed);
  vi.setSystemTime(new Date("2027-01-15T03:00:00Z"));
  written(await renew());
  expect(await readOpening()).toEqual(signed);
  const prior = (await account(world))!;
  const args = {
    requestId: rid(),
    employeeId,
    accountId: entered.documentId,
    previousId: prior._id,
    expectedVersion: signed!.version,
    expectedPreviousVersion: prior.version,
    included: true,
  };
  written(await call(world, policies.confirmCarryover, args));
  written(await renew());
  written(await renew());
  expect(await readOpening()).toMatchObject({ granted: 14, baseGrant: 8 });
  expect(await account(world)).toMatchObject({ granted: 0 });
});

it("requires access to both annual accounts for carryover review, confirmation and replay", async () => {
  const { world, employeeId } = await fixture();
  await activate(world, employeeId);
  const prior = (await account(world))!;
  const entered = written(
    await call(world, policies.reconcileOpening, {
      requestId: rid(),
      employeeId,
      type: "ANNUAL",
      asOf: "2027-01-01",
      granted: 6,
      baseGrant: 6,
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      sourceReference: "Signed transfer opening",
      expectedVersion: 0,
    }),
  );
  vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
  const args = {
    requestId: rid(),
    employeeId,
    accountId: entered.documentId,
    previousId: prior._id,
    expectedVersion: 1,
    expectedPreviousVersion: prior.version,
    included: false,
  };
  const { alphaA, bravoA } = world.warehouses;
  await world.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .withIndex("by_orgId_userId", (q) =>
        q.eq("orgId", world.orgA).eq("userId", world.userA),
      )
      .unique();
    await ctx.db.patch(membership!._id, { scopeMode: "WAREHOUSE_SCOPED" });
  });
  for (const id of [prior._id, entered.documentId as Id<"hrLeaveAccounts">]) {
    await world.t.run((ctx) => ctx.db.patch(id, { warehouseId: bravoA }));
    expect(
      result(await call(world, policies.carryoverReview, { employeeId }))
        .review,
    ).toBeNull();
    const denied = await call(world, policies.confirmCarryover, args);
    expect(denied.value?.written).not.toBe(true);
    expect(await account(world)).toMatchObject({ granted: 6 });
    await world.t.run((ctx) => ctx.db.patch(id, { warehouseId: alphaA }));
  }
  written(await call(world, policies.confirmCarryover, args));
  await world.t.run((ctx) => ctx.db.patch(prior._id, { warehouseId: bravoA }));
  refused(await call(world, policies.confirmCarryover, args), "NOT_FOUND");
});
