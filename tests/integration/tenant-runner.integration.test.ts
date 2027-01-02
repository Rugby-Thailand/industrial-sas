import type { FunctionReturnType } from "convex/server";
import { ConvexError, v } from "convex/values";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "vitest";
import { api } from "../../convex/_generated/api";
import * as delivery from "../../convex/dashboard/delivery";
import * as leave from "../../convex/hr/leave";
import {
  mutationWithOrg,
  queryWithOrg,
} from "../../convex/lib/tenantFunctions";
import * as runner from "../../convex/lib/tenantRunner";
import { thailandDefaults } from "../../convex/model/hr/policy";
import { PROCUREMENT_ROLES } from "../../convex/procurement/provision";
import * as approvals from "../../convex/procurement/approvals";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
  storedAuditEvents,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { jobScan, TODAY } from "../fixtures/dashboard-world";
import { snapshotOf } from "../fixtures/public-contract";
import { insertPackJob } from "../fixtures/pack-jobs";

const { runAsMember } = runner;
const member = { clerkUserId: "user_fixture_a", clerkOrgId: "org_fixture_a" };
const identity = { subject: member.clerkUserId, org_id: member.clerkOrgId };
const modules = {
  "../convex/dashboard/delivery.ts": async () => delivery,
  "../convex/procurement/approvals.ts": async () => approvals,
  "../convex/hr/leave.ts": async () => leave,
};

async function purchase(world: ConvexTenantWorld) {
  await recordEntitlement(world, {
    orgId: world.orgA,
    key: "procurement",
    enabled: true,
  });
  return world.t.run(async ({ db }) => {
    const requester = await db.insert("users", {
      clerkUserId: "requester",
      displayName: "Requester",
      status: "ACTIVE",
    });
    const id = await db.insert("procurementRequests", {
      orgId: world.orgA,
      number: "PR-1",
      sequence: 1,
      revision: 1,
      version: 2,
      status: "SUBMITTED",
      title: "Boxes",
      department: "Packing",
      departmentKey: "packing",
      category: "Supplies",
      categoryKey: "supplies",
      currency: "THB",
      destinationWarehouseId: world.warehouses.alphaA,
      destination: "Alpha",
      lines: [],
      nextLineNumber: 1,
      totalMinor: 0,
      requesterUserId: requester,
      preparerUserId: requester,
      editorUserIds: [requester],
      createdByUserId: requester,
      updatedByUserId: requester,
      createdAt: 1,
      updatedAt: 2,
      route: {
        policyVersion: 1,
        matchedBy: "POLICY_OWNER",
        approverUserIds: [world.userA],
      },
    });
    await db.insert("procurementApprovalAssignments", {
      orgId: world.orgA,
      requestId: id,
      revision: 1,
      approverUserId: world.userA,
      state: "OPEN",
      assignedAt: 2,
    });
    return id;
  });
}

async function cancellation(world: ConvexTenantWorld) {
  return world.t.run(async ({ db }) => {
    const orgId = world.orgA;
    const warehouseId = world.warehouses.alphaA;
    const employeeId = await db.insert("hrEmployees", {
      orgId,
      warehouseId,
      code: "EMP",
      displayName: "Employee",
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
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    });
    const config = thailandDefaults();
    const policyVersionId = await db.insert("hrPolicyVersions", {
      orgId,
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
    return db.insert("hrLeaveRequests", {
      orgId,
      warehouseId,
      employeeId,
      policyVersionId,
      policyConfig: config,
      type: "ANNUAL",
      from: TODAY,
      to: TODAY,
      dates: [TODAY],
      days: 1,
      paidDays: 1,
      payPercent: 100,
      reason: "Family leave",
      daySnapshots: [],
      status: "CANCELLATION_REQUESTED",
      version: 3,
      history: [],
      submittedAt: 1,
      updatedAt: 2,
    });
  });
}

const cases = [
  {
    name: "dashboard/delivery:late",
    role: "ORG_ADMIN",
    expected: {
      ok: true,
      items: [
        expect.objectContaining({ kind: "SHEET", factoryOrder: "LATE" }),
        expect.objectContaining({ kind: "PALLETS", factoryOrder: "PALLETS" }),
      ],
    },
    async prepare(world: ConvexTenantWorld) {
      await world.t.run(({ db }) =>
        db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          ...jobScan(world, "LATE", 1, {
            deliveryOn: "2026-12-01",
            deliveryDateStatus: "OK",
          }),
        }),
      );
      await insertPackJob(world, "PALLETS", { deliveryOn: "2026-12-02" });
      const args = { warehouseId: world.warehouses.alphaA, today: TODAY };
      return {
        web: () =>
          world.t
            .withIdentity(identity)
            .query(api.dashboard.delivery.late, args),
        line: () =>
          world.t.query((ctx) => {
            const result = runAsMember(ctx, delivery.late, args, member);
            expectTypeOf(result).toEqualTypeOf<
              Promise<FunctionReturnType<typeof api.dashboard.delivery.late>>
            >();
            return result;
          }),
      };
    },
  },
  {
    name: "procurement/approvals:decide",
    role: "PROCUREMENT_APPROVER",
    expected: { ok: true, replayed: false },
    async prepare(world: ConvexTenantWorld) {
      const args = {
        purchaseRequestId: await purchase(world),
        requestId: "request-purchase",
        expectedRevision: 1,
        expectedVersion: 2,
        outcome: "RETURNED" as const,
        reason: "Missing quote",
      };
      return {
        web: () =>
          world.t
            .withIdentity(identity)
            .mutation(api.procurement.approvals.decide, args),
        line: () =>
          world.t.mutation((ctx) =>
            runAsMember(ctx, approvals.decide, args, member),
          ),
      };
    },
  },
  {
    name: "hr/leave:decide",
    role: "HR_ADMIN",
    expected: { written: true, status: "APPROVED", replayed: false },
    async prepare(world: ConvexTenantWorld) {
      const args = {
        leaveRequestId: await cancellation(world),
        requestId: "request-leave",
        expectedVersion: 3,
        decision: "KEEP" as const,
        reason: "Keep existing dates",
      };
      return {
        web: () =>
          world.t.withIdentity(identity).mutation(api.hr.leave.decide, args),
        line: () =>
          world.t.mutation((ctx) =>
            runAsMember(ctx, leave.decide, args, member),
          ),
      };
    },
  },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe.each(cases)("$name", ({ name, role, expected, prepare }) => {
  it.each(["valid", "missing right", "revoked"])(
    "matches the web when membership or permission is %s",
    async (state) => {
      // Use identical isolated worlds so the second decision is not a replay.
      async function exercise(path: "web" | "line") {
        const world = await createConvexTenantWorld(modules);
        const seed = await seedConvexAuthorization(world, {
          roleA: role,
          extraRoles:
            role === "PROCUREMENT_APPROVER"
              ? [
                  {
                    key: role,
                    permissionCodes:
                      PROCUREMENT_ROLES.PROCUREMENT_APPROVER.permissionCodes,
                  },
                ]
              : [],
        });
        const calls = await prepare(world);
        if (state === "revoked")
          await world.t.run(({ db }) =>
            db.patch(seed.identities.membershipA, { status: "REVOKED" }),
          );
        if (state === "missing right")
          await world.t.run(({ db }) => db.delete(seed.membershipRoleA));
        let result: { readonly requestId: string };
        try {
          result = await calls[path]();
        } catch (error) {
          if (!(error instanceof ConvexError)) throw error;
          result = error.data;
        }
        const rows = await storedAuditEvents(world, world.orgA);
        const query = name === "dashboard/delivery:late";
        expect(rows).toHaveLength(
          query || state === "revoked" ? 0 : state === "valid" ? 2 : 1,
        );
        for (const row of rows) {
          expect(row.actorUserId).toEqual(world.userA);
          expect(row.outcome).toBe(state === "valid" ? "ALLOWED" : "DENIED");
          if (path === "web") expect(row).not.toHaveProperty("channel");
          else expect(row.channel).toBe("LINE");
        }
        if (state === "revoked")
          expect(result).toMatchObject({ code: "MEMBERSHIP_INACTIVE" });
        else if (state === "missing right")
          expect(result).toMatchObject({
            ok: false,
            denial: { code: "AUTHORIZATION_DENIED" },
          });
        else expect(result).toMatchObject({ ok: true, value: expected });
        if (name === "procurement/approvals:decide" && state === "valid") {
          const decision = await world.t.run(({ db }) =>
            db.query("procurementRequestDecisions").unique(),
          );
          expect(decision?.channel).toBe(path === "line" ? "LINE" : undefined);
        }
        // Only system metadata and the freshly minted correlation ID vary.
        return JSON.parse(
          JSON.stringify({ result, rows }, (key, value) => {
            if (["_creationTime", "_id", "channel"].includes(key))
              return undefined;
            if (key === "requestId" && value === result.requestId)
              return "<correlation>";
            return value;
          }),
        );
      }
      expect(await exercise("line")).toEqual(await exercise("web"));
    },
  );
});

it("applies preconditions before an audit or writer and flushes after the handler", async () => {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const order: string[] = [];
  const write = mutationWithOrg({
    args: { warehouseId: v.id("warehouses"), actor: v.string() },
    preconditions: { expectedActorUserId: (a) => a.actor },
    permissionCode: "masterData.storageLayout.manage",
    target: { table: "warehouses" },
    warehouseId: (a) => a.warehouseId,
    writer: ({ db }) => {
      order.push("writer");
      return {
        db,
        flush: async () => {
          order.push("flush");
        },
      };
    },
    handler: () => {
      order.push("handler");
      return null;
    },
  });
  const call = (actor: string) =>
    world.t.mutation((ctx) =>
      runAsMember(
        ctx,
        write,
        { warehouseId: world.warehouses.alphaA, actor },
        member,
      ),
    );
  await expect(call("wrong")).rejects.toThrow(/ACTOR_SCOPE_MISMATCH/);
  expect(await storedAuditEvents(world, world.orgA)).toEqual([]);
  expect(order).toEqual([]);
  await expect(call(world.userA)).resolves.toMatchObject({ ok: true });
  expect(order).toEqual(["writer", "handler", "flush"]);
});

it("keeps queries read-only in a mutation and refuses mutations in a query", async () => {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const read = queryWithOrg({
    args: { warehouseId: v.id("warehouses") },
    permissionCode: "finishedGoods.dashboard.read",
    warehouseId: (a) => a.warehouseId,
    target: { table: "finishedGoodsJobScans" },
    handler: (ctx) => ({ ports: Boolean(ctx.scheduler || ctx.photos) }),
  });
  await expect(
    world.t.mutation((ctx) =>
      runAsMember(ctx, read, { warehouseId: world.warehouses.alphaA }, member),
    ),
  ).resolves.toMatchObject({ ok: true, value: { ports: false } });
  const args = {
    requestId: "request-leave",
    leaveRequestId: "irrelevant",
    expectedVersion: 1,
    decision: "KEEP" as const,
  };
  await expect(
    world.t.query((ctx) =>
      // @ts-expect-error A query must never receive a mutation's write capability.
      runAsMember(ctx, leave.decide, args, member),
    ),
  ).rejects.toThrow(/mutation context/);
});

it("keeps the runner unregistered and limits production imports to chat tools", () => {
  expect(snapshotOf({ "lib/tenantRunner": runner })).toEqual({});
  const sources = import.meta.glob<string>(
    [
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/lib/tenantRunner.ts",
    ],
    { eager: true, query: "?raw", import: "default" },
  );
  expect(
    Object.entries(sources)
      .filter(
        ([path, source]) =>
          /\btenantRunner\b/.test(source) ||
          (!path.endsWith("/lib/tenantFunctions.ts") &&
            /\btenantRegistry\b/.test(source)),
      )
      .map(([path]) => path),
  ).toEqual([
    // Do: confirmed actions call the web's mutations (PR 7).
    "../../convex/chat/tools/actions.ts",
    "../../convex/chat/tools/inventory.ts",
    "../../convex/chat/tools/people.ts",
    "../../convex/chat/tools/purchases.ts",
    // `match` looks up what the AI read with the caller's own sign-in and
    // rights, as an action cannot read by itself.
    "../../convex/customers/problemAi.ts",
    // `limitTarget` finds the LINE group with the caller's own sign-in and
    // rights. It is internal, as its answer holds the sealed LINE key.
    "../../convex/sales/lineSending.ts",
    // `keep` makes a customer's link with the caller's own sign-in and rights,
    // and writes its hash to a table that belongs to no business.
    "../../convex/sales/links.ts",
    // The demo stock of a local seed goes through the real stock commands.
    "../../convex/staging/stockDemo.ts",
    // `keep` makes a driver's code with the caller's own sign-in and rights,
    // and writes its hash to a table that belongs to no business.
    "../../convex/stock/driverCodes.ts",
    // The command that applies the layouts in code runs as one member.
    "../../convex/storageLayouts/plans.ts",
  ]);
});
