import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { MEMBER_DIRECTORY_MAX } from "../lib/memberDirectory";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { PROCUREMENT_PERMISSION } from "../model/authorization/navigationPermissions";
import { delegationActive } from "../model/procurement/approval";
import { isProcurementCurrency } from "../model/procurement/money";
import { routingKey } from "../model/procurement/requests";
import { ok, type Result } from "../model/result";
import {
  MAX_ACTIVE_RULES,
  MAX_DELEGATIONS_PER_DELEGATE,
  MAX_RULE_APPROVERS,
  POLICY_ADMIN,
  availableDelegations,
  commandOutcome,
  isEligibleApprover,
  loadSettings,
  refuse,
  runCommand,
  supplierDirectory,
  type Refusal,
} from "./shared";

/*
 * Purchasing reference data for policy administrators: suppliers, approval
 * rules, the policy owner and approval delegations. Every rule or owner
 * change bumps the policy version that route snapshots record.
 */

const LIMIT = 100;
const recordStatus = v.union(v.literal("ACTIVE"), v.literal("INACTIVE"));

function bounded(
  value: string | undefined,
  field: string,
  max: number,
  required = false,
): Result<string | undefined, Refusal> {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "")
    return required ? refuse("FIELD_INVALID", field) : ok(undefined);
  return trimmed.length > max ? refuse("FIELD_INVALID", field) : ok(trimmed);
}

/** The named fields of `row` that are set. */
function optional<Row extends object, Key extends keyof Row>(
  row: Row,
  ...keys: Key[]
): Partial<Pick<Row, Key>> {
  return Object.fromEntries(
    keys.flatMap((key) => (row[key] === undefined ? [] : [[key, row[key]]])),
  ) as Partial<Pick<Row, Key>>;
}

async function bumpPolicy(ctx: TenantFunctionContext, patch: object = {}) {
  const settings = await loadSettings(ctx.tenantDb);
  if (settings === null) return null;
  await ctx.tenantDb.patch("procurementSettings", settings._id, {
    ...patch,
    policyVersion: settings.policyVersion + 1,
    updatedAt: Date.now(),
  });
  return settings;
}

export const overview = queryWithOrg({
  ...POLICY_ADMIN,
  target: { table: "procurementSettings" },
  args: { supplierNamePrefix: v.optional(v.string()) },
  returns: v.object({
    configured: v.boolean(),
    policyOwnerUserId: v.optional(v.string()),
    policyVersion: v.number(),
    suppliers: v.array(
      v.object({
        supplierId: v.string(),
        name: v.string(),
        status: recordStatus,
        currency: v.string(),
        contactName: v.optional(v.string()),
        contactEmail: v.optional(v.string()),
        /** The email is confirmed for supplier dispatch. */
        contactEmailVerified: v.optional(v.boolean()),
        contactPhone: v.optional(v.string()),
        /** The supplier agreed to receive automatically released orders. */
        dispatchOptIn: v.optional(v.boolean()),
        version: v.number(),
      }),
    ),
    rules: v.array(
      v.object({
        ruleId: v.string(),
        name: v.string(),
        priority: v.number(),
        department: v.optional(v.string()),
        category: v.optional(v.string()),
        currency: v.string(),
        minTotalMinor: v.number(),
        maxTotalMinor: v.optional(v.number()),
        approverUserIds: v.array(v.string()),
        status: recordStatus,
        version: v.number(),
      }),
    ),
  }),
  handler: async (ctx, { supplierNamePrefix }) => {
    const settings = await loadSettings(ctx.tenantDb);
    const suppliers = await supplierDirectory(ctx.tenantDb, supplierNamePrefix);
    const rules = await Promise.all(
      (["ACTIVE", "INACTIVE"] as const).map((status) =>
        ctx.tenantDb
          .byIndex<Doc<"procurementApprovalRules">>(
            "procurementApprovalRules",
            "by_orgId_status_priority",
            [{ field: "status", value: status }],
          )
          .take(LIMIT),
      ),
    );
    return {
      configured: settings !== null,
      ...(settings?.policyOwnerUserId === undefined
        ? {}
        : { policyOwnerUserId: settings.policyOwnerUserId }),
      policyVersion: settings?.policyVersion ?? 0,
      suppliers: suppliers.map((row) => ({
        supplierId: row._id,
        name: row.name,
        status: row.status,
        currency: row.currency,
        ...optional(row, "contactName", "contactEmail", "contactPhone"),
        ...(row.contactVerification !== undefined &&
        row.contactVerification.email === row.contactEmail
          ? { contactEmailVerified: true }
          : {}),
        ...(row.dispatchOptIn === undefined ? {} : { dispatchOptIn: true }),
        version: row.version,
      })),
      rules: rules.flat().map((rule) => ({
        ruleId: rule._id,
        name: rule.name,
        priority: rule.priority,
        ...optional(rule, "department", "category", "maxTotalMinor"),
        currency: rule.currency,
        minTotalMinor: rule.minTotalMinor,
        approverUserIds: rule.approverUserIds,
        status: rule.status,
        version: rule.version,
      })),
    };
  },
});

/** Approval grants read per directory query, and choices it answers. */
const APPROVER_SCAN = MEMBER_DIRECTORY_MAX;
const APPROVER_CHOICES = 100;

/**
 * The memberships granted `procurement.approval.decide` by an active role,
 * read through the role indexes, so the organization's size never limits
 * them: at most `APPROVER_SCAN` grants, and whether every grant was read.
 */
async function approvalHolders(tenantDb: TenantDocumentAccess) {
  const permissions = await tenantDb
    .byIndex<Doc<"rolePermissions">>(
      "rolePermissions",
      "by_orgId_permissionCode",
      [
        {
          field: "permissionCode",
          value: PROCUREMENT_PERMISSION.approvalDecide,
        },
      ],
    )
    .take(LIMIT);
  const membershipIds = new Set<Id<"memberships">>();
  let read = 0;
  for (const permission of permissions) {
    const role = await tenantDb.get<Doc<"roles">>("roles", permission.roleId);
    if (role?.status !== "ACTIVE") continue;
    for (let after: number | undefined; ;) {
      const size = Math.min(LIMIT, APPROVER_SCAN - read);
      if (size === 0) return { membershipIds, complete: false };
      const page = await tenantDb
        .byIndex<Doc<"membershipRoles">>(
          "membershipRoles",
          "by_orgId_roleId",
          [{ field: "roleId", value: role._id }],
          after === undefined
            ? undefined
            : {
                field: "_creationTime",
                lower: { value: after, inclusive: false },
              },
        )
        .take(size);
      read += page.length;
      for (const row of page) membershipIds.add(row.membershipId);
      if (page.length < size) break;
      after = page[page.length - 1]!._creationTime;
    }
  }
  // A full page of granting roles may not be all of them.
  return { membershipIds, complete: permissions.length < LIMIT };
}

/**
 * Active members who may approve purchase requests, by name: the choices
 * for rule approvers and the policy owner. Members are found through the
 * approval grant, never a whole-organization read, and `search` narrows
 * them by name. Incomplete when more members match than one answer holds.
 */
export const approverOptions = queryWithOrg({
  ...POLICY_ADMIN,
  target: { table: "procurementSettings" },
  args: { search: v.optional(v.string()) },
  returns: v.object({
    items: v.array(v.object({ userId: v.string(), name: v.string() })),
    isDone: v.boolean(),
  }),
  handler: async (ctx, { search }) => {
    const needle = routingKey(search ?? "");
    if (needle.length > 200) return { items: [], isDone: true };
    const holders = await approvalHolders(ctx.tenantDb);
    const members = await Promise.all(
      [...holders.membershipIds].map(async (membershipId) => {
        const membership = await ctx.tenantDb.get<Doc<"memberships">>(
          "memberships",
          membershipId,
        );
        if (membership?.status !== "ACTIVE") return null;
        const member = await ctx.members.get(membership.userId);
        return member?.active && member.membershipId === membershipId
          ? member
          : null;
      }),
    );
    const matches = members
      .filter(
        (member): member is NonNullable<typeof member> =>
          member !== null && routingKey(member.displayName).includes(needle),
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    return {
      items: matches.slice(0, APPROVER_CHOICES).map((member) => ({
        userId: member.userId,
        name: member.displayName,
      })),
      isDone: holders.complete && matches.length <= APPROVER_CHOICES,
    };
  },
});

export const saveSupplier = mutationWithOrg({
  ...POLICY_ADMIN,
  target: {
    table: "procurementSuppliers",
    id: ({ supplierId }: { supplierId?: string }) => supplierId,
  },
  args: {
    requestId: v.string(),
    supplierId: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
    name: v.string(),
    currency: v.string(),
    status: recordStatus,
    contactName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    /**
     * Confirm the contact email for supplier dispatch, or withdraw that
     * confirmation. Omitted keeps it while the email is unchanged.
     */
    contactEmailVerified: v.optional(v.boolean()),
    contactPhone: v.optional(v.string()),
    /**
     * Record or withdraw the supplier's agreement to receive orders
     * released automatically. Omitted keeps it.
     */
    dispatchOptIn: v.optional(v.boolean()),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, supplierId, expectedVersion, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.supplier.save",
        requestId,
        table: "procurementSuppliers",
        fingerprint: { supplierId, expectedVersion, input },
      },
      async (audit) => {
        const name = bounded(input.name, "name", 200, true);
        if (!name.ok) return name;
        if (!isProcurementCurrency(input.currency))
          return refuse("FIELD_INVALID", "currency");
        const contactName = bounded(input.contactName, "contactName", 200);
        if (!contactName.ok) return contactName;
        const contactEmail = bounded(input.contactEmail, "contactEmail", 254);
        if (!contactEmail.ok) return contactEmail;
        if (
          contactEmail.value !== undefined &&
          !/^[^\s@]+@[^\s@]+$/u.test(contactEmail.value)
        )
          return refuse("FIELD_INVALID", "contactEmail");
        if (
          input.contactEmailVerified === true &&
          contactEmail.value === undefined
        )
          return refuse("FIELD_INVALID", "contactEmail");
        const contactPhone = bounded(input.contactPhone, "contactPhone", 32);
        if (!contactPhone.ok) return contactPhone;
        const normalizedName = routingKey(name.value!);
        const same = await ctx.tenantDb
          .byIndex<Doc<"procurementSuppliers">>(
            "procurementSuppliers",
            "by_orgId_normalizedName",
            [{ field: "normalizedName", value: normalizedName }],
          )
          .first();
        if (same !== null && same._id !== supplierId)
          return refuse("DUPLICATE_KEY", "name");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          name: name.value!,
          normalizedName,
          currency: input.currency,
          status: input.status,
          contactName: contactName.value,
          contactEmail: contactEmail.value,
          contactPhone: contactPhone.value,
          updatedAt: now,
          updatedByUserId: actor,
        };
        const optedIn =
          input.dispatchOptIn === true
            ? { at: now, byUserId: actor }
            : undefined;
        const confirmed =
          input.contactEmailVerified === true
            ? {
                email: contactEmail.value!,
                verifiedAt: now,
                verifiedByUserId: actor,
              }
            : undefined;
        if (supplierId === undefined) {
          const id = await ctx.tenantDb.insert("procurementSuppliers", {
            ...Object.fromEntries(
              Object.entries(fields).filter(([, value]) => value !== undefined),
            ),
            ...(confirmed === undefined
              ? {}
              : { contactVerification: confirmed }),
            ...(optedIn === undefined ? {} : { dispatchOptIn: optedIn }),
            version: 1,
            createdAt: now,
            createdByUserId: actor,
          });
          await audit(id, [
            ...Object.keys(fields),
            ...(confirmed === undefined ? [] : ["contactVerification"]),
            ...(optedIn === undefined ? [] : ["dispatchOptIn"]),
          ]);
          return ok(id);
        }
        const row = await ctx.tenantDb.get<Doc<"procurementSuppliers">>(
          "procurementSuppliers",
          supplierId,
        );
        if (row === null) return refuse("NOT_FOUND");
        if (row.version !== expectedVersion) return refuse("VERSION_CONFLICT");
        // A changed email is never sent to until it is confirmed again.
        const kept =
          input.contactEmailVerified === undefined &&
          contactEmail.value !== undefined &&
          row.contactVerification?.email === contactEmail.value
            ? row.contactVerification
            : undefined;
        const optIn =
          input.dispatchOptIn === undefined
            ? row.dispatchOptIn
            : input.dispatchOptIn
              ? (row.dispatchOptIn ?? optedIn)
              : undefined;
        await ctx.tenantDb.patch("procurementSuppliers", row._id, {
          ...fields,
          contactVerification: confirmed ?? kept,
          dispatchOptIn: optIn,
          version: row.version + 1,
        });
        await audit(row._id, [
          ...Object.keys(fields),
          ...(row.contactVerification === (confirmed ?? kept)
            ? []
            : ["contactVerification"]),
          ...(row.dispatchOptIn === optIn ? [] : ["dispatchOptIn"]),
        ]);
        return ok(row._id);
      },
    ),
});

export const saveRule = mutationWithOrg({
  ...POLICY_ADMIN,
  target: {
    table: "procurementApprovalRules",
    id: ({ ruleId }: { ruleId?: string }) => ruleId,
  },
  args: {
    requestId: v.string(),
    ruleId: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
    name: v.string(),
    priority: v.number(),
    department: v.optional(v.string()),
    category: v.optional(v.string()),
    currency: v.string(),
    minTotalMinor: v.number(),
    maxTotalMinor: v.optional(v.number()),
    approverUserIds: v.array(v.id("users")),
    status: recordStatus,
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ruleId, expectedVersion, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.rule.save",
        requestId,
        table: "procurementApprovalRules",
        fingerprint: { ruleId, expectedVersion, input },
      },
      async (audit) => {
        const name = bounded(input.name, "name", 200, true);
        if (!name.ok) return name;
        const department = bounded(input.department, "department", 64);
        if (!department.ok) return department;
        const category = bounded(input.category, "category", 64);
        if (!category.ok) return category;
        if (!isProcurementCurrency(input.currency))
          return refuse("FIELD_INVALID", "currency");
        if (!Number.isSafeInteger(input.priority) || input.priority < 0)
          return refuse("FIELD_INVALID", "priority");
        const { minTotalMinor, maxTotalMinor } = input;
        if (!Number.isSafeInteger(minTotalMinor) || minTotalMinor < 0)
          return refuse("FIELD_INVALID", "minTotalMinor");
        if (
          maxTotalMinor !== undefined &&
          (!Number.isSafeInteger(maxTotalMinor) ||
            maxTotalMinor < minTotalMinor)
        )
          return refuse("FIELD_INVALID", "maxTotalMinor");
        const approvers = [...new Set(input.approverUserIds)];
        if (approvers.length === 0 || approvers.length > MAX_RULE_APPROVERS)
          return refuse("FIELD_INVALID", "approverUserIds");
        for (const userId of approvers) {
          const valid =
            input.status === "ACTIVE"
              ? await isEligibleApprover(ctx, userId)
              : (await ctx.members.get(userId)) !== null;
          if (!valid) return refuse("REFERENCE_NOT_FOUND", "approverUserIds");
        }
        const existing =
          ruleId === undefined
            ? null
            : await ctx.tenantDb.get<Doc<"procurementApprovalRules">>(
                "procurementApprovalRules",
                ruleId,
              );
        if (ruleId !== undefined && existing === null)
          return refuse("NOT_FOUND");
        if (existing !== null && existing.version !== expectedVersion)
          return refuse("VERSION_CONFLICT");
        if ((await loadSettings(ctx.tenantDb)) === null)
          return refuse("MODULE_NOT_CONFIGURED");

        if (input.status === "ACTIVE" && existing?.status !== "ACTIVE") {
          const active = await ctx.tenantDb
            .byIndex<Doc<"procurementApprovalRules">>(
              "procurementApprovalRules",
              "by_orgId_status_priority",
              [{ field: "status", value: "ACTIVE" }],
            )
            .take(MAX_ACTIVE_RULES);
          if (active.length >= MAX_ACTIVE_RULES)
            return refuse("ACTIVE_RULE_LIMIT");
        }
        await bumpPolicy(ctx);
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          name: name.value!,
          priority: input.priority,
          department: department.value,
          departmentKey:
            department.value === undefined
              ? undefined
              : routingKey(department.value),
          category: category.value,
          categoryKey:
            category.value === undefined
              ? undefined
              : routingKey(category.value),
          currency: input.currency,
          minTotalMinor,
          maxTotalMinor,
          approverUserIds: approvers,
          status: input.status,
          updatedAt: now,
          updatedByUserId: actor,
        };
        if (existing === null) {
          const id = await ctx.tenantDb.insert("procurementApprovalRules", {
            ...Object.fromEntries(
              Object.entries(fields).filter(([, value]) => value !== undefined),
            ),
            version: 1,
            createdAt: now,
            createdByUserId: actor,
          });
          await audit(id, Object.keys(fields));
          return ok(id);
        }
        await ctx.tenantDb.patch("procurementApprovalRules", existing._id, {
          ...fields,
          version: existing.version + 1,
        });
        await audit(existing._id, Object.keys(fields));
        return ok(existing._id);
      },
    ),
});

export const setPolicyOwner = mutationWithOrg({
  ...POLICY_ADMIN,
  target: { table: "procurementSettings" },
  args: {
    requestId: v.string(),
    policyOwnerUserId: v.id("users"),
    expectedPolicyVersion: v.number(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...args }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.policyOwner.set",
        requestId,
        table: "procurementSettings",
        fingerprint: args,
      },
      async (audit) => {
        const settings = await loadSettings(ctx.tenantDb);
        if (settings === null) return refuse("MODULE_NOT_CONFIGURED");
        if (settings.policyVersion !== args.expectedPolicyVersion)
          return refuse("VERSION_CONFLICT");
        if (!(await isEligibleApprover(ctx, args.policyOwnerUserId)))
          return refuse("REFERENCE_NOT_FOUND", "policyOwnerUserId");
        await bumpPolicy(ctx, { policyOwnerUserId: args.policyOwnerUserId });
        await audit(settings._id, ["policyOwnerUserId", "policyVersion"]);
        return ok(settings._id);
      },
    ),
});

export const createDelegation = mutationWithOrg({
  ...POLICY_ADMIN,
  target: { table: "procurementDelegations" },
  args: {
    requestId: v.string(),
    delegatorUserId: v.id("users"),
    delegateUserId: v.id("users"),
    startsAt: v.number(),
    endsAt: v.optional(v.number()),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...args }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.delegation.create",
        requestId,
        table: "procurementDelegations",
        fingerprint: args,
      },
      async (audit) => {
        if (args.delegatorUserId === args.delegateUserId)
          return refuse("FIELD_INVALID", "delegateUserId");
        if (
          !Number.isSafeInteger(args.startsAt) ||
          (args.endsAt !== undefined &&
            (!Number.isSafeInteger(args.endsAt) ||
              args.endsAt <= args.startsAt))
        )
          return refuse("FIELD_INVALID", "endsAt");
        for (const field of ["delegatorUserId", "delegateUserId"] as const)
          if (!(await isEligibleApprover(ctx, args[field])))
            return refuse("REFERENCE_NOT_FOUND", field);
        const now = Date.now();
        if (args.endsAt !== undefined && args.endsAt <= now)
          return refuse("DELEGATION_INACTIVE");
        const available = await availableDelegations(
          ctx.tenantDb,
          args.delegateUserId,
          now,
        );
        if (
          available.some(
            (row) =>
              row.delegatorUserId === args.delegatorUserId &&
              row.startsAt < (args.endsAt ?? Infinity) &&
              args.startsAt < (row.endsAt ?? Infinity),
          )
        )
          return refuse("DUPLICATE_KEY", "delegateUserId");
        if (available.length >= MAX_DELEGATIONS_PER_DELEGATE)
          return refuse("ACTIVE_DELEGATION_LIMIT");
        const id = await ctx.tenantDb.insert("procurementDelegations", {
          ...args,
          createdAt: Date.now(),
          createdByUserId: ctx.tenant.actor._id,
        });
        await audit(id, Object.keys(args));
        return ok(id);
      },
    ),
});

export const revokeDelegation = mutationWithOrg({
  ...POLICY_ADMIN,
  target: {
    table: "procurementDelegations",
    id: ({ delegationId }: { delegationId: string }) => delegationId,
  },
  args: { requestId: v.string(), delegationId: v.string() },
  returns: commandOutcome,
  handler: (ctx, { requestId, delegationId }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.delegation.revoke",
        requestId,
        table: "procurementDelegations",
        fingerprint: { delegationId },
      },
      async (audit) => {
        const row = await ctx.tenantDb.get<Doc<"procurementDelegations">>(
          "procurementDelegations",
          delegationId,
        );
        if (row === null) return refuse("NOT_FOUND");
        const now = Date.now();
        if (
          row.revokedAt !== undefined ||
          (!delegationActive(row, now) && row.startsAt <= now)
        )
          return refuse("DELEGATION_INACTIVE");
        await ctx.tenantDb.patch("procurementDelegations", row._id, {
          revokedAt: now,
        });
        await audit(row._id, ["revokedAt"]);
        return ok(row._id);
      },
    ),
});
