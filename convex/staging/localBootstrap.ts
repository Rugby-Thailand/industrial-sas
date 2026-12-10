import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { seedAuthorizationForOrganization } from "../lib/authorizationSeedConvex";
import { DEFAULT_ORGANIZATION_SETTINGS } from "../lib/organizationDefaults";

export const LOCAL_BOOTSTRAP_CONFIRMATION = "SEED_DEMO_ANNEX_REALISTIC_2026_09";
const ANNEX_BUILDING_CODE = "DEMO-ANNEX";

function assertConfirmation(confirmation: string) {
  if (confirmation !== LOCAL_BOOTSTRAP_CONFIRMATION) {
    throw new Error(
      `Refusing local bootstrap without confirmation ${LOCAL_BOOTSTRAP_CONFIRMATION}`,
    );
  }
}

function assertLocalSeedEnvironment() {
  if (
    typeof process === "undefined" ||
    process.env.ALLOW_LOCAL_TEST_SEED !== "true"
  ) {
    throw new Error(
      "Refusing local demo seed unless ALLOW_LOCAL_TEST_SEED=true is set",
    );
  }
  const deploymentUrl =
    process.env.CONVEX_CLOUD_URL ?? process.env.CONVEX_URL ?? "";
  if (
    deploymentUrl &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(deploymentUrl)
  ) {
    throw new Error("Refusing local demo seed for a non-loopback Convex URL");
  }
}

async function invalidateDerivedReadiness(
  ctx: MutationCtx,
  orgId: Doc<"organizations">["_id"],
  warehouseId: Doc<"warehouses">["_id"],
) {
  for (const kind of ["jobScans", "locations"] as const) {
    const row = await ctx.db
      .query("searchIndexReadiness")
      .withIndex("by_orgId_warehouseId_kind", (q) =>
        q.eq("orgId", orgId).eq("warehouseId", warehouseId).eq("kind", kind),
      )
      .unique();
    if (row && (row.ready || !row.stale))
      await ctx.db.patch(row._id, { ready: false, stale: true });
  }
  const occupancy = await ctx.db
    .query("storageZoneOccupancyReadiness")
    .withIndex("by_orgId_warehouseId", (q) =>
      q.eq("orgId", orgId).eq("warehouseId", warehouseId),
    )
    .unique();
  if (occupancy && (occupancy.ready || !occupancy.stale))
    await ctx.db.patch(occupancy._id, { ready: false, stale: true });
}

/**
 * Creates the minimum local tenant, membership, warehouse, and baseline
 * buildings needed by `dev:seed`, `hr-local` E2E, and local perf scripts.
 */
export const bootstrapLocalDemo = internalMutation({
  args: {
    clerkUserId: v.string(),
    clerkOrganizationId: v.string(),
    displayName: v.string(),
    email: v.string(),
    confirmation: v.string(),
    allowLocalTestSeed: v.literal(true),
  },
  returns: v.object({
    organizationId: v.id("organizations"),
    userId: v.id("users"),
    warehouseId: v.id("warehouses"),
    buildingId: v.id("storageBuildings"),
    created: v.boolean(),
  }),
  handler: async (ctx, args) => {
    assertLocalSeedEnvironment();
    assertConfirmation(args.confirmation);
    if (!args.clerkUserId.trim() || !args.clerkOrganizationId.trim())
      throw new Error("Clerk identity references are required");
    const now = Date.now();
    let organization = await ctx.db
      .query("organizations")
      .withIndex("by_clerkOrganizationId", (q) =>
        q.eq("clerkOrganizationId", args.clerkOrganizationId),
      )
      .unique();
    if (!organization) {
      const organizationId = await ctx.db.insert("organizations", {
        clerkOrganizationId: args.clerkOrganizationId,
        name: "Industrial SAS Local Demo",
        status: "ACTIVE",
        settings: DEFAULT_ORGANIZATION_SETTINGS,
      });
      organization = await ctx.db.get(organizationId);
      if (!organization) throw new Error("Failed to create organization");
      await seedAuthorizationForOrganization(ctx, organizationId, {
        newOrganization: true,
      });
    }
    let user = await ctx.db
      .query("users")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique();
    if (!user) {
      const userId = await ctx.db.insert("users", {
        clerkUserId: args.clerkUserId,
        displayName: args.displayName,
        status: "ACTIVE",
        preferredLocale: "en",
      });
      user = await ctx.db.get(userId);
      if (!user) throw new Error("Failed to create user");
    }
    const existingMembership = await ctx.db
      .query("memberships")
      .withIndex("by_orgId_userId", (q) =>
        q.eq("orgId", organization!._id).eq("userId", user!._id),
      )
      .unique();
    const membership =
      existingMembership?._id ??
      (await ctx.db.insert("memberships", {
        orgId: organization._id,
        userId: user._id,
        clerkMembershipId: `local-membership-${args.clerkUserId}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: now,
      }));
    const adminRole = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (q) =>
        q.eq("orgId", organization!._id).eq("key", "ORG_ADMIN"),
      )
      .unique();
    if (!adminRole) throw new Error("Authorization roles were not seeded");
    const existingGrant = await ctx.db
      .query("membershipRoles")
      .withIndex("by_orgId_membershipId_roleId", (q) =>
        q
          .eq("orgId", organization!._id)
          .eq("membershipId", membership)
          .eq("roleId", adminRole._id),
      )
      .unique();
    if (!existingGrant)
      await ctx.db.insert("membershipRoles", {
        orgId: organization._id,
        membershipId: membership,
        roleId: adminRole._id,
        grantedAt: now,
        grantedByUserId: user._id,
      });

    let warehouse = await ctx.db
      .query("warehouses")
      .withIndex("by_orgId_code", (q) =>
        q.eq("orgId", organization!._id).eq("code", "LOCAL-DEMO"),
      )
      .unique();
    if (!warehouse) {
      const warehouseId = await ctx.db.insert("warehouses", {
        orgId: organization._id,
        code: "LOCAL-DEMO",
        name: "คลังทดสอบ Local Demo",
        status: "ACTIVE",
      });
      warehouse = await ctx.db.get(warehouseId);
      if (!warehouse) throw new Error("Failed to create warehouse");
    }
    const warehouseGrant = await ctx.db
      .query("membershipWarehouses")
      .withIndex("by_orgId_membershipId_warehouseId", (q) =>
        q
          .eq("orgId", organization!._id)
          .eq("membershipId", membership)
          .eq("warehouseId", warehouse!._id),
      )
      .unique();
    if (!warehouseGrant)
      await ctx.db.insert("membershipWarehouses", {
        orgId: organization._id,
        membershipId: membership,
        warehouseId: warehouse._id,
      });

    let building = await ctx.db
      .query("storageBuildings")
      .withIndex("by_orgId_warehouseId_code", (q) =>
        q
          .eq("orgId", organization!._id)
          .eq("warehouseId", warehouse!._id)
          .eq("code", ANNEX_BUILDING_CODE),
      )
      .unique();
    let created = false;
    if (!building) {
      await invalidateDerivedReadiness(ctx, organization._id, warehouse._id);
      const grossAreaSqMm = 30_000 * 20_000;
      const buildingId = await ctx.db.insert("storageBuildings", {
        orgId: organization._id,
        warehouseId: warehouse._id,
        code: ANNEX_BUILDING_CODE,
        name: "อาคารสาธิต DEMO-ANNEX",
        widthMm: 30_000,
        depthMm: 20_000,
        defaultFloorHeightMm: 4_000,
        floorCount: 2,
        totalHeightMm: 8_000,
        grossAreaSqMm: grossAreaSqMm * 2,
        reservedAreaSqMm: 0,
        usableAreaSqMm: grossAreaSqMm * 2,
        status: "ACTIVE",
        version: 1,
        createdAt: now,
        createdByUserId: user._id,
        updatedAt: now,
        updatedByUserId: user._id,
        activatedAt: now,
        activatedByUserId: user._id,
      });
      building = await ctx.db.get(buildingId);
      if (!building) throw new Error("Failed to create demo building");
      created = true;
      for (const floorNumber of [1, 2])
        await ctx.db.insert("storageFloors", {
          orgId: organization._id,
          buildingId,
          warehouseId: warehouse._id,
          floorNumber,
          widthMm: 30_000,
          depthMm: 20_000,
          heightMm: 4_000,
          offsetXMm: 0,
          offsetYMm: 0,
          grossAreaSqMm,
          reservedAreaSqMm: 0,
          usableAreaSqMm: grossAreaSqMm,
          version: 1,
          updatedAt: now,
          updatedByUserId: user._id,
        });
      const baseline = [
        [1, "DEMO-ANNEX-F01-Z01", "พื้นที่รับเข้า ชั้น 1", 0, 0, 4_000, 8_000],
        [
          1,
          "DEMO-ANNEX-F01-Z03",
          "พื้นที่จ่ายสินค้า ชั้น 1",
          0,
          10_000,
          6_000,
          2_000,
        ],
        [2, "DEMO-ANNEX-F02-Z01", "พื้นที่สำรอง ชั้น 2", 0, 0, 10_000, 8_000],
      ] as const;
      for (const [
        floorNumber,
        code,
        label,
        xMm,
        yMm,
        widthMm,
        depthMm,
      ] of baseline) {
        const floor = await ctx.db
          .query("storageFloors")
          .withIndex("by_orgId_buildingId_floorNumber", (q) =>
            q
              .eq("orgId", organization!._id)
              .eq("buildingId", building!._id)
              .eq("floorNumber", floorNumber),
          )
          .unique();
        if (!floor) throw new Error(`Missing demo floor ${floorNumber}`);
        const locationId = await ctx.db.insert("locations", {
          orgId: organization._id,
          warehouseId: warehouse._id,
          code,
          locationType: "FLOOR_BLOCK",
          status: "ACTIVE",
        });
        await ctx.db.insert("storageZones", {
          orgId: organization._id,
          buildingId,
          floorId: floor._id,
          warehouseId: warehouse._id,
          locationId,
          code,
          label,
          qrValue: `ISAS:LOCATION:1:${locationId}`,
          mode: "FLOOR_POSITIONS",
          xMm,
          yMm,
          widthMm,
          depthMm,
          maxStackHeightMm: 3_000,
          storageCondition: "AMBIENT",
          status: "ACTIVE",
          createdAt: now,
          createdByUserId: user._id,
          updatedAt: now,
          updatedByUserId: user._id,
        });
      }
    }
    return {
      organizationId: organization._id,
      userId: user._id,
      warehouseId: warehouse._id,
      buildingId: building._id,
      created,
    };
  },
});
