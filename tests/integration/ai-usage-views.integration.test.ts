import { beforeEach, describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { DEFAULT_ORGANIZATION_SETTINGS } from "../../convex/lib/organizationDefaults";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexAuthorizationWorld,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import {
  MAX_DIMENSION_LENGTH,
  MAX_VIEWS_PER_ACTOR,
} from "../../convex/aiUsage/views";

const modules = {
  "../convex/lib/tenantFunctions.ts": () =>
    import("../../convex/lib/tenantFunctions"),
  "../convex/aiUsage/views.ts": () => import("../../convex/aiUsage/views"),
};
const scopeA = { clerkOrgId: "org_fixture_a", clerkUserId: "user_fixture_a" };
let world: ConvexTenantWorld;
let authz: ConvexAuthorizationWorld;
const inA = () =>
  world.t.withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" });
const inB = () =>
  world.t.withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_b" });
const dates = { from: "2026-10-01", to: "2026-10-15" };
const TZ = DEFAULT_ORGANIZATION_SETTINGS.timezone;
/** Create arguments: the dates and the timezone of the report they came from. */
const save = { ...dates, expectedTimezone: TZ };

async function created(args: Record<string, unknown> = {}) {
  const result = await inA().mutation(api.aiUsage.views.create, {
    expectedClerkScope: scopeA,
    ...save,
    ...args,
  } as never);
  if (!result.ok || !result.value.ok) throw new Error(JSON.stringify(result));
  return result.value.viewKey;
}

beforeEach(async () => {
  world = await createConvexTenantWorld(modules);
  authz = await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    roleB: "ORG_ADMIN",
  });
});

describe("saved AI usage report views", () => {
  it("stores pinned dates, timezone and private filters only on explicit create and restores them", async () => {
    expect(
      await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect()),
    ).toEqual([]);
    const viewKey = await created({
      feature: "JOB_TICKET_SCAN",
      actorUserId: world.userA,
      warehouseId: world.warehouses.alphaA,
      requestedModel: "openai/gpt-6-luna",
      environment: "production",
      group: "warehouse",
      sort: "calls",
    });
    expect(viewKey).toMatch(/^[0-9a-f]{32}$/);
    const read = await inA().query(api.aiUsage.views.get, {
      expectedClerkScope: scopeA,
      viewKey,
    });
    expect(read).toMatchObject({
      ok: true,
      value: {
        ok: true,
        view: {
          ...dates,
          timezone: expect.any(String),
          feature: "JOB_TICKET_SCAN",
          actorUserId: world.userA,
          warehouseId: world.warehouses.alphaA,
          requestedModel: "openai/gpt-6-luna",
          environment: "production",
          group: "warehouse",
          sort: "calls",
        },
      },
    });
    // No names are stored or returned: labels go through the label lookup.
    expect(JSON.stringify(read)).not.toContain("Fixture A");
  });

  it("saves clean defaults when only dates are chosen", async () => {
    const viewKey = await created();
    const read = await inA().query(api.aiUsage.views.get, { viewKey });
    expect(read.ok && read.value).toEqual({
      ok: true,
      view: {
        ...dates,
        timezone: expect.any(String),
        feature: null,
        actorUserId: null,
        warehouseId: null,
        requestedModel: null,
        environment: null,
        group: "detail",
        sort: "usd",
      },
    });
  });

  it("never resolves a view from another tenant, even for the same person", async () => {
    const viewKey = await created({ actorUserId: world.userA });
    const read = await inB().query(api.aiUsage.views.get, { viewKey });
    expect(read).toMatchObject({
      ok: true,
      value: { ok: false, code: "VIEW_UNAVAILABLE" },
    });
    expect(JSON.stringify(read)).not.toContain(world.userA);
    // A view saved in B is equally invisible from A.
    const inBView = await inB().mutation(api.aiUsage.views.create, save);
    if (!inBView.ok || !inBView.value.ok) throw new Error("CREATE_B");
    expect(
      await inA().query(api.aiUsage.views.get, {
        viewKey: inBView.value.viewKey,
      }),
    ).toMatchObject({
      ok: true,
      value: { ok: false, code: "VIEW_UNAVAILABLE" },
    });
  });

  it("answers a missing or malformed key the same way", async () => {
    for (const viewKey of ["0".repeat(32), "not-a-key", "", "A".repeat(32)])
      expect(
        await inA().query(api.aiUsage.views.get, { viewKey }),
      ).toMatchObject({
        ok: true,
        value: { ok: false, code: "VIEW_UNAVAILABLE" },
      });
  });

  it("refuses a mismatched Clerk scope for create and read", async () => {
    const viewKey = await created();
    const wrong = {
      clerkOrgId: "org_fixture_b",
      clerkUserId: "user_fixture_a",
    };
    // The same refusal report reads use: nothing is read or written.
    await expect(
      inA().query(api.aiUsage.views.get, {
        viewKey,
        expectedClerkScope: wrong,
      }),
    ).rejects.toThrow("TENANT_SCOPE_MISMATCH");
    await expect(
      inA().mutation(api.aiUsage.views.create, {
        ...save,
        expectedClerkScope: wrong,
      }),
    ).rejects.toThrow("TENANT_SCOPE_MISMATCH");
    expect(
      await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect()),
    ).toHaveLength(1);
  });

  it("lets a granted colleague open the view and refuses a member without report access", async () => {
    const viewKey = await created({ warehouseId: world.warehouses.bravoA });
    const granted = await seedSecondActorForOrgA(world, "ORG_ADMIN");
    const colleague = world.t.withIdentity({
      subject: granted.clerkUserId,
      org_id: "org_fixture_a",
    });
    expect(
      await colleague.query(api.aiUsage.views.get, { viewKey }),
    ).toMatchObject({ ok: true, value: { ok: true } });

    // Revoke the colleague's role: the same key is refused without content.
    await world.t.run(async (ctx) => {
      const grants = await ctx.db.query("membershipRoles").collect();
      for (const grant of grants)
        if (grant.membershipId === granted.membershipId)
          await ctx.db.delete("membershipRoles", grant._id);
    });
    const revoked = await colleague.query(api.aiUsage.views.get, { viewKey });
    expect(revoked.ok).toBe(false);
    expect(JSON.stringify(revoked)).not.toContain(world.warehouses.bravoA);
    expect((await colleague.mutation(api.aiUsage.views.create, save)).ok).toBe(
      false,
    );
  });

  it("refuses the creator once their own report access is revoked", async () => {
    const viewKey = await created();
    await world.t.run((ctx) =>
      ctx.db.delete("membershipRoles", authz.membershipRoleA),
    );
    expect((await inA().query(api.aiUsage.views.get, { viewKey })).ok).toBe(
      false,
    );
  });

  it.each([
    [{ from: "2026-10-15", to: "2026-10-01" }, "VIEW_DATES_INVALID"],
    [{ from: " 2026-10-01", to: "2026-10-15" }, "VIEW_DATES_INVALID"],
    [{ from: "2026-01-01", to: "2026-12-31" }, "VIEW_DATES_INVALID"],
    [{ from: "2026-10-1", to: "2026-10-15" }, "VIEW_DATES_INVALID"],
    [
      { requestedModel: "x".repeat(MAX_DIMENSION_LENGTH + 1) },
      "VIEW_FILTER_INVALID",
    ],
    [{ environment: " production" }, "VIEW_FILTER_INVALID"],
    [{ requestedModel: "" }, "VIEW_FILTER_INVALID"],
    [{ actorUserId: "not-an-id" }, "VIEW_FILTER_INVALID"],
    [{ warehouseId: "not-an-id" }, "VIEW_FILTER_INVALID"],
  ])("refuses invalid or excess input %#", async (args, code) => {
    const result = await inA().mutation(api.aiUsage.views.create, {
      ...save,
      ...args,
    });
    expect(result).toMatchObject({ ok: true, value: { ok: false, code } });
    expect(
      await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect()),
    ).toEqual([]);
  });

  it("refuses another tenant's warehouse and a non-member user", async () => {
    const outsider = await world.t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_outsider",
        displayName: "Outsider",
        status: "ACTIVE",
      }),
    );
    for (const args of [
      { warehouseId: world.warehouses.alphaB },
      { actorUserId: outsider },
    ])
      expect(
        await inA().mutation(api.aiUsage.views.create, { ...save, ...args }),
      ).toMatchObject({
        ok: true,
        value: { ok: false, code: "VIEW_FILTER_INVALID" },
      });
  });

  it("rejects unknown arguments at the validator", async () => {
    await expect(
      inA().mutation(api.aiUsage.views.create, {
        ...save,
        actorName: "Fixture A",
      } as never),
    ).rejects.toThrow();
  });

  it("reuses this member's identical view and never another member's", async () => {
    const filters = {
      warehouseId: world.warehouses.alphaA,
      group: "warehouse" as const,
    };
    const first = await created(filters);
    // Defaults spelled out explicitly are the same view.
    const again = await inA().mutation(api.aiUsage.views.create, {
      ...save,
      ...filters,
      sort: "usd",
    });
    expect(again).toMatchObject({
      ok: true,
      value: { ok: true, viewKey: first, reused: true },
    });
    // Any difference is a new view.
    const other = await created({ ...filters, sort: "calls" });
    expect(other).not.toBe(first);
    // A colleague saving the same view gets their own key.
    const colleague = await seedSecondActorForOrgA(world, "ORG_ADMIN");
    const theirs = await world.t
      .withIdentity({ subject: colleague.clerkUserId, org_id: "org_fixture_a" })
      .mutation(api.aiUsage.views.create, { ...save, ...filters });
    expect(theirs).toMatchObject({
      ok: true,
      value: { ok: true, reused: false },
    });
    expect(theirs.ok && theirs.value.ok && theirs.value.viewKey).not.toBe(
      first,
    );
    expect(
      await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect()),
    ).toHaveLength(3);
  });

  it("stops creating views at the per-member bound", async () => {
    const timezone = await world.t.run(
      async (ctx) =>
        (await ctx.db.get("organizations", world.orgA))!.settings.timezone,
    );
    await world.t.run(async (ctx) => {
      for (let n = 0; n < MAX_VIEWS_PER_ACTOR; n++)
        await ctx.db.insert("aiUsageReportViews", {
          orgId: world.orgA,
          viewKey: n.toString(16).padStart(32, "0"),
          createdByUserId: world.userA,
          createdAt: 0,
          timezone,
          ...dates,
          requestedModel: `model-${n}`,
          group: "detail",
          sort: "usd",
        });
    });
    expect(await inA().mutation(api.aiUsage.views.create, save)).toMatchObject({
      ok: true,
      value: { ok: false, code: "VIEW_LIMIT_REACHED" },
    });
    // An identical existing view is still reused at the limit.
    expect(
      await inA().mutation(api.aiUsage.views.create, {
        ...save,
        requestedModel: "model-7",
      }),
    ).toMatchObject({
      ok: true,
      value: {
        ok: true,
        reused: true,
        viewKey: (7).toString(16).padStart(32, "0"),
      },
    });
  });

  it("answers unavailable once a saved warehouse or user leaves the organization", async () => {
    const warehouseView = await created({
      warehouseId: world.warehouses.charlieA,
      feature: "AI_SEARCH",
    });
    const second = await seedSecondActorForOrgA(world, "WAREHOUSE_MANAGER");
    const actorView = await created({ actorUserId: second.userId });
    const publicView = await created({ feature: "AI_SEARCH" });
    await world.t.run(async (ctx) => {
      await ctx.db.delete("warehouses", world.warehouses.charlieA);
      await ctx.db.delete("memberships", second.membershipId);
    });
    for (const viewKey of [warehouseView, actorView]) {
      const read = await inA().query(api.aiUsage.views.get, { viewKey });
      expect(read).toEqual({
        ok: true,
        requestId: expect.any(String),
        value: { ok: false, code: "VIEW_UNAVAILABLE" },
      });
      expect(JSON.stringify(read)).not.toMatch(
        new RegExp(`${world.warehouses.charlieA}|${second.userId}|AI_SEARCH`),
      );
    }
    // A view without the removed values still opens, repeatedly.
    for (let n = 0; n < 2; n++)
      expect(
        await inA().query(api.aiUsage.views.get, { viewKey: publicView }),
      ).toMatchObject({
        ok: true,
        value: { ok: true, view: { feature: "AI_SEARCH" } },
      });
  });

  it("refuses to pin dates read in a timezone the organization no longer uses", async () => {
    // The report answered in TZ; the organization moved before the save.
    await world.t.run(async (ctx) => {
      const org = await ctx.db.get("organizations", world.orgA);
      await ctx.db.patch("organizations", world.orgA, {
        settings: { ...org!.settings, timezone: "UTC" },
      });
    });
    expect(await inA().mutation(api.aiUsage.views.create, save)).toMatchObject({
      ok: true,
      value: { ok: false, code: "VIEW_TIMEZONE_CHANGED" },
    });
    // A client claiming another timezone than the organization's is refused too.
    expect(
      await inA().mutation(api.aiUsage.views.create, {
        ...dates,
        expectedTimezone: "Asia/Tokyo",
      }),
    ).toMatchObject({
      ok: true,
      value: { ok: false, code: "VIEW_TIMEZONE_CHANGED" },
    });
    expect(
      await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect()),
    ).toEqual([]);
    // Rerun in the new timezone: the save then stores that timezone.
    const rerun = await inA().mutation(api.aiUsage.views.create, {
      ...dates,
      expectedTimezone: "UTC",
    });
    expect(rerun).toMatchObject({ ok: true, value: { ok: true } });
    expect(
      (
        await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect())
      )[0],
    ).toMatchObject({ timezone: "UTC" });
  });

  it("refuses a save without the answered timezone", async () => {
    expect(await inA().mutation(api.aiUsage.views.create, dates)).toMatchObject(
      {
        ok: true,
        value: { ok: false, code: "VIEW_TIMEZONE_CHANGED" },
      },
    );
    expect(
      await world.t.run((ctx) => ctx.db.query("aiUsageReportViews").collect()),
    ).toEqual([]);
  });

  it("refuses a view after the organization timezone changes", async () => {
    const viewKey = await created();
    await world.t.run(async (ctx) => {
      const org = await ctx.db.get("organizations", world.orgA);
      await ctx.db.patch("organizations", world.orgA, {
        settings: { ...org!.settings, timezone: "UTC" },
      });
    });
    expect(await inA().query(api.aiUsage.views.get, { viewKey })).toMatchObject(
      {
        ok: true,
        value: { ok: false, code: "VIEW_TIMEZONE_CHANGED" },
      },
    );
  });
});
