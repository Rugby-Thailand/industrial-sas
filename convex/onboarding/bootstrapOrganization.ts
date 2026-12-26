import { deleteMemberRole } from "../authorization";
import { tenantWriter } from "../lib/staffLineBindings";
import { internalMutation } from "../_generated/server";
import { v } from "convex/values";

import { createMemberDirectory } from "../lib/memberDirectory";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { DEFAULT_ROLES, withoutStockRights } from "../lib/permissions";
import { membershipScopeMode } from "../lib/validators";
import {
  seedAuthorizationForOrganization,
  splitRoleGrants,
} from "../lib/authorizationSeedConvex";
import {
  UNLISTED_CODE_LIMIT,
  comparableCodes,
} from "../model/authorization/roleSplits";

const warehouseInput = v.object({
  code: v.string(),
  name: v.string(),
});

function requiredText(value: string, label: string) {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${label} is required.`);
  return normalized;
}

/**
 * Privileged tenant bootstrap for an organization that has already arrived
 * through the signed Clerk webhook. It is internal-only: callers must have
 * deployment administration access and cannot use it from the browser.
 */
export const grantFirstAdminAndCreateWarehouse = internalMutation({
  args: {
    clerkOrganizationId: v.string(),
    clerkMembershipId: v.string(),
    requestId: v.string(),
    warehouse: warehouseInput,
  },
  returns: v.object({
    organizationId: v.id("organizations"),
    membershipId: v.id("memberships"),
    warehouseId: v.id("warehouses"),
    adminGranted: v.boolean(),
    warehouseCreated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const clerkOrganizationId = requiredText(
      args.clerkOrganizationId,
      "clerkOrganizationId",
    );
    const clerkMembershipId = requiredText(
      args.clerkMembershipId,
      "clerkMembershipId",
    );
    const requestId = requiredText(args.requestId, "requestId");
    const code = requiredText(
      args.warehouse.code,
      "warehouse.code",
    ).toUpperCase();
    const name = requiredText(args.warehouse.name, "warehouse.name");

    const organization = await ctx.db
      .query("organizations")
      .withIndex("by_clerkOrganizationId", (query) =>
        query.eq("clerkOrganizationId", clerkOrganizationId),
      )
      .unique();
    if (!organization || organization.status !== "ACTIVE") {
      throw new Error(
        "Active organization was not found in the identity mirror.",
      );
    }

    const membership = await ctx.db
      .query("memberships")
      .withIndex("by_orgId_clerkMembershipId", (query) =>
        query
          .eq("orgId", organization._id)
          .eq("clerkMembershipId", clerkMembershipId),
      )
      .unique();
    if (!membership || membership.status !== "ACTIVE") {
      throw new Error(
        "Active membership was not found in the identity mirror.",
      );
    }

    await seedAuthorizationForOrganization(ctx, organization._id);
    const adminRole = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (query) =>
        query.eq("orgId", organization._id).eq("key", "ORG_ADMIN"),
      )
      .unique();
    if (!adminRole || adminRole.status !== "ACTIVE") {
      throw new Error("Organization administrator role is unavailable.");
    }

    const existingGrant = await ctx.db
      .query("membershipRoles")
      .withIndex("by_orgId_membershipId_roleId", (query) =>
        query
          .eq("orgId", organization._id)
          .eq("membershipId", membership._id)
          .eq("roleId", adminRole._id),
      )
      .unique();
    const now = Date.now();
    if (!existingGrant) {
      await ctx.db.insert("membershipRoles", {
        orgId: organization._id,
        membershipId: membership._id,
        roleId: adminRole._id,
        grantedAt: now,
      });
    }

    let warehouse = await ctx.db
      .query("warehouses")
      .withIndex("by_orgId_code", (query) =>
        query.eq("orgId", organization._id).eq("code", code),
      )
      .unique();
    let warehouseCreated = false;
    if (!warehouse) {
      const warehouseId = await ctx.db.insert("warehouses", {
        orgId: organization._id,
        code,
        name,
        status: "ACTIVE",
      });
      warehouse = await ctx.db.get(warehouseId);
      warehouseCreated = true;
    } else if (warehouse.name !== name || warehouse.status !== "ACTIVE") {
      throw new Error(
        "Warehouse code is already used by a different warehouse.",
      );
    }
    if (!warehouse) throw new Error("Warehouse creation failed.");

    const existingScope = await ctx.db
      .query("membershipWarehouses")
      .withIndex("by_orgId_membershipId_warehouseId", (query) =>
        query
          .eq("orgId", organization._id)
          .eq("membershipId", membership._id)
          .eq("warehouseId", warehouse._id),
      )
      .unique();
    if (!existingScope) {
      await ctx.db.insert("membershipWarehouses", {
        orgId: organization._id,
        membershipId: membership._id,
        warehouseId: warehouse._id,
      });
    }

    const existingAudit = await ctx.db
      .query("auditEvents")
      .withIndex("by_orgId_requestId", (query) =>
        query.eq("orgId", organization._id).eq("requestId", requestId),
      )
      .unique();
    if (!existingAudit) {
      await ctx.db.insert("auditEvents", {
        orgId: organization._id,
        occurredAt: now,
        actorKind: "SYSTEM",
        actorPlatformRef: "organization-onboarding",
        action: "organization.bootstrap",
        entityTable: "warehouses",
        entityId: warehouse._id,
        warehouseId: warehouse._id,
        outcome: "ALLOWED",
        requestId,
      });
    }

    return {
      organizationId: organization._id,
      membershipId: membership._id,
      warehouseId: warehouse._id,
      adminGranted: !existingGrant,
      warehouseCreated,
    };
  },
});

/** A deployment administrator assigns explicit access to the exact current membership. */
export const setMemberAccess = internalMutation({
  args: {
    orgId: v.id("organizations"),
    membershipId: v.id("memberships"),
    requestId: v.string(),
    change: v.union(
      v.object({
        kind: v.literal("role"),
        role: v.union(
          v.literal("WAREHOUSE_MANAGER"),
          v.literal("SUPERVISOR"),
          v.literal("HR_ADMIN"),
        ),
        granted: v.boolean(),
      }),
      v.object({
        kind: v.literal("warehouse"),
        warehouseId: v.id("warehouses"),
        granted: v.boolean(),
      }),
      v.object({ kind: v.literal("scope"), scopeMode: membershipScopeMode }),
    ),
  },
  returns: v.object({ changed: v.boolean(), replayed: v.boolean() }),
  handler: async (ctx, { orgId, membershipId, requestId, change }) => {
    requestId = requiredText(requestId, "requestId");
    const [organization, membership] = await Promise.all([
      ctx.db.get("organizations", orgId),
      ctx.db.get("memberships", membershipId),
    ]);
    if (organization?.status !== "ACTIVE" || membership?.orgId !== orgId)
      throw new Error("MEMBER_UNAVAILABLE");
    const current = await createMemberDirectory(ctx.db, orgId).get(
      membership.userId,
    );
    if (!current?.active || current.membershipId !== membershipId)
      throw new Error("MEMBER_UNAVAILABLE");

    const field =
      change.kind === "role"
        ? `role.${change.role}`
        : change.kind === "warehouse"
          ? `warehouse.${change.warehouseId}`
          : "scopeMode";
    const to =
      change.kind === "scope" ? change.scopeMode : String(change.granted);
    const action = "membership.access.set";
    const receipt = await ctx.db
      .query("auditEvents")
      .withIndex("by_orgId_requestId", (q) =>
        q.eq("orgId", orgId).eq("requestId", requestId),
      )
      .unique();
    if (receipt) {
      const recorded = receipt.changes?.[0];
      if (
        receipt.action !== action ||
        receipt.entityId !== membershipId ||
        recorded?.field !== field ||
        recorded.to !== to
      )
        throw new Error("REQUEST_CONFLICT");
      return { changed: recorded.from !== to, replayed: true };
    }

    let from: string;
    if (change.kind === "scope") {
      from = membership.scopeMode;
      if (from !== to)
        await ctx.db.patch("memberships", membershipId, {
          scopeMode: change.scopeMode,
        });
    } else if (change.kind === "warehouse") {
      const warehouse = await ctx.db.get("warehouses", change.warehouseId);
      if (
        warehouse?.orgId !== orgId ||
        (change.granted && warehouse.status !== "ACTIVE")
      )
        throw new Error("WAREHOUSE_UNAVAILABLE");
      const existing = await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_membershipId_warehouseId", (q) =>
          q
            .eq("orgId", orgId)
            .eq("membershipId", membershipId)
            .eq("warehouseId", change.warehouseId),
        )
        .unique();
      from = String(existing !== null);
      if (existing && !change.granted)
        await ctx.db.delete("membershipWarehouses", existing._id);
      if (!existing && change.granted)
        await ctx.db.insert("membershipWarehouses", {
          orgId,
          membershipId,
          warehouseId: change.warehouseId,
        });
    } else {
      const role = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", orgId).eq("key", change.role),
        )
        .unique();
      if (
        !role ||
        (change.granted && (!role.seeded || role.status !== "ACTIVE"))
      )
        throw new Error("ROLE_UNAVAILABLE");
      const existing = await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q
            .eq("orgId", orgId)
            .eq("membershipId", membershipId)
            .eq("roleId", role._id),
        )
        .unique();
      from = String(existing !== null);
      if (existing && !change.granted)
        await deleteMemberRole(
          tenantWriter(ctx.db, orgId),
          existing,
          ctx.scheduler,
        );
      if (!existing && change.granted) {
        // A familiar role name must not silently grant customized privileges.
        // A seeded role saved before a split first gets the split's codes.
        await splitRoleGrants(ctx, orgId);
        const seeded = DEFAULT_ROLES.find(
          ({ key }) => key === change.role,
        )!.permissionCodes;
        const permissions = await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_roleId_permissionCode", (q) =>
            q.eq("orgId", orgId).eq("roleId", role._id),
          )
          .take(seeded.length + UNLISTED_CODE_LIMIT + 1);
        const held = comparableCodes(
          permissions.map((row) => row.permissionCode),
        );
        const codes = new Set(held);
        // One saved before the storage map may still wait for its stock
        // rights (authorization/stockRights:grant). It then holds none.
        const expected =
          withoutStockRights(held).length === held.length
            ? withoutStockRights(seeded)
            : seeded;
        if (
          held.length !== expected.length ||
          !expected.every((code) => codes.has(code))
        )
          throw new Error("ROLE_CUSTOMIZED");
        const roles = await ctx.db
          .query("membershipRoles")
          .withIndex("by_orgId_membershipId_roleId", (q) =>
            q.eq("orgId", orgId).eq("membershipId", membershipId),
          )
          .take(MEMBERSHIP_ROLE_LIMIT);
        if (roles.length >= MEMBERSHIP_ROLE_LIMIT)
          throw new Error("ROLE_LIMIT_REACHED");
        await ctx.db.insert("membershipRoles", {
          orgId,
          membershipId,
          roleId: role._id,
          grantedAt: Date.now(),
        });
      }
    }
    await ctx.db.insert("auditEvents", {
      orgId,
      actorKind: "SYSTEM",
      actorPlatformRef: "organization-onboarding",
      action,
      entityTable: "memberships",
      entityId: membershipId,
      requestId,
      occurredAt: Date.now(),
      outcome: "ALLOWED",
      changes: [{ field, from, to }],
    });
    return { changed: from !== to, replayed: false };
  },
});
