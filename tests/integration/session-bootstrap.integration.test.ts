import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const ref = (name: string) =>
  makeFunctionReference<"query", Record<string, unknown>, unknown>(name);
const bootstrapRef = ref("session/bootstrap:current");
const STANDALONE = {
  workspace: ref("workspace/current:readCurrent"),
  hrAccess: ref("hr/access:display"),
  aiUsageAccess: ref("aiUsage/reports:access"),
  effectiveGrants: ref("authorization/roles:getMyEffectiveGrants"),
} as const;
type Section = keyof typeof STANDALONE;

const ACTOR_A = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const ACTOR_B = { subject: "user_fixture_a", org_id: "org_fixture_b" };

async function fixture(roleA: string, roleB = "ORG_ADMIN") {
  const world = await createConvexTenantWorld({
    "../convex/session/bootstrap.ts": () =>
      import("../../convex/session/bootstrap"),
    "../convex/workspace/current.ts": () =>
      import("../../convex/workspace/current"),
    "../convex/hr/access.ts": () => import("../../convex/hr/access"),
    "../convex/aiUsage/reports.ts": () =>
      import("../../convex/aiUsage/reports"),
    "../convex/authorization/roles.ts": () =>
      import("../../convex/authorization/roles"),
  });
  await seedConvexAuthorization(world, {
    roleA,
    roleB,
    extraRoles: [
      { key: "HR_ONLY", permissionCodes: ["hr.self.access"] },
      { key: "AI_ONLY", permissionCodes: ["aiUsage.read"] },
      { key: "PURCHASING_ONLY", permissionCodes: ["procurement.request.own"] },
      {
        key: "PAYSLIP_FILES",
        permissionCodes: ["hr.self.access", "hr.payslips.manage"],
      },
      { key: "NOTHING", permissionCodes: [] },
    ],
  });
  return world;
}

/** The same outcome apart from the per-request ID. */
const withoutRequestIds = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, field: unknown) =>
      key === "requestId" ? undefined : field,
    ),
  );

async function compare(world: ConvexTenantWorld, identity = ACTOR_A) {
  const member = world.t.withIdentity(identity);
  const bootstrap = (await member.query(bootstrapRef, {})) as {
    ok: boolean;
    value?: Record<Section, unknown>;
  };
  const standalone = Object.fromEntries(
    await Promise.all(
      (Object.keys(STANDALONE) as Section[]).map(async (name) => [
        name,
        await member.query(STANDALONE[name], {}),
      ]),
    ),
  ) as Record<Section, { ok: boolean }>;
  return { bootstrap, standalone };
}

afterEach(() => vi.unstubAllEnvs());

describe("session/bootstrap:current", () => {
  it.each(["SUPERVISOR", "ORG_ADMIN", "HR_EMPLOYEE", "HR_ONLY", "AI_ONLY"])(
    "answers each section as its standalone query does for %s",
    async (role) => {
      const world = await fixture(role);
      const { bootstrap, standalone } = await compare(world);
      expect(bootstrap.ok).toBe(true);
      for (const name of Object.keys(STANDALONE) as Section[]) {
        const section = bootstrap.value![name];
        expect(withoutRequestIds(section), name).toEqual(
          withoutRequestIds(
            name === "effectiveGrants" && standalone[name].ok
              ? {
                  ...standalone[name],
                  value: {
                    grantedCodes: (
                      standalone[name] as unknown as {
                        value: { grantedCodes: string[] };
                      }
                    ).value.grantedCodes,
                    canManageAccess: (
                      standalone[name] as unknown as {
                        value: { canManageAccess: boolean };
                      }
                    ).value.canManageAccess,
                  },
                }
              : standalone[name],
          ),
        );
      }
    },
  );

  it("separates sections a member may and may not read", async () => {
    const world = await fixture("HR_ONLY");
    const { bootstrap } = await compare(world);
    expect(bootstrap.value).toMatchObject({
      workspace: { ok: false, denial: { kind: "AUTHORIZATION_DENIED" } },
      hrAccess: { ok: true, value: { permissions: ["hr.self.access"] } },
      aiUsageAccess: { ok: false, denial: { kind: "AUTHORIZATION_DENIED" } },
      effectiveGrants: { ok: true },
    });
  });

  it("refuses a member with no Home permission, as each section would", async () => {
    const world = await fixture("NOTHING");
    const { bootstrap, standalone } = await compare(world);
    expect(bootstrap).toMatchObject({ ok: false });
    for (const outcome of Object.values(standalone))
      expect(outcome).toMatchObject({ ok: false });
  });

  it("follows the procurement entitlement for a Purchasing-only member", async () => {
    const world = await fixture("PURCHASING_ONLY");
    const entitlement = await recordEntitlement(world, {
      orgId: world.orgA,
      key: "procurement",
      enabled: false,
    });
    expect((await compare(world)).bootstrap).toMatchObject({ ok: false });
    await world.t.run((ctx) =>
      ctx.db.patch("entitlements", entitlement, { enabled: true }),
    );
    const { bootstrap } = await compare(world);
    expect(bootstrap.value).toMatchObject({
      workspace: { ok: false },
      hrAccess: { ok: false },
      aiUsageAccess: { ok: false },
      effectiveGrants: { ok: true },
    });
  });

  it("answers only the active organization's data", async () => {
    const world = await fixture("SUPERVISOR", "ORG_ADMIN");
    const a = (await compare(world, ACTOR_A)).bootstrap.value!;
    const b = (await compare(world, ACTOR_B)).bootstrap.value!;
    const workspaceOf = (value: Record<Section, unknown>) =>
      (
        value.workspace as {
          value: {
            organization: { id: string };
            warehouses: { id: string }[];
          };
        }
      ).value;
    expect(workspaceOf(a).organization.id).toBe(world.orgA);
    expect(workspaceOf(b).organization.id).toBe(world.orgB);
    const idsB = new Set(workspaceOf(b).warehouses.map(({ id }) => id));
    for (const { id } of workspaceOf(a).warehouses)
      expect(idsB.has(id)).toBe(false);
    expect(
      (b.hrAccess as { value?: { organizationId: string } }).value
        ?.organizationId ?? world.orgB,
    ).toBe(world.orgB);
  });

  it("says which payslip pages have nothing for the member", async () => {
    const world = await fixture("PAYSLIP_FILES");
    const payslips = async () =>
      (
        (await compare(world)).bootstrap.value!.hrAccess as {
          value: { payslips: unknown };
        }
      ).value.payslips;
    // Nobody is linked yet, and this deployment keeps no files.
    expect(await payslips()).toEqual({ own: false, files: false });
    const stamps = {
      orgId: world.orgA,
      createdAt: 1,
      createdByUserId: world.userA,
    };
    const employeeId = await world.t.run((ctx) =>
      ctx.db.insert("hrEmployees", {
        ...stamps,
        updatedAt: 1,
        updatedByUserId: world.userA,
        version: 1,
        warehouseId: world.warehouses.alphaA,
        code: "E1",
        displayName: "Staff",
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        userId: world.userA,
      }),
    );
    expect(await payslips()).toEqual({ own: false, files: false });
    // The rules alone are not enough, nor is a deployment without rules.
    vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
    vi.stubEnv("HR_PAYSLIP_PRIVATE_STORAGE_ENABLED", "true");
    expect(await payslips()).toMatchObject({ files: false });
    const policyVersionId = await world.t.run((ctx) =>
      ctx.db.insert("hrPolicyVersions", {
        orgId: world.orgA,
        capability: "PAYSLIPS",
        config: thailandDefaults(),
        effectiveDate: "2020-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TH_TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 1,
        activatedByUserId: world.userA,
      }),
    );
    const reach = (scopeMode: "ORG_WIDE" | "WAREHOUSE_SCOPED") =>
      world.t.run(async (ctx) => {
        for (const row of await ctx.db.query("memberships").collect())
          if (row.orgId === world.orgA && row.userId === world.userA)
            await ctx.db.patch(row._id, { scopeMode });
      });
    await reach("WAREHOUSE_SCOPED");
    expect(await payslips()).toEqual({ own: false, files: false });
    await reach("ORG_WIDE");
    expect(await payslips()).toEqual({ own: false, files: true });

    const importId = await world.t.run((ctx) =>
      ctx.db.insert("hrPayslipImports", {
        orgId: world.orgA,
        from: "2026-10-01",
        to: "2026-10-31",
        sourceName: "slips.csv",
        sourceCsv: "",
        sourceHash: "fixture",
        policyVersionId,
        status: "PUBLISHED",
        rowCount: 1,
        createdAt: 1,
        createdByUserId: world.userA,
      }),
    );
    const slip = await world.t.run((ctx) =>
      ctx.db.insert("hrPayslipRows", {
        orgId: world.orgA,
        importId,
        employeeId,
        warehouseId: world.warehouses.alphaA,
        employeeCode: "E1",
        employeeName: "Staff",
        from: "2026-10-01",
        to: "2026-10-31",
        paymentDate: "2026-10-30",
        gross: 100,
        deductions: 0,
        net: 100,
        sourceHash: "fixture",
        version: 1,
      }),
    );
    // Brought in, not sent yet; then sent. The files stay when the switch goes.
    expect(await payslips()).toEqual({ own: false, files: true });
    vi.unstubAllEnvs();
    await world.t.run((ctx) => ctx.db.patch(slip, { publishedAt: 5 }));
    expect(await payslips()).toEqual({ own: true, files: true });
  });
});
