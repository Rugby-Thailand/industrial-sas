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
const worker = internal.procurement.dispatchWorker;
const provision = internal.procurement.provision;

const modules = {
  "../convex/procurement/approvals.ts": () =>
    import("../../convex/procurement/approvals"),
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
  "../convex/procurement/requests.ts": () =>
    import("../../convex/procurement/requests"),
};

const OK = { ok: true, replayed: false } as const;

function allowed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error("Expected an authorized purchasing call");
  return result.value;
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

/** Make a member warehouse-scoped to exactly these warehouses. */
async function scopeMember(
  world: ConvexTenantWorld,
  userId: GenericId<"users">,
  warehouseIds: readonly GenericId<"warehouses">[],
) {
  await world.t.run(async ({ db }) => {
    const membership = await db
      .query("memberships")
      .withIndex("by_orgId_status_userId", (query) =>
        query
          .eq("orgId", world.orgA)
          .eq("status", "ACTIVE")
          .eq("userId", userId),
      )
      .unique();
    await db.patch(membership!._id, { scopeMode: "WAREHOUSE_SCOPED" });
    const granted = await db
      .query("membershipWarehouses")
      .withIndex("by_orgId_membershipId_warehouseId", (query) =>
        query.eq("orgId", world.orgA).eq("membershipId", membership!._id),
      )
      .collect();
    for (const row of granted) await db.delete(row._id);
    for (const warehouseId of warehouseIds)
      await db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId: membership!._id,
        warehouseId,
      });
  });
}

const gloves = {
  description: "Nitrile gloves",
  quantityUnits: 60,
  quantityScale: 0,
  unit: "box",
  unitPriceMinor: 1000,
};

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
  const buyerId = await addMember(world, "user_buyer", "PROCUREMENT_BUYER");
  await addMember(world, "user_buyer_2", "PROCUREMENT_BUYER");
  await addMember(world, "user_receiver", "PROCUREMENT_RECEIVER");
  const as = (subject: string, org = "org_fixture_a") =>
    world.t.withIdentity({ subject, org_id: org });
  const admin = as("user_fixture_a");
  const approver = as("user_approver");
  const buyer = as("user_buyer");
  const otherBuyer = as("user_buyer_2");
  const receiver = as("user_receiver");
  const foreign = as("user_fixture_a", "org_fixture_b");
  expect(
    allowed(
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
    ),
  ).toMatchObject(OK);
  const supplier = allowed(
    await admin.mutation(policy.saveSupplier, {
      requestId: "supplier",
      name: "Siam Safety",
      currency: "THB",
      status: "ACTIVE",
      contactEmail: "po@siam.example",
      contactEmailVerified: true,
    }),
  );
  if (!supplier.ok) throw new Error(supplier.code);
  let sequence = 0;
  /** An authorized draft of an approved request's lines. */
  const authorizedOrder = async (lines = [gloves]) => {
    sequence += 1;
    const key = `k${sequence}`;
    const created = allowed(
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
    if (!created.ok) throw new Error(created.code);
    allowed(
      await admin.mutation(requests.submit, {
        requestId: `submit-${key}`,
        purchaseRequestId: created.id,
        expectedVersion: 1,
      }),
    );
    allowed(
      await approver.mutation(approvals.decide, {
        requestId: `approve-${key}`,
        purchaseRequestId: created.id,
        expectedRevision: 1,
        expectedVersion: 2,
        outcome: "APPROVED",
      }),
    );
    const demand = allowed(
      await buyer.query(orders.listQueue, {}),
    ).demand.filter((row) => row.purchaseRequestId === created.id);
    const order = allowed(
      await buyer.mutation(orders.createDraft, {
        requestId: `po-${key}`,
        supplierId: supplier.id,
        sources: demand.map((row) => ({
          demandId: row.demandId,
          quantityUnits: row.approvedUnits,
        })),
      }),
    );
    if (!order.ok) throw new Error(order.code);
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: `authorize-${key}`,
          orderId: order.id,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
    return {
      orderId: order.id,
      purchaseRequestId: created.id,
      demandIds: demand.map((line) => line.demandId),
    };
  };
  const read = async (orderId: string) =>
    allowed(await buyer.query(orders.get, { orderId }))!;
  const release = (
    requestId: string,
    orderId: string,
    expectedRevision = 1,
    actor = buyer,
  ) =>
    actor.mutation(dispatch.release, { requestId, orderId, expectedRevision });
  const delivery = async (orderId: string) => {
    const detail = await read(orderId);
    const current = detail.deliveries?.find(
      (row) =>
        row.revision ===
        (detail.order.dispatchStatus === "ISSUED"
          ? detail.order.issuedRevision
          : detail.order.revision),
    );
    if (current === undefined) throw new Error("No delivery yet");
    return current;
  };
  const exceptions = async (actor = buyer) =>
    allowed(await actor.query(dispatch.listExceptions, {})).items;
  // Finish each due batch before moving the clock to a watchdog.
  const drain = async () => {
    for (let batch = 0; vi.getTimerCount() > 0; batch += 1) {
      if (batch === 20) throw new Error("Dispatch jobs did not settle");
      vi.advanceTimersToNextTimer();
      await world.t.finishInProgressScheduledFunctions();
    }
  };
  const dispatchRows = () =>
    world.t.run((ctx) => ctx.db.query("procurementDispatches").collect());
  return {
    world,
    admin,
    buyer,
    buyerId,
    otherBuyer,
    receiver,
    foreign,
    supplierId: supplier.id,
    authorizedOrder,
    read,
    release,
    delivery,
    exceptions,
    drain,
    dispatchRows,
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
  vi.unstubAllGlobals();
});

describe("supplier dispatch from 360", () => {
  it("queues a release, delivers the frozen revision once and issues it on provider acceptance", async () => {
    const { world, buyer, authorizedOrder, read, release, delivery, drain } =
      await setup();
    const { orderId, purchaseRequestId } = await authorizedOrder();
    const released = allowed(await release("release-1", orderId));
    expect(released).toMatchObject(OK);
    // Release means queued, not issued.
    expect((await read(orderId)).order).toMatchObject({
      dispatchStatus: "NOT_SENT",
      nextAction: "SEND",
      delivery: { state: "QUEUED", nextAction: "WAIT" },
    });
    expect(fake.attempts).toEqual([]);

    await drain();
    expect(fake.delivered.size).toBe(1);
    expect(fake.attempts).toHaveLength(1);
    const [message] = fake.attempts;
    expect(message).toMatchObject({
      to: "po@siam.example",
      document: {
        number: "PO-000001",
        revision: 1,
        destination: "Warehouse ALPHA",
        totalMinor: 60000,
        lines: [{ lineKey: "L1", quantityUnits: 60 }],
      },
    });
    expect(message!.document.lines[0]).not.toHaveProperty("sources");
    const detail = await read(orderId);
    expect(detail.order).toMatchObject({
      dispatchStatus: "ISSUED",
      issuedRevision: 1,
      receivingStatus: "AWAITING",
      nextAction: "AWAIT_RECEIPT",
      delivery: { state: "ACCEPTED", nextAction: "NONE" },
    });
    expect(detail.revisions[0]!.issued).toMatchObject({
      method: "PROVIDER",
      channel: "EMAIL",
      recipient: "po@siam.example",
      recordedBy: expect.objectContaining({ name: "user_buyer" }),
    });
    expect(await delivery(orderId)).toMatchObject({
      state: "ACCEPTED",
      method: "PROVIDER",
      attempts: [{ number: 1, outcome: "ACCEPTED" }],
      ownedByViewer: true,
    });
    expect(
      allowed(await buyer.query(orders.requestSourcing, { purchaseRequestId }))
        ?.lines[0],
    ).toMatchObject({ orderedUnits: 60, openUnits: 0 });
    expect(await storedAuditEvents(world, world.orgA)).toContainEqual(
      expect.objectContaining({
        actorKind: "SYSTEM",
        action: "procurement.order.dispatchAccepted",
        entityId: orderId,
      }),
    );
  });

  it("leaves the order unissued after a transport failure and retries the same revision only for its owner", async () => {
    const {
      buyer,
      otherBuyer,
      authorizedOrder,
      read,
      release,
      delivery,
      exceptions,
      drain,
    } = await setup();
    const { orderId, purchaseRequestId } = await authorizedOrder();
    fake.script.push("REJECT");
    allowed(await release("release-1", orderId));
    await drain();
    expect((await read(orderId)).order).toMatchObject({
      dispatchStatus: "NOT_SENT",
      delivery: { state: "FAILED", nextAction: "RETRY" },
    });
    expect(fake.delivered.size).toBe(0);
    // The reservation is still held, not converted to ordered.
    expect(
      allowed(await buyer.query(orders.requestSourcing, { purchaseRequestId }))
        ?.lines[0],
    ).toMatchObject({ orderedUnits: 0, openUnits: 0 });
    const failed = await delivery(orderId);
    expect(failed).toMatchObject({
      failureCode: "RECIPIENT_REJECTED",
      attempts: [{ outcome: "FAILED", code: "RECIPIENT_REJECTED" }],
    });
    expect(await exceptions()).toEqual([
      expect.objectContaining({
        dispatchId: failed.dispatchId,
        orderNumber: "PO-000001",
        state: "FAILED",
        nextAction: "RETRY",
      }),
    ]);
    expect(await exceptions(otherBuyer)).toEqual([]);
    const retry = (actor: typeof buyer, requestId: string, version: number) =>
      actor.mutation(dispatch.retry, {
        requestId,
        dispatchId: failed.dispatchId,
        expectedVersion: version,
      });
    expect(
      allowed(await retry(otherBuyer, "retry-other", failed.version)),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(
      allowed(await retry(buyer, "retry-stale", failed.version - 1)),
    ).toEqual({ ok: false, code: "STALE_REVISION" });
    expect(allowed(await retry(buyer, "retry", failed.version))).toMatchObject(
      OK,
    );
    expect(
      allowed(await retry(buyer, "retry-again", failed.version + 1)),
    ).toEqual({ ok: false, code: "NOT_RETRYABLE" });
    await drain();
    expect(fake.attempts.map((row) => row.idempotencyKey)).toEqual([
      fake.attempts[0]!.idempotencyKey,
      fake.attempts[0]!.idempotencyKey,
    ]);
    expect(fake.delivered.size).toBe(1);
    expect((await read(orderId)).order).toMatchObject({
      dispatchStatus: "ISSUED",
      issuedRevision: 1,
    });
    expect(await exceptions()).toEqual([]);
  });

  it("lets another releaser recover an orphaned dispatch without moving its release replay identity", async () => {
    const {
      world,
      buyerId,
      otherBuyer,
      authorizedOrder,
      release,
      exceptions,
      drain,
    } = await setup();
    const { orderId } = await authorizedOrder();
    const released = allowed(await release("release-1", orderId));
    if (!released.ok) throw new Error(released.code);
    await world.t.run(async (ctx) => {
      await ctx.db.patch(buyerId, { status: "DEACTIVATED" });
      const role = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "PROCUREMENT_BUYER"),
        )
        .unique();
      const sourcing = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("roleId", role!._id)
            .eq("permissionCode", "procurement.sourcing.manage"),
        )
        .unique();
      await ctx.db.delete(sourcing!._id);
    });
    expect((await otherBuyer.query(orders.listQueue, {})).ok).toBe(false);
    await drain();
    expect(fake.attempts).toHaveLength(0);
    expect(await exceptions(otherBuyer)).toEqual([
      expect.objectContaining({ failureCode: "RELEASER_UNAUTHORIZED" }),
    ]);
    const detail = allowed(
      await otherBuyer.query(orders.getForRelease, { orderId }),
    )!;
    const orphan = detail.deliveries![0]!;
    expect(orphan).toMatchObject({
      state: "FAILED",
      ownedByViewer: false,
      recoverableByViewer: true,
    });
    expect(
      allowed(
        await otherBuyer.mutation(dispatch.retry, {
          requestId: "recover",
          dispatchId: released.id,
          expectedVersion: orphan.version,
        }),
      ),
    ).toMatchObject(OK);
    await drain();
    expect(fake.attempts).toHaveLength(1);
    expect(
      allowed(await otherBuyer.query(orders.getForRelease, { orderId }))
        ?.deliveries?.[0],
    ).toMatchObject({ state: "ACCEPTED", ownedByViewer: true });
    await world.t.run((ctx) => ctx.db.patch(buyerId, { status: "ACTIVE" }));
    expect(allowed(await release("release-1", orderId))).toEqual({
      ok: true,
      id: released.id,
      replayed: true,
    });
  });

  it("recovers a timeout after provider acceptance to the same revision without a second send", async () => {
    const {
      buyer,
      authorizedOrder,
      read,
      release,
      delivery,
      exceptions,
      drain,
    } = await setup();
    const { orderId } = await authorizedOrder();
    fake.script.push("TIMEOUT_AFTER_ACCEPT");
    allowed(await release("release-1", orderId));
    await drain();
    const unknown = await delivery(orderId);
    expect(unknown).toMatchObject({
      state: "UNKNOWN",
      uncertain: true,
      nextAction: "RECONCILE",
    });
    expect((await read(orderId)).order.dispatchStatus).toBe("NOT_SENT");
    expect(await exceptions()).toEqual([
      expect.objectContaining({ nextAction: "RECONCILE" }),
    ]);
    // Nothing may send again or change the revision while it is unresolved.
    expect(
      allowed(
        await buyer.mutation(dispatch.retry, {
          requestId: "retry",
          dispatchId: unknown.dispatchId,
          expectedVersion: unknown.version,
        }),
      ),
    ).toEqual({ ok: false, code: "RECONCILE_REQUIRED" });
    expect(allowed(await release("release-2", orderId))).toEqual({
      ok: false,
      code: "ALREADY_RELEASED",
    });
    const revision = (await read(orderId)).revisions[0]!;
    expect(
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: "revise",
          orderId,
          expectedRevision: 1,
          terms: { paymentTerms: "30 days" },
          lines: revision.lines.map((line) => ({
            lineKey: line.lineKey,
            unitPriceMinor: line.unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
            sources: line.sources.map((source) => ({
              allocationId: source.allocationId,
              quantityUnits: source.quantityUnits,
            })),
          })),
        }),
      ),
    ).toEqual({ ok: false, code: "DISPATCH_UNRESOLVED" });

    expect(
      allowed(
        await buyer.mutation(dispatch.reconcile, {
          requestId: "reconcile",
          dispatchId: unknown.dispatchId,
          expectedVersion: unknown.version,
        }),
      ),
    ).toMatchObject(OK);
    await drain();
    expect(fake.attempts).toHaveLength(1);
    expect(fake.delivered.size).toBe(1);
    expect((await read(orderId)).order).toMatchObject({
      dispatchStatus: "ISSUED",
      issuedRevision: 1,
      delivery: { state: "ACCEPTED" },
    });
    expect(await delivery(orderId)).toMatchObject({
      lastCheck: { outcome: "ACCEPTED" },
      attempts: [{ number: 1, outcome: "UNKNOWN" }],
    });
    expect(await exceptions()).toEqual([]);
  });

  it("does not resend an expired claim after a missing provider record and accepts a late definitive failure", async () => {
    const { world, buyer, authorizedOrder, read, release, delivery, drain } =
      await setup();
    const { orderId } = await authorizedOrder();
    const released = allowed(await release("release-1", orderId));
    if (!released.ok) throw new Error(released.code);
    // A worker claims and then stops before calling the provider.
    const abandoned = await world.t.mutation(
      internal.procurement.dispatch.claim,
      {
        dispatchId: released.id,
        queuedVersion: 1,
      },
    );
    expect(abandoned).not.toBeNull();
    expect(
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "cancel-in-flight",
          orderId,
          expectedRevision: 1,
        }),
      ),
    ).toEqual({ ok: false, code: "DISPATCH_IN_PROGRESS" });
    await drain();
    expect(fake.attempts).toEqual([]);
    const expired = await delivery(orderId);
    expect(expired).toMatchObject({
      state: "UNKNOWN",
      failureCode: "LEASE_EXPIRED",
      attempts: [{ number: 1, outcome: "UNKNOWN", code: "LEASE_EXPIRED" }],
    });
    allowed(
      await buyer.mutation(dispatch.reconcile, {
        requestId: "reconcile",
        dispatchId: expired.dispatchId,
        expectedVersion: expired.version,
      }),
    );
    await drain();
    const absent = await delivery(orderId);
    expect(absent).toMatchObject({
      state: "UNKNOWN",
      nextAction: "RECONCILE",
      lastCheck: { outcome: "NOT_FOUND" },
    });
    const retry = async (requestId: string, expectedVersion: number) =>
      allowed(
        await buyer.mutation(dispatch.retry, {
          requestId,
          dispatchId: absent.dispatchId,
          expectedVersion,
        }),
      );
    expect(await retry("retry-too-early", absent.version)).toEqual({
      ok: false,
      code: "RECONCILE_REQUIRED",
    });
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "manual-too-early",
          orderId,
          expectedRevision: 1,
          channel: "EMAIL",
          recipient: "po@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Recorded outside 360",
        }),
      ),
    ).toEqual({ ok: false, code: "RECONCILE_REQUIRED" });
    expect(fake.attempts).toHaveLength(0);

    await world.t.mutation(internal.procurement.dispatch.settle, {
      dispatchId: released.id,
      leaseId: abandoned!.leaseId,
      version: abandoned!.version,
      outcome: { kind: "FAILED", code: "LATE_REJECTION" },
    });
    const failed = await delivery(orderId);
    expect(failed).toMatchObject({
      state: "FAILED",
      nextAction: "RETRY",
      attempts: [{ outcome: "FAILED", code: "LATE_REJECTION" }],
    });
    expect(await retry("retry", failed.version)).toMatchObject(OK);
    await drain();
    expect(fake.attempts).toHaveLength(1);
    expect((await read(orderId)).order).toMatchObject({
      dispatchStatus: "ISSUED",
      issuedRevision: 1,
    });
  });

  it("lets only one of two concurrent claims send", async () => {
    const { world, authorizedOrder, read, release, drain } = await setup();
    const { orderId } = await authorizedOrder();
    const released = allowed(await release("release-1", orderId));
    if (!released.ok) throw new Error(released.code);
    const [first, second] = await Promise.all([
      world.t.mutation(internal.procurement.dispatch.claim, {
        dispatchId: released.id,
        queuedVersion: 1,
      }),
      world.t.mutation(internal.procurement.dispatch.claim, {
        dispatchId: released.id,
        queuedVersion: 1,
      }),
    ]);
    expect([first, second].filter((claim) => claim !== null)).toHaveLength(1);
    // Two workers racing through the provider path send once.
    const other = await authorizedOrder();
    const next = allowed(await release("release-2", other.orderId));
    if (!next.ok) throw new Error(next.code);
    await Promise.all([
      world.t.action(worker.deliver, { dispatchId: next.id, queuedVersion: 1 }),
      world.t.action(worker.deliver, { dispatchId: next.id, queuedVersion: 1 }),
    ]);
    await drain();
    expect(
      fake.attempts.filter(
        (message) => message.document.number === "PO-000002",
      ),
    ).toHaveLength(1);
    expect((await read(other.orderId)).order.dispatchStatus).toBe("ISSUED");
    expect((await read(orderId)).order.dispatchStatus).toBe("NOT_SENT");
  });

  it("never creates two sends from a duplicate or expired release request ID", async () => {
    const { world, otherBuyer, authorizedOrder, release, drain, dispatchRows } =
      await setup();
    const { orderId } = await authorizedOrder();
    const first = allowed(await release("release-1", orderId));
    if (!first.ok) throw new Error(first.code);
    expect(allowed(await release("release-1", orderId))).toEqual({
      ok: true,
      id: first.id,
      replayed: true,
    });
    await world.t.run(async (ctx) => {
      const receipt = await ctx.db
        .query("idempotencyRecords")
        .withIndex("by_orgId_operation_requestId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("operation", "procurement.order.release")
            .eq("requestId", "release-1"),
        )
        .unique();
      await ctx.db.patch(receipt!._id, { expiresAt: 0 });
    });
    // An expired receipt still replays from the durable send intent.
    expect(allowed(await release("release-1", orderId))).toEqual({
      ok: true,
      id: first.id,
      replayed: true,
    });
    expect(allowed(await release("release-1", orderId, 1, otherBuyer))).toEqual(
      { ok: false, code: "REQUEST_ARGUMENT_CONFLICT" },
    );
    // A fresh request ID for the same revision is a second business event.
    expect(allowed(await release("release-2", orderId))).toEqual({
      ok: false,
      code: "ALREADY_RELEASED",
    });
    await drain();
    expect(allowed(await release("release-3", orderId))).toEqual({
      ok: false,
      code: "ALREADY_ISSUED",
    });
    expect(await dispatchRows()).toHaveLength(1);
    expect(fake.attempts).toHaveLength(1);
  });

  it("finalizes manual-send evidence and provider acceptance identically", async () => {
    const {
      buyer,
      authorizedOrder,
      read,
      release,
      delivery,
      exceptions,
      drain,
    } = await setup();
    const sent = await authorizedOrder();
    const manual = await authorizedOrder();
    allowed(await release("release-provider", sent.orderId));
    await drain();
    // The manual order's provider send fails first; evidence then settles it.
    fake.script.push("REJECT");
    allowed(await release("release-manual", manual.orderId));
    await drain();
    expect((await delivery(manual.orderId)).state).toBe("FAILED");
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "manual",
          orderId: manual.orderId,
          expectedRevision: 1,
          channel: "PHONE",
          recipient: "Khun Somchai",
          sentAt: Date.now(),
          evidenceNote: "Read the order to the supplier by phone.",
        }),
      ),
    ).toMatchObject(OK);
    expect(await exceptions()).toEqual([]);
    expect(await delivery(manual.orderId)).toMatchObject({
      state: "MANUAL",
      method: "MANUAL",
      channel: "PHONE",
      recipient: "Khun Somchai",
      nextAction: "NONE",
    });
    const view = async ({
      orderId,
      purchaseRequestId,
      demandIds,
    }: {
      orderId: string;
      purchaseRequestId: string;
      demandIds: readonly string[];
    }) => {
      const detail = await read(orderId);
      const sourcing = allowed(
        await buyer.query(orders.requestSourcing, { purchaseRequestId }),
      )!;
      expect(sourcing.lines.map((line) => line.demandId)).toEqual(demandIds);
      return {
        order: {
          dispatchStatus: detail.order.dispatchStatus,
          issuedRevision: detail.order.issuedRevision,
          receivingStatus: detail.order.receivingStatus,
          nextAction: detail.order.nextAction,
        },
        receiving: detail.receiving?.lines,
        demand: sourcing.lines.map(
          ({ demandId: _demandId, orders: rows, ...line }) => ({
            ...line,
            orders: rows.map(({ orderId: _, number: __, ...row }) => row),
          }),
        ),
      };
    };
    expect(await view(manual)).toEqual(await view(sent));
    expect((await read(manual.orderId)).revisions[0]!.issued).toMatchObject({
      method: "MANUAL",
      channel: "PHONE",
    });
  });

  it("keeps the previous revision active while an amendment send is unresolved and holds conflicting receipts", async () => {
    const { buyer, receiver, authorizedOrder, read, release, delivery, drain } =
      await setup();
    const { orderId } = await authorizedOrder([
      gloves,
      { ...gloves, description: "Safety goggles", quantityUnits: 10 },
    ]);
    allowed(await release("release-1", orderId));
    await drain();
    const issued = (await read(orderId)).revisions[0]!;
    // Reduce gloves 60 → 50 and send the amendment; its outcome is unknown.
    expect(
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: "reduce",
          orderId,
          expectedRevision: 1,
          terms: {},
          lines: issued.lines.map((line, index) => ({
            lineKey: line.lineKey,
            unitPriceMinor: line.unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
            sources: line.sources.map((source) => ({
              allocationId: source.allocationId,
              quantityUnits: index === 0 ? 50 : source.quantityUnits,
            })),
          })),
        }),
      ),
    ).toMatchObject(OK);
    allowed(
      await buyer.mutation(orders.authorize, {
        requestId: "authorize-2",
        orderId,
        expectedRevision: 2,
      }),
    );
    fake.script.push("TIMEOUT");
    allowed(await release("release-2", orderId, 2));
    await drain();
    expect((await delivery(orderId)).state).toBe("UNKNOWN");
    expect((await read(orderId)).order).toMatchObject({
      revision: 2,
      issuedRevision: 1,
      dispatchStatus: "NOT_SENT",
    });
    const view = allowed(await receiver.query(receipts.get, { orderId }))!;
    expect(view).toMatchObject({ issuedRevision: 1, amendmentPending: true });
    expect(
      allowed(
        await receiver.mutation(receipts.record, {
          requestId: "receipt",
          orderId,
          expectedIssuedRevision: 1,
          receivedOn: "2026-11-20",
          deliveryReference: "DN-1",
          lines: [
            { lineKey: "L1", acceptedUnits: 20 },
            { lineKey: "L2", acceptedUnits: 10 },
          ],
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(await receiver.query(receipts.get, { orderId }))!.lines,
    ).toMatchObject([
      { lineKey: "L1", acceptedUnits: 0, reductionPending: true },
      { lineKey: "L2", acceptedUnits: 10, reductionPending: false },
    ]);
    expect(
      allowed(await buyer.query(receipts.listExceptions, {})).items,
    ).toEqual([
      expect.objectContaining({
        lineKey: "L1",
        reason: "AMENDMENT_PENDING",
        nextAction: "ISSUE_AMENDMENT",
      }),
    ]);
    // The provider definitively rejected the exact completed amendment attempt.
    fake.rejectLate(fake.attempts.at(-1)!);
    const unknown = await delivery(orderId);
    allowed(
      await buyer.mutation(dispatch.reconcile, {
        requestId: "reconcile",
        dispatchId: unknown.dispatchId,
        expectedVersion: unknown.version,
      }),
    );
    await drain();
    const absent = await delivery(orderId);
    expect(absent.state).toBe("FAILED");
    allowed(
      await buyer.mutation(dispatch.retry, {
        requestId: "retry",
        dispatchId: absent.dispatchId,
        expectedVersion: absent.version,
      }),
    );
    await drain();
    expect((await read(orderId)).order).toMatchObject({
      issuedRevision: 2,
      dispatchStatus: "ISSUED",
    });
    expect(fake.delivered.size).toBe(2);
  });

  it("raises an exception when a late acceptance conflicts with a cancellation", async () => {
    const {
      buyer,
      authorizedOrder,
      read,
      release,
      delivery,
      exceptions,
      drain,
    } = await setup();
    const { orderId, purchaseRequestId } = await authorizedOrder();
    fake.script.push("TIMEOUT");
    allowed(await release("release-1", orderId));
    await drain();
    expect(
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "cancel",
          orderId,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
    const canceled = await delivery(orderId);
    expect(canceled).toMatchObject({
      state: "CANCELED",
      uncertain: true,
      nextAction: "RECONCILE",
    });
    expect((await read(orderId)).order.status).toBe("CANCELED");
    // The provider turns out to have delivered it after all.
    fake.acceptLate(fake.attempts[0]!);
    allowed(
      await buyer.mutation(dispatch.reconcile, {
        requestId: "reconcile",
        dispatchId: canceled.dispatchId,
        expectedVersion: canceled.version,
      }),
    );
    await drain();
    const conflict = await delivery(orderId);
    expect(conflict).toMatchObject({
      state: "CANCELED",
      conflict: "ACCEPTED_AFTER_CANCEL",
      nextAction: "CONTACT_SUPPLIER",
    });
    expect(conflict.acceptedAt).toEqual(expect.any(Number));
    expect((await read(orderId)).order).toMatchObject({
      status: "CANCELED",
      dispatchStatus: "NOT_SENT",
    });
    // The canceled demand is not reordered by the late acceptance.
    expect(
      allowed(await buyer.query(orders.requestSourcing, { purchaseRequestId }))
        ?.lines[0],
    ).toMatchObject({ orderedUnits: 0, openUnits: 60 });
    expect(await exceptions()).toEqual([
      expect.objectContaining({
        conflict: "ACCEPTED_AFTER_CANCEL",
        nextAction: "CONTACT_SUPPLIER",
      }),
    ]);
    const acknowledge = (requestId: string, note: string) =>
      buyer.mutation(dispatch.acknowledge, {
        requestId,
        dispatchId: conflict.dispatchId,
        expectedVersion: conflict.version,
        note,
      });
    expect(allowed(await acknowledge("ack-blank", " "))).toEqual({
      ok: false,
      code: "FIELD_INVALID",
      field: "note",
    });
    expect(
      allowed(await acknowledge("ack", "Told the supplier PO-000001 is void.")),
    ).toMatchObject(OK);
    expect(await exceptions()).toEqual([]);
    expect((await delivery(orderId)).acknowledged).toMatchObject({
      note: "Told the supplier PO-000001 is void.",
    });
  });

  it("fails clearly when no provider is configured, without any network call", async () => {
    const { authorizedOrder, read, release, delivery, drain } = await setup();
    provider.transport = null;
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { orderId } = await authorizedOrder();
    allowed(await release("release-1", orderId));
    await drain();
    expect(fetch).not.toHaveBeenCalled();
    expect(await delivery(orderId)).toMatchObject({
      state: "FAILED",
      failureCode: "PROVIDER_NOT_CONFIGURED",
      nextAction: "SEND_MANUALLY",
    });
    expect((await read(orderId)).order.dispatchStatus).toBe("NOT_SENT");
  });

  it("releases only an authorized revision to an active, verified contact", async () => {
    const { admin, buyer, supplierId, authorizedOrder, release, drain } =
      await setup();
    const { orderId } = await authorizedOrder();
    // Changing the email drops its verification until it is confirmed again.
    const supplier = async () =>
      allowed(await admin.query(policy.overview, {})).suppliers.find(
        (row) => row.supplierId === supplierId,
      )!;
    const save = (requestId: string, fields: object) =>
      supplier().then(async (row) =>
        allowed(
          await admin.mutation(policy.saveSupplier, {
            requestId,
            supplierId,
            expectedVersion: row.version,
            name: "Siam Safety",
            currency: "THB",
            status: "ACTIVE",
            contactEmail: "po@siam.example",
            ...fields,
          }),
        ),
      );
    expect(await supplier()).toMatchObject({ contactEmailVerified: true });
    expect(await save("rename", { contactPhone: "02 000 0000" })).toMatchObject(
      OK,
    );
    expect(await supplier()).toMatchObject({ contactEmailVerified: true });
    expect(
      await save("new-email", { contactEmail: "orders@siam.example" }),
    ).toMatchObject(OK);
    expect((await supplier()).contactEmailVerified).toBeUndefined();
    expect(allowed(await release("release-unverified", orderId))).toEqual({
      ok: false,
      code: "RECIPIENT_UNVERIFIED",
    });
    expect(
      await save("verify", {
        contactEmail: "orders@siam.example",
        contactEmailVerified: true,
      }),
    ).toMatchObject(OK);
    expect(allowed(await release("release-stale", orderId, 2))).toEqual({
      ok: false,
      code: "STALE_REVISION",
    });
    expect(allowed(await release("release", orderId))).toMatchObject(OK);
    await drain();
    expect(fake.attempts[0]!.to).toBe("orders@siam.example");
    // An unauthorized draft is refused before any intent is recorded.
    const draft = await authorizedOrder();
    allowed(
      await buyer.mutation(orders.saveRevision, {
        requestId: "redraft",
        orderId: draft.orderId,
        expectedRevision: 1,
        terms: { paymentTerms: "Net 30" },
        lines: allowed(
          await buyer.query(orders.get, { orderId: draft.orderId }),
        )!.revisions[0]!.lines.map((line) => ({
          lineKey: line.lineKey,
          unitPriceMinor: line.unitPriceMinor,
          discountBasisPoints: 0,
          taxRateBasisPoints: 0,
          sources: line.sources.map((source) => ({
            allocationId: source.allocationId,
            quantityUnits: source.quantityUnits,
          })),
        })),
      }),
    );
    expect(allowed(await release("release-draft", draft.orderId, 2))).toEqual({
      ok: false,
      code: "NOT_AUTHORIZED",
    });
  });

  it("refuses a changed recipient at claim and retry without changing the delivery intent", async () => {
    const {
      admin,
      buyer,
      supplierId,
      authorizedOrder,
      release,
      delivery,
      drain,
    } = await setup();
    const { orderId } = await authorizedOrder();
    expect(allowed(await release("release-original", orderId))).toMatchObject(
      OK,
    );
    const verify = async (requestId: string, email: string) => {
      const supplier = allowed(
        await admin.query(policy.overview, {}),
      ).suppliers.find((row) => row.supplierId === supplierId)!;
      expect(
        allowed(
          await admin.mutation(policy.saveSupplier, {
            requestId,
            supplierId,
            expectedVersion: supplier.version,
            name: supplier.name,
            currency: supplier.currency,
            status: "ACTIVE",
            contactEmail: email,
            contactEmailVerified: true,
          }),
        ),
      ).toMatchObject(OK);
    };
    await verify("verify-changed", "orders@siam.example");
    await drain();
    expect(fake.attempts).toHaveLength(0);
    const failed = await delivery(orderId);
    expect(failed).toMatchObject({
      state: "FAILED",
      failureCode: "RECIPIENT_CHANGED",
      recipient: "po@siam.example",
    });
    const retry = async (requestId: string) =>
      allowed(
        await buyer.mutation(dispatch.retry, {
          requestId,
          dispatchId: failed.dispatchId,
          expectedVersion: failed.version,
        }),
      );
    expect(await retry("retry-changed")).toEqual({
      ok: false,
      code: "RECIPIENT_CHANGED",
    });
    await verify("verify-original", failed.recipient);
    expect(await retry("retry-original")).toMatchObject(OK);
    await drain();
    expect(fake.attempts.map((row) => row.to)).toEqual(["po@siam.example"]);
  });

  it("refuses other organizations and members without the release grant, and a disabled organization sees nothing", async () => {
    const {
      world,
      buyer,
      foreign,
      receiver,
      authorizedOrder,
      release,
      delivery,
      exceptions,
      drain,
    } = await setup();
    const { orderId } = await authorizedOrder();
    fake.script.push("REJECT");
    const released = allowed(await release("release-1", orderId));
    if (!released.ok) throw new Error(released.code);
    await drain();
    const failed = await delivery(orderId);
    const commands = (actor: typeof foreign, prefix: string) =>
      Promise.all([
        actor.mutation(dispatch.release, {
          requestId: `${prefix}-release`,
          orderId,
          expectedRevision: 1,
        }),
        actor.mutation(dispatch.retry, {
          requestId: `${prefix}-retry`,
          dispatchId: failed.dispatchId,
          expectedVersion: failed.version,
        }),
        actor.mutation(dispatch.reconcile, {
          requestId: `${prefix}-reconcile`,
          dispatchId: failed.dispatchId,
          expectedVersion: failed.version,
        }),
        actor.mutation(dispatch.acknowledge, {
          requestId: `${prefix}-acknowledge`,
          dispatchId: failed.dispatchId,
          expectedVersion: failed.version,
          note: "x",
        }),
      ]);
    // A receiver holds no release grant.
    for (const outcome of [
      await receiver.query(dispatch.listExceptions, {}),
      ...(await commands(receiver, "receiver")),
    ])
      expect(outcome).toMatchObject({
        ok: false,
        denial: { code: "AUTHORIZATION_DENIED" },
      });
    // Another organization, before and after opting in, never reaches A's sends.
    for (const outcome of await commands(foreign, "off"))
      expect(outcome).toMatchObject({ ok: false });
    await world.t.mutation(provision.enableForOrganization, {
      orgId: world.orgB,
    });
    expect(await exceptions(foreign)).toEqual([]);
    for (const outcome of await commands(foreign, "on"))
      expect(allowed(outcome)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await exceptions()).toHaveLength(1);

    // A queued send of an organization that is then disabled is never sent.
    const other = await authorizedOrder();
    const queued = allowed(await release("release-2", other.orderId));
    if (!queued.ok) throw new Error(queued.code);
    await world.t.mutation(provision.disableForOrganization, {
      orgId: world.orgA,
    });
    for (const outcome of [
      await buyer.query(dispatch.listExceptions, {}),
      await buyer.query(orders.get, { orderId }),
      ...(await commands(buyer, "disabled")),
    ])
      expect(outcome).toMatchObject({
        ok: false,
        denial: { code: "AUTHORIZATION_DENIED" },
      });
    const attempts = fake.attempts.length;
    await drain();
    expect(fake.attempts).toHaveLength(attempts);
    const row = await world.t.run((ctx) =>
      ctx.db.get(queued.id as GenericId<"procurementDispatches">),
    );
    expect(row).toMatchObject({
      state: "FAILED",
      failureCode: "RELEASER_UNAUTHORIZED",
    });
  });
});

describe("supplier dispatch within a warehouse scope", () => {
  it("keeps sends for another warehouse from a warehouse-scoped releaser, even once queued", async () => {
    const { world, authorizedOrder, release, drain, exceptions, dispatchRows } =
      await setup();
    const userId = await addMember(
      world,
      "scoped_releaser",
      "PROCUREMENT_BUYER",
    );
    const scoped = world.t.withIdentity({
      subject: "scoped_releaser",
      org_id: "org_fixture_a",
    });
    await scopeMember(world, userId, [world.warehouses.bravoA]);
    // The order delivers to ALPHA.
    const { orderId } = await authorizedOrder();
    expect(allowed(await release("scoped-out", orderId, 1, scoped))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(
      allowed(await scoped.query(orders.getForRelease, { orderId })),
    ).toBeNull();
    // In scope the releaser queues the send; losing ALPHA before the claim stops it.
    await scopeMember(world, userId, [world.warehouses.alphaA]);
    expect(
      allowed(await release("scoped-in", orderId, 1, scoped)),
    ).toMatchObject(OK);
    await scopeMember(world, userId, [world.warehouses.bravoA]);
    await drain();
    expect(fake.attempts).toEqual([]);
    const [row] = await dispatchRows();
    expect(row).toMatchObject({
      state: "FAILED",
      failureCode: "RELEASER_UNAUTHORIZED",
      attention: "OPEN",
    });
    expect(await exceptions(scoped)).toEqual([]);
    expect(
      allowed(
        await scoped.mutation(dispatch.retry, {
          requestId: "scoped-retry",
          dispatchId: row!._id,
          expectedVersion: row!.version,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
  }, 30_000);

  it("pages past older sends their owners still handle to show an orphaned one", async () => {
    const {
      world,
      buyerId,
      otherBuyer,
      authorizedOrder,
      release,
      exceptions,
      drain,
      dispatchRows,
    } = await setup();
    const { orderId } = await authorizedOrder();
    const released = allowed(await release("release-orphan", orderId));
    if (!released.ok) throw new Error(released.code);
    await world.t.run((ctx) =>
      ctx.db.patch(buyerId, { status: "DEACTIVATED" }),
    );
    await drain();
    const [orphan] = await dispatchRows();
    expect(orphan).toMatchObject({
      failureCode: "RELEASER_UNAUTHORIZED",
      attention: "OPEN",
    });
    // More than one bounded page of earlier open sends whose owner, the
    // administrator, can still act on them.
    await world.t.run(async ({ db }) => {
      const { _id, _creationTime, ...doc } = orphan!;
      for (let i = 1; i <= 101; i += 1)
        await db.insert("procurementDispatches", {
          ...doc,
          ownerUserId: world.userA,
          updatedAt: doc.updatedAt - i,
        });
    });
    expect(await exceptions(otherBuyer)).toEqual([
      expect.objectContaining({ dispatchId: released.id }),
    ]);
  }, 30_000);

  it("lets an in-scope releaser take over a send whose owner lost its warehouse", async () => {
    const {
      world,
      authorizedOrder,
      release,
      drain,
      exceptions,
      dispatchRows,
      otherBuyer,
    } = await setup();
    const userId = await addMember(
      world,
      "scoped_releaser",
      "PROCUREMENT_BUYER",
    );
    const scoped = world.t.withIdentity({
      subject: "scoped_releaser",
      org_id: "org_fixture_a",
    });
    // The order delivers to ALPHA; the owner keeps the release grant but
    // loses ALPHA before the worker claims the send.
    await scopeMember(world, userId, [world.warehouses.alphaA]);
    const { orderId } = await authorizedOrder();
    expect(
      allowed(await release("scoped-in", orderId, 1, scoped)),
    ).toMatchObject(OK);
    await scopeMember(world, userId, [world.warehouses.bravoA]);
    await drain();
    expect(fake.attempts).toEqual([]);
    const [row] = await dispatchRows();
    expect(row).toMatchObject({
      state: "FAILED",
      failureCode: "RELEASER_UNAUTHORIZED",
      attention: "OPEN",
      ownerUserId: userId,
    });
    expect(await exceptions(otherBuyer)).toEqual([
      expect.objectContaining({ dispatchId: row!._id }),
    ]);
    expect(
      allowed(await otherBuyer.query(orders.getForRelease, { orderId }))
        ?.deliveries?.[0],
    ).toMatchObject({ recoverableByViewer: true });
    expect(
      allowed(
        await otherBuyer.mutation(dispatch.retry, {
          requestId: "takeover-retry",
          dispatchId: row!._id,
          expectedVersion: row!.version,
        }),
      ),
    ).toMatchObject(OK);
    const [taken] = await dispatchRows();
    expect(taken!.ownerUserId).not.toBe(userId);
    // The former owner, outside ALPHA, still cannot reach it.
    expect(
      allowed(
        await scoped.mutation(dispatch.retry, {
          requestId: "scoped-retry",
          dispatchId: row!._id,
          expectedVersion: taken!.version,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
  }, 30_000);

  it("pages past more than a page of ineligible sends sharing one update time", async () => {
    const {
      world,
      buyerId,
      otherBuyer,
      authorizedOrder,
      release,
      exceptions,
      drain,
      dispatchRows,
    } = await setup();
    const { orderId } = await authorizedOrder();
    const released = allowed(await release("release-orphan", orderId));
    if (!released.ok) throw new Error(released.code);
    await world.t.run((ctx) =>
      ctx.db.patch(buyerId, { status: "DEACTIVATED" }),
    );
    await drain();
    const [orphan] = await dispatchRows();
    // Earlier open sends, all updated at one instant, whose owner (the
    // administrator) can still act on them.
    await world.t.run(async ({ db }) => {
      const { _id, _creationTime, ...doc } = orphan!;
      for (let i = 1; i <= 101; i += 1)
        await db.insert("procurementDispatches", {
          ...doc,
          ownerUserId: world.userA,
          updatedAt: doc.updatedAt - 1,
        });
    });
    expect(await exceptions(otherBuyer)).toEqual([
      expect.objectContaining({ dispatchId: released.id }),
    ]);
  }, 30_000);

  it("refuses queued dispatch of an over-budget order when the policy owner loses their approval grant before worker claim (PUR-07)", async () => {
    const { world, buyer, authorizedOrder, read, release, delivery, drain } =
      await setup();
    const admin = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: "org_fixture_a",
    });
    const ownerId = await addMember(
      world,
      "user_dispatch_owner",
      "PROCUREMENT_BUYER",
    );
    const assignId = await world.t.run(async (ctx) => {
      const role = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "PROCUREMENT_APPROVER"),
        )
        .unique();
      const mem = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", ownerId),
        )
        .unique();
      return ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: mem!._id,
        roleId: role!._id,
        grantedAt: 0,
      });
    });
    const ownerActor = world.t.withIdentity({
      subject: "user_dispatch_owner",
      org_id: "org_fixture_a",
    });

    const currentPolicy = allowed(await admin.query(policy.overview, {}));
    expect(
      allowed(
        await admin.mutation(policy.setPolicyOwner, {
          requestId: "pur07-dsp-owner",
          policyOwnerUserId: ownerId,
          expectedPolicyVersion: currentPolicy.policyVersion,
        }),
      ),
    ).toMatchObject(OK);

    const { orderId } = await authorizedOrder();
    const rev1 = (await read(orderId)).revisions[0]!;
    // Raise price over approved envelope (1000 -> 1700).
    expect(
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: "pur07-dsp-rev2",
          orderId,
          expectedRevision: 1,
          terms: {},
          lines: [
            {
              lineKey: rev1.lines[0]!.lineKey,
              unitPriceMinor: 1700,
              discountBasisPoints: 0,
              taxRateBasisPoints: 0,
              sources: [
                {
                  allocationId: rev1.lines[0]!.sources[0]!.allocationId,
                  quantityUnits: rev1.lines[0]!.sources[0]!.quantityUnits,
                },
              ],
            },
          ],
        }),
      ),
    ).toMatchObject(OK);
    // Eligible owner signs and buyer queues send.
    expect(
      allowed(
        await ownerActor.mutation(orders.authorize, {
          requestId: "pur07-dsp-auth2",
          orderId,
          expectedRevision: 2,
        }),
      ),
    ).toMatchObject(OK);
    expect(allowed(await release("pur07-dsp-rel2", orderId, 2))).toMatchObject(
      OK,
    );

    // Revoke policy owner's approval grant BEFORE the dispatch worker runs!
    await world.t.run((ctx) => ctx.db.delete(assignId));
    await drain();

    expect(fake.attempts).toHaveLength(0);
    expect(fake.delivered.size).toBe(0);
    expect(await delivery(orderId)).toMatchObject({
      state: "FAILED",
      failureCode: "REAPPROVAL_REQUIRED",
    });
  }, 30_000);
});
