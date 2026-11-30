import type { GenericId } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type * as TransportModule from "../../convex/procurement/dispatchTransport";
import type { SupplierDispatchTransport } from "../../convex/procurement/dispatchTransport";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  storedAuditEvents,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { createFakeSupplierTransport } from "../fixtures/procurement-dispatch-transport";

// The production adapter is not configured; tests swap in a scripted fake.
const provider = vi.hoisted(() => ({
  transport: null as SupplierDispatchTransport | null,
}));
vi.mock(
  "../../convex/procurement/dispatchTransport",
  async (importOriginal) => {
    const actual = await importOriginal<typeof TransportModule>();
    return {
      ...actual,
      supplierTransport: () =>
        provider.transport ?? actual.notConfiguredTransport,
    };
  },
);

const requests = api.procurement.requests;
const approvals = api.procurement.approvals;
const policy = api.procurement.policy;
const orders = api.procurement.orders;
const receipts = api.procurement.receipts;
const dispatch = api.procurement.dispatch;
const rules = api.procurement.releaseRules;
const provision = internal.procurement.provision;

const modules = {
  "../convex/procurement/approvals.ts": () =>
    import("../../convex/procurement/approvals"),
  "../convex/procurement/autoRelease.ts": () =>
    import("../../convex/procurement/autoRelease"),
  "../convex/procurement/dispatch.ts": () =>
    import("../../convex/procurement/dispatch"),
  "../convex/procurement/dispatchWorker.ts": () =>
    import("../../convex/procurement/dispatchWorker"),
  "../convex/procurement/orders.ts": () =>
    import("../../convex/procurement/orders"),
  "../convex/procurement/policy.ts": () =>
    import("../../convex/procurement/policy"),
  "../convex/procurement/provision.ts": () =>
    import("../../convex/procurement/provision"),
  "../convex/procurement/receipts.ts": () =>
    import("../../convex/procurement/receipts"),
  "../convex/procurement/releaseRules.ts": () =>
    import("../../convex/procurement/releaseRules"),
  "../convex/procurement/requests.ts": () =>
    import("../../convex/procurement/requests"),
};

const OK = { ok: true, replayed: false } as const;

function allowed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error("Expected an authorized purchasing call");
  return result.value;
}

function recorded(result: { ok: true; value: unknown } | { ok: false }) {
  const outcome = allowed(result) as {
    ok: boolean;
    id?: string;
    code?: string;
  };
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome.id!;
}

/** A role holding only the given grants, for narrow members. */
async function customRole(
  world: ConvexTenantWorld,
  key: string,
  codes: readonly string[],
) {
  await world.t.run(async (ctx) => {
    const roleId = await ctx.db.insert("roles", {
      orgId: world.orgA,
      key,
      name: key,
      status: "ACTIVE",
      seeded: false,
    });
    for (const permissionCode of codes)
      await ctx.db.insert("rolePermissions", {
        orgId: world.orgA,
        roleId,
        permissionCode,
      });
  });
}

async function addMember(
  world: ConvexTenantWorld,
  clerkUserId: string,
  roleKey: string,
): Promise<GenericId<"users">> {
  return await world.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      clerkUserId,
      displayName: clerkUserId,
      status: "ACTIVE",
    });
    const membershipId = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId,
      clerkMembershipId: `orgmem_${clerkUserId}`,
      status: "ACTIVE",
      scopeMode: "ORG_WIDE",
      effectiveFrom: 0,
    });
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
    return userId;
  });
}

/** 60 boxes at 10.00 THB: a 600.00 THB order. */
const gloves = {
  description: "Nitrile gloves",
  quantityUnits: 60,
  quantityScale: 0,
  unit: "box",
  unitPriceMinor: 1000,
};
const boots = { ...gloves, description: "Safety boots", unit: "pair" };

async function setup() {
  const world = await createConvexTenantWorld(modules);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  await world.t.mutation(provision.enableForOrganization, {
    orgId: world.orgA,
    policyOwnerUserId: world.userA,
  });
  const approverId = await addMember(
    world,
    "user_approver",
    "PROCUREMENT_APPROVER",
  );
  await addMember(world, "user_buyer", "PROCUREMENT_BUYER");
  await addMember(world, "user_receiver", "PROCUREMENT_RECEIVER");
  await customRole(world, "RELEASE_MANAGER", ["procurement.release.manage"]);
  await addMember(world, "user_release_manager", "RELEASE_MANAGER");
  const as = (subject: string, org = "org_fixture_a") =>
    world.t.withIdentity({ subject, org_id: org });
  // The administrator is the policy owner and holds every grant.
  const admin = as("user_fixture_a");
  const approver = as("user_approver");
  const buyer = as("user_buyer");
  const receiver = as("user_receiver");
  const manager = as("user_release_manager");
  const foreign = as("user_fixture_a", "org_fixture_b");
  recorded(
    await admin.mutation(policy.saveRule, {
      requestId: "rule",
      name: "Production",
      priority: 1,
      department: "production",
      currency: "THB",
      minTotalMinor: 0,
      approverUserIds: [approverId],
      status: "ACTIVE",
    }),
  );
  const supplierId = recorded(
    await admin.mutation(policy.saveSupplier, {
      requestId: "supplier",
      name: "Siam Safety",
      currency: "THB",
      status: "ACTIVE",
      contactEmail: "po@siam.example",
      contactEmailVerified: true,
      dispatchOptIn: true,
    }),
  );

  // Finish each due batch before moving the clock to a watchdog.
  const drain = async () => {
    for (let batch = 0; vi.getTimerCount() > 0; batch += 1) {
      if (batch === 30) throw new Error("Scheduled jobs did not settle");
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
    }
  };
  let sequence = 0;
  /** An approved request ordered from the supplier, then authorized. */
  const authorizedOrder = async (lines = [gloves], supplier = supplierId) => {
    sequence += 1;
    const key = `k${sequence}`;
    const created = recorded(
      await admin.mutation(requests.createDraft, {
        requestId: `pr-${key}`,
        title: "Safety stock",
        department: "Production",
        category: "PPE",
        currency: "THB",
        destinationWarehouseId: world.warehouses.alphaA,
        lines,
      }),
    );
    recorded(
      await admin.mutation(requests.submit, {
        requestId: `submit-${key}`,
        purchaseRequestId: created,
        expectedVersion: 1,
      }),
    );
    recorded(
      await approver.mutation(approvals.decide, {
        requestId: `approve-${key}`,
        purchaseRequestId: created,
        expectedRevision: 1,
        expectedVersion: 2,
        outcome: "APPROVED",
      }),
    );
    const demand = allowed(
      await buyer.query(orders.listQueue, {}),
    ).demand.filter((row) => row.purchaseRequestId === created);
    const orderId = recorded(
      await buyer.mutation(orders.createDraft, {
        requestId: `po-${key}`,
        supplierId: supplier,
        sources: demand.map((row) => ({
          demandId: row.demandId,
          quantityUnits: row.approvedUnits,
        })),
      }),
    );
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: `authorize-${key}`,
          orderId,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
    return orderId;
  };
  const read = async (orderId: string) =>
    allowed(await buyer.query(orders.get, { orderId }))!;
  /** A buyer-released, accepted and fully received earlier order. */
  const receivedOrder = async (lines = [gloves]) => {
    const orderId = await authorizedOrder(lines);
    await drain();
    if ((await read(orderId)).order.dispatchStatus !== "ISSUED") {
      recorded(
        await buyer.mutation(dispatch.release, {
          requestId: `release-${orderId}`,
          orderId,
          expectedRevision: 1,
        }),
      );
      await drain();
    }
    recorded(
      await receiver.mutation(receipts.record, {
        requestId: `receipt-${orderId}`,
        orderId,
        expectedIssuedRevision: 1,
        receivedOn: new Date(Date.now()).toISOString().slice(0, 10),
        deliveryReference: `DN-${orderId}`,
        lines: lines.map((line, index) => ({
          lineKey: `L${index + 1}`,
          acceptedUnits: line.quantityUnits,
        })),
      }),
    );
    expect((await read(orderId)).order.receivingStatus).toBe("CLOSED");
    return orderId;
  };
  const organizationRule = (
    actor: typeof admin,
    expectedVersion: number,
    mode: "OFF" | "DRY_RUN" | "ENABLED",
    overrides: Record<string, unknown> = {},
  ) =>
    actor.mutation(rules.publishRule, {
      requestId: `org-rule-${expectedVersion}-${mode}-${JSON.stringify(overrides)}`,
      expectedVersion,
      mode,
      currency: "THB",
      perOrderLimitMinor: 100_000,
      dailyLimitMinor: 100_000,
      windowDays: 30,
      priceVarianceBasisPoints: 500,
      ...overrides,
    });
  const supplierRule = (
    actor: typeof admin,
    expectedVersion: number,
    mode: "OFF" | "DRY_RUN" | "ENABLED",
    supplier = supplierId,
  ) =>
    actor.mutation(rules.publishRule, {
      requestId: `supplier-rule-${supplier}-${expectedVersion}-${mode}`,
      supplierId: supplier,
      expectedVersion,
      mode,
      perOrderLimitMinor: 100_000,
    });
  /** Dry run first, then enable both scopes as the policy owner. */
  const enable = async (dailyLimitMinor = 100_000) => {
    recorded(await organizationRule(admin, 0, "DRY_RUN", { dailyLimitMinor }));
    recorded(await supplierRule(admin, 0, "DRY_RUN"));
    const sample = await authorizedOrder();
    await drain();
    expect((await read(sample)).automaticRelease?.outcome).toBe(
      "WOULD_RELEASE",
    );
    recorded(await organizationRule(admin, 1, "ENABLED", { dailyLimitMinor }));
    recorded(await supplierRule(admin, 1, "ENABLED"));
  };
  const decisionRows = () =>
    world.t.run((ctx) => ctx.db.query("procurementReleaseDecisions").collect());
  const dispatchRows = () =>
    world.t.run((ctx) => ctx.db.query("procurementDispatches").collect());
  const ledgerRows = () =>
    world.t.run((ctx) => ctx.db.query("procurementReleaseLedgers").collect());
  const pause = (
    actor: typeof admin,
    paused: boolean,
    expectedVersion: number,
    supplier?: string,
  ) =>
    actor.mutation(rules.setPause, {
      requestId: `pause-${paused}-${expectedVersion}-${supplier ?? "org"}`,
      paused,
      expectedVersion,
      ...(supplier === undefined ? {} : { supplierId: supplier }),
    });
  return {
    world,
    admin,
    buyer,
    manager,
    foreign,
    supplierId,
    drain,
    authorizedOrder,
    receivedOrder,
    read,
    organizationRule,
    supplierRule,
    enable,
    decisionRows,
    dispatchRows,
    ledgerRows,
    pause,
  };
}

let fake: ReturnType<typeof createFakeSupplierTransport>;
beforeEach(() => {
  vi.useFakeTimers();
  fake = createFakeSupplierTransport();
  provider.transport = fake.transport;
});
afterEach(() => {
  provider.transport = null;
  vi.useRealTimers();
});

describe(
  "automatic release of eligible repeat orders",
  { timeout: 60_000 },
  () => {
    it("is off by default: authorizing an order records and queues nothing", async () => {
      const {
        admin,
        authorizedOrder,
        drain,
        decisionRows,
        dispatchRows,
        read,
      } = await setup();
      const overview = allowed(await admin.query(rules.overview, {}));
      expect(overview).toMatchObject({
        configured: true,
        canEnable: true,
        organization: { history: [], pause: { paused: false, version: 0 } },
      });
      expect(overview.organization.current).toBeUndefined();
      const orderId = await authorizedOrder();
      await drain();
      expect(await decisionRows()).toEqual([]);
      expect(await dispatchRows()).toEqual([]);
      expect((await read(orderId)).automaticRelease).toBeUndefined();
    });

    it("an OFF organization rule records nothing either", async () => {
      const { admin, organizationRule, authorizedOrder, drain, decisionRows } =
        await setup();
      recorded(await organizationRule(admin, 0, "OFF"));
      await authorizedOrder();
      await drain();
      expect(await decisionRows()).toEqual([]);
    });

    it("records dry-run decisions with their reasons and rule versions without queuing", async () => {
      const {
        admin,
        receivedOrder,
        authorizedOrder,
        organizationRule,
        supplierRule,
        drain,
        decisionRows,
        dispatchRows,
        ledgerRows,
        read,
      } = await setup();
      const basis = await receivedOrder();
      recorded(
        await organizationRule(admin, 0, "DRY_RUN", {
          dailyLimitMinor: 500_000,
        }),
      );
      recorded(await supplierRule(admin, 0, "DRY_RUN"));
      const repeat = await authorizedOrder();
      const fresh = await authorizedOrder([boots]);
      await drain();
      const detail = await read(repeat);
      expect(detail.automaticRelease).toMatchObject({
        mode: "DRY_RUN",
        outcome: "WOULD_RELEASE",
        reasons: [],
        organizationRuleVersion: 1,
        supplierRuleVersion: 1,
        totalMinor: 60_000,
        basis: [{ lineKey: "L1", orderId: basis, orderNumber: "PO-000001" }],
      });
      expect(detail.order).toMatchObject({ dispatchStatus: "NOT_SENT" });
      expect((await read(fresh)).automaticRelease).toMatchObject({
        outcome: "HELD",
        reasons: ["NO_REPEAT_BASIS"],
      });
      // Nothing queued; the dry run counts what it would have sent.
      expect(
        (await dispatchRows()).filter((row) => row.orderId !== basis),
      ).toEqual([]);
      expect(await ledgerRows()).toEqual([
        expect.objectContaining({ reservedMinor: 0, simulatedMinor: 60_000 }),
      ]);
      expect(await decisionRows()).toHaveLength(2);
      const log = allowed(await admin.query(rules.decisions, {}));
      expect(log.items.map((row) => row.outcome).sort()).toEqual([
        "HELD",
        "WOULD_RELEASE",
      ]);
      // The supplier stays for the buyer to release.
      expect(fake.attempts).toHaveLength(1);
    });

    it("queues an enabled repeat order through the release path as the system and keeps the reservation on acceptance", async () => {
      const {
        world,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        dispatchRows,
        ledgerRows,
        buyer,
      } = await setup();
      await receivedOrder();
      await enable();
      const orderId = await authorizedOrder();
      await drain();
      const detail = await read(orderId);
      expect(detail.order).toMatchObject({
        dispatchStatus: "ISSUED",
        delivery: { state: "ACCEPTED" },
      });
      expect(detail.automaticRelease).toMatchObject({
        mode: "ENABLED",
        outcome: "QUEUED",
        organizationRuleVersion: 2,
        supplierRuleVersion: 2,
        reservation: "KEPT",
      });
      const row = (await dispatchRows()).find(
        (item) => item.orderId === orderId,
      );
      expect(row).toMatchObject({
        state: "ACCEPTED",
        automatic: {
          organizationRule: { version: 2 },
          supplierRule: { version: 2 },
          amountMinor: 60_000,
          currency: "THB",
          reservation: "KEPT",
        },
      });
      // No person released it; the buyer who authorized it owns its exceptions.
      expect(row?.releasedByUserId).toBeUndefined();
      expect(row?.releaseRequestId).toBeUndefined();
      expect(detail.deliveries?.[0]).toMatchObject({
        owner: { name: "user_buyer" },
        ownedByViewer: true,
      });
      expect(await ledgerRows()).toEqual([
        expect.objectContaining({ reservedMinor: 60_000, currency: "THB" }),
      ]);
      expect(await storedAuditEvents(world, world.orgA)).toContainEqual(
        expect.objectContaining({
          actorKind: "SYSTEM",
          actorPlatformRef: "procurement-auto-release",
          action: "procurement.order.autoRelease",
        }),
      );
      // The buyer cannot release the same revision again.
      expect(
        allowed(
          await buyer.mutation(dispatch.release, {
            requestId: "again",
            orderId,
            expectedRevision: 1,
          }),
        ),
      ).toMatchObject({ ok: false });
    });

    it("queues only one of two eligible orders that would together exceed the daily limit", async () => {
      const {
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        ledgerRows,
      } = await setup();
      await receivedOrder();
      await enable();
      // Both are authorized before either evaluation runs.
      const first = await authorizedOrder();
      const second = await authorizedOrder();
      await drain();
      const outcomes = await Promise.all(
        [first, second].map(async (id) => (await read(id)).automaticRelease),
      );
      expect(outcomes.map((row) => row?.outcome)).toEqual(["QUEUED", "HELD"]);
      expect(outcomes[1]?.reasons).toEqual(["DAILY_LIMIT"]);
      expect((await read(second)).order.dispatchStatus).toBe("NOT_SENT");
      const [ledger] = await ledgerRows();
      expect(ledger?.reservedMinor).toBe(60_000);
      expect(ledger!.reservedMinor).toBeLessThanOrEqual(100_000);
    });

    it("holds the reservation while an automatic send is unknown and returns it on a known failure", async () => {
      const {
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        ledgerRows,
      } = await setup();
      await receivedOrder();
      await enable();
      fake.script.push("TIMEOUT");
      const unknown = await authorizedOrder();
      await drain();
      expect((await read(unknown)).automaticRelease).toMatchObject({
        reservation: "HELD",
      });
      expect((await read(unknown)).order.delivery?.state).toBe("UNKNOWN");
      expect((await ledgerRows())[0]?.reservedMinor).toBe(60_000);
      // 60 000 held leaves room for nothing above 40 000 on a 100 000 day.
      const blocked = await authorizedOrder();
      await drain();
      expect((await read(blocked)).automaticRelease?.reasons).toEqual([
        "DAILY_LIMIT",
      ]);

      // An absent provider record cannot prove it was never accepted.
      expect((await ledgerRows())[0]?.reservedMinor).toBe(60_000);
    });

    it("returns the reservation when an automatic send fails, and a retry is the buyer's", async () => {
      const {
        buyer,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        ledgerRows,
      } = await setup();
      await receivedOrder();
      await enable();
      fake.script.push("REJECT");
      const orderId = await authorizedOrder();
      await drain();
      const detail = await read(orderId);
      expect(detail.order.delivery).toMatchObject({
        state: "FAILED",
        nextAction: "RETRY",
      });
      expect(detail.automaticRelease?.reservation).toBe("RELEASED");
      expect((await ledgerRows())[0]?.reservedMinor).toBe(0);
      const failed = detail.deliveries![0]!;
      recorded(
        await buyer.mutation(dispatch.retry, {
          requestId: "retry",
          dispatchId: failed.dispatchId,
          expectedVersion: failed.version,
        }),
      );
      await drain();
      expect((await read(orderId)).order.dispatchStatus).toBe("ISSUED");
      expect((await ledgerRows())[0]?.reservedMinor).toBe(0);
    });

    it("pause stops new claims and automatic queuing while an in-flight send still settles; resume is explicit", async () => {
      const {
        world,
        admin,
        buyer,
        manager,
        supplierId,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        pause,
      } = await setup();
      await receivedOrder();
      await enable(500_000);
      // A send held mid-flight at the provider.
      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => (releaseGate = resolve));
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => (markStarted = resolve));
      provider.transport = {
        send: async (message) => {
          markStarted();
          await gate;
          return fake.transport.send(message);
        },
        status: fake.transport.status,
      };
      const inFlight = await authorizedOrder();
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      expect((await read(inFlight)).automaticRelease?.outcome).toBe("QUEUED");
      vi.advanceTimersToNextTimer();
      await started;
      const queued = await authorizedOrder();
      recorded(
        await buyer.mutation(dispatch.release, {
          requestId: "queued",
          orderId: queued,
          expectedRevision: 1,
        }),
      );

      // Anyone who manages release may pause.
      recorded(await pause(manager, true, 0));
      expect(
        allowed(await admin.query(rules.overview, {})).organization.pause,
      ).toMatchObject({
        paused: true,
        version: 1,
        changedBy: expect.anything(),
      });
      const blocked = await authorizedOrder();
      expect(
        allowed(
          await buyer.mutation(dispatch.release, {
            requestId: "blocked",
            orderId: blocked,
            expectedRevision: 1,
          }),
        ),
      ).toEqual({ ok: false, code: "DISPATCH_PAUSED" });

      releaseGate();
      await world.t.finishInProgressScheduledFunctions();
      await drain();
      expect((await read(inFlight)).order.dispatchStatus).toBe("ISSUED");
      expect((await read(inFlight)).automaticRelease?.reservation).toBe("KEPT");
      const stopped = await read(queued);
      expect(stopped.order.delivery).toMatchObject({
        state: "FAILED",
        nextAction: "RETRY",
      });
      expect(stopped.deliveries?.[0]?.failureCode).toBe("DISPATCH_PAUSED");
      expect(fake.attempts).toHaveLength(2);

      // Automatic queuing is stopped too: an eligible order is held.
      const held = await authorizedOrder();
      await drain();
      expect((await read(held)).automaticRelease).toMatchObject({
        outcome: "HELD",
        reasons: ["PAUSED"],
      });
      expect(
        allowed(
          await buyer.mutation(dispatch.retry, {
            requestId: "retry-paused",
            dispatchId: stopped.deliveries![0]!.dispatchId,
            expectedVersion: stopped.deliveries![0]!.version,
          }),
        ),
      ).toEqual({ ok: false, code: "DISPATCH_PAUSED" });

      // Resuming needs the policy owner or a policy administrator.
      expect(allowed(await pause(manager, false, 1))).toEqual({
        ok: false,
        code: "RESUME_NOT_ALLOWED",
      });
      recorded(await pause(admin, false, 1));
      recorded(
        await buyer.mutation(dispatch.retry, {
          requestId: "retry-resumed",
          dispatchId: stopped.deliveries![0]!.dispatchId,
          expectedVersion: stopped.deliveries![0]!.version,
        }),
      );
      await drain();
      expect((await read(queued)).order.dispatchStatus).toBe("ISSUED");

      // A supplier pause holds that supplier only.
      recorded(await pause(manager, true, 0, supplierId));
      const supplierHeld = await authorizedOrder();
      await drain();
      expect((await read(supplierHeld)).automaticRelease?.reasons).toEqual([
        "SUPPLIER_PAUSED",
      ]);
      const audit = await storedAuditEvents(world, world.orgA);
      expect(audit.map((row) => row.action)).toEqual(
        expect.arrayContaining([
          "procurement.dispatch.pause",
          "procurement.dispatch.resume",
        ]),
      );
    });

    it("records the rule versions in force on each decision", async () => {
      const {
        admin,
        receivedOrder,
        authorizedOrder,
        organizationRule,
        supplierRule,
        drain,
        decisionRows,
      } = await setup();
      await receivedOrder();
      recorded(await organizationRule(admin, 0, "DRY_RUN"));
      await authorizedOrder();
      await drain();
      recorded(await supplierRule(admin, 0, "DRY_RUN"));
      recorded(
        await organizationRule(admin, 1, "DRY_RUN", {
          perOrderLimitMinor: 50_000,
        }),
      );
      await authorizedOrder();
      await drain();
      const rows = (await decisionRows()).sort(
        (a, b) => a.evaluatedAt - b.evaluatedAt,
      );
      expect(
        rows.map((row) => [
          row.organizationRule.version,
          row.supplierRule?.version,
          row.mode,
          row.reasons,
        ]),
      ).toEqual([
        [1, undefined, "OFF", ["SUPPLIER_RULE_OFF"]],
        [2, 1, "DRY_RUN", ["ORDER_LIMIT"]],
      ]);
      // Published versions are kept, newest first.
      expect(
        allowed(await admin.query(rules.overview, {})).organization.history.map(
          (row) => [row.version, row.perOrderLimitMinor],
        ),
      ).toEqual([
        [2, 50_000],
        [1, 100_000],
      ]);
      expect(allowed(await organizationRule(admin, 1, "DRY_RUN"))).toEqual({
        ok: false,
        code: "VERSION_CONFLICT",
      });
    });

    it("refuses to enable for anyone but the policy owner or a policy administrator, and before a dry run", async () => {
      const {
        admin,
        manager,
        organizationRule,
        supplierRule,
        receivedOrder,
        authorizedOrder,
        drain,
      } = await setup();
      await receivedOrder();
      expect(allowed(await organizationRule(admin, 0, "ENABLED"))).toEqual({
        ok: false,
        code: "DRY_RUN_REQUIRED",
      });
      recorded(await organizationRule(manager, 0, "DRY_RUN"));
      recorded(await supplierRule(manager, 0, "DRY_RUN"));
      expect(allowed(await organizationRule(manager, 1, "ENABLED"))).toEqual({
        ok: false,
        code: "ENABLE_NOT_ALLOWED",
      });
      expect(allowed(await supplierRule(manager, 1, "ENABLED"))).toEqual({
        ok: false,
        code: "ENABLE_NOT_ALLOWED",
      });
      expect(allowed(await manager.query(rules.overview, {}))).toMatchObject({
        canEnable: false,
      });
      for (const result of [
        await organizationRule(admin, 1, "ENABLED"),
        await supplierRule(admin, 1, "ENABLED"),
      ])
        expect(allowed(result)).toEqual({
          ok: false,
          code: "DRY_RUN_REQUIRED",
        });
      await authorizedOrder();
      await drain();
      expect(
        allowed(
          await organizationRule(admin, 1, "ENABLED", {
            dailyLimitMinor: 200_000,
          }),
        ),
      ).toEqual({ ok: false, code: "DRY_RUN_REQUIRED" });
      recorded(await supplierRule(admin, 1, "ENABLED"));
      recorded(await organizationRule(admin, 1, "ENABLED"));
      expect(
        allowed(
          await organizationRule(admin, 2, "ENABLED", {
            dailyLimitMinor: 200_000,
          }),
        ),
      ).toEqual({ ok: false, code: "DRY_RUN_REQUIRED" });
      // Turning it down is always open to the release manager.
      recorded(await supplierRule(manager, 2, "DRY_RUN"));
      // The release manager cannot edit suppliers.
      expect(await manager.query(policy.overview, {})).toMatchObject({
        ok: false,
      });
    });

    it("records one decision per revision and holds when rules changed before evaluation", async () => {
      const {
        world,
        admin,
        supplierId,
        receivedOrder,
        authorizedOrder,
        organizationRule,
        supplierRule,
        decisionRows,
        drain,
        read,
        ledgerRows,
      } = await setup();
      await receivedOrder();
      const orgRule = recorded(await organizationRule(admin, 0, "DRY_RUN"));
      const ownRule = recorded(await supplierRule(admin, 0, "DRY_RUN"));
      const replayed = await authorizedOrder();
      await drain();
      const orgRuleId = orgRule as GenericId<"procurementReleaseRules">;
      const supplierRuleId = ownRule as GenericId<"procurementReleaseRules">;
      await world.t.mutation(internal.procurement.autoRelease.evaluate, {
        orderId: replayed,
        revision: 1,
        organizationRuleId: orgRuleId,
        supplierRuleId,
      });
      expect((await ledgerRows())[0]?.simulatedMinor).toBe(60_000);
      expect(await decisionRows()).toHaveLength(1);
      const stale = await authorizedOrder([gloves], supplierId);
      recorded(await organizationRule(admin, 1, "ENABLED"));
      recorded(await supplierRule(admin, 1, "ENABLED"));
      await drain();
      expect((await read(stale)).automaticRelease).toMatchObject({
        outcome: "HELD",
        reasons: expect.arrayContaining(["RELEASE_RULE_CHANGED"]),
        organizationRuleVersion: 1,
        supplierRuleVersion: 1,
      });
      expect(fake.attempts).toHaveLength(1);
    });

    it("rechecks the authorizer's grant before a queued automatic claim", async () => {
      const {
        world,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        ledgerRows,
        dispatchRows,
      } = await setup();
      await receivedOrder();
      await enable();
      const orderId = await authorizedOrder();
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      await world.t.run(async (ctx) => {
        const owner = (await ctx.db.query("users").collect()).find(
          (row) => row.clerkUserId === "user_buyer",
        )!;
        const membership = (await ctx.db.query("memberships").collect()).find(
          (row) => row.userId === owner._id,
        )!;
        const grants = (await ctx.db.query("membershipRoles").collect()).filter(
          (row) => row.membershipId === membership._id,
        );
        for (const grant of grants) await ctx.db.delete(grant._id);
      });
      await drain();
      expect(
        (await dispatchRows()).find((row) => row.orderId === orderId),
      ).toMatchObject({
        failureCode: "RELEASER_UNAUTHORIZED",
        automatic: { reservation: "RELEASED" },
      });
      expect((await ledgerRows())[0]?.reservedMinor).toBe(0);
      expect(fake.attempts).toHaveLength(1);
    });

    it("retains an acknowledged uncertain cancellation's budget through late provider acceptance", async () => {
      const {
        world,
        buyer,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        ledgerRows,
        dispatchRows,
      } = await setup();
      await receivedOrder();
      await enable();
      fake.script.push("TIMEOUT");
      const orderId = await authorizedOrder();
      await drain();
      const row = (await dispatchRows()).find(
        (row) => row.orderId === orderId,
      )!;
      recorded(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "cancel-unknown",
          orderId,
          expectedRevision: 1,
        }),
      );
      const canceled = (await dispatchRows()).find(
        (item) => item._id === row._id,
      )!;
      recorded(
        await buyer.mutation(dispatch.acknowledge, {
          requestId: "acknowledge-unknown",
          dispatchId: canceled._id,
          expectedVersion: canceled.version,
          note: "Following up with supplier",
        }),
      );
      const other = await authorizedOrder();
      await drain();
      expect((await read(other)).automaticRelease?.reasons).toEqual([
        "DAILY_LIMIT",
      ]);
      const attempt = row.attempts[0]!;
      await world.t.mutation(internal.procurement.dispatch.settle, {
        dispatchId: row._id,
        leaseId: attempt.leaseId,
        version: attempt.claimVersion,
        outcome: { kind: "ACCEPTED" },
      });
      expect(
        (await dispatchRows()).find((item) => item._id === row._id),
      ).toMatchObject({
        state: "CANCELED",
        conflict: "ACCEPTED_AFTER_CANCEL",
        automatic: { reservation: "KEPT" },
      });
      expect((await ledgerRows())[0]?.reservedMinor).toBe(60_000);
    });

    it("holds when the contact email changes, since the new address is unverified", async () => {
      const {
        admin,
        supplierId,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
        dispatchRows,
      } = await setup();
      await receivedOrder();
      await enable();
      const supplier = allowed(await admin.query(policy.overview, {}))
        .suppliers[0]!;
      recorded(
        await admin.mutation(policy.saveSupplier, {
          requestId: "new-email",
          supplierId,
          expectedVersion: supplier.version,
          name: supplier.name,
          currency: "THB",
          status: "ACTIVE",
          contactEmail: "orders@siam.example",
        }),
      );
      const after = allowed(await admin.query(rules.overview, {})).suppliers[0];
      expect(after).toMatchObject({
        contactEmailVerified: false,
        dispatchOptIn: true,
      });
      expect(after).not.toHaveProperty("contactEmail");
      const orderId = await authorizedOrder();
      await drain();
      expect((await read(orderId)).automaticRelease).toMatchObject({
        outcome: "HELD",
        reasons: ["RECIPIENT_UNVERIFIED"],
      });
      expect(
        (await dispatchRows()).filter((row) => row.orderId === orderId),
      ).toEqual([]);
    });

    it("holds an order if its verified recipient changed after authorization", async () => {
      const {
        admin,
        supplierId,
        receivedOrder,
        enable,
        authorizedOrder,
        drain,
        read,
      } = await setup();
      await receivedOrder();
      await enable();
      const orderId = await authorizedOrder();
      recorded(
        await admin.mutation(policy.saveSupplier, {
          requestId: "verified-replacement",
          supplierId,
          expectedVersion: 1,
          name: "Siam Safety",
          currency: "THB",
          status: "ACTIVE",
          contactEmail: "new@siam.example",
          contactEmailVerified: true,
        }),
      );
      await drain();
      expect((await read(orderId)).automaticRelease).toMatchObject({
        outcome: "HELD",
        reasons: ["RECIPIENT_CHANGED"],
      });
      expect(fake.attempts).toHaveLength(1);
    });

    it("finds suppliers beyond the default directory and can pause them", async () => {
      const { world, admin, manager, supplierId, pause } = await setup();
      await world.t.run(async (ctx) => {
        const supplier = (await ctx.db.get(
          supplierId as GenericId<"procurementSuppliers">,
        ))!;
        for (let i = 0; i < 100; i += 1) {
          const name = `Other supplier ${i}`;
          await ctx.db.insert("procurementSuppliers", {
            orgId: supplier.orgId,
            name,
            normalizedName: name.toLowerCase(),
            status: supplier.status,
            currency: supplier.currency,
            version: 1,
            updatedByUserId: supplier.updatedByUserId,
            createdByUserId: supplier.createdByUserId,
            createdAt: supplier.createdAt,
            updatedAt: supplier.updatedAt,
          });
        }
      });
      expect(
        allowed(await manager.query(rules.overview, {})).suppliers,
      ).toHaveLength(100);
      const args = { supplierNamePrefix: " SIAM sa " };
      expect(
        allowed(await manager.query(rules.overview, args)).suppliers,
      ).toMatchObject([{ supplierId }]);
      expect(
        allowed(await admin.query(policy.overview, args)).suppliers,
      ).toMatchObject([{ supplierId }]);
      recorded(await pause(manager, true, 0, supplierId));
      expect(
        allowed(await manager.query(rules.overview, args)).suppliers,
      ).toMatchObject([{ pause: { paused: true } }]);
    });

    it("holds a supplier without dispatch opt-in and a changed rule stops a queued send", async () => {
      const {
        world,
        admin,
        supplierId,
        enable,
        receivedOrder,
        authorizedOrder,
        read,
        organizationRule,
        ledgerRows,
      } = await setup();
      await receivedOrder();
      await enable();
      // Evaluate, then change the rule before the worker claims the send.
      const orderId = await authorizedOrder();
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      expect((await read(orderId)).automaticRelease?.outcome).toBe("QUEUED");
      recorded(await organizationRule(admin, 2, "DRY_RUN"));
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      expect((await read(orderId)).deliveries?.[0]).toMatchObject({
        state: "FAILED",
        failureCode: "RELEASE_RULE_CHANGED",
      });
      expect(fake.attempts).toHaveLength(1);
      expect((await ledgerRows())[0]?.reservedMinor).toBe(0);

      const supplier = allowed(await admin.query(policy.overview, {}))
        .suppliers[0]!;
      recorded(
        await admin.mutation(policy.saveSupplier, {
          requestId: "opt-out",
          supplierId,
          expectedVersion: supplier.version,
          name: supplier.name,
          currency: "THB",
          status: "ACTIVE",
          contactEmail: "po@siam.example",
          dispatchOptIn: false,
        }),
      );
      expect(
        allowed(await admin.query(policy.overview, {})).suppliers[0],
      ).toMatchObject({ contactEmailVerified: true });
      expect(
        allowed(await admin.query(policy.overview, {})).suppliers[0]
          ?.dispatchOptIn,
      ).toBeUndefined();
      const optedOut = await authorizedOrder();
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      expect((await read(optedOut)).automaticRelease).toMatchObject({
        mode: "DRY_RUN",
        outcome: "HELD",
        reasons: ["SUPPLIER_NOT_OPTED_IN", "DAILY_LIMIT"],
        organizationRuleVersion: 3,
      });
    });

    it("a supplier that opts out after queuing is never sent the automatic order", async () => {
      const {
        world,
        admin,
        supplierId,
        enable,
        receivedOrder,
        authorizedOrder,
        read,
        ledgerRows,
      } = await setup();
      await receivedOrder();
      await enable();
      const orderId = await authorizedOrder();
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      expect((await read(orderId)).automaticRelease?.outcome).toBe("QUEUED");
      const supplier = allowed(await admin.query(policy.overview, {}))
        .suppliers[0]!;
      recorded(
        await admin.mutation(policy.saveSupplier, {
          requestId: "opt-out-queued",
          supplierId,
          expectedVersion: supplier.version,
          name: supplier.name,
          currency: "THB",
          status: "ACTIVE",
          contactEmail: "po@siam.example",
          dispatchOptIn: false,
        }),
      );
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      expect((await read(orderId)).deliveries?.[0]).toMatchObject({
        state: "FAILED",
        failureCode: "SUPPLIER_NOT_OPTED_IN",
      });
      expect(fake.attempts).toHaveLength(1);
      expect((await ledgerRows())[0]?.reservedMinor).toBe(0);
    });

    it("keeps rules, decisions and pauses inside one organization, and a disabled organization sees nothing", async () => {
      const {
        world,
        admin,
        buyer,
        foreign,
        supplierId,
        enable,
        receivedOrder,
        authorizedOrder,
        drain,
        read,
      } = await setup();
      await receivedOrder();
      await enable(500_000);
      const orderId = await authorizedOrder();
      await drain();
      // The same administrator in another organization sees only that one.
      await world.t.mutation(provision.enableForOrganization, {
        orgId: world.orgB,
      });
      expect(allowed(await foreign.query(rules.overview, {}))).toMatchObject({
        organization: { history: [], pause: { paused: false } },
        suppliers: [],
      });
      expect(allowed(await foreign.query(rules.decisions, {}))).toEqual({
        items: [],
        isDone: true,
      });
      for (const outcome of [
        await foreign.mutation(rules.setPause, {
          requestId: "foreign-pause",
          supplierId,
          paused: true,
          expectedVersion: 0,
        }),
        await foreign.mutation(rules.publishRule, {
          requestId: "foreign-rule",
          supplierId,
          expectedVersion: 0,
          mode: "DRY_RUN",
          perOrderLimitMinor: 1000,
        }),
      ])
        expect(allowed(outcome)).toEqual({
          ok: false,
          code: "REFERENCE_NOT_FOUND",
          field: "supplierId",
        });
      expect(allowed(await foreign.query(orders.get, { orderId }))).toBeNull();
      // Org B's own pause leaves org A sending.
      recorded(
        await foreign.mutation(rules.setPause, {
          requestId: "foreign-org-pause",
          paused: true,
          expectedVersion: 0,
        }),
      );
      expect(
        allowed(await admin.query(rules.overview, {})).organization.pause
          .paused,
      ).toBe(false);
      expect((await read(orderId)).automaticRelease?.outcome).toBe("QUEUED");

      // A queued automatic send of an organization that is then disabled is never sent.
      const later = await authorizedOrder();
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
      await world.t.mutation(provision.disableForOrganization, {
        orgId: world.orgA,
      });
      for (const outcome of [
        await admin.query(rules.overview, {}),
        await admin.query(rules.decisions, {}),
        await buyer.query(orders.get, { orderId }),
        await admin.mutation(rules.setPause, {
          requestId: "disabled-pause",
          supplierId,
          paused: true,
          expectedVersion: 0,
        }),
      ])
        expect(outcome).toMatchObject({
          ok: false,
          denial: { code: "AUTHORIZATION_DENIED" },
        });
      const attempts = fake.attempts.length;
      await drain();
      expect(fake.attempts).toHaveLength(attempts);
      const row = await world.t.run((ctx) =>
        ctx.db
          .query("procurementDispatches")
          .collect()
          .then((rows) => rows.find((item) => item.orderId === later)),
      );
      expect(row).toMatchObject({
        state: "FAILED",
        failureCode: "RELEASER_UNAUTHORIZED",
        automatic: { reservation: "RELEASED" },
      });
    });
  },
);

/** Make a member warehouse-scoped to exactly one warehouse. */
async function scopeTo(
  world: ConvexTenantWorld,
  clerkUserId: string,
  warehouseId: GenericId<"warehouses">,
) {
  await world.t.run(async ({ db }) => {
    const user = await db
      .query("users")
      .filter((q) => q.eq(q.field("clerkUserId"), clerkUserId))
      .unique();
    const membership = await db
      .query("memberships")
      .filter((q) =>
        q.and(
          q.eq(q.field("userId"), user!._id),
          q.eq(q.field("orgId"), world.orgA),
        ),
      )
      .unique();
    await db.patch(membership!._id, { scopeMode: "WAREHOUSE_SCOPED" });
    const granted = await db
      .query("membershipWarehouses")
      .filter((q) => q.eq(q.field("membershipId"), membership!._id))
      .collect();
    for (const row of granted) await db.delete(row._id);
    await db.insert("membershipWarehouses", {
      orgId: world.orgA,
      membershipId: membership!._id,
      warehouseId,
    });
  });
}

describe(
  "automatic release reads by warehouse scope",
  { timeout: 60_000 },
  () => {
    it("limits the decision log to the release manager's warehouse scope", async () => {
      const {
        world,
        admin,
        manager,
        organizationRule,
        supplierRule,
        authorizedOrder,
        drain,
        decisionRows,
      } = await setup();
      await scopeTo(world, "user_release_manager", world.warehouses.bravoA);
      recorded(await organizationRule(admin, 0, "DRY_RUN"));
      recorded(await supplierRule(admin, 0, "DRY_RUN"));
      const orderId = await authorizedOrder();
      await drain();
      expect(await decisionRows()).toMatchObject([{ orderId }]);
      expect(allowed(await manager.query(rules.decisions, {}))).toEqual({
        items: [],
        isDone: true,
      });
      await scopeTo(world, "user_release_manager", world.warehouses.alphaA);
      expect(
        allowed(await manager.query(rules.decisions, {})).items,
      ).toMatchObject([{ orderId }]);
    });

    it("leaves a repeat-order basis at another warehouse out of the decision explanation", async () => {
      const {
        world,
        admin,
        manager,
        receivedOrder,
        authorizedOrder,
        organizationRule,
        supplierRule,
        drain,
      } = await setup();
      const basis = await receivedOrder();
      // The earlier order delivered to BRAVO; repeat matching is per supplier.
      await world.t.run(async ({ db }) => {
        await db.patch(db.normalizeId("procurementOrders", basis)!, {
          destinationWarehouseId: world.warehouses.bravoA,
        });
      });
      recorded(await organizationRule(admin, 0, "DRY_RUN"));
      recorded(await supplierRule(admin, 0, "DRY_RUN"));
      const repeat = await authorizedOrder();
      await drain();
      const decision = (viewer: typeof manager) =>
        viewer
          .query(rules.decisions, {})
          .then((result) =>
            allowed(result).items.find((row) => row.orderId === repeat),
          );
      // An organization-wide manager sees the whole explanation.
      expect(await decision(manager)).toMatchObject({
        outcome: "WOULD_RELEASE",
        basis: [{ lineKey: "L1", orderId: basis }],
      });
      await scopeTo(world, "user_release_manager", world.warehouses.alphaA);
      expect(await decision(manager)).toMatchObject({
        outcome: "WOULD_RELEASE",
        basis: [],
      });
      // The fixture administrator reaches ALPHA only, on the order too.
      expect(
        allowed(await admin.query(orders.get, { orderId: repeat }))
          ?.automaticRelease,
      ).toMatchObject({ outcome: "WOULD_RELEASE", basis: [] });
    });
  },
);
