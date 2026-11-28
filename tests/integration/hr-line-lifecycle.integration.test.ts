import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LIMITS, sha256 } from "../../convex/hrLine/policy";
import type { TenantFunctionOutcome } from "../../convex/lib/tenantFunctions";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";

const modules = {
  "../convex/hr/employeeProfile.ts": () =>
    import("../../convex/hr/employeeProfile"),
  "../convex/hr/setup.ts": () => import("../../convex/hr/setup"),
  "../convex/hrLine/self.ts": () => import("../../convex/hrLine/self"),
  "../convex/hrLine/events.ts": () => import("../../convex/hrLine/events"),
  "../convex/lib/identityMirrorConvex.ts": () =>
    import("../../convex/lib/identityMirrorConvex"),
};

const NOW = Date.UTC(2026, 10, 30, 3);
const BOT = `U${"a".repeat(32)}`;
const LINKED_LINE = `U${"1".repeat(32)}`;
const PENDING_LINE = `U${"2".repeat(32)}`;
const HANDOFF_REF = "a".repeat(22);
const LINK_REF = "b".repeat(22);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function allowed<T>(outcome: TenantFunctionOutcome<T>): T {
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
  return outcome.value;
}

async function fixture(linked = true) {
  const world = await createConvexTenantWorld(modules);
  await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
  const account = await seedSecondActorForOrgA(world, "HR_EMPLOYEE");
  const org_id = "org_fixture_a";
  const { t, orgA } = world;
  const admin = t.withIdentity({ subject: "user_fixture_a", org_id });
  const employee = t.withIdentity({ subject: account.clerkUserId, org_id });
  const draft = {
    warehouseId: world.warehouses.alphaA,
    code: "E001",
    displayName: "Employee",
    status: "ACTIVE" as const,
    employmentStartDate: "2026-01-01",
  };
  const saved = allowed(
    await admin.mutation(api.hr.setup.saveEmployee, {
      ...draft,
      userId: account.userId,
      requestId: "employee-hire",
    }),
  );
  if (!saved.written) throw new Error(JSON.stringify(saved.error));
  const employeeId = saved.documentId as Id<"hrEmployees">;

  // Seed the card and OA to isolate lifecycle from delivery. Obtain the
  // pending link's nonce from the real signed-in confirmation handler.
  const { connectionId, bindingId, attemptId } = await t.run(async (ctx) => {
    const connectionId = await ctx.db.insert("hrLineConnections", {
      orgId: orgA,
      botUserId: BOT,
      basicId: "@fixture",
      name: "HR Fixture",
      state: "active",
      enabled: true,
      webhookKey: crypto.randomUUID(),
      revision: 1,
      sealedSender: "test-sender",
      identityVerifiedAt: NOW,
      updatedAt: NOW,
      updatedByUserId: world.userA,
    });
    let bindingId;
    if (linked) {
      bindingId = await ctx.db.insert("hrLineBindings", {
        orgId: orgA,
        connectionId,
        employeeId,
        userId: account.userId,
        lineUserId: LINKED_LINE,
        state: "active",
        generation: 0,
        reachable: true,
        reachabilityAt: NOW,
        linkedAt: NOW,
      });
      await ctx.db.insert("hrLineHandoffs", {
        orgId: orgA,
        refHash: await sha256(HANDOFF_REF),
        connectionId,
        connectionRevision: 1,
        bindingId,
        bindingGeneration: 0,
        employeeId,
        userId: account.userId,
        target: "TODAY",
        expiresAt: NOW + LIMITS.handoffMs,
        createdAt: NOW,
      });
    }
    const attemptId = await ctx.db.insert("hrLineLinkAttempts", {
      orgId: orgA,
      refHash: await sha256(LINK_REF),
      connectionId,
      connectionRevision: 1,
      lineUserId: PENDING_LINE,
      seq: 1,
      state: "issued",
      linkHandle: "FixtureLinkToken",
      expiresAt: NOW + LIMITS.linkAttemptMs,
      createdAt: NOW,
    });
    return { connectionId, bindingId, attemptId };
  });
  const { link } = allowed(
    await employee.query(api.hrLine.self.context, { link: LINK_REF }),
  );
  if (!link?.ok) throw new Error("Expected a link preview");
  expect(link.replacesOther).toBe(linked);
  const confirmed = allowed(
    await employee.mutation(api.hrLine.self.confirmLink, {
      link: LINK_REF,
      replace: linked,
      ...(link.replacementRef === undefined
        ? {}
        : { replacementRef: link.replacementRef }),
    }),
  );
  if (!confirmed.ok) throw new Error("Expected a confirmed attempt");
  const nonce = new URL(confirmed.redirectUrl).searchParams.get("nonce");
  if (nonce === null) throw new Error("Expected a LINE nonce");
  if (linked) {
    expect(
      allowed(
        await employee.mutation(api.hrLine.self.resolveHandoff, {
          ref: HANDOFF_REF,
        }),
      ),
    ).toMatchObject({ ok: true, target: "TODAY" });
  }

  const binding = () =>
    t.run(async (ctx) =>
      bindingId ? ctx.db.get("hrLineBindings", bindingId) : null,
    );
  const fence = () =>
    t.run(
      async (ctx) =>
        await ctx.db
          .query("hrLineFences")
          .withIndex("by_orgId_employeeId", (q) =>
            q.eq("orgId", orgA).eq("employeeId", employeeId),
          )
          .unique(),
    );
  const assertRevoked = async () => {
    expect((await fence())?.generation).toBeGreaterThan(0);
    if (linked) expect(await binding()).toMatchObject({ state: "revoked" });
  };
  const assertStaleAfterRestoration = async () => {
    await assertRevoked();
    expect(
      await t.run((ctx) => ctx.db.query("hrLineEvents").first()),
    ).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get("hrLineLinkAttempts", attemptId)),
    ).toMatchObject({ state: "confirmed", fenceGeneration: 0 });
    if (linked) {
      expect(
        allowed(
          await employee.mutation(api.hrLine.self.resolveHandoff, {
            ref: HANDOFF_REF,
          }),
        ),
      ).toEqual({ ok: false });
    }
    expect(
      allowed(
        await employee.query(api.hrLine.self.context, { link: LINK_REF }),
      ),
    ).toMatchObject({ status: "none", link: { ok: false } });
    expect(
      allowed(
        await employee.mutation(api.hrLine.self.confirmLink, {
          link: LINK_REF,
          replace: false,
        }),
      ),
    ).toEqual({ ok: false, code: "LINK_UNAVAILABLE" });

    // First LINE callback since the lifecycle mutations. Keep the confirmed
    // row untouched until this point to prove its nonce is fenced too.
    expect(
      await t.mutation(internal.hrLine.events.acceptEvents, {
        connectionId,
        revision: 1,
        destination: BOT,
        events: [
          {
            eventId: "fixture-delayed-account-link",
            timestamp: NOW,
            type: "accountLink",
            lineUserId: PENDING_LINE,
            linkResult: "ok",
            nonce,
          },
        ],
      }),
    ).toEqual({ status: "ok", applied: 1 });
    expect(
      await t.run((ctx) => ctx.db.get("hrLineLinkAttempts", attemptId)),
    ).toMatchObject({ state: "failed" });
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("hrLineBindings")
          .withIndex("by_orgId_employeeId_state", (q) =>
            q
              .eq("orgId", orgA)
              .eq("employeeId", employeeId)
              .eq("state", "active"),
          )
          .first(),
      ),
    ).toBeNull();
  };
  const setRole = async (
    role: "HR_EMPLOYEE" | "HR_SUPERVISOR",
    granted: boolean,
  ) => {
    expect(
      allowed(
        await admin.mutation(api.hr.setup.setMemberAccess, {
          userId: account.userId,
          role,
          granted,
          requestId: `${role}-${granted}`,
        }),
      ),
    ).toMatchObject({ written: true });
  };
  return {
    t,
    admin,
    account,
    employee,
    employeeId,
    draft,
    setRole,
    binding,
    fence,
    assertRevoked,
    assertStaleAfterRestoration,
  };
}

describe("transactional HR LINE access revocation", () => {
  it.each([true, false])(
    "offboard and reinstate invalidates prior artifacts (linked: %s)",
    async (linked) => {
      const f = await fixture(linked);
      expect(
        allowed(
          await f.admin.mutation(api.hr.employeeProfile.recordEmploymentEvent, {
            requestId: "employee-offboard",
            employeeId: f.employeeId,
            expectedVersion: 1,
            kind: "OFFBOARD",
            effectiveDate: "2026-11-29",
            separationType: "RESIGNATION",
            reason: "Resigned",
          }),
        ),
      ).toMatchObject({ written: true });
      await f.assertRevoked();
      expect(
        allowed(
          await f.admin.mutation(api.hr.employeeProfile.recordEmploymentEvent, {
            requestId: "employee-reinstate",
            employeeId: f.employeeId,
            expectedVersion: 2,
            kind: "REINSTATE",
            effectiveDate: "2026-11-30",
            reason: "Rehired",
          }),
        ),
      ).toMatchObject({ written: true });
      await f.assertStaleAfterRestoration();
    },
  );

  it.each([
    ["account relink", false, {}],
    ["status restored", true, { status: "INACTIVE" }],
    ["employment date restored", true, { employmentEndDate: "2026-11-29" }],
  ] as const)(
    "%s invalidates the old handoff and confirmation",
    async (_name, keepAccount, change) => {
      const f = await fixture();
      expect(
        allowed(
          await f.admin.mutation(api.hr.setup.saveEmployee, {
            ...f.draft,
            ...(keepAccount ? { userId: f.account.userId } : {}),
            ...change,
            employeeId: f.employeeId,
            expectedVersion: 1,
            requestId: "employee-update",
          }),
        ),
      ).toMatchObject({ written: true });
      await f.assertRevoked();
      expect(
        allowed(
          await f.admin.mutation(api.hr.setup.saveEmployee, {
            ...f.draft,
            userId: f.account.userId,
            employeeId: f.employeeId,
            expectedVersion: 2,
            requestId: "employee-restore",
          }),
        ),
      ).toMatchObject({ written: true });
      await f.assertStaleAfterRestoration();
    },
  );

  it("preserves access until the last SELF grant is removed, even after it is regranted", async () => {
    const f = await fixture();
    await f.setRole("HR_SUPERVISOR", true);
    await f.setRole("HR_SUPERVISOR", false);
    expect(await f.fence()).toBeNull();
    expect(await f.binding()).toMatchObject({ state: "active" });
    await f.setRole("HR_EMPLOYEE", false);
    await f.assertRevoked();
    expect(
      await f.employee.mutation(api.hrLine.self.resolveHandoff, {
        ref: HANDOFF_REF,
      }),
    ).toMatchObject({ ok: false });
    await f.setRole("HR_EMPLOYEE", true);
    await f.assertStaleAfterRestoration();
  });

  it("keeps old artifacts invalid across Clerk membership removal and re-add", async () => {
    const f = await fixture();
    const membership = {
      clerkOrganizationId: "org_fixture_a",
      name: "Tenant A",
      clerkUserId: f.account.clerkUserId,
      displayName: "Fixture A2",
      clerkMembershipId: "orgmem_fixture_a2",
    };
    const removed = {
      type: "membership.delete" as const,
      eventId: "membership-removed",
      eventAt: NOW - 2,
      data: membership,
    };
    expect(
      await f.t.mutation(
        internal.lib.identityMirrorConvex.applyClerkIdentityEvent,
        { event: removed },
      ),
    ).toMatchObject({ outcome: "APPLIED" });
    await f.assertRevoked();
    await expect(
      f.employee.mutation(api.hrLine.self.resolveHandoff, {
        ref: HANDOFF_REF,
      }),
    ).rejects.toThrow(/MEMBERSHIP_INACTIVE/);
    expect(
      await f.t.mutation(
        internal.lib.identityMirrorConvex.applyClerkIdentityEvent,
        {
          event: {
            type: "membership.upsert",
            eventId: "membership-readded",
            eventAt: NOW - 1,
            data: {
              ...membership,
              clerkMembershipId: "orgmem_fixture_readded",
            },
          },
        },
      ),
    ).toMatchObject({ outcome: "APPLIED" });
    await f.setRole("HR_EMPLOYEE", true);
    const restoredFence = await f.fence();
    expect(
      await f.t.mutation(
        internal.lib.identityMirrorConvex.applyClerkIdentityEvent,
        { event: removed },
      ),
    ).toMatchObject({ outcome: "REPLAY" });
    expect(await f.fence()).toEqual(restoredFence);
    await f.assertStaleAfterRestoration();
  });
});
