import type { GenericId } from "convex/values";
import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  storedAuditEvents,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

import { measured } from "../fixtures/query-read-stats";

const requests = api.procurement.requests;
const approvals = api.procurement.approvals;
const policy = api.procurement.policy;
const orders = api.procurement.orders;
const receipts = api.procurement.receipts;
const finance = api.procurement.finance;
const provision = internal.procurement.provision;

const modules = {
  "../convex/procurement/approvals.ts": () =>
    import("../../convex/procurement/approvals"),
  "../convex/procurement/finance.ts": () =>
    import("../../convex/procurement/finance"),
  "../convex/procurement/receipts.ts": () =>
    import("../../convex/procurement/receipts"),
  "../convex/procurement/orders.ts": () =>
    import("../../convex/procurement/orders"),
  "../convex/procurement/policy.ts": () =>
    import("../../convex/procurement/policy"),
  "../convex/procurement/provision.ts": () =>
    import("../../convex/procurement/provision"),
  "../convex/procurement/requests.ts": () =>
    import("../../convex/procurement/requests"),
};

function allowed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error("Expected an authorized purchasing call");
  return result.value;
}

/**
 * The receiving version a command opened now would send, for an order or
 * one of its review exceptions.
 */
async function receivingVersion(world: ConvexTenantWorld, id: string) {
  return await world.t.run(async ({ db }) => {
    const exceptionId = db.normalizeId("procurementReceivingExceptions", id);
    const orderId =
      exceptionId === null
        ? db.normalizeId("procurementOrders", id)
        : (await db.get(exceptionId))?.orderId;
    const order = orderId ? await db.get(orderId) : null;
    return order?.receivingVersion ?? 0;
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

/** Another member of tenant A holding `roleKey`. */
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

const line = {
  description: "Nitrile gloves",
  quantityUnits: 2500,
  quantityScale: 3,
  unit: "box",
  unitPriceMinor: 1999,
};
/** A request draft's fields; `setup` adds the receiving warehouse. */
const draftFields = {
  title: "Safety stock",
  department: "Production",
  category: "PPE",
  currency: "THB",
  lines: [line],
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
  const requester = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const approver = world.t.withIdentity({
    subject: "user_approver",
    org_id: "org_fixture_a",
  });
  const foreign = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_b",
  });
  const rule = allowed(
    await requester.mutation(policy.saveRule, {
      requestId: "rule-1",
      name: "Production",
      priority: 1,
      department: "production",
      currency: "THB",
      minTotalMinor: 0,
      approverUserIds: [approverId],
      status: "ACTIVE",
    }),
  );
  expect(rule).toMatchObject({ ok: true });
  const draft = {
    ...draftFields,
    destinationWarehouseId: world.warehouses.alphaA as string,
  };
  const create = async (requestId = "draft-1") => {
    const result = allowed(
      await requester.mutation(requests.createDraft, { requestId, ...draft }),
    );
    if (!result.ok) throw new Error(`Draft refused: ${result.code}`);
    return result.id;
  };
  const mine = async (purchaseRequestId: string) =>
    allowed(await requester.query(requests.getMine, { purchaseRequestId }))!;
  return {
    world,
    approverId,
    requester,
    approver,
    foreign,
    draft,
    create,
    mine,
  };
}

describe("purchase request commands", () => {
  it("drafts with a stable number and line keys, then submits exactly once", async () => {
    const { requester, approver, approverId, draft, create, mine } =
      await setup();
    const id = await create();
    const created = await mine(id);
    expect(created).toMatchObject({
      canEdit: true,
      request: {
        number: "PR-000001",
        status: "DRAFT",
        revision: 0,
        version: 1,
        totalMinor: 4998,
        lines: [{ lineKey: "L1", amountMinor: 4998 }],
      },
    });

    // Edit keeps L1 and keys the added line L2.
    allowed(
      await requester.mutation(requests.updateDraft, {
        requestId: "edit-1",
        purchaseRequestId: id,
        expectedVersion: 1,
        ...draft,
        lines: [
          { ...line, lineKey: "L1" },
          { ...line, description: "Goggles" },
        ],
      }),
    );
    expect((await mine(id)).request.lines.map((row) => row.lineKey)).toEqual([
      "L1",
      "L2",
    ]);

    const submit = { purchaseRequestId: id, expectedVersion: 2 };
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "s-1",
          ...submit,
        }),
      ),
    ).toEqual({ ok: true, id, replayed: false });
    // A transport retry replays; a second submission is refused.
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "s-1",
          ...submit,
        }),
      ),
    ).toEqual({ ok: true, id, replayed: true });
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "s-2",
          purchaseRequestId: id,
          expectedVersion: 3,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_EDITABLE" });

    const submitted = await mine(id);
    expect(submitted).toMatchObject({
      canEdit: false,
      request: {
        status: "SUBMITTED",
        revision: 1,
        route: {
          matchedBy: "RULE",
          ruleName: "Production",
          approvers: [{ userId: approverId, name: "user_approver" }],
        },
      },
    });
    expect(allowed(await approver.query(approvals.listAssigned, {}))).toEqual({
      items: [expect.objectContaining({ purchaseRequestId: id })],
      isDone: true,
    });
  });

  it("returns with a reason, keeps that decision through resubmission and approves the current revision", async () => {
    const { requester, approver, draft, create, mine } = await setup();
    const id = await create();
    allowed(
      await requester.mutation(requests.submit, {
        requestId: "s-1",
        purchaseRequestId: id,
        expectedVersion: 1,
      }),
    );
    const decide = (
      requestId: string,
      outcome: "APPROVED" | "RETURNED" | "REJECTED",
      expected: { expectedRevision: number; expectedVersion: number },
      reason?: string,
    ) =>
      approver.mutation(approvals.decide, {
        requestId,
        purchaseRequestId: id,
        outcome,
        ...expected,
        ...(reason === undefined ? {} : { reason }),
      });
    expect(
      allowed(
        await decide(
          "d-0",
          "RETURNED",
          { expectedRevision: 1, expectedVersion: 2 },
          " ",
        ),
      ),
    ).toEqual({ ok: false, code: "REASON_REQUIRED" });
    expect(
      allowed(
        await decide(
          "d-1",
          "RETURNED",
          { expectedRevision: 1, expectedVersion: 2 },
          "Quote a second supplier",
        ),
      ),
    ).toMatchObject({ ok: true });
    expect((await mine(id)).request.status).toBe("RETURNED");
    expect(
      allowed(await approver.query(approvals.listAssigned, {})).items,
    ).toEqual([]);

    allowed(
      await requester.mutation(requests.updateDraft, {
        requestId: "edit-1",
        purchaseRequestId: id,
        expectedVersion: 3,
        ...draft,
        notes: "Second quote attached",
        lines: [{ ...line, lineKey: "L1" }],
      }),
    );
    const returned = allowed(
      await approver.query(approvals.getAssigned, { purchaseRequestId: id }),
    );
    expect(returned).toMatchObject({
      canDecide: false,
      request: { status: "RETURNED", revision: 1 },
    });
    expect(returned?.request.notes).toBeUndefined();
    allowed(
      await requester.mutation(requests.submit, {
        requestId: "s-2",
        purchaseRequestId: id,
        expectedVersion: 4,
      }),
    );
    // An approver acting on the earlier revision or version is refused.
    expect(
      allowed(
        await decide("d-2", "APPROVED", {
          expectedRevision: 1,
          expectedVersion: 5,
        }),
      ),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(
      allowed(
        await decide("d-3", "APPROVED", {
          expectedRevision: 2,
          expectedVersion: 4,
        }),
      ),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(
      allowed(
        await decide("d-4", "APPROVED", {
          expectedRevision: 2,
          expectedVersion: 5,
        }),
      ),
    ).toMatchObject({ ok: true });

    const decided = allowed(
      await approver.query(approvals.getAssigned, { purchaseRequestId: id }),
    )!;
    expect(decided).toMatchObject({
      canDecide: false,
      blockedBy: "NOT_PENDING",
      request: {
        status: "APPROVED",
        revision: 2,
        decisions: [
          {
            revision: 1,
            outcome: "RETURNED",
            reason: "Quote a second supplier",
          },
          { revision: 2, outcome: "APPROVED" },
        ],
      },
    });
  });

  it("refuses self-approval, including through a delegation", async () => {
    const { world, requester, approverId, create } = await setup();
    const id = await create();
    allowed(
      await requester.mutation(requests.submit, {
        requestId: "s-1",
        purchaseRequestId: id,
        expectedVersion: 1,
      }),
    );
    const selfDecision = (requestId: string) =>
      requester.mutation(approvals.decide, {
        requestId,
        purchaseRequestId: id,
        outcome: "APPROVED",
        expectedRevision: 1,
        expectedVersion: 2,
      });
    expect(allowed(await selfDecision("self-1"))).toEqual({
      ok: false,
      code: "SELF_APPROVAL",
    });
    // The approver delegates to the requester: still refused.
    allowed(
      await requester.mutation(policy.createDelegation, {
        requestId: "delegate-1",
        delegatorUserId: approverId,
        delegateUserId: world.userA,
        startsAt: 0,
      }),
    );
    expect(allowed(await selfDecision("self-2"))).toEqual({
      ok: false,
      code: "SELF_APPROVAL",
    });
    expect(
      allowed(await requester.query(approvals.listAssigned, {})).items,
    ).toEqual([]);
  });

  it("does not replay another member's draft receipt", async () => {
    const { approver, draft, create } = await setup();
    const id = await create("shared-key");
    expect(
      allowed(
        await approver.mutation(requests.createDraft, {
          requestId: "shared-key",
          ...draft,
        }),
      ),
    ).toEqual({ ok: false, code: "REQUEST_ARGUMENT_CONFLICT" });
    expect(allowed(await approver.query(requests.listMine, {})).items).toEqual(
      [],
    );
    expect(
      allowed(
        await approver.query(requests.getMine, { purchaseRequestId: id }),
      ),
    ).toBeNull();
  });

  it("refuses a decision after the live assignment has been closed", async () => {
    const { world, requester, approver, create, mine } = await setup();
    const id = await create();
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "submit",
          purchaseRequestId: id,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject({ ok: true });
    await world.t.run(async (ctx) => {
      const assignment = await ctx.db
        .query("procurementApprovalAssignments")
        .first();
      await ctx.db.patch("procurementApprovalAssignments", assignment!._id, {
        state: "CLOSED",
      });
    });
    expect(
      allowed(
        await approver.query(approvals.getAssigned, { purchaseRequestId: id }),
      ),
    ).toMatchObject({ canDecide: false });
    expect(
      allowed(
        await approver.mutation(approvals.decide, {
          requestId: "decide",
          purchaseRequestId: id,
          expectedRevision: 1,
          expectedVersion: 2,
          outcome: "APPROVED",
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_ELIGIBLE" });
    expect((await mine(id)).request).toMatchObject({
      status: "SUBMITTED",
      revision: 1,
      version: 2,
      decisions: [],
    });
  });

  it("revokes a future delegation only once across distinct command keys", async () => {
    const { world, requester, approverId } = await setup();
    const created = allowed(
      await requester.mutation(policy.createDelegation, {
        requestId: "future",
        delegatorUserId: approverId,
        delegateUserId: world.userA,
        startsAt: Date.now() + 86_400_000,
      }),
    );
    if (!created.ok) throw new Error(created.code);
    const revoke = (requestId: string) =>
      requester.mutation(policy.revokeDelegation, {
        requestId,
        delegationId: created.id,
      });
    expect(allowed(await revoke("revoke-first"))).toMatchObject({
      ok: true,
      replayed: false,
    });
    expect(allowed(await revoke("revoke-first"))).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(allowed(await revoke("revoke-again"))).toEqual({
      ok: false,
      code: "DELEGATION_INACTIVE",
    });
  });

  it("refuses a delegate after the principal loses the approval grant", async () => {
    const { world, requester, approverId, create, mine } = await setup();
    const delegateId = await addMember(
      world,
      "user_delegate",
      "PROCUREMENT_APPROVER",
    );
    const delegate = world.t.withIdentity({
      subject: "user_delegate",
      org_id: "org_fixture_a",
    });
    const id = await create();
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "submit",
          purchaseRequestId: id,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      allowed(
        await requester.mutation(policy.createDelegation, {
          requestId: "delegate",
          delegatorUserId: approverId,
          delegateUserId: delegateId,
          startsAt: 0,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      allowed(
        await delegate.query(approvals.getAssigned, { purchaseRequestId: id }),
      ),
    ).toMatchObject({ canDecide: true });
    await world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_status_userId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("status", "ACTIVE")
            .eq("userId", approverId),
        )
        .unique();
      const role = await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membership!._id),
        )
        .unique();
      await ctx.db.delete("membershipRoles", role!._id);
    });
    expect(
      allowed(
        await delegate.query(approvals.getAssigned, { purchaseRequestId: id }),
      ),
    ).toBeNull();
    expect(
      allowed(
        await delegate.mutation(approvals.decide, {
          requestId: "after-revocation",
          purchaseRequestId: id,
          expectedRevision: 1,
          expectedVersion: 2,
          outcome: "APPROVED",
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    expect((await mine(id)).request).toMatchObject({
      status: "SUBMITTED",
      version: 2,
      decisions: [],
    });
  });

  it("routes a request whose only rule approver is the requester to the policy owner", async () => {
    const { world, requester, approver, approverId, draft } = await setup();
    // The approver raises a request; the only rule names them.
    const created = allowed(
      await approver.mutation(requests.createDraft, {
        requestId: "own-1",
        ...draft,
      }),
    );
    if (!created.ok) throw new Error(created.code);
    allowed(
      await approver.mutation(requests.submit, {
        requestId: "own-s",
        purchaseRequestId: created.id,
        expectedVersion: 1,
      }),
    );
    const route = allowed(
      await approver.query(requests.getMine, { purchaseRequestId: created.id }),
    )!.request.route;
    expect(route).toMatchObject({
      matchedBy: "POLICY_OWNER",
      fallbackReason: "ONLY_CONFLICTED_APPROVERS",
      approvers: [{ userId: world.userA }],
    });
    expect(route?.approvers.map((person) => person.userId)).not.toContain(
      approverId,
    );
    expect(
      allowed(await requester.query(approvals.listAssigned, {})).items,
    ).toEqual([expect.objectContaining({ purchaseRequestId: created.id })]);
  });

  it("isolates organizations and hides other members' requests", async () => {
    const { world, approver, foreign, create, requester } = await setup();
    const id = await create();
    await world.t.mutation(provision.enableForOrganization, {
      orgId: world.orgB,
    });
    expect(
      allowed(await foreign.query(requests.getMine, { purchaseRequestId: id })),
    ).toBeNull();
    expect(allowed(await foreign.query(requests.listMine, {})).items).toEqual(
      [],
    );
    expect(
      allowed(
        await foreign.mutation(requests.submit, {
          requestId: "foreign-s",
          purchaseRequestId: id,
          expectedVersion: 1,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    // Another member of the same organization cannot read or submit it.
    expect(
      allowed(
        await approver.query(requests.getMine, { purchaseRequestId: id }),
      ),
    ).toBeNull();
    expect(
      allowed(
        await approver.query(approvals.getAssigned, { purchaseRequestId: id }),
      ),
    ).toBeNull();
    expect((await requester.query(requests.listMine, {})).ok).toBe(true);
  });

  it("hides existence and versions from an unassigned approver's decision refusals", async () => {
    const { world, create, requester } = await setup();
    await addMember(world, "user_unassigned", "PROCUREMENT_APPROVER");
    const other = world.t.withIdentity({
      subject: "user_unassigned",
      org_id: "org_fixture_a",
    });
    const id = await create();
    const decide = (purchaseRequestId: string, requestId: string) =>
      other.mutation(approvals.decide, {
        requestId,
        purchaseRequestId,
        expectedRevision: 0,
        expectedVersion: 1,
        outcome: "APPROVED",
      });
    expect(allowed(await decide(id, "unassigned-draft"))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "submit",
          purchaseRequestId: id,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(allowed(await decide(id, "unassigned-submitted"))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(allowed(await decide("missing-id", "unassigned-missing"))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
  });

  it("denies every function to an organization without the entitlement", async () => {
    const { world, requester, foreign, draft, create } = await setup();
    const id = await create();
    // Tenant B never opted in, even though its administrator is the same user.
    expect(await foreign.query(requests.listMine, {})).toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
    await world.t.mutation(provision.disableForOrganization, {
      orgId: world.orgA,
    });
    expect(
      allowed(await requester.query(requests.access, {})).permissions,
    ).toEqual([]);
    for (const outcome of [
      await requester.query(requests.getMine, { purchaseRequestId: id }),
      await requester.query(approvals.listAssigned, {}),
      await requester.query(policy.overview, {}),
      await requester.mutation(requests.createDraft, {
        requestId: "after-disable",
        ...draft,
      }),
    ])
      expect(outcome).toMatchObject({
        ok: false,
        denial: { code: "AUTHORIZATION_DENIED" },
      });
    expect(await storedAuditEvents(world, world.orgA)).toContainEqual(
      expect.objectContaining({
        denialReason: "ENTITLEMENT_DISABLED",
        entityTable: "procurementRequests",
      }),
    );
  });

  it("requires a requester grant for drafts and an approver grant for decisions", async () => {
    const { world, create } = await setup();
    const id = await create();
    await addMember(world, "user_requester", "PROCUREMENT_REQUESTER");
    const plain = world.t.withIdentity({
      subject: "user_requester",
      org_id: "org_fixture_a",
    });
    expect(allowed(await plain.query(requests.listMine, {})).items).toEqual([]);
    expect(await plain.query(approvals.listAssigned, {})).toMatchObject({
      ok: false,
    });
    expect(
      await plain.mutation(approvals.decide, {
        requestId: "plain-d",
        purchaseRequestId: id,
        outcome: "APPROVED",
        expectedRevision: 0,
        expectedVersion: 1,
      }),
    ).toMatchObject({ ok: false });
    expect(await plain.query(policy.overview, {})).toMatchObject({ ok: false });
  });
});

describe("purchasing reference data", () => {
  it("lists the active members who may approve as rule and policy-owner choices", async () => {
    const { world, requester, approverId } = await setup();
    const buyerId = await addMember(world, "user_buyer", "PROCUREMENT_BUYER");
    const buyer = world.t.withIdentity({
      subject: "user_buyer",
      org_id: "org_fixture_a",
    });
    const options = allowed(await requester.query(policy.approverOptions, {}));
    expect(options.isDone).toBe(true);
    expect(options.items).toContainEqual({
      userId: approverId,
      name: "user_approver",
    });
    expect(options.items.map((row) => row.userId)).not.toContain(buyerId);
    // Only policy administrators read the member choices.
    expect(await buyer.query(policy.approverOptions, {})).toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
  });

  it("does not add purchasing grants to a customized seeded administrator", async () => {
    const world = await createConvexTenantWorld(modules);
    const seeded = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    await world.t.run(async (ctx) => {
      const grant = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("roleId", seeded.rolesA.get("ORG_ADMIN")!)
            .eq("permissionCode", "aiUsage.read"),
        )
        .unique();
      await ctx.db.delete("rolePermissions", grant!._id);
    });
    expect(
      await world.t.mutation(provision.enableForOrganization, {
        orgId: world.orgA,
      }),
    ).toEqual({ orgAdmin: "customized", added: 0 });
    const actor = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: "org_fixture_a",
    });
    expect(await actor.query(requests.access, {})).toMatchObject({ ok: false });
  });

  it("validates rule approvers and supplier names, and versions the policy", async () => {
    const { world, requester } = await setup();
    const before = allowed(await requester.query(policy.overview, {}));
    expect(before).toMatchObject({
      configured: true,
      policyOwnerUserId: world.userA,
      rules: [{ name: "Production", status: "ACTIVE" }],
    });
    const stranger = await world.t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_outside",
        displayName: "Outside",
        status: "ACTIVE",
      }),
    );
    expect(
      allowed(
        await requester.mutation(policy.saveRule, {
          requestId: "rule-x",
          name: "Outside approver",
          priority: 2,
          currency: "THB",
          minTotalMinor: 0,
          approverUserIds: [stranger],
          status: "ACTIVE",
        }),
      ),
    ).toEqual({
      ok: false,
      code: "REFERENCE_NOT_FOUND",
      field: "approverUserIds",
    });
    const supplier = {
      name: "Siam Safety Co.",
      currency: "THB",
      status: "ACTIVE" as const,
      contactEmail: "sales@example.test",
    };
    expect(
      allowed(
        await requester.mutation(policy.saveSupplier, {
          requestId: "sup-1",
          ...supplier,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      allowed(
        await requester.mutation(policy.saveSupplier, {
          requestId: "sup-2",
          ...supplier,
          name: " siam  SAFETY co. ",
        }),
      ),
    ).toEqual({ ok: false, code: "DUPLICATE_KEY", field: "name" });
    const after = allowed(await requester.query(policy.overview, {}));
    expect(after.suppliers).toEqual([
      expect.objectContaining({ name: "Siam Safety Co.", currency: "THB" }),
    ]);
    expect(after.policyVersion).toBe(before.policyVersion);
  });
});

/* Purchase orders -------------------------------------------------------- */

const OK = { ok: true, replayed: false } as const;

/** An approved 100-unit request, a THB supplier and a buyer. */
async function sourcingSetup() {
  const base = await setup();
  const { world, requester, approver, draft } = base;
  await addMember(world, "user_buyer", "PROCUREMENT_BUYER");
  await addMember(world, "user_requester", "PROCUREMENT_REQUESTER");
  const buyer = world.t.withIdentity({
    subject: "user_buyer",
    org_id: "org_fixture_a",
  });
  /** A requester who is not the policy owner. */
  const raiser = world.t.withIdentity({
    subject: "user_requester",
    org_id: "org_fixture_a",
  });
  const supplier = allowed(
    await requester.mutation(policy.saveSupplier, {
      requestId: "supplier-1",
      name: "Siam Safety",
      currency: "THB",
      status: "ACTIVE",
      contactEmail: "sales@siam.example",
    }),
  );
  if (!supplier.ok) throw new Error("Supplier refused");
  const approve = async (
    key: string,
    lines = [hundred],
    author = requester,
    destinationWarehouseId = draft.destinationWarehouseId,
    currency = draft.currency,
    decider = approver,
  ) => {
    const created = allowed(
      await author.mutation(requests.createDraft, {
        requestId: `pr-${key}`,
        ...draft,
        currency,
        destinationWarehouseId,
        lines,
      }),
    );
    if (!created.ok) throw new Error("Draft refused");
    allowed(
      await author.mutation(requests.submit, {
        requestId: `submit-${key}`,
        purchaseRequestId: created.id,
        expectedVersion: 1,
      }),
    );
    allowed(
      await decider.mutation(approvals.decide, {
        requestId: `approve-${key}`,
        purchaseRequestId: created.id,
        expectedRevision: 1,
        expectedVersion: 2,
        outcome: "APPROVED",
      }),
    );
    return created.id;
  };
  const queue = async () => allowed(await buyer.query(orders.listQueue, {}));
  const demandOf = async (purchaseRequestId: string) =>
    (await queue()).demand.filter(
      (row) => row.purchaseRequestId === purchaseRequestId,
    );
  const order = async (orderId: string) =>
    allowed(await buyer.query(orders.get, { orderId }))!;
  const createOrder = (
    requestId: string,
    sources: { demandId: string; quantityUnits: number }[],
    actor = buyer,
  ) =>
    actor.mutation(orders.createDraft, {
      requestId,
      supplierId: supplier.id,
      sources,
    });
  return {
    ...base,
    buyer,
    raiser,
    supplierId: supplier.id,
    approve,
    queue,
    demandOf,
    order,
    createOrder,
  };
}
const hundred = {
  description: "Nitrile gloves",
  quantityUnits: 100,
  quantityScale: 0,
  unit: "box",
  unitPriceMinor: 1000,
};

describe("purchase orders", () => {
  it("orders a 100-unit request as 60 and 40, keeping stable numbers and the split", async () => {
    const { approve, demandOf, createOrder, order, requester } =
      await sourcingSetup();
    const prId = await approve("a");
    const [line] = await demandOf(prId);
    expect(line).toMatchObject({ approvedUnits: 100, openUnits: 100 });
    const first = allowed(
      await createOrder("po-60", [
        { demandId: line!.demandId, quantityUnits: 60 },
      ]),
    );
    const second = allowed(
      await createOrder("po-40", [
        { demandId: line!.demandId, quantityUnits: 40 },
      ]),
    );
    expect(first).toMatchObject(OK);
    expect(second).toMatchObject(OK);
    if (!first.ok || !second.ok) throw new Error("unreachable");
    expect(await demandOf(prId)).toEqual([]);
    expect(
      allowed(
        await createOrder("po-more", [
          { demandId: line!.demandId, quantityUnits: 1 },
        ]),
      ),
    ).toEqual({ ok: false, code: "INSUFFICIENT_QUANTITY", field: "sources.0" });
    const sixty = await order(first.id);
    expect(sixty.order).toMatchObject({
      number: "PO-000001",
      revision: 1,
      revisionStatus: "DRAFT",
      dispatchStatus: "NOT_SENT",
      nextAction: "AUTHORIZE",
      totalMinor: 60000,
    });
    expect(sixty.revisions[0]!.lines).toEqual([
      expect.objectContaining({
        lineKey: "L1",
        quantityUnits: 60,
        sources: [
          expect.objectContaining({
            purchaseRequestId: prId,
            requestLineKey: "L1",
            quantityUnits: 60,
          }),
        ],
      }),
    ]);
    expect((await order(second.id)).order.number).toBe("PO-000002");
    expect(sixty.envelopes).toEqual([
      expect.objectContaining({
        purchaseRequestId: prId,
        approvedMinor: 100000,
        committedMinor: 100000,
        exceeded: false,
      }),
    ]);
    // PR → PO: the request shows both orders on its line.
    const sourcing = allowed(
      await requester.query(orders.requestSourcing, {
        purchaseRequestId: prId,
      }),
    );
    expect(sourcing?.lines).toEqual([
      expect.objectContaining({
        lineKey: "L1",
        openUnits: 0,
        orders: [
          expect.objectContaining({ number: "PO-000001", holdingUnits: 60 }),
          expect.objectContaining({ number: "PO-000002", holdingUnits: 40 }),
        ],
      }),
    ]);
  });

  it("merges compatible lines of several requests into one order line and holds another currency for review", async () => {
    const { approve, demandOf, createOrder, order, requester, draft } =
      await sourcingSetup();
    const a = (await demandOf(await approve("a")))[0]!;
    const b = (await demandOf(await approve("b")))[0]!;
    const merged = allowed(
      await createOrder("po-merge", [
        { demandId: a.demandId, quantityUnits: 30 },
        { demandId: b.demandId, quantityUnits: 20 },
      ]),
    );
    if (!merged.ok) throw new Error(merged.code);
    const [line] = (await order(merged.id)).revisions[0]!.lines;
    expect(line).toMatchObject({ quantityUnits: 50, unitPriceMinor: 1000 });
    expect(line!.sources.map((source) => source.quantityUnits)).toEqual([
      30, 20,
    ]);

    const usd = allowed(
      await requester.mutation(requests.createDraft, {
        requestId: "pr-usd",
        ...draft,
        currency: "USD",
      }),
    );
    if (!usd.ok) throw new Error("unreachable");
    // Not approved yet: no demand to order.
    expect(
      allowed(
        await createOrder("po-unapproved", [
          { demandId: usd.id, quantityUnits: 1 },
        ]),
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("refuses the second of two concurrent reservations of the same demand", async () => {
    const { approve, demandOf, createOrder, world } = await sourcingSetup();
    const line = (await demandOf(await approve("a")))[0]!;
    const other = await addMember(world, "user_buyer_2", "PROCUREMENT_BUYER");
    expect(other).toBeTruthy();
    const second = world.t.withIdentity({
      subject: "user_buyer_2",
      org_id: "org_fixture_a",
    });
    const outcomes = await Promise.all([
      createOrder("race-a", [{ demandId: line.demandId, quantityUnits: 70 }]),
      createOrder(
        "race-b",
        [{ demandId: line.demandId, quantityUnits: 70 }],
        second,
      ),
    ]);
    const results = outcomes.map((outcome) => allowed(outcome));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, code: "INSUFFICIENT_QUANTITY", field: "sources.0" },
    ]);
    expect((await demandOf(line.purchaseRequestId))[0]).toMatchObject({
      openUnits: 30,
    });
  });

  it("releases a canceled draft's reservation exactly once", async () => {
    const { approve, demandOf, createOrder, buyer, queue } =
      await sourcingSetup();
    const line = (await demandOf(await approve("a")))[0]!;
    const created = allowed(
      await createOrder("po", [
        { demandId: line.demandId, quantityUnits: 100 },
      ]),
    );
    if (!created.ok) throw new Error(created.code);
    expect(await demandOf(line.purchaseRequestId)).toEqual([]);
    const cancel = (requestId: string) =>
      buyer.mutation(orders.cancelDraft, {
        requestId,
        orderId: created.id,
        expectedRevision: 1,
      });
    expect(allowed(await cancel("cancel-1"))).toMatchObject(OK);
    // A transport retry replays; a second cancellation is refused.
    expect(allowed(await cancel("cancel-1"))).toMatchObject({ replayed: true });
    expect(allowed(await cancel("cancel-2"))).toEqual({
      ok: false,
      code: "ORDER_CANCELED",
    });
    expect((await demandOf(line.purchaseRequestId))[0]).toMatchObject({
      openUnits: 100,
    });
    expect((await queue()).orders).toEqual([]);
  });

  it("refuses stale revisions, routes a commitment beyond the envelope to the policy owner, and issues by recorded manual send", async () => {
    const { approve, demandOf, createOrder, buyer, order, requester, raiser } =
      await sourcingSetup();
    const line = (await demandOf(await approve("a", [hundred], raiser)))[0]!;
    const created = allowed(
      await createOrder("po", [{ demandId: line.demandId, quantityUnits: 60 }]),
    );
    if (!created.ok) throw new Error(created.code);
    const orderId = created.id;
    const [draftLine] = (await order(orderId)).revisions[0]!.lines;
    const revise = (
      requestId: string,
      expectedRevision: number,
      unitPriceMinor: number,
      quantityUnits = 60,
    ) =>
      buyer.mutation(orders.saveRevision, {
        requestId,
        orderId,
        expectedRevision,
        terms: { paymentTerms: "30 days", deliveryDate: "2026-12-15" },
        lines: [
          {
            lineKey: "L1",
            unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 700,
            sources: [
              {
                allocationId: draftLine!.sources[0]!.allocationId,
                quantityUnits,
              },
            ],
          },
        ],
      });
    const authorize = (
      actor: typeof buyer,
      requestId: string,
      expectedRevision: number,
    ) =>
      actor.mutation(orders.authorize, {
        requestId,
        orderId,
        expectedRevision,
      });

    // 60 at 1,700 commits 102,000 against an approved 100,000.
    expect(allowed(await revise("rev-2", 1, 1700))).toMatchObject(OK);
    expect(allowed(await revise("rev-stale", 1, 1500))).toEqual({
      ok: false,
      code: "STALE_REVISION",
    });
    expect((await order(orderId)).order).toMatchObject({
      revision: 2,
      revisionStatus: "REAPPROVAL_REQUIRED",
      nextAction: "REAPPROVE",
      owner: expect.objectContaining({ name: "Fixture A" }),
      totalMinor: 109140,
    });
    expect(allowed(await authorize(buyer, "auth-1", 2))).toEqual({
      ok: false,
      code: "REAPPROVAL_REQUIRED",
    });
    expect(allowed(await authorize(buyer, "auth-old", 1))).toEqual({
      ok: false,
      code: "STALE_REVISION",
    });
    // The policy owner, who did not prepare the revision, signs it off.
    expect(allowed(await authorize(requester, "auth-owner", 2))).toMatchObject(
      OK,
    );
    const signed = await order(orderId);
    expect(signed.order).toMatchObject({
      revisionStatus: "AUTHORIZED",
      dispatchStatus: "NOT_SENT",
      nextAction: "SEND",
    });
    expect(signed.revisions[0]!.authorized).toMatchObject({
      beyondEnvelope: true,
      by: expect.objectContaining({ name: "Fixture A" }),
    });

    const send = (
      requestId: string,
      expectedRevision: number,
      sentAt = Date.now(),
    ) =>
      buyer.mutation(orders.recordManualSend, {
        requestId,
        orderId,
        expectedRevision,
        channel: "EMAIL",
        recipient: "sales@siam.example",
        sentAt,
        evidenceNote: "Sent the printed copy as a PDF.",
      });
    expect(
      allowed(await send("send-future", 2, Date.now() + 3_600_000)),
    ).toEqual({ ok: false, code: "FIELD_INVALID", field: "sentAt" });
    expect(allowed(await send("send-1", 2))).toMatchObject(OK);
    expect(allowed(await send("send-2", 2))).toEqual({
      ok: false,
      code: "ALREADY_ISSUED",
    });
    const issued = await order(orderId);
    expect(issued.order).toMatchObject({
      issuedRevision: 2,
      dispatchStatus: "ISSUED",
      nextAction: "AWAIT_RECEIPT",
    });
    expect(issued.revisions[0]!.issued).toMatchObject({
      channel: "EMAIL",
      recipient: "sales@siam.example",
    });
    expect(
      allowed(
        await requester.query(orders.requestSourcing, {
          purchaseRequestId: line.purchaseRequestId,
        }),
      )?.lines[0],
    ).toMatchObject({ openUnits: 40, orderedUnits: 60 });

    // An amendment leaves revision 2 issued and active until it is sent.
    expect(allowed(await revise("rev-3", 2, 1500, 50))).toMatchObject(OK);
    const amended = await order(orderId);
    expect(amended.order).toMatchObject({
      revision: 3,
      issuedRevision: 2,
      revisionStatus: "DRAFT",
      dispatchStatus: "NOT_SENT",
    });
    // The pending reduction keeps holding the issued 60.
    expect(
      allowed(
        await requester.query(orders.requestSourcing, {
          purchaseRequestId: line.purchaseRequestId,
        }),
      )?.lines[0],
    ).toMatchObject({ openUnits: 40, orderedUnits: 60 });
    expect(allowed(await authorize(buyer, "auth-3", 3))).toMatchObject(OK);
    expect(allowed(await send("send-3", 3))).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "cancel-issued",
          orderId,
          expectedRevision: 3,
        }),
      ),
    ).toEqual({ ok: false, code: "ALREADY_ISSUED" });
    // Issuing the reduction releases the 10 units it no longer orders.
    expect(
      allowed(
        await requester.query(orders.requestSourcing, {
          purchaseRequestId: line.purchaseRequestId,
        }),
      )?.lines[0],
    ).toMatchObject({ openUnits: 50, orderedUnits: 50 });
  });

  it("refuses beyond-envelope sign-off by a policy owner who raised the request or prepared the change", async () => {
    const { approve, demandOf, createOrder, buyer, order, requester, raiser } =
      await sourcingSetup();
    const overspend = async (
      key: string,
      author: typeof buyer,
      owner = buyer,
    ) => {
      const line = (await demandOf(await approve(key, [hundred], author)))[0]!;
      const created = allowed(
        await createOrder(
          `po-${key}`,
          [{ demandId: line.demandId, quantityUnits: 60 }],
          owner,
        ),
      );
      if (!created.ok) throw new Error(created.code);
      const [draftLine] = (await order(created.id)).revisions[0]!.lines;
      // 60 at 1,700 commits 102,000 against an approved 100,000.
      expect(
        allowed(
          await buyer.mutation(orders.saveRevision, {
            requestId: `rev-${key}`,
            orderId: created.id,
            expectedRevision: 1,
            terms: {},
            lines: [
              {
                lineKey: "L1",
                unitPriceMinor: 1700,
                discountBasisPoints: 0,
                taxRateBasisPoints: 0,
                sources: [
                  {
                    allocationId: draftLine!.sources[0]!.allocationId,
                    quantityUnits: 60,
                  },
                ],
              },
            ],
          }),
        ),
      ).toMatchObject(OK);
      expect((await order(created.id)).order.revisionStatus).toBe(
        "REAPPROVAL_REQUIRED",
      );
      return (requestId: string) =>
        requester.mutation(orders.authorize, {
          requestId,
          orderId: created.id,
          expectedRevision: 2,
        });
    };
    // The policy owner raised the request: approving its overspend is self-approval.
    const own = await overspend("own", requester);
    expect(allowed(await own("auth-own"))).toEqual({
      ok: false,
      code: "SELF_APPROVAL",
    });
    // The policy owner drafted the order the buyer then repriced.
    const drafted = await overspend("drafted", raiser, requester);
    expect(allowed(await drafted("auth-drafted"))).toEqual({
      ok: false,
      code: "REAPPROVAL_REQUIRED",
    });
    const clean = await overspend("clean", raiser);
    expect(allowed(await clean("auth-clean"))).toMatchObject(OK);
  });

  it("replays an expired draft-create receipt without reserving again", async () => {
    const { world, approve, demandOf, createOrder, requester, queue } =
      await sourcingSetup();
    const line = (await demandOf(await approve("a")))[0]!;
    const sources = [{ demandId: line.demandId, quantityUnits: 10 }];
    const first = allowed(await createOrder("po", sources));
    if (!first.ok) throw new Error(first.code);
    await world.t.run(async (ctx) => {
      const receipt = await ctx.db
        .query("idempotencyRecords")
        .withIndex("by_orgId_operation_requestId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("operation", "procurement.order.create")
            .eq("requestId", "po"),
        )
        .unique();
      await ctx.db.patch(receipt!._id, { expiresAt: 0 });
    });
    expect(allowed(await createOrder("po", sources))).toEqual({
      ok: true,
      id: first.id,
      replayed: true,
    });
    expect(allowed(await createOrder("po", sources, requester))).toEqual({
      ok: false,
      code: "REQUEST_ARGUMENT_CONFLICT",
    });
    expect(
      allowed(await createOrder("po", [{ ...sources[0]!, quantityUnits: 11 }])),
    ).toEqual({
      ok: false,
      code: "REQUEST_ARGUMENT_CONFLICT",
    });
    expect((await queue()).orders).toHaveLength(1);
    expect((await demandOf(line.purchaseRequestId))[0]?.openUnits).toBe(90);
  });

  it("keeps canceled allocation history from exhausting a request's split capacity", async () => {
    const { world, approve, demandOf, createOrder, buyer } =
      await sourcingSetup();
    const line = (await demandOf(await approve("a")))[0]!;
    const sources = [{ demandId: line.demandId, quantityUnits: 10 }];
    const first = allowed(await createOrder("po", sources));
    if (!first.ok) throw new Error(first.code);
    expect(
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "cancel",
          orderId: first.id,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
    await world.t.run(async (ctx) => {
      const row = await ctx.db.query("procurementAllocations").first();
      if (!row) throw new Error("Missing canceled allocation");
      const { _id, _creationTime, ...released } = row;
      for (let i = 0; i < 1_000; i++)
        await ctx.db.insert("procurementAllocations", released);
    });
    expect(
      allowed(await createOrder("po-replacing-canceled", sources)),
    ).toMatchObject(OK);
    expect((await demandOf(line.purchaseRequestId))[0]?.openUnits).toBe(90);
  });

  it("rejects invalid dates and combined amount overflow without changing the draft", async () => {
    const { approve, demandOf, createOrder, order, buyer } =
      await sourcingSetup();
    const requestId = await approve("a", [
      { ...hundred, quantityUnits: 1 },
      { ...hundred, quantityUnits: 1, description: "Face masks" },
    ]);
    const demand = await demandOf(requestId);
    const result = allowed(
      await createOrder(
        "po",
        demand.map(({ demandId }) => ({ demandId, quantityUnits: 1 })),
      ),
    );
    if (!result.ok) throw new Error(result.code);
    const draft = await order(result.id);
    const lines = draft.revisions[0]!.lines.map(
      ({ lineKey, unitPriceMinor, sources }) => ({
        lineKey,
        unitPriceMinor,
        discountBasisPoints: 0,
        taxRateBasisPoints: 0,
        sources: sources.map(({ allocationId, quantityUnits }) => ({
          allocationId,
          quantityUnits,
        })),
      }),
    );
    const save = async (
      key: string,
      terms: { deliveryDate?: string },
      updated = lines,
    ) =>
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: key,
          orderId: result.id,
          expectedRevision: 1,
          terms,
          lines: updated,
        }),
      );
    expect(await save("bad-date", { deliveryDate: "2026-02-30" })).toEqual({
      ok: false,
      code: "FIELD_INVALID",
      field: "terms.deliveryDate",
    });
    expect(await save("no-edit", {})).toEqual({
      ok: false,
      code: "NO_CHANGES",
    });
    expect(
      await save(
        "overflow",
        {},
        lines.map((line) => ({
          ...line,
          unitPriceMinor: Number.MAX_SAFE_INTEGER,
        })),
      ),
    ).toEqual({ ok: false, code: "FIELD_INVALID", field: "lines" });
    expect(await order(result.id)).toEqual(draft);
  });

  it("retains issued spend during a pending reduction and rechecks split exposure before manual issue", async () => {
    const { approve, demandOf, createOrder, buyer, order, requester, raiser } =
      await sourcingSetup();
    const line = (await demandOf(await approve("a", [hundred], raiser)))[0]!;
    const make = async (requestId: string, quantityUnits: number) => {
      const result = allowed(
        await createOrder(requestId, [
          { demandId: line.demandId, quantityUnits },
        ]),
      );
      if (!result.ok) throw new Error(result.code);
      return result.id;
    };
    const firstId = await make("first", 60);
    const secondId = await make("second", 40);
    const revise = async (
      orderId: string,
      unitPriceMinor: number,
      taxRateBasisPoints = 0,
    ) => {
      const detail = await order(orderId);
      const [line] = detail.revisions[0]!.lines;
      return allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: `revise-${orderId}-${detail.order.revision}`,
          orderId,
          expectedRevision: detail.order.revision,
          terms: {},
          lines: [
            {
              lineKey: line!.lineKey,
              unitPriceMinor,
              taxRateBasisPoints,
              discountBasisPoints: 0,
              sources: line!.sources.map(({ allocationId, quantityUnits }) => ({
                allocationId,
                quantityUnits,
              })),
            },
          ],
        }),
      );
    };
    const authorize = async (
      orderId: string,
      revision: number,
      key: string,
      actor = buyer,
    ) =>
      allowed(
        await actor.mutation(orders.authorize, {
          requestId: key,
          orderId,
          expectedRevision: revision,
        }),
      );
    const send = async (orderId: string, revision: number, key: string) =>
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: key,
          orderId,
          expectedRevision: revision,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Sent the signed PO.",
        }),
      );

    expect(await authorize(firstId, 1, "authorize-first")).toMatchObject(OK);
    expect(await authorize(secondId, 1, "authorize-second")).toMatchObject(OK);
    expect(await send(firstId, 1, "send-first")).toMatchObject(OK);
    expect(await revise(firstId, 1250)).toMatchObject(OK);
    expect((await order(secondId)).order.revisionStatus).toBe(
      "REAPPROVAL_REQUIRED",
    );
    expect(await send(secondId, 1, "refuse-send")).toEqual({
      ok: false,
      code: "REAPPROVAL_REQUIRED",
    });
    expect((await order(secondId)).revisions[0]?.issued).toBeUndefined();
    expect(
      await authorize(secondId, 1, "owner-authorizes-second", requester),
    ).toMatchObject(OK);

    expect(await revise(firstId, 500)).toMatchObject(OK);
    expect(await revise(secondId, 1000, 700)).toMatchObject(OK);
    const second = await order(secondId);
    expect(second.envelopes[0]).toMatchObject({
      approvedMinor: 100000,
      committedMinor: 102800,
      exceeded: true,
    });
    expect(await authorize(secondId, 2, "buyer-refused")).toEqual({
      ok: false,
      code: "REAPPROVAL_REQUIRED",
    });
    expect(
      await authorize(secondId, 2, "owner-authorizes-tax", requester),
    ).toMatchObject(OK);
    expect(await send(secondId, 2, "send-second")).toMatchObject(OK);
  });

  it("discards an unissued increase once and revises from the still-issued snapshot", async () => {
    const { approve, demandOf, createOrder, buyer, order } =
      await sourcingSetup();
    const line = (await demandOf(await approve("a")))[0]!;
    const first = allowed(
      await createOrder("po", [{ demandId: line.demandId, quantityUnits: 60 }]),
    );
    if (!first.ok) throw new Error(first.code);
    const orderId = first.id;
    const [prepared] = (await order(orderId)).revisions[0]!.lines;
    const revise = async (expectedRevision: number, quantityUnits: number) =>
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: `revise-${expectedRevision}-${quantityUnits}`,
          orderId,
          expectedRevision,
          terms: {},
          lines: [
            {
              lineKey: prepared!.lineKey,
              unitPriceMinor: prepared!.unitPriceMinor,
              discountBasisPoints: 0,
              taxRateBasisPoints: 0,
              sources: [
                {
                  allocationId: prepared!.sources[0]!.allocationId,
                  quantityUnits,
                },
              ],
            },
          ],
        }),
      );
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: "authorize",
          orderId,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "send",
          orderId,
          expectedRevision: 1,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Sent the signed PO.",
        }),
      ),
    ).toMatchObject(OK);
    expect(await revise(1, 75)).toMatchObject(OK);
    expect((await demandOf(line.purchaseRequestId))[0]?.openUnits).toBe(25);
    const discard = async (requestId: string, expectedRevision = 2) =>
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId,
          orderId,
          expectedRevision,
        }),
      );
    expect(await discard("discard")).toMatchObject(OK);
    expect(await discard("discard")).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(await discard("discard-again", 3)).toEqual({
      ok: false,
      code: "ALREADY_ISSUED",
    });
    expect((await demandOf(line.purchaseRequestId))[0]?.openUnits).toBe(40);
    const restored = await order(orderId);
    expect(restored.order).toMatchObject({
      revision: 2,
      issuedRevision: 1,
      dispatchStatus: "ISSUED",
      totalMinor: 60000,
    });
    expect(restored.revisions[0]?.discardedAt).toBeTypeOf("number");
    expect(await revise(1, 65)).toEqual({ ok: false, code: "STALE_REVISION" });
    expect(await revise(2, 65)).toEqual({ ok: false, code: "STALE_REVISION" });
    expect(await revise(3, 65)).toMatchObject(OK);
    expect((await order(orderId)).order).toMatchObject({
      revision: 3,
      issuedRevision: 1,
      dispatchStatus: "NOT_SENT",
    });
    expect((await demandOf(line.purchaseRequestId))[0]?.openUnits).toBe(35);
  });

  it("gates every order endpoint by grant and isolates organizations", async () => {
    const {
      world,
      approve,
      demandOf,
      createOrder,
      supplierId,
      foreign,
      raiser: plain,
    } = await sourcingSetup();
    const line = (await demandOf(await approve("a")))[0]!;
    const created = allowed(
      await createOrder("po", [{ demandId: line.demandId, quantityUnits: 10 }]),
    );
    if (!created.ok) throw new Error(created.code);
    const orderId = created.id;
    const reads = (actor: typeof foreign) =>
      Promise.all([
        actor.query(orders.listQueue, {}),
        actor.query(orders.get, { orderId }),
        actor.query(orders.requestSourcing, {
          purchaseRequestId: line.purchaseRequestId,
        }),
      ]);
    const commands = (actor: typeof foreign, prefix: string) =>
      Promise.all([
        actor.mutation(orders.createDraft, {
          requestId: `${prefix}-create`,
          supplierId,
          sources: [{ demandId: line.demandId, quantityUnits: 1 }],
        }),
        actor.mutation(orders.saveRevision, {
          requestId: `${prefix}-revise`,
          orderId,
          expectedRevision: 1,
          terms: {},
          lines: [],
        }),
        actor.mutation(orders.authorize, {
          requestId: `${prefix}-authorize`,
          orderId,
          expectedRevision: 1,
        }),
        actor.mutation(orders.recordManualSend, {
          requestId: `${prefix}-send`,
          orderId,
          expectedRevision: 1,
          channel: "EMAIL" as const,
          recipient: "x",
          sentAt: Date.now(),
          evidenceNote: "x",
        }),
        actor.mutation(orders.cancelDraft, {
          requestId: `${prefix}-cancel`,
          orderId,
          expectedRevision: 1,
        }),
      ]);
    const calls = async (actor: typeof foreign, prefix: string) => [
      ...(await reads(actor)),
      ...(await commands(actor, prefix)),
    ];
    // A requester without buyer grants is denied every call.
    for (const outcome of await calls(plain, "plain"))
      expect(outcome).toMatchObject({
        ok: false,
        denial: { code: "AUTHORIZATION_DENIED" },
      });
    // Another organization, enabled or not, never sees tenant A's records.
    for (const outcome of await calls(foreign, "off"))
      expect(outcome).toMatchObject({ ok: false });
    await world.t.mutation(provision.enableForOrganization, {
      orgId: world.orgB,
    });
    const [list, read, sourcing] = await reads(foreign);
    const writes = await commands(foreign, "on");
    expect(allowed(list)).toMatchObject({ demand: [], orders: [] });
    expect(allowed(read)).toBeNull();
    expect(allowed(sourcing)).toBeNull();
    expect(writes.map((outcome) => allowed(outcome).ok)).toEqual(
      writes.map(() => false),
    );
    expect(allowed(writes[0]!)).toMatchObject({
      code: "SUPPLIER_UNAVAILABLE",
    });
    for (const outcome of writes.slice(1))
      expect(allowed(outcome)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("provisions the buyer, receiver and finance roles and upgrades an earlier administrator once", async () => {
    const { requester, world } = await sourcingSetup();
    expect(
      allowed(await requester.query(requests.access, {})).permissions,
    ).toEqual([
      "procurement.request.own",
      "procurement.approval.decide",
      "procurement.sourcing.manage",
      "procurement.order.release",
      "procurement.receipt.record",
      "procurement.finance.read",
      "procurement.policy.manage",
      "procurement.release.manage",
    ]);
    expect(
      await world.t.mutation(provision.enableForOrganization, {
        orgId: world.orgA,
      }),
    ).toEqual({ orgAdmin: "current", added: 0 });
    // An administrator provisioned before receipt and Finance gains both.
    await world.t.run(async (ctx) => {
      const admin = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "ORG_ADMIN"),
        )
        .unique();
      for (const code of [
        "procurement.receipt.record",
        "procurement.finance.read",
      ]) {
        const grant = await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_roleId_permissionCode", (q) =>
            q
              .eq("orgId", world.orgA)
              .eq("roleId", admin!._id)
              .eq("permissionCode", code),
          )
          .unique();
        await ctx.db.delete(grant!._id);
      }
    });
    expect(
      await world.t.mutation(provision.enableForOrganization, {
        orgId: world.orgA,
      }),
    ).toEqual({ orgAdmin: "upgraded", added: 2 });
    for (const role of ["PROCUREMENT_RECEIVER", "PROCUREMENT_FINANCE"])
      await addMember(world, `user_${role}`, role);
  });
});

/** An issued 60-unit order, a receiver and a Finance reader. */
async function receivingSetup() {
  const base = await sourcingSetup();
  const { world, buyer, approve, demandOf, createOrder } = base;
  await addMember(world, "user_receiver", "PROCUREMENT_RECEIVER");
  await addMember(world, "user_finance", "PROCUREMENT_FINANCE");
  const receiver = world.t.withIdentity({
    subject: "user_receiver",
    org_id: "org_fixture_a",
  });
  const financeReader = world.t.withIdentity({
    subject: "user_finance",
    org_id: "org_fixture_a",
  });
  const issue = async (
    key: string,
    lines = [{ ...hundred, quantityUnits: 60 }],
    destinationWarehouseId?: string,
  ) => {
    // The fixture administrator only reaches ALPHA; another warehouse's
    // request is raised by the organization-wide requester.
    const purchaseRequestId = await approve(
      key,
      lines,
      destinationWarehouseId === undefined ? undefined : base.raiser,
      destinationWarehouseId,
    );
    const demand = await demandOf(purchaseRequestId);
    const created = allowed(
      await createOrder(
        `po-${key}`,
        demand.map((row) => ({
          demandId: row.demandId,
          quantityUnits: row.approvedUnits,
        })),
      ),
    );
    if (!created.ok) throw new Error(created.code);
    const orderId = created.id;
    for (const result of [
      await buyer.mutation(orders.authorize, {
        requestId: `authorize-${key}`,
        orderId,
        expectedRevision: 1,
      }),
      await buyer.mutation(orders.recordManualSend, {
        requestId: `send-${key}`,
        orderId,
        expectedRevision: 1,
        channel: "EMAIL" as const,
        recipient: "sales@siam.example",
        sentAt: Date.now(),
        evidenceNote: "Sent the signed PO.",
      }),
    ])
      expect(allowed(result)).toMatchObject(OK);
    return { orderId, purchaseRequestId };
  };
  const receive = (
    requestId: string,
    orderId: string,
    lines: {
      lineKey: string;
      acceptedUnits: number;
      exceptionUnits?: number;
      exceptionReason?: "DAMAGED" | "EXCESS" | "WRONG_ITEM";
      service?: boolean;
    }[],
    expectedIssuedRevision = 1,
    actor = receiver,
    // Each receipt is its own delivery unless a test says otherwise.
    deliveryReference = `DN-${requestId}`,
  ) =>
    actor.mutation(receipts.record, {
      requestId,
      orderId,
      expectedIssuedRevision,
      receivedOn: "2026-11-20",
      deliveryReference,
      note: `Delivery note ${deliveryReference}`,
      lines,
    });
  const receiving = async (orderId: string) =>
    allowed(await receiver.query(receipts.get, { orderId }))!;
  const cancel = async (
    requestId: string,
    orderId: string,
    units: number,
    stillNeeded: boolean,
    actor = buyer,
    // The balance version the command was opened with; now by default.
    expectedVersion?: number,
  ) =>
    actor.mutation(receipts.cancelOutstanding, {
      requestId,
      orderId,
      expectedIssuedRevision: 1,
      expectedVersion:
        expectedVersion ?? (await receivingVersion(world, orderId)),
      reason: "Supplier cannot deliver the rest.",
      stillNeeded,
      lines: [{ lineKey: "L1", units }],
    });
  return {
    ...base,
    receiver,
    financeReader,
    issue,
    receive,
    receiving,
    cancel,
  };
}

const STOCK_TABLES = [
  "finishedGoodsMoves",
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "finishedGoodsBatches",
  "finishedGoodsChangeShards",
  "finishedGoodsWarehouseTotals",
  "finishedGoodsUnitContributions",
] as const;

async function stockRows(world: ConvexTenantWorld) {
  return await world.t.run(async (ctx) =>
    Promise.all(
      STOCK_TABLES.map(
        async (table) => (await ctx.db.query(table).collect()).length,
      ),
    ),
  );
}

describe("receipt verification", () => {
  it("verifies 30 of 60 leaving 30 open, refuses over-receipt and stale revisions, and replays without counting twice", async () => {
    const { world, issue, receive, receiving, receiver, order } =
      await receivingSetup();
    const stock = await stockRows(world);
    const { orderId } = await issue("a");
    expect((await receiving(orderId)).receivingStatus).toBe("AWAITING");
    const first = allowed(
      await receive("receipt-1", orderId, [
        { lineKey: "L1", acceptedUnits: 30 },
      ]),
    );
    expect(first).toMatchObject(OK);
    const after = await receiving(orderId);
    expect(after).toMatchObject({
      issuedRevision: 1,
      receivingStatus: "PARTIAL",
      lines: [
        {
          lineKey: "L1",
          issuedUnits: 60,
          acceptedUnits: 30,
          canceledUnits: 0,
          outstandingUnits: 30,
        },
      ],
      events: [
        {
          kind: "RECEIPT",
          receivedOn: "2026-11-20",
          issuedRevision: 1,
          lines: [{ lineKey: "L1", units: 30 }],
          remaining: [{ lineKey: "L1", units: 30 }],
          recordedBy: { name: "user_receiver" },
        },
      ],
    });
    // A retry replays; even an expired receipt finds the durable event.
    expect(
      allowed(
        await receive("receipt-1", orderId, [
          { lineKey: "L1", acceptedUnits: 30 },
        ]),
      ),
    ).toMatchObject({ ok: true, replayed: true });
    await world.t.run(async (ctx) => {
      const receipt = await ctx.db
        .query("idempotencyRecords")
        .withIndex("by_orgId_operation_requestId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("operation", "procurement.receipt.record")
            .eq("requestId", "receipt-1"),
        )
        .unique();
      await ctx.db.patch(receipt!._id, { expiresAt: 0 });
    });
    expect(
      allowed(
        await receive("receipt-1", orderId, [
          { lineKey: "L1", acceptedUnits: 30 },
        ]),
      ),
    ).toEqual({ ok: true, id: first.ok ? first.id : "", replayed: true });
    expect((await receiving(orderId)).lines[0]?.acceptedUnits).toBe(30);
    expect(
      allowed(
        await receive("receipt-over", orderId, [
          { lineKey: "L1", acceptedUnits: 31 },
        ]),
      ),
    ).toEqual({ ok: false, code: "OVER_RECEIPT", field: "lines.0" });
    expect(
      allowed(
        await receive(
          "receipt-stale",
          orderId,
          [{ lineKey: "L1", acceptedUnits: 1 }],
          2,
        ),
      ),
    ).toEqual({ ok: false, code: "STALE_REVISION" });
    expect(
      allowed(
        await receiver.mutation(receipts.record, {
          requestId: "receipt-future",
          orderId,
          expectedIssuedRevision: 1,
          receivedOn: "2999-01-01",
          deliveryReference: "DN-future",
          lines: [{ lineKey: "L1", acceptedUnits: 1 }],
        }),
      ),
    ).toEqual({ ok: false, code: "FIELD_INVALID", field: "receivedOn" });
    const listed = allowed(await receiver.query(receipts.listReceiving, {}));
    expect(listed.items).toEqual([
      expect.objectContaining({ orderId, receivingStatus: "PARTIAL" }),
    ]);
    expect((await order(orderId)).order).toMatchObject({
      receivingStatus: "PARTIAL",
      nextAction: "AWAIT_RECEIPT",
    });
    expect(await stockRows(world)).toEqual(stock);
  });

  it("cancels the outstanding 30 and makes exactly 30 reorderable only when still needed", async () => {
    const { issue, receive, receiving, cancel, demandOf, receiver, requester } =
      await receivingSetup();
    const needed = await issue("needed");
    const dropped = await issue("dropped");
    for (const { orderId } of [needed, dropped])
      expect(
        allowed(
          await receive(`receipt-${orderId}`, orderId, [
            { lineKey: "L1", acceptedUnits: 30 },
          ]),
        ),
      ).toMatchObject(OK);
    expect(
      await cancel("cancel-r", needed.orderId, 30, true, receiver),
    ).toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
    expect(
      allowed(await cancel("cancel-31", needed.orderId, 31, true)),
    ).toEqual({ ok: false, code: "NOT_OUTSTANDING", field: "lines.0" });
    const opened = (await receiving(needed.orderId)).version;
    const cancelNeeded = () =>
      cancel("cancel-needed", needed.orderId, 30, true, undefined, opened);
    expect(allowed(await cancelNeeded())).toMatchObject(OK);
    expect(allowed(await cancelNeeded())).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(
      allowed(await cancel("cancel-again", needed.orderId, 1, true)),
    ).toEqual({ ok: false, code: "NOT_OUTSTANDING", field: "lines.0" });
    expect(await demandOf(needed.purchaseRequestId)).toEqual([
      expect.objectContaining({ approvedUnits: 60, openUnits: 30 }),
    ]);
    expect(await receiving(needed.orderId)).toMatchObject({
      receivingStatus: "CLOSED",
      lines: [{ acceptedUnits: 30, canceledUnits: 30, outstandingUnits: 0 }],
      events: [
        { kind: "RECEIPT" },
        { kind: "CANCELLATION", stillNeeded: true, lines: [{ units: 30 }] },
      ],
    });

    expect(
      allowed(await cancel("cancel-dropped", dropped.orderId, 30, false)),
    ).toMatchObject(OK);
    expect(await demandOf(dropped.purchaseRequestId)).toEqual([]);
    const sourcing = allowed(
      await requester.query(orders.requestSourcing, {
        purchaseRequestId: dropped.purchaseRequestId,
      }),
    );
    expect(sourcing?.lines).toEqual([
      expect.objectContaining({
        approvedUnits: 60,
        orderedUnits: 30,
        canceledUnits: 30,
        openUnits: 0,
        orders: [
          expect.objectContaining({ orderedUnits: 30, holdingUnits: 30 }),
        ],
      }),
    ]);
  });

  it("reuses canceled spend and issues a net amendment while preserving the original evidence", async () => {
    const {
      issue,
      receive,
      receiving,
      buyer,
      order,
      cancel,
      demandOf,
      createOrder,
      receiver,
    } = await receivingSetup();
    const { orderId, purchaseRequestId } = await issue("net-amendment");
    expect(
      allowed(
        await receive("received-net", orderId, [
          { lineKey: "L1", acceptedUnits: 30 },
        ]),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(await cancel("canceled-net", orderId, 30, true)),
    ).toMatchObject(OK);
    const afterCancel = await order(orderId);
    const original = afterCancel.revisions[0]!.lines[0]!;
    expect(original).toMatchObject({
      quantityUnits: 60,
      sources: [{ canceledUnits: 30 }],
    });
    expect(afterCancel.envelopes[0]).toMatchObject({
      committedMinor: 30000,
      exceeded: false,
    });

    const [demand] = await demandOf(purchaseRequestId);
    const replacement = allowed(
      await createOrder("replacement-net", [
        { demandId: demand!.demandId, quantityUnits: 30 },
      ]),
    );
    if (!replacement.ok) throw new Error(replacement.code);
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: "authorize-replacement",
          orderId: replacement.id,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);

    const save = (
      requestId: string,
      expectedRevision: number,
      quantityUnits: number,
    ) =>
      buyer.mutation(orders.saveRevision, {
        requestId,
        orderId,
        expectedRevision,
        terms: { paymentTerms: "30 days" },
        lines: [
          {
            lineKey: original.lineKey,
            unitPriceMinor: original.unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
            sources: [
              {
                allocationId: original.sources[0]!.allocationId,
                quantityUnits,
              },
            ],
          },
        ],
      });
    expect(allowed(await save("stale-before-cancel", 1, 60))).toEqual({
      ok: false,
      code: "STALE_REVISION",
    });
    expect(
      allowed(
        await save("net-amendment", afterCancel.order.commandVersion!, 30),
      ),
    ).toMatchObject(OK);
    const pending = await order(orderId);
    expect(pending.revisions).toMatchObject([
      { revision: 2, totalMinor: 30000, lines: [{ quantityUnits: 30 }] },
      { revision: 1, totalMinor: 60000, lines: [{ quantityUnits: 60 }] },
    ]);
    const expectedRevision = pending.order.commandVersion!;
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: "authorize-net",
          orderId,
          expectedRevision,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "send-net",
          orderId,
          expectedRevision,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Sent net quantities.",
        }),
      ),
    ).toMatchObject(OK);
    const issued = await receiving(orderId);
    expect(issued).toMatchObject({
      issuedRevision: 2,
      receivingStatus: "CLOSED",
      lines: [
        {
          issuedUnits: 30,
          acceptedUnits: 30,
          canceledUnits: 0,
          outstandingUnits: 0,
        },
      ],
      events: [
        { kind: "RECEIPT" },
        { kind: "CANCELLATION", issuedRevision: 1 },
      ],
    });
    expect(
      allowed(
        await receiver.mutation(receipts.correct, {
          requestId: "reverse-net",
          orderId,
          expectedIssuedRevision: 2,
          expectedVersion: issued.version,
          eventId: issued.events[0]!.eventId,
          note: "Counted one too many.",
          lines: [{ lineKey: "L1", deltaUnits: -1 }],
        }),
      ),
    ).toMatchObject(OK);
    expect(await receiving(orderId)).toMatchObject({
      receivingStatus: "PARTIAL",
      lines: [{ acceptedUnits: 29, outstandingUnits: 1 }],
    });
    expect(await demandOf(purchaseRequestId)).toEqual([]);
  });

  it("keeps issued orders from before receiving visible to receivers and Finance", async () => {
    const { world, issue, receiver, financeReader, receiving, receive } =
      await receivingSetup();
    const { orderId } = await issue("existing-order");
    await world.t.run(async (ctx) => {
      const id = ctx.db.normalizeId("procurementOrders", orderId)!;
      await ctx.db.patch(id, { receivingStatus: undefined });
    });
    expect(
      allowed(await receiver.query(receipts.listReceiving, {})).items,
    ).toMatchObject([{ orderId, receivingStatus: "AWAITING" }]);
    expect(
      allowed(await financeReader.query(finance.list, {})).items,
    ).toMatchObject([{ orderId, receivingStatus: "AWAITING" }]);
    expect(await receiving(orderId)).toMatchObject({
      receivingStatus: "AWAITING",
      lines: [{ outstandingUnits: 60 }],
    });
    expect(
      allowed(
        await receive("legacy-receipt", orderId, [
          { lineKey: "L1", acceptedUnits: 1 },
        ]),
      ),
    ).toMatchObject(OK);
    expect(await receiving(orderId)).toMatchObject({
      receivingStatus: "PARTIAL",
    });
  });

  it("keeps exception acceptance with its buyer and replays expired resolutions by identity", async () => {
    const { world, issue, receive, receiving, receiver, buyer } =
      await receivingSetup();
    await addMember(world, "user_second_buyer", "PROCUREMENT_BUYER");
    const otherBuyer = world.t.withIdentity({
      subject: "user_second_buyer",
      org_id: "org_fixture_a",
    });
    const { orderId } = await issue("owner-resolution");
    const held = allowed(
      await receive("held-only", orderId, [
        {
          lineKey: "L1",
          acceptedUnits: 0,
          exceptionUnits: 2,
          exceptionReason: "DAMAGED",
        },
      ]),
    );
    if (!held.ok) throw new Error(held.code);
    expect(
      allowed(
        await receiver.mutation(receipts.correct, {
          requestId: "bypass-review",
          orderId,
          expectedIssuedRevision: 1,
          expectedVersion: await receivingVersion(world, orderId),
          eventId: held.id,
          note: "Try to accept held units.",
          lines: [{ lineKey: "L1", deltaUnits: 2 }],
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_CORRECTABLE", field: "lines.0" });
    await receive("held-2", orderId, [
      {
        lineKey: "L1",
        acceptedUnits: 0,
        exceptionUnits: 1,
        exceptionReason: "EXCESS",
      },
    ]);
    const opened = await receiving(orderId);
    const [first, second] = opened.exceptions;
    const resolve = (exceptionId: string, actor = buyer) =>
      actor.mutation(receipts.resolveException, {
        requestId: "accept-once",
        exceptionId,
        expectedIssuedRevision: 1,
        expectedVersion: opened.version,
        resolution: "ACCEPT",
        note: "Checked the item.",
      });
    expect(
      allowed(await otherBuyer.query(receipts.listExceptions, {})).items,
    ).toEqual([]);
    expect(allowed(await resolve(first!.exceptionId, otherBuyer))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    const accepted = allowed(await resolve(first!.exceptionId));
    expect(accepted).toMatchObject(OK);
    await world.t.run(async (ctx) => {
      const row = await ctx.db
        .query("idempotencyRecords")
        .withIndex("by_orgId_operation_requestId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("operation", "procurement.receipt.resolveException")
            .eq("requestId", "accept-once"),
        )
        .unique();
      await ctx.db.patch(row!._id, { expiresAt: 0 });
    });
    expect(allowed(await resolve(first!.exceptionId))).toEqual({
      ok: true,
      id: first!.exceptionId,
      replayed: true,
    });
    expect(allowed(await resolve(second!.exceptionId))).toEqual({
      ok: false,
      code: "REQUEST_ARGUMENT_CONFLICT",
    });
    expect(await receiving(orderId)).toMatchObject({
      lines: [{ acceptedUnits: 2 }],
      exceptions: [{ state: "ACCEPTED" }, { state: "OPEN" }],
    });
  });

  it("closes, corrects, reopens and shows Finance the corrected evidence tied to the issued revision", async () => {
    const { world, issue, receive, receiving, receiver, financeReader, order } =
      await receivingSetup();
    const { orderId } = await issue("a");
    const full = allowed(
      await receive("receipt-60", orderId, [
        { lineKey: "L1", acceptedUnits: 60 },
      ]),
    );
    if (!full.ok) throw new Error(full.code);
    expect((await receiving(orderId)).receivingStatus).toBe("CLOSED");
    expect((await order(orderId)).order.nextAction).toBe("NONE");
    const correct = async (
      requestId: string,
      eventId: string,
      deltaUnits: number,
      expectedVersion?: number,
    ) =>
      receiver.mutation(receipts.correct, {
        requestId,
        orderId,
        expectedIssuedRevision: 1,
        expectedVersion:
          expectedVersion ?? (await receivingVersion(world, orderId)),
        eventId,
        note: "Ten boxes were counted twice.",
        lines: [{ lineKey: "L1", deltaUnits }],
      });
    const opened = (await receiving(orderId)).version;
    const corrected = allowed(await correct("correct-1", full.id, -10, opened));
    expect(corrected).toMatchObject(OK);
    if (!corrected.ok) throw new Error(corrected.code);
    expect(
      allowed(await correct("correct-1", full.id, -10, opened)),
    ).toMatchObject({ replayed: true });
    // The same correction from the same observed balance under a renewed
    // request ID would reverse ten more.
    expect(
      allowed(await correct("correct-renewed", full.id, -10, opened)),
    ).toEqual({ ok: false, code: "STALE_REVISION" });
    expect(await receiving(orderId)).toMatchObject({
      receivingStatus: "PARTIAL",
      lines: [{ acceptedUnits: 50, outstandingUnits: 10 }],
    });
    expect(allowed(await correct("correct-over", full.id, -51))).toEqual({
      ok: false,
      code: "OVER_CORRECTION",
      field: "lines.0",
    });
    expect(allowed(await correct("correct-up", full.id, 11))).toEqual({
      ok: false,
      code: "OVER_RECEIPT",
      field: "lines.0",
    });
    expect(
      allowed(await correct("correct-correction", corrected.id, 1)),
    ).toEqual({ ok: false, code: "NOT_CORRECTABLE", field: "eventId" });
    expect(
      allowed(
        await receiver.mutation(receipts.correct, {
          requestId: "correct-silent",
          orderId,
          expectedIssuedRevision: 1,
          expectedVersion: await receivingVersion(world, orderId),
          eventId: full.id,
          note: " ",
          lines: [{ lineKey: "L1", deltaUnits: -1 }],
        }),
      ),
    ).toEqual({ ok: false, code: "FIELD_INVALID", field: "note" });
    expect(
      allowed(
        await receive("receipt-10", orderId, [
          { lineKey: "L1", acceptedUnits: 10, service: true },
        ]),
      ),
    ).toMatchObject(OK);
    expect((await receiving(orderId)).receivingStatus).toBe("CLOSED");

    const books = allowed(await financeReader.query(finance.list, {}));
    expect(books.items).toEqual([
      expect.objectContaining({
        orderId,
        issuedRevision: 1,
        receivingStatus: "CLOSED",
        totalMinor: 60000,
      }),
    ]);
    expect(
      allowed(await financeReader.query(finance.get, { orderId })),
    ).toEqual(
      expect.objectContaining({
        orderId,
        issuedRevision: 1,
        issue: expect.objectContaining({ channel: "EMAIL" }),
        lines: [
          expect.objectContaining({ issuedUnits: 60, acceptedUnits: 60 }),
        ],
        events: [
          expect.objectContaining({
            eventId: full.id,
            kind: "RECEIPT",
            remaining: [{ lineKey: "L1", units: 50 }],
          }),
          expect.objectContaining({
            kind: "CORRECTION",
            correctsEventId: full.id,
            note: "Ten boxes were counted twice.",
            lines: [{ lineKey: "L1", units: -10 }],
          }),
          expect.objectContaining({
            kind: "RECEIPT",
            lines: [{ lineKey: "L1", units: 10, service: true }],
          }),
        ],
      }),
    );
    expect(
      await receive(
        "finance-receipt",
        orderId,
        [{ lineKey: "L1", acceptedUnits: 1 }],
        1,
        financeReader,
      ),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
  });

  it("holds damage and receipts against a pending reduction for review while other lines stay receivable", async () => {
    const { world, issue, receive, receiving, buyer, cancel, order } =
      await receivingSetup();
    const { orderId } = await issue("a", [
      { ...hundred, quantityUnits: 60 },
      { ...hundred, description: "Safety goggles", quantityUnits: 10 },
    ]);
    const issued = await order(orderId);
    const [gloves, goggles] = issued.revisions[0]!.lines;
    const revise = (
      requestId: string,
      glovesUnits: number,
      expectedRevision = 1,
    ) =>
      buyer.mutation(orders.saveRevision, {
        requestId,
        orderId,
        expectedRevision,
        terms: {},
        lines: [gloves!, goggles!].map((line, index) => ({
          lineKey: line.lineKey,
          unitPriceMinor: line.unitPriceMinor,
          discountBasisPoints: 0,
          taxRateBasisPoints: 0,
          sources: [
            {
              allocationId: line.sources[0]!.allocationId,
              quantityUnits: index === 0 ? glovesUnits : line.quantityUnits,
            },
          ],
        })),
      });
    expect(allowed(await revise("reduce", 50))).toMatchObject(OK);
    expect(
      allowed(
        await receive("receipt-held", orderId, [
          { lineKey: "L1", acceptedUnits: 20 },
          {
            lineKey: "L2",
            acceptedUnits: 5,
            exceptionUnits: 1,
            exceptionReason: "DAMAGED",
          },
        ]),
      ),
    ).toMatchObject(OK);
    const held = await receiving(orderId);
    expect(held).toMatchObject({
      amendmentPending: true,
      receivingStatus: "PARTIAL",
      lines: [
        { lineKey: "L1", acceptedUnits: 0, reductionPending: true },
        { lineKey: "L2", acceptedUnits: 5, reductionPending: false },
      ],
    });
    const queue = allowed(await buyer.query(receipts.listExceptions, {}));
    expect(queue.items).toEqual([
      expect.objectContaining({
        lineKey: "L1",
        reason: "AMENDMENT_PENDING",
        units: 20,
        owner: expect.objectContaining({ name: "user_buyer" }),
        nextAction: "ISSUE_AMENDMENT",
      }),
      expect.objectContaining({
        lineKey: "L2",
        reason: "DAMAGED",
        units: 1,
        nextAction: "RESOLVE",
      }),
    ]);
    const [pending, damaged] = queue.items;
    const resolve = async (
      requestId: string,
      exceptionId: string,
      resolution: "ACCEPT" | "RETURN",
      expectedIssuedRevision = 1,
    ) =>
      buyer.mutation(receipts.resolveException, {
        requestId,
        exceptionId,
        expectedIssuedRevision,
        expectedVersion: await receivingVersion(world, exceptionId),
        resolution,
        note: "Checked with the supplier.",
      });
    expect(
      allowed(await resolve("accept-early", pending!.exceptionId, "ACCEPT")),
    ).toEqual({
      ok: false,
      code: "AMENDMENT_PENDING",
    });
    expect(allowed(await cancel("cancel-pending", orderId, 1, true))).toEqual({
      ok: false,
      code: "AMENDMENT_PENDING",
    });
    for (const result of [
      await buyer.mutation(orders.authorize, {
        requestId: "authorize-2",
        orderId,
        expectedRevision: 2,
      }),
      await buyer.mutation(orders.recordManualSend, {
        requestId: "send-2",
        orderId,
        expectedRevision: 2,
        channel: "EMAIL" as const,
        recipient: "sales@siam.example",
        sentAt: Date.now(),
        evidenceNote: "Sent the reduced PO.",
      }),
    ])
      expect(allowed(result)).toMatchObject(OK);
    expect(
      allowed(
        await receive("receipt-old", orderId, [
          { lineKey: "L1", acceptedUnits: 1 },
        ]),
      ),
    ).toEqual({ ok: false, code: "STALE_REVISION" });
    expect(
      allowed(await resolve("accept", pending!.exceptionId, "ACCEPT", 2)),
    ).toMatchObject(OK);
    expect(
      allowed(await resolve("return", damaged!.exceptionId, "RETURN", 2)),
    ).toMatchObject(OK);
    expect(
      allowed(await resolve("return-again", damaged!.exceptionId, "RETURN", 2)),
    ).toEqual({
      ok: false,
      code: "ALREADY_RESOLVED",
    });
    expect(await receiving(orderId)).toMatchObject({
      issuedRevision: 2,
      amendmentPending: false,
      lines: [
        { lineKey: "L1", issuedUnits: 50, acceptedUnits: 20 },
        { lineKey: "L2", issuedUnits: 10, acceptedUnits: 5 },
      ],
      exceptions: [
        { state: "ACCEPTED", nextAction: "NONE" },
        { state: "RETURNED", resolutionNote: "Checked with the supplier." },
      ],
    });
    expect(
      allowed(await buyer.query(receipts.listExceptions, {})).items,
    ).toEqual([]);
    // An amendment cannot order less than was already received.
    expect(allowed(await revise("below", 19, 2))).toEqual({
      ok: false,
      code: "BELOW_RECEIVED",
      field: "lines.0.sources.0",
    });
  });

  it("refuses a receipt beyond the history limit atomically and still allows returning an exception", async () => {
    const { world, buyer, issue, receive, receiving } = await receivingSetup();
    const { orderId } = await issue("history-limit");
    expect(
      allowed(
        await receive("initial-hold", orderId, [
          {
            lineKey: "L1",
            acceptedUnits: 0,
            exceptionUnits: 1,
            exceptionReason: "DAMAGED",
          },
        ]),
      ),
    ).toMatchObject(OK);
    const [exception] = (await receiving(orderId)).exceptions;
    await world.t.run(async (ctx) => {
      const row = await ctx.db.get(
        ctx.db.normalizeId(
          "procurementReceivingExceptions",
          exception!.exceptionId,
        )!,
      );
      if (row === null) throw new Error("Missing exception.");
      const { _id, _creationTime, ...fields } = row;
      for (let n = 1; n < 100; n++)
        await ctx.db.insert("procurementReceivingExceptions", fields);
    });
    expect(
      allowed(
        await receive("would-overflow", orderId, [
          {
            lineKey: "L1",
            acceptedUnits: 1,
            exceptionUnits: 1,
            exceptionReason: "DAMAGED",
          },
        ]),
      ),
    ).toEqual({ ok: false, code: "RECEIVING_LIMIT" });
    expect(await receiving(orderId)).toMatchObject({
      lines: [{ acceptedUnits: 0 }],
      events: [{ kind: "RECEIPT" }],
    });
    await world.t.run(async (ctx) => {
      const row = await ctx.db.get(
        ctx.db.normalizeId("procurementReceivingEvents", exception!.eventId)!,
      );
      if (row === null) throw new Error("Missing event.");
      for (let n = 1; n < 200; n++)
        await ctx.db.insert("procurementReceivingEvents", {
          orgId: row.orgId,
          orderId: row.orderId,
          kind: "RECEIPT",
          issuedRevision: 1,
          lines: row.lines,
          recordedByUserId: row.recordedByUserId,
          recordedAt: row.recordedAt,
        });
    });
    expect(
      allowed(
        await buyer.mutation(receipts.resolveException, {
          requestId: "return-at-limit",
          exceptionId: exception!.exceptionId,
          expectedIssuedRevision: 1,
          expectedVersion: await receivingVersion(world, orderId),
          resolution: "RETURN",
          note: "Returned to supplier.",
        }),
      ),
    ).toMatchObject(OK);
    expect(
      (await receiving(orderId)).exceptions.find(
        (row) => row.exceptionId === exception!.exceptionId,
      ),
    ).toMatchObject({ state: "RETURNED" });
  });

  it("preserves service acceptance held for a pending reduction and accepted by the buyer", async () => {
    const { world, issue, buyer, order, receive, receiving } =
      await receivingSetup();
    const { orderId } = await issue("held-service");
    const line = (await order(orderId)).revisions[0]!.lines[0]!;
    expect(
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: "reduce-service",
          orderId,
          expectedRevision: 1,
          terms: {},
          lines: [
            {
              lineKey: "L1",
              unitPriceMinor: 1000,
              discountBasisPoints: 0,
              taxRateBasisPoints: 0,
              sources: [
                {
                  allocationId: line.sources[0]!.allocationId,
                  quantityUnits: 59,
                },
              ],
            },
          ],
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await receive("held-service-receipt", orderId, [
          { lineKey: "L1", acceptedUnits: 60, service: true },
        ]),
      ),
    ).toMatchObject(OK);
    const [exception] = (await receiving(orderId)).exceptions;
    expect(exception).toMatchObject({ reason: "AMENDMENT_PENDING", units: 60 });
    expect(
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "discard-service-reduction",
          orderId,
          expectedRevision: 2,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(receipts.resolveException, {
          requestId: "accept-service",
          exceptionId: exception!.exceptionId,
          expectedIssuedRevision: 1,
          expectedVersion: await receivingVersion(world, orderId),
          resolution: "ACCEPT",
          note: "Service performed.",
        }),
      ),
    ).toMatchObject(OK);
    expect(await receiving(orderId)).toMatchObject({
      receivingStatus: "CLOSED",
      events: [
        { lines: [{ units: 0 }] },
        { lines: [{ units: 60, service: true }] },
      ],
    });
  });

  it("gates every receiving endpoint by grant and isolates organizations", async () => {
    const {
      world,
      issue,
      receive,
      foreign,
      receiver,
      raiser: plain,
    } = await receivingSetup();
    const { orderId } = await issue("a");
    const receipt = allowed(
      await receive("receipt", orderId, [
        {
          lineKey: "L1",
          acceptedUnits: 1,
          exceptionUnits: 1,
          exceptionReason: "EXCESS",
        },
      ]),
    );
    if (!receipt.ok) throw new Error(receipt.code);
    const exceptionId = allowed(
      await receiver.query(receipts.get, { orderId }),
    )!.exceptions[0]!.exceptionId;
    const reads = (actor: typeof foreign) =>
      Promise.all([
        actor.query(receipts.listReceiving, {}),
        actor.query(receipts.get, { orderId }),
        actor.query(receipts.listExceptions, {}),
        actor.query(finance.list, {}),
        actor.query(finance.get, { orderId }),
      ]);
    const commands = (actor: typeof foreign, prefix: string) =>
      Promise.all([
        actor.mutation(receipts.record, {
          requestId: `${prefix}-record`,
          orderId,
          expectedIssuedRevision: 1,
          receivedOn: "2026-11-20",
          deliveryReference: `DN-${prefix}`,
          lines: [{ lineKey: "L1", acceptedUnits: 1 }],
        }),
        actor.mutation(receipts.correct, {
          requestId: `${prefix}-correct`,
          orderId,
          expectedIssuedRevision: 1,
          expectedVersion: 0,
          eventId: receipt.id,
          note: "x",
          lines: [{ lineKey: "L1", deltaUnits: -1 }],
        }),
        actor.mutation(receipts.cancelOutstanding, {
          requestId: `${prefix}-cancel`,
          orderId,
          expectedIssuedRevision: 1,
          expectedVersion: 0,
          reason: "x",
          stillNeeded: true,
          lines: [{ lineKey: "L1", units: 1 }],
        }),
        actor.mutation(receipts.resolveException, {
          requestId: `${prefix}-resolve`,
          exceptionId,
          expectedIssuedRevision: 1,
          expectedVersion: 0,
          resolution: "RETURN" as const,
          note: "x",
        }),
      ]);
    for (const outcome of [
      ...(await reads(plain)),
      ...(await commands(plain, "plain")),
    ])
      expect(outcome).toMatchObject({
        ok: false,
        denial: { code: "AUTHORIZATION_DENIED" },
      });
    for (const outcome of [
      ...(await reads(foreign)),
      ...(await commands(foreign, "off")),
    ])
      expect(outcome).toMatchObject({ ok: false });
    await world.t.mutation(provision.enableForOrganization, {
      orgId: world.orgB,
    });
    const [receiving, read, exceptions, books, foreignBook] =
      await reads(foreign);
    expect(allowed(receiving)).toEqual({ items: [], isDone: true });
    expect(allowed(read)).toBeNull();
    expect(allowed(exceptions)).toEqual({ items: [], isDone: true });
    expect(allowed(books)).toEqual({ items: [], isDone: true });
    expect(allowed(foreignBook)).toBeNull();
    for (const outcome of await commands(foreign, "on"))
      expect(allowed(outcome)).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

/* Audit regressions ------------------------------------------------------- */

describe("receiving destination scope", () => {
  it("rejects disallowed destination access for warehouse-scoped members on every purchasing read and write", async () => {
    const base = await receivingSetup();
    const { world, buyer, issue, receive, receiving, approve } = base;
    const bravo = world.warehouses.bravoA;
    const alpha = world.warehouses.alphaA;
    // An org-wide buyer issues one order to each warehouse; BRAVO's holds a
    // damaged unit for review and its request keeps 40 units open.
    const alphaOrder = await issue("alpha-order");
    const bravoRequest = await approve(
      "bravo-request",
      [hundred],
      base.raiser,
      bravo,
    );
    const bravoOrder = await issue("bravo-order", undefined, bravo);
    const [bravoDemand] = (await base.demandOf(bravoRequest)).map((row) => row);
    expect(bravoDemand).toMatchObject({
      destinationWarehouseId: bravo,
      destination: "Warehouse BRAVO",
    });
    expect(
      allowed(
        await receive("bravo-damaged", bravoOrder.orderId, [
          {
            lineKey: "L1",
            acceptedUnits: 10,
            exceptionUnits: 1,
            exceptionReason: "DAMAGED",
          },
        ]),
      ),
    ).toMatchObject(OK);
    const receiptId = (await receiving(bravoOrder.orderId)).events[0]!.eventId;
    const exceptionId = (await receiving(bravoOrder.orderId)).exceptions[0]!
      .exceptionId;
    // An order never mixes destinations.
    const [alphaDemand] = await base.demandOf(await approve("alpha-request"));
    expect(
      allowed(
        await base.createOrder("po-mixed", [
          { demandId: alphaDemand!.demandId, quantityUnits: 1 },
          { demandId: bravoDemand!.demandId, quantityUnits: 1 },
        ]),
      ),
    ).toEqual({ ok: false, code: "DESTINATION_MISMATCH", field: "sources.1" });

    const scoped = async (clerkUserId: string, roleKey: string) => {
      const userId = await addMember(world, clerkUserId, roleKey);
      await scopeMember(world, userId, [alpha]);
      return {
        userId,
        actor: world.t.withIdentity({
          subject: clerkUserId,
          org_id: "org_fixture_a",
        }),
      };
    };
    const receiver = await scoped("alpha_receiver", "PROCUREMENT_RECEIVER");
    const scopedBuyer = await scoped("alpha_buyer", "PROCUREMENT_BUYER");
    const reader = await scoped("alpha_finance", "PROCUREMENT_FINANCE");
    const raiser = await scoped("alpha_requester", "PROCUREMENT_REQUESTER");
    const ids = (items: readonly { orderId: string }[]) =>
      items.map((item) => item.orderId);

    // Receiver: lists, direct reads, receipts and corrections.
    const scopedList = allowed(
      await receiver.actor.query(receipts.listReceiving, {}),
    );
    expect(ids(scopedList.items)).toEqual([alphaOrder.orderId]);
    expect(
      allowed(
        await receiver.actor.query(receipts.get, {
          orderId: bravoOrder.orderId,
        }),
      ),
    ).toBeNull();
    expect(
      allowed(
        await receive(
          "scoped-bravo",
          bravoOrder.orderId,
          [{ lineKey: "L1", acceptedUnits: 10 }],
          1,
          receiver.actor,
        ),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(
      allowed(
        await receiver.actor.mutation(receipts.correct, {
          requestId: "scoped-correct",
          orderId: bravoOrder.orderId,
          expectedIssuedRevision: 1,
          expectedVersion: await receivingVersion(world, bravoOrder.orderId),
          eventId: receiptId,
          note: "Counted twice",
          lines: [{ lineKey: "L1", deltaUnits: -1 }],
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(
      allowed(
        await receive(
          "scoped-alpha",
          alphaOrder.orderId,
          [{ lineKey: "L1", acceptedUnits: 10 }],
          1,
          receiver.actor,
        ),
      ),
    ).toMatchObject(OK);

    // Buyer: queue, order and request reads, ordering, revisions, sign-off,
    // cancellation and review exceptions.
    const queue = allowed(await scopedBuyer.actor.query(orders.listQueue, {}));
    expect(queue.demand.map((row) => row.destinationWarehouseId)).toEqual([
      alpha,
    ]);
    expect(ids(queue.orders)).toEqual([alphaOrder.orderId]);
    const bravoRead = { orderId: bravoOrder.orderId };
    expect(
      allowed(await scopedBuyer.actor.query(orders.get, bravoRead)),
    ).toBeNull();
    expect(
      allowed(await scopedBuyer.actor.query(orders.getForRelease, bravoRead)),
    ).toBeNull();
    expect(
      allowed(
        await scopedBuyer.actor.query(orders.requestSourcing, {
          purchaseRequestId: bravoRequest,
        }),
      ),
    ).toBeNull();
    expect(
      allowed(
        await base.createOrder(
          "scoped-po",
          [{ demandId: bravoDemand!.demandId, quantityUnits: 1 }],
          scopedBuyer.actor,
        ),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND", field: "sources.0" });
    const bravoVersion = await receivingVersion(world, bravoOrder.orderId);
    const bravoCommands = [
      scopedBuyer.actor.mutation(orders.saveRevision, {
        requestId: "scoped-revise",
        orderId: bravoOrder.orderId,
        expectedRevision: 1,
        terms: { paymentTerms: "Net 30" },
        lines: [],
      }),
      scopedBuyer.actor.mutation(orders.authorize, {
        requestId: "scoped-authorize",
        orderId: bravoOrder.orderId,
        expectedRevision: 1,
      }),
      scopedBuyer.actor.mutation(orders.cancelDraft, {
        requestId: "scoped-cancel-draft",
        orderId: bravoOrder.orderId,
        expectedRevision: 1,
      }),
      scopedBuyer.actor.mutation(receipts.cancelOutstanding, {
        requestId: "scoped-cancel",
        orderId: bravoOrder.orderId,
        expectedIssuedRevision: 1,
        expectedVersion: bravoVersion,
        reason: "Supplier cannot deliver the rest.",
        stillNeeded: true,
        lines: [{ lineKey: "L1", units: 1 }],
      }),
      scopedBuyer.actor.mutation(receipts.resolveException, {
        requestId: "scoped-resolve",
        exceptionId,
        expectedIssuedRevision: 1,
        expectedVersion: bravoVersion,
        resolution: "RETURN",
        note: "Returned to the supplier.",
      }),
    ];
    for (const outcome of await Promise.all(bravoCommands))
      expect(allowed(outcome)).toEqual({ ok: false, code: "NOT_FOUND" });
    // The owning org-wide buyer still sees the BRAVO exception.
    expect(
      allowed(await buyer.query(receipts.listExceptions, {})).items.map(
        (item) => item.exceptionId,
      ),
    ).toEqual([exceptionId]);

    // Finance: the book and a direct read.
    expect(
      ids(allowed(await reader.actor.query(finance.list, {})).items),
    ).toEqual([alphaOrder.orderId]);
    expect(
      allowed(
        await reader.actor.query(finance.get, { orderId: bravoOrder.orderId }),
      ),
    ).toBeNull();

    // Requester: choices, creation, and their own list once out of scope.
    expect(
      allowed(await raiser.actor.query(requests.destinations, {})).items,
    ).toEqual([{ warehouseId: alpha, code: "ALPHA", name: "Warehouse ALPHA" }]);
    const draftFor = (destinationWarehouseId: string, requestId: string) =>
      raiser.actor.mutation(requests.createDraft, {
        requestId,
        ...draftFields,
        destinationWarehouseId,
      });
    expect(allowed(await draftFor(bravo, "scoped-pr-bravo"))).toEqual({
      ok: false,
      code: "DESTINATION_UNAVAILABLE",
      field: "destinationWarehouseId",
    });
    const own = allowed(await draftFor(alpha, "scoped-pr-alpha"));
    if (!own.ok) throw new Error(own.code);
    expect(
      allowed(await raiser.actor.query(requests.listMine, {})).items,
    ).toEqual([expect.objectContaining({ purchaseRequestId: own.id })]);
    await scopeMember(world, raiser.userId, [bravo]);
    expect(
      allowed(await raiser.actor.query(requests.listMine, {})).items,
    ).toEqual([]);
    expect(
      allowed(
        await raiser.actor.query(requests.getMine, {
          purchaseRequestId: own.id,
        }),
      ),
    ).toBeNull();
    expect(
      allowed(
        await raiser.actor.mutation(requests.submit, {
          requestId: "scoped-submit",
          purchaseRequestId: own.id,
          expectedVersion: 1,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });

    // Granting BRAVO opens it; organization-wide members kept full access.
    await scopeMember(world, receiver.userId, [alpha, bravo]);
    expect(
      ids(
        allowed(await receiver.actor.query(receipts.listReceiving, {})).items,
      ).sort(),
    ).toEqual([alphaOrder.orderId, bravoOrder.orderId].sort());
    expect(
      allowed(
        await receive(
          "scoped-bravo-granted",
          bravoOrder.orderId,
          [{ lineKey: "L1", acceptedUnits: 10 }],
          1,
          receiver.actor,
        ),
      ),
    ).toMatchObject(OK);
  }, 30_000);
});

describe("approval envelope across split orders", () => {
  it("sends the second split order for reapproval when rounding would commit more than the approved amount", async () => {
    const { approve, demandOf, createOrder, order, buyer } =
      await sourcingSetup();
    // 1.0 unit at 1 satang: the approver saw 1 satang.
    const pr = await approve("rounding", [
      { ...hundred, quantityUnits: 10, quantityScale: 1, unitPriceMinor: 1 },
    ]);
    const [demand] = await demandOf(pr);
    const split = async (index: number) => {
      const created = allowed(
        await createOrder(`rounded-po-${index}`, [
          { demandId: demand!.demandId, quantityUnits: 5 },
        ]),
      );
      if (!created.ok) throw new Error(created.code);
      return created.id;
    };
    const authorize = (orderId: string, index: number) =>
      buyer.mutation(orders.authorize, {
        requestId: `rounded-auth-${index}`,
        orderId,
        expectedRevision: 1,
      });
    // The first half fits: its order states 1 satang, rounded half up.
    const first = await split(0);
    expect(allowed(await authorize(first, 0))).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "rounded-send-0",
          orderId: first,
          expectedRevision: 1,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Sent the signed PO.",
        }),
      ),
    ).toMatchObject(OK);
    // The second half would commit a second satang against the one approved.
    const second = await split(1);
    const detail = await order(second);
    expect(detail.revisions[0]!.totalMinor).toBe(1);
    expect(detail.order.revisionStatus).toBe("REAPPROVAL_REQUIRED");
    expect(detail.envelopes).toEqual([
      expect.objectContaining({
        approvedMinor: 1,
        committedMinor: 2,
        exceeded: true,
      }),
    ]);
    expect(allowed(await authorize(second, 1))).toEqual({
      ok: false,
      code: "REAPPROVAL_REQUIRED",
    });
  });
});

describe("one business event per delivery", () => {
  it("refuses the same delivery reference under a renewed request ID unless a separate delivery is confirmed", async () => {
    const { world, issue, receive, receiving, receiver } =
      await receivingSetup();
    const { orderId } = await issue("same-delivery");
    const lines = [{ lineKey: "L1", acceptedUnits: 30 }];
    expect(
      allowed(
        await receive(
          "delivery-before-reload",
          orderId,
          lines,
          1,
          receiver,
          "DN-1",
        ),
      ),
    ).toMatchObject(OK);
    // The reloaded form sends a new request ID with the same delivery note.
    expect(
      allowed(
        await receive(
          "delivery-after-reload",
          orderId,
          lines,
          1,
          receiver,
          " dn-1 ",
        ),
      ),
    ).toEqual({
      ok: false,
      code: "DUPLICATE_DELIVERY",
      field: "deliveryReference",
    });
    let snapshot = await receiving(orderId);
    expect(snapshot.receivingStatus).toBe("PARTIAL");
    expect(snapshot.lines[0]!.acceptedUnits).toBe(30);
    expect(
      snapshot.events.filter((event) => event.deliveryReference === "DN-1"),
    ).toHaveLength(1);
    // A genuine second delivery under the same reference is confirmed explicitly.
    expect(
      allowed(
        await receiver.mutation(receipts.record, {
          requestId: "second-delivery",
          orderId,
          expectedIssuedRevision: 1,
          receivedOn: "2026-11-21",
          deliveryReference: "DN-1",
          separateDelivery: true,
          expectedVersion: await receivingVersion(world, orderId),
          lines,
        }),
      ),
    ).toMatchObject(OK);
    snapshot = await receiving(orderId);
    expect(snapshot.receivingStatus).toBe("CLOSED");
    expect(snapshot.lines[0]!.acceptedUnits).toBe(60);
  });
});

describe("orphaned receiving exceptions", () => {
  it("lets another buyer take over and resolve an exception once its owner loses sourcing, and audits the takeover", async () => {
    const { issue, receive, receiving, world, requester } =
      await receivingSetup();
    const { orderId } = await issue("orphan-exception");
    expect(
      allowed(
        await receive("orphan-damaged", orderId, [
          {
            lineKey: "L1",
            acceptedUnits: 59,
            exceptionUnits: 1,
            exceptionReason: "DAMAGED",
          },
        ]),
      ),
    ).toMatchObject(OK);
    const [exception] = (await receiving(orderId)).exceptions;
    const resolve = async (requestId: string) =>
      requester.mutation(receipts.resolveException, {
        requestId,
        exceptionId: exception!.exceptionId,
        expectedIssuedRevision: 1,
        expectedVersion: await receivingVersion(world, orderId),
        resolution: "ACCEPT",
        note: "Supplier credited the damage; accepted as is.",
      });
    // While its owner can still resolve it, it stays theirs.
    expect(
      allowed(await requester.query(receipts.listExceptions, {})).items,
    ).toEqual([]);
    expect(allowed(await resolve("too-early"))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    await world.t.run(async ({ db }) => {
      const membership = await db
        .query("memberships")
        .withIndex("by_orgId_status_userId", (query) =>
          query
            .eq("orgId", world.orgA)
            .eq("status", "ACTIVE")
            .eq("userId", exception!.owner.userId as GenericId<"users">),
        )
        .unique();
      const grants = await db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (query) =>
          query.eq("orgId", world.orgA).eq("membershipId", membership!._id),
        )
        .collect();
      for (const grant of grants) await db.delete(grant._id);
    });
    expect(
      allowed(await requester.query(receipts.listExceptions, {})).items,
    ).toEqual([
      expect.objectContaining({
        exceptionId: exception!.exceptionId,
        owner: expect.objectContaining({ userId: exception!.owner.userId }),
      }),
    ]);
    // Offered to a buyer who may take it over, not to the receiver.
    expect(
      (await receiving(orderId)).exceptions[0]!.takeoverAvailable,
    ).toBeUndefined();
    expect(
      allowed(await requester.query(orders.get, { orderId }))!.receiving!
        .exceptions[0]!.takeoverAvailable,
    ).toBe(true);
    expect(allowed(await resolve("take-over"))).toMatchObject(OK);
    const after = await receiving(orderId);
    expect(after.receivingStatus).toBe("CLOSED");
    expect(after.exceptions[0]).toMatchObject({
      state: "ACCEPTED",
      owner: { userId: world.userA },
    });
    expect(await storedAuditEvents(world, world.orgA)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entityTable: "procurementReceivingExceptions",
          entityId: exception!.exceptionId,
          changes: [{ field: "state" }, { field: "ownerUserId" }],
        }),
      ]),
    );
  });
});

describe("orphaned receiving exceptions by warehouse scope", () => {
  it("lets a buyer who reaches the warehouse take over once the owner's scope no longer covers it", async () => {
    const { issue, receive, receiving, world, requester } =
      await receivingSetup();
    const { orderId } = await issue("out-of-scope-owner");
    expect(
      allowed(
        await receive("out-of-scope-damaged", orderId, [
          {
            lineKey: "L1",
            acceptedUnits: 59,
            exceptionUnits: 1,
            exceptionReason: "DAMAGED",
          },
        ]),
      ),
    ).toMatchObject(OK);
    const [exception] = (await receiving(orderId)).exceptions;
    // The owner keeps the sourcing grant but now only reaches BRAVO.
    await scopeMember(world, exception!.owner.userId as GenericId<"users">, [
      world.warehouses.bravoA,
    ]);
    expect(
      allowed(await requester.query(receipts.listExceptions, {})).items,
    ).toEqual([
      expect.objectContaining({ exceptionId: exception!.exceptionId }),
    ]);
    expect(
      allowed(
        await requester.mutation(receipts.resolveException, {
          requestId: "out-of-scope-take-over",
          exceptionId: exception!.exceptionId,
          expectedIssuedRevision: 1,
          expectedVersion: await receivingVersion(world, orderId),
          resolution: "RETURN",
          note: "Returned the damaged box to the supplier.",
        }),
      ),
    ).toMatchObject(OK);
    expect((await receiving(orderId)).exceptions[0]).toMatchObject({
      state: "RETURNED",
      owner: { userId: world.userA },
    });
  });
});

describe("envelope sign-off over many revisions", () => {
  it("refuses the policy owner's own newest revision and a pending change too long to check completely", async () => {
    const { approve, demandOf, createOrder, buyer, order, requester, raiser } =
      await sourcingSetup();
    const [demand] = await demandOf(
      await approve("many-revisions", [hundred], raiser),
    );
    const created = allowed(
      await createOrder("many-revs-po", [
        { demandId: demand!.demandId, quantityUnits: 60 },
      ]),
    );
    if (!created.ok) throw new Error(created.code);
    const orderId = created.id;
    const [line] = (await order(orderId)).revisions[0]!.lines;
    const allocationId = line!.sources[0]!.allocationId;
    const save = (
      revision: number,
      author: typeof buyer,
      unitPriceMinor: number,
    ) =>
      author.mutation(orders.saveRevision, {
        requestId: `many-revs-${revision}`,
        orderId,
        expectedRevision: revision,
        terms: { paymentTerms: `Net ${revision}` },
        lines: [
          {
            lineKey: line!.lineKey,
            unitPriceMinor,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
            sources: [{ allocationId, quantityUnits: 60 }],
          },
        ],
      });
    for (let revision = 1; revision < 100; revision += 1)
      expect(allowed(await save(revision, buyer, 1_000))).toMatchObject(OK);
    // The policy owner prepares revision 101, beyond the envelope.
    expect(allowed(await save(100, requester, 1_700))).toMatchObject(OK);
    expect((await order(orderId)).order).toMatchObject({
      revision: 101,
      revisionStatus: "REAPPROVAL_REQUIRED",
    });
    const authorize = (requestId: string, expectedRevision: number) =>
      requester.mutation(orders.authorize, {
        requestId,
        orderId,
        expectedRevision,
      });
    expect(allowed(await authorize("self-authorize-101", 101))).toEqual({
      ok: false,
      code: "REAPPROVAL_REQUIRED",
    });
    // A buyer's revision on top still carries the owner's earlier one,
    // which lies beyond a complete read: refused, not partly checked.
    expect(allowed(await save(101, buyer, 1_700))).toMatchObject(OK);
    expect(allowed(await authorize("self-authorize-102", 102))).toEqual({
      ok: false,
      code: "REVISION_LIMIT",
    });
    expect((await order(orderId)).order.revisionStatus).toBe(
      "REAPPROVAL_REQUIRED",
    );
  }, 60_000);
});

describe("round 2 audit regressions", () => {
  it("reallocates the rounded order amount across all remaining sources after a cancellation", async () => {
    const { approve, demandOf, createOrder, buyer, order, cancel } =
      await receivingSetup();
    const priced = { ...hundred, quantityScale: 1, unitPriceMinor: 1 };
    const a = await approve("shared-round-a", [
      { ...priced, quantityUnits: 4 },
    ]);
    const b = await approve("shared-round-b", [
      { ...priced, quantityUnits: 5 },
    ]);
    const [da] = await demandOf(a);
    const [db] = await demandOf(b);
    const first = allowed(
      await createOrder("shared-round-first", [
        { demandId: da!.demandId, quantityUnits: 3 },
        { demandId: db!.demandId, quantityUnits: 4 },
      ]),
    );
    if (!first.ok) throw new Error(first.code);
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: "shared-round-auth",
          orderId: first.id,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "shared-round-send",
          orderId: first.id,
          expectedRevision: 1,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Sent the signed PO.",
        }),
      ),
    ).toMatchObject(OK);
    // Latest source first: the 0.1 comes off B's share.
    expect(
      allowed(await cancel("shared-round-cancel", first.id, 1, true)),
    ).toMatchObject(OK);
    const next = allowed(
      await createOrder("shared-round-next", [
        { demandId: da!.demandId, quantityUnits: 1 },
      ]),
    );
    if (!next.ok) throw new Error(next.code);
    // Both live shares are 0.3. The 0.6 net line rounds to one satang,
    // which the cumulative split gives to A's first share.
    expect((await order(next.id)).envelopes).toEqual([
      expect.objectContaining({
        purchaseRequestId: a,
        approvedMinor: 0,
        committedMinor: 1,
        exceeded: true,
      }),
    ]);
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: "shared-round-next-auth",
          orderId: next.id,
          expectedRevision: 1,
        }),
      ),
    ).toEqual({ ok: false, code: "REAPPROVAL_REQUIRED" });
  });

  it("checks current warehouse scope before acknowledging either kind of create replay", async () => {
    const { world, approve, demandOf, createOrder, order, requester, draft } =
      await sourcingSetup();
    const [demand] = await demandOf(await approve("replay-scope"));
    const inputs = [{ demandId: demand!.demandId, quantityUnits: 20 }];
    const active = allowed(await createOrder("replay-scope-active", inputs));
    const expired = allowed(await createOrder("replay-scope-expired", inputs));
    if (!active.ok || !expired.ok)
      throw new Error("Could not create fixture orders");
    const requestDraft = { ...draft, title: "Replay scope" };
    const created = allowed(
      await requester.mutation(requests.createDraft, {
        requestId: "replay-scope-request",
        ...requestDraft,
      }),
    );
    expect(created).toMatchObject(OK);
    const { owner } = (await order(active.id)).order;
    // Expire one live receipt so the durable business replay answers.
    await world.t.run(async ({ db }) => {
      const receipt = await db
        .query("idempotencyRecords")
        .withIndex("by_orgId_operation_requestId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("operation", "procurement.order.create")
            .eq("requestId", "replay-scope-expired"),
        )
        .unique();
      await db.patch(receipt!._id, { expiresAt: 0 });
    });
    await scopeMember(world, owner.userId as GenericId<"users">, [
      world.warehouses.bravoA,
    ]);
    await scopeMember(world, world.userA, [world.warehouses.bravoA]);
    expect(await order(active.id)).toBeNull();
    const outcomes = await Promise.all(
      ["replay-scope-active", "replay-scope-expired"].map(async (key) =>
        allowed(await createOrder(key, inputs)),
      ),
    );
    expect(outcomes).toEqual([
      { ok: false, code: "NOT_FOUND", field: "sources.0" },
      { ok: false, code: "NOT_FOUND", field: "sources.0" },
    ]);
    expect(
      allowed(
        await requester.mutation(requests.createDraft, {
          requestId: "replay-scope-request",
          ...requestDraft,
        }),
      ),
    ).toEqual({
      ok: false,
      code: "DESTINATION_UNAVAILABLE",
      field: "destinationWarehouseId",
    });
  });

  it("refuses a second cancellation from the same observed balance with a renewed client request ID", async () => {
    const { issue, cancel, receiving, demandOf } = await receivingSetup();
    const { orderId, purchaseRequestId } = await issue("short-close-retry");
    const opened = (await receiving(orderId)).version;
    expect(
      allowed(
        await cancel(
          "short-close-original",
          orderId,
          10,
          true,
          undefined,
          opened,
        ),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await cancel(
          "short-close-renewed",
          orderId,
          10,
          true,
          undefined,
          opened,
        ),
      ),
    ).toEqual({ ok: false, code: "STALE_REVISION" });
    expect((await receiving(orderId)).lines[0]).toMatchObject({
      canceledUnits: 10,
      outstandingUnits: 50,
    });
    const [demand] = await demandOf(purchaseRequestId);
    expect(demand?.openUnits).toBe(10);
  });

  it("shows orphaned local exceptions even when older foreign-warehouse exceptions fill the scan", async () => {
    const { issue, receive, receiving, world, requester } =
      await receivingSetup();
    const otherWarehouse = await issue(
      "older-bravo",
      undefined,
      world.warehouses.bravoA,
    );
    const local = await issue("newer-alpha");
    const damage = [
      {
        lineKey: "L1",
        acceptedUnits: 0,
        exceptionUnits: 1,
        exceptionReason: "DAMAGED" as const,
      },
    ];
    expect(
      allowed(await receive("bravo-receipt", otherWarehouse.orderId, damage)),
    ).toMatchObject(OK);
    expect(
      allowed(await receive("alpha-receipt", local.orderId, damage)),
    ).toMatchObject(OK);
    const [older] = (await receiving(otherWarehouse.orderId)).exceptions;
    const [localException] = (await receiving(local.orderId)).exceptions;
    // More earlier open BRAVO exceptions than one bounded page.
    await world.t.run(async ({ db }) => {
      const olderId = db.normalizeId(
        "procurementReceivingExceptions",
        older!.exceptionId,
      )!;
      const { _id, _creationTime, ...doc } = (await db.get(olderId))!;
      for (let i = 1; i <= 101; i += 1)
        await db.insert("procurementReceivingExceptions", {
          ...doc,
          createdAt: doc.createdAt - i,
        });
    });
    // Their owner keeps BRAVO, so they stay theirs; the ALPHA one is
    // orphaned.
    await scopeMember(world, older!.owner.userId as GenericId<"users">, [
      world.warehouses.bravoA,
    ]);
    expect(
      allowed(await requester.query(orders.get, { orderId: local.orderId }))
        ?.receiving?.exceptions[0],
    ).toMatchObject({ takeoverAvailable: true });
    const expected = {
      items: [
        expect.objectContaining({ exceptionId: localException!.exceptionId }),
      ],
      isDone: true,
    };
    // The fixture administrator is scoped to ALPHA: ALPHA's rows only.
    expect(allowed(await requester.query(receipts.listExceptions, {}))).toEqual(
      expected,
    );
    // An organization-wide buyer pages past the ineligible BRAVO rows.
    await addMember(world, "user_second_buyer", "PROCUREMENT_BUYER");
    const orgWide = world.t.withIdentity({
      subject: "user_second_buyer",
      org_id: "org_fixture_a",
    });
    expect(allowed(await orgWide.query(receipts.listExceptions, {}))).toEqual(
      expected,
    );
  });
});

describe("round 3 audit regressions", () => {
  it("books one separate delivery when two confirmations review the same receipt history", async () => {
    const { world, issue, receive, receiving, receiver } =
      await receivingSetup();
    const { orderId } = await issue("separate-twice");
    const lines = [{ lineKey: "L1", acceptedUnits: 10 }];
    expect(
      allowed(
        await receive("first-delivery", orderId, lines, 1, receiver, "DN-R3"),
      ),
    ).toMatchObject(OK);
    const base = {
      orderId,
      expectedIssuedRevision: 1,
      receivedOn: "2026-11-21",
      deliveryReference: "DN-R3",
      lines,
    };
    // A confirmation must name the receipt history it reviewed.
    expect(
      allowed(
        await receiver.mutation(receipts.record, {
          ...base,
          requestId: "separate-unbound",
          separateDelivery: true,
        }),
      ),
    ).toEqual({ ok: false, code: "FIELD_INVALID", field: "expectedVersion" });
    const reviewed = await receivingVersion(world, orderId);
    const confirm = async (requestId: string) =>
      allowed(
        await receiver.mutation(receipts.record, {
          ...base,
          requestId,
          separateDelivery: true,
          expectedVersion: reviewed,
        }),
      );
    const outcomes = await Promise.all([
      confirm("separate-confirm-a"),
      confirm("separate-confirm-b"),
    ]);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes).toContainEqual({ ok: false, code: "STALE_REVISION" });
    expect((await receiving(orderId)).lines[0]!.acceptedUnits).toBe(20);
    // The confirmation that was booked still replays.
    const booked = outcomes[0]!.ok
      ? "separate-confirm-a"
      : "separate-confirm-b";
    expect(await confirm(booked)).toMatchObject({ ok: true, replayed: true });
    expect((await receiving(orderId)).lines[0]!.acceptedUnits).toBe(20);
  });

  it("keeps a buyer's local exception listed past more than 300 owned exceptions at a warehouse they lost", async () => {
    const { issue, receive, receiving, world, buyer } = await receivingSetup();
    const elsewhere = await issue(
      "older-bravo",
      undefined,
      world.warehouses.bravoA,
    );
    const local = await issue("newer-alpha");
    const damage = [
      {
        lineKey: "L1",
        acceptedUnits: 0,
        exceptionUnits: 1,
        exceptionReason: "DAMAGED" as const,
      },
    ];
    for (const [key, orderId] of [
      ["bravo-receipt", elsewhere.orderId],
      ["alpha-receipt", local.orderId],
    ] as const)
      expect(allowed(await receive(key, orderId, damage))).toMatchObject(OK);
    const [older] = (await receiving(elsewhere.orderId)).exceptions;
    const [localException] = (await receiving(local.orderId)).exceptions;
    // More earlier open BRAVO exceptions of the same owner than one scan reads.
    await world.t.run(async ({ db }) => {
      const id = db.normalizeId(
        "procurementReceivingExceptions",
        older!.exceptionId,
      )!;
      const { _id, _creationTime, ...doc } = (await db.get(id))!;
      for (let i = 1; i <= 301; i += 1)
        await db.insert("procurementReceivingExceptions", {
          ...doc,
          createdAt: doc.createdAt - i,
        });
    });
    await scopeMember(world, older!.owner.userId as GenericId<"users">, [
      world.warehouses.alphaA,
    ]);
    expect(allowed(await buyer.query(receipts.listExceptions, {}))).toEqual({
      items: [
        expect.objectContaining({ exceptionId: localException!.exceptionId }),
      ],
      isDone: true,
    });
  });

  it("stops replaying a delegated decision once the delegation is revoked", async () => {
    const { world, requester, approverId, create } = await setup();
    const delegateId = await addMember(
      world,
      "user_delegate",
      "PROCUREMENT_APPROVER",
    );
    const delegate = world.t.withIdentity({
      subject: "user_delegate",
      org_id: "org_fixture_a",
    });
    const purchaseRequestId = await create("delegated-replay");
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "delegated-replay-submit",
          purchaseRequestId,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject(OK);
    const delegation = allowed(
      await requester.mutation(policy.createDelegation, {
        requestId: "delegated-replay-grant",
        delegatorUserId: approverId,
        delegateUserId: delegateId,
        startsAt: 0,
      }),
    );
    if (!delegation.ok) throw new Error(delegation.code);
    const args = {
      requestId: "delegated-replay-decide",
      purchaseRequestId,
      expectedRevision: 1,
      expectedVersion: 2,
      outcome: "APPROVED" as const,
    };
    expect(
      allowed(await delegate.mutation(approvals.decide, args)),
    ).toMatchObject(OK);
    // While the delegate can still read the decided request, it replays.
    expect(
      allowed(await delegate.mutation(approvals.decide, args)),
    ).toMatchObject({ ok: true, replayed: true });
    expect(
      allowed(
        await requester.mutation(policy.revokeDelegation, {
          requestId: "delegated-replay-revoke",
          delegationId: delegation.id,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await delegate.query(approvals.getAssigned, { purchaseRequestId }),
      ),
    ).toBeNull();
    expect(allowed(await delegate.mutation(approvals.decide, args))).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
  });

  it("finds approvers through the approval grant beyond 500 active memberships", async () => {
    const { world, requester, approverId } = await setup();
    await world.t.run(async ({ db }) => {
      for (let i = 0; i < 499; i++) {
        const userId = await db.insert("users", {
          clerkUserId: `staff_${i}`,
          displayName: `Staff ${i}`,
          status: "ACTIVE",
        });
        await db.insert("memberships", {
          orgId: world.orgA,
          userId,
          clerkMembershipId: `staff_membership_${i}`,
          status: "ACTIVE",
          scopeMode: "ORG_WIDE",
          effectiveFrom: 0,
        });
      }
    });
    const approver = { userId: approverId, name: "user_approver" };
    const options = allowed(await requester.query(policy.approverOptions, {}));
    expect(options.isDone).toBe(true);
    expect(options.items).toContainEqual(approver);
    // A name search narrows the choices, ignoring case and spacing.
    expect(
      allowed(
        await requester.query(policy.approverOptions, {
          search: "  USER_APPROVER ",
        }),
      ),
    ).toEqual({ items: [approver], isDone: true });
    expect(
      allowed(
        await requester.query(policy.approverOptions, { search: "Staff 1" }),
      ),
    ).toEqual({ items: [], isDone: true });
  });

  it("keeps an older local request in My requests after a destination scope change", async () => {
    const { world, raiser, draft } = await sourcingSetup();
    const makeDraft = async (
      suffix: string,
      destinationWarehouseId: string,
    ) => {
      const result = allowed(
        await raiser.mutation(requests.createDraft, {
          requestId: `scoped-mine-${suffix}`,
          ...draft,
          destinationWarehouseId,
        }),
      );
      if (!result.ok) throw new Error(result.code);
      return result.id;
    };
    const local = await makeDraft("local", world.warehouses.alphaA);
    const foreign = await makeDraft("foreign", world.warehouses.bravoA);
    const userId = await world.t.run(async ({ db }) => {
      const localRow = (await db.get(
        db.normalizeId("procurementRequests", local)!,
      ))!;
      const foreignRow = (await db.get(
        db.normalizeId("procurementRequests", foreign)!,
      ))!;
      await db.patch(localRow._id, { updatedAt: 1 });
      const { _id, _creationTime, ...row } = foreignRow;
      // A full list of newer requests elsewhere.
      for (let i = 0; i < 50; i++)
        await db.insert("procurementRequests", {
          ...row,
          number: `PR-SCOPED-${i}`,
          sequence: 100 + i,
          updatedAt: i + 2,
        });
      return localRow.requesterUserId;
    });
    await scopeMember(world, userId, [world.warehouses.alphaA]);
    expect(
      allowed(
        await raiser.query(requests.getMine, { purchaseRequestId: local }),
      ),
    ).not.toBeNull();
    expect(allowed(await raiser.query(requests.listMine, {}))).toEqual({
      items: [expect.objectContaining({ purchaseRequestId: local })],
      isDone: true,
    });
  });

  it("freezes the matched rule's conditions on the submitted route", async () => {
    const { world, requester, approverId, create } = await setup();
    const { rules } = allowed(await requester.query(policy.overview, {}));
    const before = rules[0]!;
    expect(before.minTotalMinor).toBe(0);
    const purchaseRequestId = await create("frozen-route");
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "frozen-route-submit",
          purchaseRequestId,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await requester.mutation(policy.saveRule, {
          requestId: "frozen-route-edit",
          ruleId: before.ruleId,
          expectedVersion: before.version,
          name: before.name,
          department: "production",
          priority: before.priority,
          currency: before.currency,
          minTotalMinor: 100000,
          status: "ACTIVE",
          approverUserIds: [approverId],
        }),
      ),
    ).toMatchObject(OK);
    const { rule, revision, request } = await world.t.run(async ({ db }) => ({
      rule: await db.get(
        db.normalizeId("procurementApprovalRules", before.ruleId)!,
      ),
      revision: await db
        .query("procurementRequestRevisions")
        .filter((q) => q.eq(q.field("requestId"), purchaseRequestId))
        .unique(),
      request: await db.get(
        db.normalizeId("procurementRequests", purchaseRequestId)!,
      ),
    }));
    expect(rule).toMatchObject({ minTotalMinor: 100000, version: 2 });
    const conditions = {
      version: before.version,
      priority: 1,
      department: "production",
      currency: "THB",
      minTotalMinor: 0,
    };
    expect(revision!.route.ruleConditions).toEqual(conditions);
    expect(request!.route!.ruleConditions).toEqual(conditions);
  });
});

describe("round 4 audit regressions", () => {
  it("replays a committed separate delivery when a reload resends its original command", async () => {
    const { issue, receive, receiver, receiving } = await receivingSetup();
    const { orderId } = await issue("separate-reload");
    const lines = [{ lineKey: "L1", acceptedUnits: 10 }];
    expect(
      allowed(await receive("original", orderId, lines, 1, receiver, "DN-R4")),
    ).toMatchObject(OK);
    const confirmation = {
      requestId: "separate-unanswered",
      orderId,
      expectedIssuedRevision: 1,
      receivedOn: "2026-11-20",
      deliveryReference: "DN-R4",
      lines,
      separateDelivery: true,
      expectedVersion: (await receiving(orderId)).version,
    };
    expect(
      allowed(await receiver.mutation(receipts.record, confirmation)),
    ).toMatchObject(OK);
    expect((await receiving(orderId)).lines[0]!.acceptedUnits).toBe(20);
    // The browser never got the answer: after a reload, the form resends
    // the same request ID with the version it was confirmed on.
    expect(
      allowed(await receiver.mutation(receipts.record, confirmation)),
    ).toMatchObject({ ok: true, replayed: true });
    expect((await receiving(orderId)).lines[0]!.acceptedUnits).toBe(20);
  });

  it("replays a committed create and submission after a reload instead of admitting a second request", async () => {
    const { requester, approver, create } = await setup();
    const first = await create("reload-create");
    const submit = async () =>
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "reload-submit",
          purchaseRequestId: first,
          expectedVersion: 1,
        }),
      );
    expect(await submit()).toMatchObject(OK);
    // A retry after the reload resends both commands with their IDs.
    expect(await create("reload-create")).toBe(first);
    expect(await submit()).toMatchObject({ ok: true, replayed: true });
    const queue = allowed(await approver.query(approvals.listAssigned, {}));
    expect(queue.items.map((request) => request.purchaseRequestId)).toEqual([
      first,
    ]);
  });
});

describe("round 5 audit regressions", () => {
  it("replays a resent cancellation after a line it fully canceled drops out, instead of booking more units", async () => {
    const { buyer, issue, receiving } = await receivingSetup();
    const { orderId } = await issue("resent-cancel", [
      { ...hundred, quantityUnits: 30 },
      { ...hundred, description: "Protective glasses", quantityUnits: 30 },
    ]);
    const original = {
      requestId: "cancel-unanswered",
      orderId,
      expectedIssuedRevision: 1,
      expectedVersion: (await receiving(orderId)).version,
      reason: "Supplier short shipped",
      stillNeeded: false,
      lines: [
        { lineKey: "L1", units: 30 },
        { lineKey: "L2", units: 5 },
      ],
    };
    expect(
      allowed(await buyer.mutation(receipts.cancelOutstanding, original)),
    ).toMatchObject(OK);
    expect(
      (await receiving(orderId)).lines.map((line) => line.outstandingUnits),
    ).toEqual([0, 25]);
    // The browser never got the answer: after a reload it resends the
    // stored command exactly, on the version it was sent on.
    expect(
      allowed(await buyer.mutation(receipts.cancelOutstanding, original)),
    ).toMatchObject({ ok: true, replayed: true });
    const after = await receiving(orderId);
    expect(after.lines.map((line) => line.canceledUnits)).toEqual([30, 5]);
    expect(
      after.events.filter((event) => event.kind === "CANCELLATION"),
    ).toHaveLength(1);
  });

  it("replays a resent separate delivery of a service and goods after the service line completes", async () => {
    const { receiver, issue, receive, receiving } = await receivingSetup();
    const { orderId } = await issue("resent-service-and-goods", [
      { ...hundred, quantityUnits: 60 },
      { ...hundred, description: "Protective glasses", quantityUnits: 60 },
    ]);
    expect(
      allowed(
        await receive(
          "earlier-visit",
          orderId,
          [{ lineKey: "L2", acceptedUnits: 10 }],
          1,
          receiver,
          "DN-1",
        ),
      ),
    ).toMatchObject(OK);
    const original = {
      requestId: "receipt-unanswered",
      orderId,
      expectedIssuedRevision: 1,
      expectedVersion: (await receiving(orderId)).version,
      deliveryReference: "DN-1",
      receivedOn: "2026-11-20",
      separateDelivery: true,
      lines: [
        { lineKey: "L1", acceptedUnits: 60, service: true },
        { lineKey: "L2", acceptedUnits: 10 },
      ],
    };
    expect(
      allowed(await receiver.mutation(receipts.record, original)),
    ).toMatchObject(OK);
    expect(
      (await receiving(orderId)).lines.map((line) => line.acceptedUnits),
    ).toEqual([60, 20]);
    expect(
      allowed(await receiver.mutation(receipts.record, original)),
    ).toMatchObject({ ok: true, replayed: true });
    const after = await receiving(orderId);
    expect(after.lines.map((line) => line.acceptedUnits)).toEqual([60, 20]);
    expect(after.events).toHaveLength(2);
  });

  it("replays a resent request edit on its original version instead of writing another revision", async () => {
    const { requester, draft, create, mine } = await setup();
    const id = await create("resent-edit-draft");
    const edit = {
      requestId: "edit-unanswered",
      purchaseRequestId: id,
      expectedVersion: 1,
      ...draft,
      notes: "New notes",
    };
    expect(
      allowed(await requester.mutation(requests.updateDraft, edit)),
    ).toMatchObject(OK);
    expect(
      allowed(await requester.mutation(requests.updateDraft, edit)),
    ).toMatchObject({ ok: true, replayed: true });
    expect((await mine(id)).request).toMatchObject({
      version: 2,
      notes: "New notes",
    });
  });

  it("replays a resent request create from the request itself after its receipt expires, and refuses other details under its ID", async () => {
    const { world, requester, draft } = await setup();
    const args = { requestId: "create-unanswered", ...draft };
    const original = allowed(
      await requester.mutation(requests.createDraft, args),
    );
    expect(original).toMatchObject({ ok: true, replayed: false });
    await world.t.run(async (ctx) => {
      const receipt = await ctx.db
        .query("idempotencyRecords")
        .withIndex("by_orgId_operation_requestId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("operation", "procurement.request.create")
            .eq("requestId", args.requestId),
        )
        .unique();
      await ctx.db.patch(receipt!._id, { expiresAt: 0 });
    });
    expect(
      allowed(await requester.mutation(requests.createDraft, args)),
    ).toEqual({ ...original, replayed: true });
    expect(
      allowed(
        await requester.mutation(requests.createDraft, {
          ...args,
          title: "Other request",
        }),
      ),
    ).toEqual({ ok: false, code: "REQUEST_ARGUMENT_CONFLICT" });
    const drafts = await world.t.run((ctx) =>
      ctx.db.query("procurementRequests").collect(),
    );
    expect(drafts).toHaveLength(1);
  });

  it("recovers submitted requests orphaned by revoked approval grant or departure via audited reassignment while preserving original route and blocking conflicts (PUR-04)", async () => {
    const {
      world,
      requester: admin,
      approver,
      approverId,
      draft,
      mine,
    } = await setup();
    const requester = admin;
    const replacementId = await addMember(
      world,
      "user_replacement_approver",
      "PROCUREMENT_APPROVER",
    );
    const delegateId = await addMember(
      world,
      "user_replacement_delegate",
      "PROCUREMENT_APPROVER",
    );
    const delegate = world.t.withIdentity({
      subject: "user_replacement_delegate",
      org_id: "org_fixture_a",
    });

    // Submit a request routed to sole rule approver.
    const created = allowed(
      await requester.mutation(requests.createDraft, {
        requestId: "pur04-create",
        ...draft,
      }),
    );
    if (!created.ok) throw new Error(created.code);
    const purchaseRequestId = created.id;
    expect(
      allowed(
        await requester.mutation(requests.submit, {
          requestId: "pur04-submit",
          purchaseRequestId,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject(OK);

    // Control: while the sole approver is still eligible, the request is NOT orphaned and reassignment is refused.
    expect(
      allowed(await admin.query(approvals.listOrphaned, {})).items,
    ).toEqual([]);
    expect(
      allowed(
        await admin.mutation(approvals.reassignOrphaned, {
          requestId: "pur04-premature",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 2,
          replacementApproverUserId: replacementId,
          reason: "Approver is still active",
        }),
      ),
    ).toEqual({ ok: false, code: "APPROVER_STILL_ELIGIBLE" });

    // Remove the sole approver's membership (departure).
    await world.t.run(async (ctx) => {
      const memberships = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", approverId),
        )
        .collect();
      for (const m of memberships)
        await ctx.db.patch(m._id, { status: "REVOKED" });
    });

    // Now the request appears in orphaned approvals for policy admin!
    const orphaned = allowed(await admin.query(approvals.listOrphaned, {}));
    expect(orphaned.items).toHaveLength(1);
    expect(orphaned.items[0]).toMatchObject({
      purchaseRequestId,
      revision: 1,
      version: 2,
    });

    expect(
      allowed(
        await admin.query(approvals.listOrphaned, {
          number: orphaned.items[0]!.number,
        }),
      ).items,
    ).toEqual(orphaned.items);
    expect(
      allowed(
        await admin.query(approvals.listOrphaned, { number: "PR-999999" }),
      ).items,
    ).toEqual([]);

    // Rejects blank reason and conflicted requester as replacement.
    expect(
      allowed(
        await admin.mutation(approvals.reassignOrphaned, {
          requestId: "pur04-blank-reason",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 2,
          replacementApproverUserId: replacementId,
          reason: "   ",
        }),
      ),
    ).toEqual({ ok: false, code: "REASON_REQUIRED", field: "reason" });

    const reqRow = await world.t.run((ctx) =>
      ctx.db.get(purchaseRequestId as GenericId<"procurementRequests">),
    );
    expect(
      allowed(
        await admin.mutation(approvals.reassignOrphaned, {
          requestId: "pur04-conflict",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 2,
          replacementApproverUserId: reqRow!.requesterUserId,
          reason: "Try conflicted requester",
        }),
      ),
    ).toEqual({ ok: false, code: "SELF_APPROVAL" });

    // Also rejects a member without the approval grant.
    const ineligibleId = await addMember(
      world,
      "user_pur04_no_grant",
      "PROCUREMENT_REQUESTER",
    );
    expect(
      allowed(
        await admin.mutation(approvals.reassignOrphaned, {
          requestId: "pur04-ineligible",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 2,
          replacementApproverUserId: ineligibleId,
          reason: "Try member without approval grant",
        }),
      ),
    ).toEqual({ ok: false, code: "APPROVER_INELIGIBLE" });

    // Audited reassignment succeeds, retains original route snapshot, and allows replacement (or active delegate) to decide.
    expect(
      allowed(
        await admin.mutation(approvals.reassignOrphaned, {
          requestId: "pur04-reassign-ok",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 2,
          replacementApproverUserId: replacementId,
          reason: "Original approver departed; routed to replacement.",
        }),
      ),
    ).toMatchObject(OK);

    // No longer orphaned after reassignment.
    expect(
      allowed(await admin.query(approvals.listOrphaned, {})).items,
    ).toEqual([]);

    // Original route history + reassignment record are visible on the request.
    const detail = (await mine(purchaseRequestId)).request;
    expect(detail.route?.originalApprovers?.map((a) => a.userId)).toEqual([
      approverId,
    ]);
    expect(detail.route?.approvers.map((a) => a.userId)).toEqual([
      replacementId,
    ]);
    expect(detail.reassignments).toHaveLength(1);
    expect(detail.reassignments![0]).toMatchObject({
      revision: 1,
      reason: "Original approver departed; routed to replacement.",
    });

    // Replacement's active delegate can also decide it cleanly!
    expect(
      allowed(
        await admin.mutation(policy.createDelegation, {
          requestId: "pur04-delegate",
          delegatorUserId: replacementId,
          delegateUserId: delegateId,
          startsAt: Date.now() - 1000,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await delegate.mutation(approvals.decide, {
          requestId: "pur04-decide-delegate",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 3,
          outcome: "APPROVED",
        }),
      ),
    ).toMatchObject(OK);

    // Concurrent/stale reassignment after decision is refused cleanly.
    expect(
      allowed(
        await admin.mutation(approvals.reassignOrphaned, {
          requestId: "pur04-after-decide",
          purchaseRequestId,
          expectedRevision: 1,
          expectedVersion: 3,
          replacementApproverUserId: replacementId,
          reason: "Late reassignment attempt",
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_SUBMITTED" });
    // Avoid unused warning on approver handle
    expect(approver).toBeDefined();
  });

  it("keeps rounding-inflating merged lines separate so policy-owner-raised requests authorize without false reapproval or self-approval deadlock (PUR-05)", async () => {
    const {
      requester: admin,
      buyer,
      approve,
      demandOf,
      createOrder,
    } = await sourcingSetup();
    const solventLine = {
      description: "Industrial Solvent",
      quantityUnits: 1100,
      quantityScale: 3,
      unit: "kg",
      unitPriceMinor: 3333,
    };
    // Policy owner (admin) raises both requests (so owner would hit SELF_APPROVAL if reapproval triggered!).
    const pr1 = await approve("pur05-1", [solventLine], admin);
    const pr2 = await approve("pur05-2", [solventLine], admin);
    const [d1] = await demandOf(pr1);
    const [d2] = await demandOf(pr2);
    const created = allowed(
      await createOrder("pur05-po", [
        { demandId: d1!.demandId, quantityUnits: 1100 },
        { demandId: d2!.demandId, quantityUnits: 1100 },
      ]),
    );
    if (!created.ok) throw new Error(created.code);

    const detail = allowed(
      await buyer.query(orders.get, { orderId: created.id }),
    )!;
    // Lines stay separate at 36.66 each (total 73.32) rather than merging to 73.33 (36.67 + 36.66).
    expect(detail.revisions[0]!.lines).toHaveLength(2);
    expect(detail.order.revisionStatus).toBe("DRAFT");
    expect(
      allowed(
        await buyer.mutation(orders.authorize, {
          requestId: "pur05-authorize",
          orderId: created.id,
          expectedRevision: 1,
        }),
      ),
    ).toMatchObject(OK);
  });

  it("denies over-budget sign-off and manual issue when the policy owner loses their approval grant, and allows once an eligible replacement signs (PUR-07)", async () => {
    const {
      world,
      requester: admin,
      buyer,
      approve,
      demandOf,
      createOrder,
    } = await sourcingSetup();
    const buyerOwnerId = await addMember(
      world,
      "user_buyer_owner",
      "PROCUREMENT_BUYER",
    );
    const replacementOwnerId = await addMember(
      world,
      "user_new_owner",
      "PROCUREMENT_APPROVER",
    );
    // Grant buyerOwner both approvalDecide and buyer+release permissions, and set them as policy owner.
    const approverRole = await world.t.run(async (ctx) => {
      const roles = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "PROCUREMENT_APPROVER"),
        )
        .unique();
      const buyerMembership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", buyerOwnerId),
        )
        .unique();
      const buyerRole = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "PROCUREMENT_BUYER"),
        )
        .unique();
      const replacementMembership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", replacementOwnerId),
        )
        .unique();
      const approverAssignId = await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: buyerMembership!._id,
        roleId: roles!._id,
        grantedAt: 0,
      });
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: replacementMembership!._id,
        roleId: buyerRole!._id,
        grantedAt: 0,
      });
      return { approverAssignId };
    });
    const buyerOwner = world.t.withIdentity({
      subject: "user_buyer_owner",
      org_id: "org_fixture_a",
    });
    const replacementOwner = world.t.withIdentity({
      subject: "user_new_owner",
      org_id: "org_fixture_a",
    });

    const settings = allowed(await admin.query(policy.overview, {}));
    expect(
      allowed(
        await admin.mutation(policy.setPolicyOwner, {
          requestId: "pur07-set-owner",
          policyOwnerUserId: buyerOwnerId,
          expectedPolicyVersion: settings.policyVersion,
        }),
      ),
    ).toMatchObject(OK);

    // Approve request at 1000/unit for 60 units (60,000 minor).
    const pr = await approve("pur07-pr", [{ ...hundred, quantityUnits: 60 }]);
    const [demandLine] = await demandOf(pr);
    const created = allowed(
      await createOrder("pur07-po", [
        { demandId: demandLine!.demandId, quantityUnits: 60 },
      ]),
    );
    if (!created.ok) throw new Error(created.code);
    const orderId = created.id;
    const rev1 = allowed(await buyer.query(orders.get, { orderId }))!
      .revisions[0]!;
    // Raise unit price from 1,000 -> 1,700 minor units (102,000 total -> over budget!).
    expect(
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: "pur07-rev2",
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
                  quantityUnits: 60,
                },
              ],
            },
          ],
        }),
      ),
    ).toMatchObject(OK);

    // 1. Revoke buyerOwner's approval grant while they keep buyer permission -> over-budget sign-off MUST be DENIED!
    await world.t.run((ctx) => ctx.db.delete(approverRole.approverAssignId));
    expect(
      allowed(
        await buyerOwner.mutation(orders.authorize, {
          requestId: "pur07-denied-signoff",
          orderId,
          expectedRevision: 2,
        }),
      ),
    ).toEqual({ ok: false, code: "REAPPROVAL_REQUIRED" });

    // 2. Restore grant, sign while eligible (ALLOWED), then revoke grant BEFORE manual issue -> manual issue MUST be DENIED!
    const restoredAssignId = await world.t.run(async (ctx) => {
      const role = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "PROCUREMENT_APPROVER"),
        )
        .unique();
      const mem = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", buyerOwnerId),
        )
        .unique();
      return ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: mem!._id,
        roleId: role!._id,
        grantedAt: 0,
      });
    });
    expect(
      allowed(
        await buyerOwner.mutation(orders.authorize, {
          requestId: "pur07-allowed-signoff",
          orderId,
          expectedRevision: 2,
        }),
      ),
    ).toMatchObject(OK);
    // Revoke grant BEFORE manual issue!
    await world.t.run((ctx) => ctx.db.delete(restoredAssignId));
    expect(
      allowed(
        await buyerOwner.mutation(orders.recordManualSend, {
          requestId: "pur07-denied-manual-issue",
          orderId,
          expectedRevision: 2,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Should be denied because signer lost approval grant",
        }),
      ),
    ).toEqual({ ok: false, code: "REAPPROVAL_REQUIRED" });

    // 3. Control: replacing with an eligible policy owner lets them re-sign and issue!
    const latestPolicy = allowed(await admin.query(policy.overview, {}));
    expect(
      allowed(
        await admin.mutation(policy.setPolicyOwner, {
          requestId: "pur07-replace-owner",
          policyOwnerUserId: replacementOwnerId,
          expectedPolicyVersion: latestPolicy.policyVersion,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await replacementOwner.mutation(orders.authorize, {
          requestId: "pur07-replacement-signoff",
          orderId,
          expectedRevision: 2,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(
        await buyer.mutation(orders.recordManualSend, {
          requestId: "pur07-replacement-issue",
          orderId,
          expectedRevision: 2,
          channel: "EMAIL",
          recipient: "sales@siam.example",
          sentAt: Date.now(),
          evidenceNote: "Issued after eligible replacement signed",
        }),
      ),
    ).toMatchObject(OK);
  });
});

describe("round 6 audit regressions (PUR-01, PUR-02, PUR-03, PUR-09)", () => {
  it("lists eligible active suppliers by currency with prefix search and continuation behind 100 earlier other-currency suppliers (PUR-01)", async () => {
    const base = await sourcingSetup();
    const { world, buyer, approve, demandOf } = base;
    const [demand] = await demandOf(await approve("pur01-thb-req"));

    // Seed 100 alphabetically earlier active USD suppliers plus 3 active and 1 inactive THB suppliers.
    const thbIds = await world.t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 1; i <= 100; i += 1) {
        const name = `AAA-${String(i).padStart(3, "0")} USD Supply`;
        await ctx.db.insert("procurementSuppliers", {
          orgId: world.orgA,
          name,
          normalizedName: name.toLowerCase(),
          status: "ACTIVE",
          currency: "USD",
          version: 1,
          createdAt: now,
          createdByUserId: world.userA,
          updatedAt: now,
          updatedByUserId: world.userA,
        });
      }
      const makeThb = (name: string, status: "ACTIVE" | "INACTIVE") =>
        ctx.db.insert("procurementSuppliers", {
          orgId: world.orgA,
          name,
          normalizedName: name.toLowerCase(),
          status,
          currency: "THB",
          version: 1,
          createdAt: now,
          createdByUserId: world.userA,
          updatedAt: now,
          updatedByUserId: world.userA,
        });
      const zetaAlpha = await makeThb("Zeta Alpha THB", "ACTIVE");
      const zetaBeta = await makeThb("Zeta Beta THB", "ACTIVE");
      const zetaGamma = await makeThb("Zeta Gamma THB", "ACTIVE");
      await makeThb("Zeta Inactive THB", "INACTIVE");
      return { zetaAlpha, zetaBeta, zetaGamma };
    });

    const registered = await import("../../convex/procurement/orders");
    const table = "procurementSuppliers";
    const productionArgs = {
      includeSuppliers: false,
      ordersFilter: "ACTIONABLE",
      demandFilter: "ORDERABLE",
    } as const;
    const legacy = await measured(world, registered.listQueue, {});
    const listOnly = await measured(
      world,
      registered.listQueue,
      productionArgs,
    );
    const openedDraft = await measured(
      world,
      registered.listEligibleSuppliers,
      {
        currency: "THB",
        namePrefix: "",
      },
    );
    const supplierRanges = (result: typeof legacy) =>
      result.readSet.ranges.filter((range) => range.table === table);
    const generalRanges = (result: typeof legacy) =>
      supplierRanges(result).filter(
        (range) => !range.bounds.some(({ field }) => field === "currency"),
      );
    expect(generalRanges(legacy)).toHaveLength(1);
    expect(generalRanges(listOnly)).toHaveLength(0);
    expect(supplierRanges(listOnly)).toEqual(
      supplierRanges(legacy).filter((range) =>
        range.bounds.some(({ field }) => field === "currency"),
      ),
    );
    expect(legacy.stats.rangeDocs[table]).toBe(102);
    expect(listOnly.stats.rangeDocs[table]).toBe(2);
    expect(supplierRanges(openedDraft)).toHaveLength(1);
    expect(generalRanges(openedDraft)).toHaveLength(0);
    expect(openedDraft.stats.rangeDocs[table]).toBe(4);
    expect(
      allowed(await buyer.query(orders.listQueue, productionArgs)),
    ).toMatchObject({
      demand: [{ demandId: demand!.demandId, orderability: "ORDERABLE" }],
      suppliers: [],
      suppliersIsDone: true,
      isDone: true,
    });

    // Queue listQueue does not claim isDone: true when the supplier directory is capped.
    const queue = allowed(await buyer.query(orders.listQueue, {}));
    expect(queue).toMatchObject({ isDone: false, suppliersIsDone: false });
    expect(queue.suppliers).toHaveLength(99);

    // Currency-filtered supplier picker paginates active THB suppliers directly.
    const page1 = allowed(
      await buyer.query(orders.listEligibleSuppliers, {
        currency: "THB",
        limit: 2,
      }),
    );
    expect(page1.items.every((s) => s.currency === "THB")).toBe(true);
    expect(page1.items).toHaveLength(2);
    expect(page1.isDone).toBe(false);
    expect(page1.continueCursor).toBeTruthy();

    const page2 = allowed(
      await buyer.query(orders.listEligibleSuppliers, {
        currency: "THB",
        limit: 2,
        cursor: page1.continueCursor!,
      }),
    );
    expect(page2.items.every((s) => s.currency === "THB")).toBe(true);
    const allThbNames = [
      ...page1.items.map((s) => s.name),
      ...page2.items.map((s) => s.name),
    ];
    expect(allThbNames).toContain("Zeta Alpha THB");
    expect(allThbNames).toContain("Zeta Beta THB");
    expect(allThbNames).toContain("Zeta Gamma THB");
    expect(allThbNames).not.toContain("Zeta Inactive THB");

    // Prefix search locates a supplier directly even past the first page.
    const searched = allowed(
      await buyer.query(orders.listEligibleSuppliers, {
        currency: "THB",
        namePrefix: "zeta gamma",
      }),
    );
    expect(searched.items).toEqual([
      {
        supplierId: thbIds.zetaGamma,
        name: "Zeta Gamma THB",
        currency: "THB",
      },
    ]);
    expect(searched.isDone).toBe(true);

    const selected = {
      supplierId: thbIds.zetaGamma,
      name: "Zeta Gamma THB",
      currency: "THB",
    };
    for (const namePrefix of ["no match", "x".repeat(201)]) {
      expect(
        allowed(
          await buyer.query(orders.listEligibleSuppliers, {
            currency: "THB",
            namePrefix,
            selectedId: thbIds.zetaGamma,
            retryKey: 1,
          }),
        ),
      ).toEqual({ items: [], isDone: true, selected });
    }

    // Empty currency control returns empty + isDone: true.
    expect(
      allowed(
        await buyer.query(orders.listEligibleSuppliers, { currency: "EUR" }),
      ),
    ).toMatchObject({ items: [], isDone: true });

    // Buyer can create a PO with the discovered THB supplier.
    expect(
      allowed(
        await buyer.mutation(orders.createDraft, {
          requestId: "pur01-create-po",
          supplierId: thbIds.zetaGamma,
          sources: [{ demandId: demand!.demandId, quantityUnits: 10 }],
        }),
      ),
    ).toMatchObject(OK);
  });

  it("keeps local legacy issued orders visible to warehouse-scoped Receiving and Finance behind 51+ outside-warehouse legacy rows with continuation and backfill (PUR-02)", async () => {
    const base = await receivingSetup();
    const { world, issue } = base;
    const alpha = world.warehouses.alphaA;
    const bravo = world.warehouses.bravoA;

    const scoped = async (clerkUserId: string, roleKey: string) => {
      const userId = await addMember(world, clerkUserId, roleKey);
      await scopeMember(world, userId, [alpha]);
      return world.t.withIdentity({
        subject: clerkUserId,
        org_id: "org_fixture_a",
      });
    };
    const alphaReceiver = await scoped("pur02_recv", "PROCUREMENT_RECEIVER");
    const alphaFinance = await scoped("pur02_fin", "PROCUREMENT_FINANCE");

    // Local legacy issued order at ALPHA (no receivingStatus).
    const localIssued = await issue("pur02-local-legacy", undefined, alpha);
    await world.t.run(async (ctx) => {
      await ctx.db.patch(
        localIssued.orderId as GenericId<"procurementOrders">,
        {
          receivingStatus: undefined,
          updatedAt: 1_000,
        },
      );
    });

    // Control: both scoped roles see the local legacy order before outside rows exist.
    expect(
      allowed(await alphaReceiver.query(receipts.listReceiving, {})).items.map(
        (i) => i.orderId,
      ),
    ).toEqual([localIssued.orderId]);
    expect(
      allowed(await alphaFinance.query(finance.list, {})).items.map(
        (i) => i.orderId,
      ),
    ).toEqual([localIssued.orderId]);

    // Add 51 newer legacy issued orders at BRAVO (outside ALPHA scope).
    const bravoIssued = await issue("pur02-bravo-seed", undefined, bravo);
    await world.t.run(async (ctx) => {
      const template = await ctx.db.get(
        bravoIssued.orderId as GenericId<"procurementOrders">,
      );
      await ctx.db.patch(
        bravoIssued.orderId as GenericId<"procurementOrders">,
        {
          receivingStatus: undefined,
          updatedAt: 2_000,
        },
      );
      for (let i = 1; i <= 51; i += 1) {
        const orderId = await ctx.db.insert("procurementOrders", {
          orgId: world.orgA,
          number: `PO-99${String(i).padStart(4, "0")}`,
          sequence: 99_000 + i,
          status: "ACTIVE",
          supplierId: template!.supplierId,
          supplierName: template!.supplierName,
          currency: template!.currency,
          destinationWarehouseId: bravo,
          destination: template!.destination,
          revision: 1,
          issuedRevision: 1,
          revisionStatus: "AUTHORIZED",
          dispatchStatus: "ISSUED",
          totalMinor: template!.totalMinor,
          nextLineNumber: 2,
          buyerUserId: template!.buyerUserId,
          createdAt: 2_000 + i,
          createdByUserId: template!.createdByUserId,
          updatedAt: 2_000 + i,
          updatedByUserId: template!.updatedByUserId,
        });
        const srcRev = await ctx.db
          .query("procurementOrderRevisions")
          .withIndex("by_orgId_orderId_revision", (q) =>
            q
              .eq("orgId", world.orgA)
              .eq(
                "orderId",
                bravoIssued.orderId as GenericId<"procurementOrders">,
              )
              .eq("revision", 1),
          )
          .unique();
        const {
          _id: _srcRevId,
          _creationTime: _srcRevCt,
          ...srcRevRest
        } = srcRev!;
        await ctx.db.insert("procurementOrderRevisions", {
          ...srcRevRest,
          orderId,
        });
      }
    });

    // Both scoped roles MUST still see ALPHA's legacy order despite 52 newer BRAVO legacy rows.
    const recvAfter = allowed(
      await alphaReceiver.query(receipts.listReceiving, {}),
    );
    expect(recvAfter.items.map((i) => i.orderId)).toEqual([
      localIssued.orderId,
    ]);
    expect(recvAfter.isDone).toBe(true);

    const finAfter = allowed(await alphaFinance.query(finance.list, {}));
    expect(finAfter.items.map((i) => i.orderId)).toEqual([localIssued.orderId]);
    expect(finAfter.isDone).toBe(true);

    // Continuation across > 25 local issued orders at ALPHA for both scoped roles.
    await world.t.run(async (ctx) => {
      const localDoc = await ctx.db.get(
        localIssued.orderId as GenericId<"procurementOrders">,
      );
      const localRev = await ctx.db
        .query("procurementOrderRevisions")
        .withIndex("by_orgId_orderId_revision", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq(
              "orderId",
              localIssued.orderId as GenericId<"procurementOrders">,
            )
            .eq("revision", 1),
        )
        .unique();
      for (let i = 1; i <= 26; i += 1) {
        const orderId = await ctx.db.insert("procurementOrders", {
          orgId: world.orgA,
          number: `PO-88${String(i).padStart(4, "0")}`,
          sequence: 88_000 + i,
          status: "ACTIVE",
          supplierId: localDoc!.supplierId,
          supplierName: localDoc!.supplierName,
          currency: localDoc!.currency,
          destinationWarehouseId: alpha,
          destination: localDoc!.destination,
          revision: 1,
          issuedRevision: 1,
          revisionStatus: "AUTHORIZED",
          dispatchStatus: "ISSUED",
          receivingStatus: "AWAITING",
          totalMinor: localDoc!.totalMinor,
          nextLineNumber: 2,
          buyerUserId: localDoc!.buyerUserId,
          createdAt: 5_000 + i,
          createdByUserId: localDoc!.createdByUserId,
          updatedAt: 5_000 + i,
          updatedByUserId: localDoc!.updatedByUserId,
        });
        const {
          _id: _locRevId,
          _creationTime: _locRevCt,
          ...localRevRest
        } = localRev!;
        await ctx.db.insert("procurementOrderRevisions", {
          ...localRevRest,
          orderId,
        });
      }
    });

    const finPage1 = allowed(await alphaFinance.query(finance.list, {}));
    expect(finPage1.items).toHaveLength(25);
    expect(finPage1.isDone).toBe(false);
    expect(finPage1.continueCursor).toBeTruthy();

    const finPage2 = allowed(
      await alphaFinance.query(finance.list, {
        cursor: finPage1.continueCursor!,
      }),
    );
    expect(finPage2.isDone).toBe(true);
    expect(
      [...finPage1.items, ...finPage2.items].map((i) => i.orderId),
    ).toContain(localIssued.orderId);

    const recvPage1 = allowed(
      await alphaReceiver.query(receipts.listReceiving, { limit: 25 }),
    );
    expect(recvPage1.items).toHaveLength(25);
    expect(recvPage1.isDone).toBe(false);
    expect(recvPage1.continueCursor).toBeTruthy();
    const recvPage2 = allowed(
      await alphaReceiver.query(receipts.listReceiving, {
        limit: 25,
        cursor: recvPage1.continueCursor!,
      }),
    );
    expect(recvPage2.isDone).toBe(true);
    expect(
      [...recvPage1.items, ...recvPage2.items].map((i) => i.orderId),
    ).toContain(localIssued.orderId);

    // Backfill populates receivingStatus: "AWAITING" for legacy issued orders.
    const backfilled = await world.t.mutation(
      internal.procurement.receipts.backfillLegacyReceivingStatus,
      { orgId: world.orgA },
    );
    expect(backfilled.updated).toBeGreaterThanOrEqual(1);
    const patchedLocal = await world.t.run((ctx) =>
      ctx.db.get(localIssued.orderId as GenericId<"procurementOrders">),
    );
    expect(patchedLocal?.receivingStatus).toBe("AWAITING");
  });

  it("keeps pending drafts, amending issued orders, and receipt-reopened orders discoverable behind 50+ completed orders (PUR-03)", async () => {
    const base = await receivingSetup();
    const { world, buyer, approve, demandOf, createOrder, issue, receive } =
      base;
    const [draftDemand] = await demandOf(await approve("pur03-draft-req"));
    const draftRes = allowed(
      await createOrder("pur03-draft-po", [
        { demandId: draftDemand!.demandId, quantityUnits: 20 },
      ]),
    );
    if (!draftRes.ok) throw new Error(draftRes.code);
    const draftOrderId = draftRes.id;

    // Issue and fully receive a real order so it reaches receivingStatus: "CLOSED".
    const realClosed = await issue("pur03-real-closed");
    expect(
      allowed(
        await receive("pur03-receive-all", realClosed.orderId, [
          { lineKey: "L1", acceptedUnits: 60 },
        ]),
      ),
    ).toMatchObject(OK);

    // Rebuilding an older row must retain the closed balance and its event order.
    await world.t.run((ctx) =>
      ctx.db.patch(realClosed.orderId as GenericId<"procurementOrders">, {
        receivingStatus: undefined,
      }),
    );
    const refill = internal.procurement.receipts.backfillLegacyReceivingStatus;
    expect(await world.t.mutation(refill, { orgId: world.orgA })).toMatchObject(
      { updated: 1, isDone: true },
    );
    expect(await world.t.mutation(refill, { orgId: world.orgA })).toMatchObject(
      { updated: 0, isDone: true },
    );

    // Add 50 newer completed orders (ACTIVE + ISSUED + CLOSED).
    await world.t.run(async (ctx) => {
      const template = await ctx.db.get(
        realClosed.orderId as GenericId<"procurementOrders">,
      );
      await ctx.db.patch(draftOrderId as GenericId<"procurementOrders">, {
        updatedAt: 1_000,
      });
      for (let i = 1; i <= 50; i += 1) {
        await ctx.db.insert("procurementOrders", {
          orgId: world.orgA,
          number: `PO-77${String(i).padStart(4, "0")}`,
          sequence: 77_000 + i,
          status: "ACTIVE",
          supplierId: template!.supplierId,
          supplierName: template!.supplierName,
          currency: template!.currency,
          destinationWarehouseId: template!.destinationWarehouseId,
          destination: template!.destination,
          revision: 1,
          issuedRevision: 1,
          revisionStatus: "AUTHORIZED",
          dispatchStatus: "ISSUED",
          receivingStatus: "CLOSED",
          totalMinor: template!.totalMinor,
          nextLineNumber: 2,
          buyerUserId: template!.buyerUserId,
          createdAt: 5_000 + i,
          createdByUserId: template!.createdByUserId,
          updatedAt: 5_000 + i,
          updatedByUserId: template!.updatedByUserId,
        });
      }
    });

    // Default actionable buyer queue surfaces the older draft and excludes the 51 closed orders.
    const actionable = allowed(await buyer.query(orders.listQueue, {}));
    expect(actionable.orders.map((o) => o.orderId)).toContain(draftOrderId);
    expect(actionable.orders.map((o) => o.orderId)).not.toContain(
      realClosed.orderId,
    );

    // Completed history filter paginates across all 51 completed orders.
    const completed1 = allowed(
      await buyer.query(orders.listQueue, { ordersFilter: "COMPLETED" }),
    );
    expect(completed1.orders).toHaveLength(50);
    expect(completed1.ordersIsDone).toBe(false);
    expect(completed1.ordersContinueCursor).toBeTruthy();

    const completed2 = allowed(
      await buyer.query(orders.listQueue, {
        ordersFilter: "COMPLETED",
        ordersCursor: completed1.ordersContinueCursor!,
      }),
    );
    expect(completed2.ordersIsDone).toBe(true);
    expect(
      [...completed1.orders, ...completed2.orders].map((o) => o.orderId),
    ).toContain(realClosed.orderId);

    // Pending revision of a closed issued order appears in actionable queue.
    const rev1 = await buyer.query(orders.get, { orderId: realClosed.orderId });
    if (!rev1.ok || rev1.value === null) throw new Error("Missing order");
    const firstLine = rev1.value.revisions[0]!.lines[0]!;
    expect(
      allowed(
        await buyer.mutation(orders.saveRevision, {
          requestId: "pur03-amend-closed",
          orderId: realClosed.orderId,
          expectedRevision: 1,
          terms: { supplierNote: "Amendment note" },
          lines: [
            {
              lineKey: firstLine.lineKey,
              unitPriceMinor: firstLine.unitPriceMinor,
              discountBasisPoints: firstLine.discountBasisPoints,
              taxRateBasisPoints: firstLine.taxRateBasisPoints,
              sources: firstLine.sources.map((s) => ({
                allocationId: s.allocationId,
                quantityUnits: s.quantityUnits,
              })),
            },
          ],
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(await buyer.query(orders.listQueue, {})).orders.map(
        (o) => o.orderId,
      ),
    ).toContain(realClosed.orderId);

    // Discard pending amendment so it returns to CLOSED, then reopen via receipt correction.
    expect(
      allowed(
        await buyer.mutation(orders.cancelDraft, {
          requestId: "pur03-discard-amend",
          orderId: realClosed.orderId,
          expectedRevision: 2,
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(await buyer.query(orders.listQueue, {})).orders.map(
        (o) => o.orderId,
      ),
    ).not.toContain(realClosed.orderId);

    const recDetail = allowed(
      await base.receiver.query(receipts.get, { orderId: realClosed.orderId }),
    );
    const receiptEventId = recDetail!.events[0]!.eventId;
    expect(
      allowed(
        await base.receiver.mutation(receipts.correct, {
          requestId: "pur03-reopen-correction",
          orderId: realClosed.orderId,
          expectedIssuedRevision: 1,
          expectedVersion: recDetail!.version,
          eventId: receiptEventId,
          note: "Reopen 5 units after recount",
          lines: [{ lineKey: "L1", deltaUnits: -5 }],
        }),
      ),
    ).toMatchObject(OK);
    expect(
      allowed(await buyer.query(orders.listQueue, {})).orders.map(
        (o) => o.orderId,
      ),
    ).toContain(realClosed.orderId);
  });

  it("separates orderable and unorderable demand, paginates demand, and supports audited withdrawal preserving allocations (PUR-09)", async () => {
    const base = await receivingSetup();
    const { world, buyer, approve, createOrder } = base;
    const alpha = world.warehouses.alphaA;
    const bravo = world.warehouses.bravoA;

    // Case A: 50 old USD demand lines (no active USD supplier) + 1 newer THB demand line.
    const usdLines = Array.from({ length: 50 }, (_, i) => ({
      ...hundred,
      description: `USD Item ${String(i + 1).padStart(2, "0")}`,
    }));
    const usdReq = await approve(
      "pur09-usd-50",
      usdLines,
      base.raiser,
      alpha,
      "USD",
      base.requester,
    );
    const thbReq = await approve(
      "pur09-thb-new",
      [{ ...hundred, description: "Orderable THB Bolt" }],
      base.raiser,
      alpha,
      "THB",
    );
    const { thbDemandId, usdDemandIds } = await world.t.run(async (ctx) => {
      const usdRows = await ctx.db
        .query("procurementDemandLines")
        .withIndex("by_orgId_requestId_lineKey", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("requestId", usdReq as GenericId<"procurementRequests">),
        )
        .collect();
      const thbRows = await ctx.db
        .query("procurementDemandLines")
        .withIndex("by_orgId_requestId_lineKey", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("requestId", thbReq as GenericId<"procurementRequests">),
        )
        .collect();
      for (const d of usdRows) {
        await ctx.db.patch(d._id, { approvedAt: 1_000 });
      }
      await ctx.db.patch(thbRows[0]!._id, { approvedAt: 9_000 });
      return {
        thbDemandId: thbRows[0]!._id as string,
        usdDemandIds: usdRows.map((r) => r._id as string),
      };
    });
    expect(usdDemandIds).toHaveLength(50);

    // Default actionable demand queue returns the newer orderable THB line, NOT blocked by 50 old USD lines.
    const orderable = allowed(
      await buyer.query(orders.listQueue, { includeSuppliers: false }),
    );
    expect(orderable.demand.map((d) => d.demandId)).toContain(thbDemandId);
    expect(
      orderable.demand.find((d) => d.demandId === thbDemandId)?.orderability,
    ).toBe("ORDERABLE");

    // Blocked filter surfaces the 50 unorderable USD lines with NO_ACTIVE_SUPPLIER.
    const blocked = allowed(
      await buyer.query(orders.listQueue, {
        includeSuppliers: false,
        demandFilter: "BLOCKED",
      }),
    );
    expect(blocked.demand).toHaveLength(50);
    expect(
      blocked.demand.every((d) => d.orderability === "NO_ACTIVE_SUPPLIER"),
    ).toBe(true);

    // ALL filter paginates oldest-first with demandContinueCursor to reach the 51st THB line.
    const all1 = allowed(
      await buyer.query(orders.listQueue, {
        demandFilter: "ALL",
        demandLimit: 25,
      }),
    );
    expect(all1.demand).toHaveLength(25);
    expect(all1.demandIsDone).toBe(false);
    expect(all1.demandContinueCursor).toBeTruthy();
    const all2 = allowed(
      await buyer.query(orders.listQueue, {
        demandFilter: "ALL",
        demandLimit: 25,
        demandCursor: all1.demandContinueCursor!,
      }),
    );
    const all3 = allowed(
      await buyer.query(orders.listQueue, {
        demandFilter: "ALL",
        demandLimit: 25,
        demandCursor: all2.demandContinueCursor!,
      }),
    );
    expect(all3.demandIsDone).toBe(true);
    expect(
      [...all1.demand, ...all2.demand, ...all3.demand].map((d) => d.demandId),
    ).toContain(thbDemandId);

    const visited = new Set<string>();
    let cursor: string | undefined;
    for (let i = 0; i < 35; i++) {
      const page = allowed(
        await buyer.query(orders.listQueue, {
          demandFilter: "ALL",
          demandLimit: 1,
          ...(cursor ? { demandCursor: cursor } : {}),
        }),
      );
      expect(page.demand).toHaveLength(1);
      visited.add(page.demand[0]!.demandId);
      cursor = page.demandContinueCursor;
      expect(cursor).toBeTruthy();
    }
    expect(visited.size).toBe(35);

    // Case B: Closed destination — 50 old THB lines at BRAVO (inactive) do not hide ALPHA's THB line.
    const bravoLines = Array.from({ length: 50 }, (_, i) => ({
      ...hundred,
      description: `Bravo Closed Item ${String(i + 1).padStart(2, "0")}`,
    }));
    const bravoReq = await approve(
      "pur09-bravo-50",
      bravoLines,
      base.raiser,
      bravo,
      "THB",
    );
    const bravoDemandIds = await world.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("procurementDemandLines")
        .withIndex("by_orgId_requestId_lineKey", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("requestId", bravoReq as GenericId<"procurementRequests">),
        )
        .collect();
      for (const [i, d] of rows.entries()) {
        await ctx.db.patch(d._id, { approvedAt: 500 + i });
      }
      await ctx.db.patch(bravo, { status: "INACTIVE" });
      return rows.map((r) => r._id as string);
    });
    const orderableWithClosed = allowed(
      await buyer.query(orders.listQueue, {}),
    );
    expect(orderableWithClosed.demand.map((d) => d.demandId)).toContain(
      thbDemandId,
    );
    expect(
      orderableWithClosed.demand.some(
        (d) => d.destinationWarehouseId === bravo,
      ),
    ).toBe(false);

    const blockedClosed = allowed(
      await buyer.query(orders.listQueue, { demandFilter: "BLOCKED" }),
    );
    expect(
      blockedClosed.demand.some(
        (d) =>
          d.destinationWarehouseId === bravo &&
          d.orderability === "DESTINATION_CLOSED",
      ),
    ).toBe(true);

    // Case C: Audited withdrawal of open approved demand preserves existing allocations.
    const partialDraft = allowed(
      await createOrder("pur09-partial-draft", [
        { demandId: thbDemandId, quantityUnits: 40 },
      ]),
    );
    if (!partialDraft.ok) throw new Error(partialDraft.code);

    // Refuses blank reason and over-withdrawal beyond openUnits (60).
    expect(
      allowed(
        await buyer.mutation(orders.withdrawDemand, {
          requestId: "pur09-blank-reason",
          expectedOpenUnits: 60,
          demandId: thbDemandId,
          reason: "   ",
        }),
      ),
    ).toEqual({ ok: false, code: "REASON_REQUIRED", field: "reason" });
    expect(
      allowed(
        await buyer.mutation(orders.withdrawDemand, {
          requestId: "pur09-too-many",
          expectedOpenUnits: 60,
          demandId: thbDemandId,
          quantityUnits: 61,
          reason: "Too much",
        }),
      ),
    ).toEqual({
      ok: false,
      code: "INSUFFICIENT_QUANTITY",
      field: "quantityUnits",
    });

    // Withdraw remaining 60 open units with reason; idempotent replay succeeds.
    const withdrawArgs = {
      requestId: "pur09-withdraw-60",
      expectedOpenUnits: 60,
      demandId: thbDemandId,
      reason: "Remaining 60 units no longer needed",
    };
    expect(
      allowed(await buyer.mutation(orders.withdrawDemand, withdrawArgs)),
    ).toMatchObject(OK);
    expect(
      allowed(await buyer.mutation(orders.withdrawDemand, withdrawArgs)),
    ).toMatchObject({ ok: true, replayed: true });

    // Existing 40-unit allocation is preserved intact; 60 units are recorded as canceledUnits.
    const sourcing = allowed(
      await buyer.query(orders.requestSourcing, { purchaseRequestId: thbReq }),
    );
    expect(sourcing!.lines[0]).toMatchObject({
      approvedUnits: 100,
      openUnits: 0,
      canceledUnits: 60,
    });
    expect(sourcing!.lines[0]!.orders).toEqual([
      expect.objectContaining({
        orderId: partialDraft.id,
        holdingUnits: 40,
      }),
    ]);

    // Closed-destination unallocated demand can also be withdrawn by authorized buyer.
    expect(
      allowed(
        await buyer.mutation(orders.withdrawDemand, {
          requestId: "pur09-withdraw-bravo",
          expectedOpenUnits: 100,
          demandId: bravoDemandIds[0]!,
          reason: "Destination warehouse closed",
        }),
      ),
    ).toMatchObject(OK);
    const bravoRow = await world.t.run((ctx) =>
      ctx.db.get(bravoDemandIds[0]! as GenericId<"procurementDemandLines">),
    );
    expect(bravoRow).toMatchObject({
      openUnits: 0,
      canceledUnits: 100,
      state: "WITHDRAWN",
    });

    const audits = await storedAuditEvents(world, world.orgA);
    expect(
      audits.some((e) => e.action === "procurement.demand.withdrawn"),
    ).toBe(true);
  });
});

/* Request and order numbering --------------------------------------------- */

/** Tenant A's settings row and its numbering rows, by kind. */
async function numbering(world: ConvexTenantWorld) {
  return await world.t.run(async ({ db }) => {
    const settings = await db
      .query("procurementSettings")
      .withIndex("by_orgId", (q) => q.eq("orgId", world.orgA))
      .unique();
    const rows = await db
      .query("procurementSequences")
      .withIndex("by_orgId_kind", (q) => q.eq("orgId", world.orgA))
      .collect();
    return {
      settings: settings!,
      sequences: Object.fromEntries(
        rows.map((row) => [row.kind, row.lastSequence]),
      ),
      rows,
    };
  });
}

/** Tenant A as numbered before `procurementSequences` existed. */
async function legacyNumbering(
  world: ConvexTenantWorld,
  requestSequence: number,
  orderSequence?: number,
) {
  await world.t.run(async ({ db }) => {
    const rows = await db
      .query("procurementSequences")
      .withIndex("by_orgId_kind", (q) => q.eq("orgId", world.orgA))
      .collect();
    for (const row of rows) await db.delete(row._id);
    const settings = await db
      .query("procurementSettings")
      .withIndex("by_orgId", (q) => q.eq("orgId", world.orgA))
      .unique();
    await db.patch(settings!._id, { requestSequence, orderSequence });
  });
}

describe("request and order numbering", () => {
  async function draftBoth(base: Awaited<ReturnType<typeof sourcingSetup>>) {
    const { approve, demandOf, createOrder, order, create, mine } = base;
    const prId = await approve("a");
    const nextPrId = await create("draft-next");
    const [line] = await demandOf(prId);
    const orderIds = [];
    for (const units of [60, 40]) {
      const created = allowed(
        await createOrder(`po-${units}`, [
          { demandId: line!.demandId, quantityUnits: units },
        ]),
      );
      if (!created.ok) throw new Error(`Order refused: ${created.code}`);
      orderIds.push(created.id);
    }
    return {
      requests: [
        (await mine(prId)).request.number,
        (await mine(nextPrId)).request.number,
      ],
      orders: [
        (await order(orderIds[0]!)).order.number,
        (await order(orderIds[1]!)).order.number,
      ],
    };
  }

  it("numbers request and order drafts without writing the settings row", async () => {
    const base = await sourcingSetup();
    const before = await numbering(base.world);
    expect(before.sequences).toEqual({ REQUEST: 0, ORDER: 0 });

    expect(await draftBoth(base)).toEqual({
      requests: ["PR-000001", "PR-000002"],
      orders: ["PO-000001", "PO-000002"],
    });
    const after = await numbering(base.world);
    expect(after.settings).toEqual(before.settings);
    expect(after.settings).toMatchObject({ requestSequence: 0 });
    expect(after.settings.orderSequence).toBeUndefined();
    expect(after.sequences).toEqual({ REQUEST: 2, ORDER: 2 });
  });

  it("continues from the legacy settings counters when no numbering row exists", async () => {
    const base = await sourcingSetup();
    await legacyNumbering(base.world, 41, 7);
    const before = await numbering(base.world);
    expect(before.rows).toEqual([]);

    expect(await draftBoth(base)).toEqual({
      requests: ["PR-000042", "PR-000043"],
      orders: ["PO-000008", "PO-000009"],
    });
    const after = await numbering(base.world);
    expect(after.settings).toEqual(before.settings);
    expect(after.sequences).toEqual({ REQUEST: 43, ORDER: 9 });
  });

  it("starts orders at 1 when the legacy settings never issued one", async () => {
    const base = await sourcingSetup();
    await legacyNumbering(base.world, 3);

    expect(await draftBoth(base)).toEqual({
      requests: ["PR-000004", "PR-000005"],
      orders: ["PO-000001", "PO-000002"],
    });
  });

  it("provisions both numbering rows once and keeps a re-enabled organization's numbers", async () => {
    const { world, create, mine } = await setup();
    const enable = () =>
      world.t.mutation(provision.enableForOrganization, { orgId: world.orgA });
    const first = await numbering(world);
    expect(first.sequences).toEqual({ REQUEST: 0, ORDER: 0 });

    await enable();
    expect((await numbering(world)).rows).toEqual(first.rows);

    await legacyNumbering(world, 5, 3);
    await enable();
    await enable();
    const reenabled = await numbering(world);
    expect(reenabled.rows).toHaveLength(2);
    expect(reenabled.sequences).toEqual({ REQUEST: 5, ORDER: 3 });
    expect((await mine(await create())).request.number).toBe("PR-000006");
  });
});
