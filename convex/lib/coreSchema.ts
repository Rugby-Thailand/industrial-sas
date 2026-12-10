import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "./tenantTable";
import {
  actorKind,
  approvalBypassReason,
  auditOutcome,
  auditSeverity,
  denialReason,
  deviceStatus,
  deviceType,
  idempotencyStatus,
  locale,
  membershipScopeMode,
  membershipStatus,
  organizationSettings,
  organizationStatus,
  permissionMode,
  permissionScope,
  roleChangeApprovalKind,
  roleChangeApprovalStatus,
  roleStatus,
  sessionsAuditEventType,
  shadowDifference,
  supportAccessMode,
  supportGrantStatus,
  userStatus,
  warehouseStatus,
} from "./validators";

export const coreTables = {
  organizations: defineTable({
    clerkOrganizationId: v.string(),

    name: v.string(),
    status: organizationStatus,

    clerkLastEventId: v.optional(v.string()),
    /** Object clock, or a retained conservative legacy delivery-clock floor. */
    clerkLastEventAt: v.optional(v.number()),
    /** Signed Clerk event clock; absent on legacy delivery-clock records. */
    clerkLastEventTimestamp: v.optional(v.number()),

    settings: organizationSettings,
    /** Absent means `legacy`: today's codes decide (E7.2, E7.3). */
    permissionMode: v.optional(permissionMode),
  })
    // The only supported way to resolve a tenant from a webhook or token claim.
    // Without this index, provisioning replay would scan every tenant (§5 Q2).
    .index("by_clerkOrganizationId", ["clerkOrganizationId"])
    .index("by_status", ["status"]),
  users: defineTable({
    clerkUserId: v.string(),

    displayName: v.string(),
    status: userStatus,

    clerkLastEventId: v.optional(v.string()),
    /** Object clock, or a retained conservative legacy delivery-clock floor. */
    clerkLastEventAt: v.optional(v.number()),
    /** Signed Clerk event clock; absent on legacy delivery-clock records. */
    clerkLastEventTimestamp: v.optional(v.number()),

    preferredLocale: v.optional(locale),
  })
    // Resolving the actor from a verified Clerk token happens on every request,
    // so it must be a single indexed lookup.
    .index("by_clerkUserId", ["clerkUserId"]),
  permissions: defineTable({
    code: v.string(),
    scope: permissionScope,

    requiresStepUp: v.boolean(),

    requiresMakerChecker: v.boolean(),

    requiresThreshold: v.boolean(),
  })
    // Permission checks resolve by code, never by document ID, because the code
    // is the stable identifier that functions, tests, and audit rows cite.
    .index("by_code", ["code"])
    .index("by_scope_code", ["scope", "code"]),
  warehouses: defineTable(
    tenantFields({
      // Retain optional metadata already stored by production deployments.
      version: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
      updatedByUserId: v.optional(v.id("users")),
      code: v.string(),
      name: v.string(),
      status: warehouseStatus,
    }),
  )
    .index("by_orgId_code", byOrg("code"))
    .index("by_orgId_status_code", byOrg("status", "code")),
  memberships: defineTable(
    tenantFields({
      accessRevision: v.optional(v.number()),
      userId: v.id("users"),

      clerkMembershipId: v.string(),
      status: membershipStatus,

      clerkLastEventId: v.optional(v.string()),
      /** Object clock, or a retained conservative legacy delivery-clock floor. */
      clerkLastEventAt: v.optional(v.number()),
      /** Signed Clerk event clock; absent on legacy delivery-clock records. */
      clerkLastEventTimestamp: v.optional(v.number()),

      scopeMode: membershipScopeMode,

      effectiveFrom: v.number(),
      effectiveTo: v.optional(v.number()),
    }),
  )
    // Actor resolution: given the active organization and the mirrored user,
    // find the membership. Bounded, and the pair is unique by contract.
    .index("by_orgId_userId", byOrg("userId"))
    // Idempotent webhook application resolves the organization from the payload
    // first, then the membership within it (`INV-0001-04`).
    .index("by_orgId_clerkMembershipId", byOrg("clerkMembershipId"))
    .index("by_orgId_status_userId", byOrg("status", "userId")),
  membershipRoles: defineTable(
    tenantFields({
      membershipId: v.id("memberships"),
      roleId: v.id("roles"),
      grantedAt: v.number(),

      grantedByUserId: v.optional(v.id("users")),
    }),
  )
    // Prefix-serves "roles of this membership" and exact-serves the uniqueness
    // check for the triple.
    .index("by_orgId_membershipId_roleId", byOrg("membershipId", "roleId"))
    // "Which memberships hold this role" — needed before a role is archived.
    .index("by_orgId_roleId", byOrg("roleId")),
  membershipWarehouses: defineTable(
    tenantFields({
      membershipId: v.id("memberships"),
      warehouseId: v.id("warehouses"),
    }),
  )
    .index(
      "by_orgId_membershipId_warehouseId",
      byOrg("membershipId", "warehouseId"),
    )
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  roles: defineTable(
    tenantFields({
      key: v.string(),

      name: v.string(),
      description: v.optional(v.string()),
      status: roleStatus,
      seeded: v.boolean(),
    }),
  )
    .index("by_orgId_key", byOrg("key"))
    .index("by_orgId_status_key", byOrg("status", "key")),
  rolePermissions: defineTable(
    tenantFields({
      roleId: v.id("roles"),
      permissionCode: v.string(),
    }),
  )
    .index("by_orgId_roleId_permissionCode", byOrg("roleId", "permissionCode"))
    // "Who can do X in this tenant" — an administration and audit question.
    .index("by_orgId_permissionCode", byOrg("permissionCode")),
  entitlements: defineTable(
    tenantFields({
      key: v.string(),
      enabled: v.boolean(),

      limit: v.optional(v.number()),

      note: v.optional(v.string()),
    }),
  ).index("by_orgId_key", byOrg("key")),
  /**
   * Per-organization rollout switches from the feature registry. Only internal operator calls
   * operators flip them (Q8); a missing row is off (E5.3). Turning a switch
   * off never touches `rolePermissions`, so grants come back as saved.
   */
  featureSwitches: defineTable(
    tenantFields({
      switchKey: v.string(),
      enabled: v.boolean(),
      updatedByUserId: v.id("users"),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_switchKey", byOrg("switchKey")),
  /**
   * A role edit or assignment that adds Access administration or Permanent
   * Delete, waiting for a different administrator (Q4). Expires after 48 h.
   */
  roleChangeApprovals: defineTable(
    tenantFields({
      kind: roleChangeApprovalKind,
      roleId: v.id("roles"),
      targetMembershipId: v.optional(v.id("memberships")),
      requestedByUserId: v.id("users"),
      requestedAt: v.number(),
      expiresAt: v.number(),
      status: roleChangeApprovalStatus,
      decidedByUserId: v.optional(v.id("users")),
      decidedAt: v.optional(v.number()),
      addedCodes: v.array(v.string()),
    }),
  )
    .index("by_orgId_roleId_status", byOrg("roleId", "status"))
    .index("by_orgId_status_expiresAt", byOrg("status", "expiresAt")),
  auditEvents: defineTable(
    tenantFields({
      occurredAt: v.number(),
      actorKind,

      actorUserId: v.optional(v.id("users")),

      actorPlatformRef: v.optional(v.string()),

      action: v.string(),

      permissionCode: v.optional(v.string()),
      /** Target table name; a string, because targets span every table. */
      entityTable: v.string(),

      entityId: v.optional(v.string()),

      warehouseId: v.optional(v.id("warehouses")),
      outcome: auditOutcome,

      denialReason: v.optional(denialReason),

      requestId: v.string(),
      deviceId: v.optional(v.id("devices")),

      supportGrantId: v.optional(v.id("supportGrants")),

      changes: v.optional(
        v.array(
          v.object({
            field: v.string(),
            from: v.optional(v.string()),
            to: v.optional(v.string()),
          }),
        ),
      ),
      /** Set on rows an operator must review, such as an orphaned Access page. */
      severity: v.optional(auditSeverity),
      /** A sensitive access change applied without a second admin (Q4). */
      approvalBypassReason: v.optional(approvalBypassReason),
      /** Shadow mode: the grid decision that differed from today's (E7.2). */
      shadow: v.optional(
        v.object({
          permissionCode: v.string(),
          difference: shadowDifference,
          outcome: auditOutcome,
          denialReason: v.optional(denialReason),
        }),
      ),
    }),
  )
    .index("by_orgId_occurredAt", byOrg("occurredAt"))
    .index(
      "by_orgId_entityTable_entityId_occurredAt",
      byOrg("entityTable", "entityId", "occurredAt"),
    )
    .index(
      "by_orgId_actorUserId_occurredAt",
      byOrg("actorUserId", "occurredAt"),
    )
    .index("by_orgId_requestId", byOrg("requestId"))
    // The tenant's own view of support access under an enabled grant
    // (`INV-0006-09`).
    .index(
      "by_orgId_supportGrantId_occurredAt",
      byOrg("supportGrantId", "occurredAt"),
    ),
  idempotencyRecords: defineTable(
    tenantFields({
      operation: v.string(),

      requestId: v.string(),
      status: idempotencyStatus,

      requestHash: v.string(),

      resultRef: v.optional(v.string()),

      resultHash: v.optional(v.string()),
      actorUserId: v.optional(v.id("users")),
      deviceId: v.optional(v.id("devices")),
      firstSeenAt: v.number(),
      completedAt: v.optional(v.number()),

      expiresAt: v.number(),
    }),
  )
    .index("by_orgId_operation_requestId", byOrg("operation", "requestId"))
    .index("by_orgId_expiresAt", byOrg("expiresAt")),
  devices: defineTable(
    tenantFields({
      label: v.string(),
      deviceType,
      status: deviceStatus,

      warehouseId: v.optional(v.id("warehouses")),

      installationId: v.optional(v.string()),
      lastSeenAt: v.optional(v.number()),

      registeredByUserId: v.optional(v.id("users")),

      retiredAt: v.optional(v.number()),
      retiredByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_installationId", byOrg("installationId"))
    .index("by_orgId_label", byOrg("label"))
    .index("by_orgId_status_label", byOrg("status", "label"))
    .index("by_orgId_warehouseId_status", byOrg("warehouseId", "status")),
  sessionsAudit: defineTable(
    tenantFields({
      userId: v.id("users"),
      eventType: sessionsAuditEventType,
      occurredAt: v.number(),
      /** Opaque Clerk session reference for correlation. Cannot authenticate. */
      clerkSessionId: v.optional(v.string()),
      deviceId: v.optional(v.id("devices")),
      requestId: v.optional(v.string()),

      reverifiedAt: v.optional(v.number()),
      outcome: auditOutcome,
    }),
  )
    .index("by_orgId_occurredAt", byOrg("occurredAt"))
    .index("by_orgId_userId_occurredAt", byOrg("userId", "occurredAt"))
    .index("by_orgId_clerkSessionId", byOrg("clerkSessionId"))
    .index("by_orgId_deviceId_occurredAt", byOrg("deviceId", "occurredAt")),
  supportGrants: defineTable(
    tenantFields({
      status: supportGrantStatus,
      accessMode: supportAccessMode,

      reason: v.string(),

      ticketRef: v.string(),

      requestedBy: v.string(),
      requestedAt: v.number(),

      firstApprovalBy: v.optional(v.string()),
      firstApprovalAt: v.optional(v.number()),

      secondApprovalBy: v.optional(v.string()),
      secondApprovalAt: v.optional(v.number()),

      tenantApprovalByUserId: v.optional(v.id("users")),
      tenantApprovalAt: v.optional(v.number()),

      expiresAt: v.number(),
      revokedAt: v.optional(v.number()),
      revokedBy: v.optional(v.string()),
      rejectedAt: v.optional(v.number()),
      rejectedReason: v.optional(v.string()),
    }),
  )
    // Expiry sweep and "is there an active grant right now" both read this.
    .index("by_orgId_status_expiresAt", byOrg("status", "expiresAt"))
    // Ticket history: every grant raised against one ticket, bounded. A lookup
    // index, not a uniqueness index — see `ticketRef` above.
    .index("by_orgId_ticketRef", byOrg("ticketRef"))
    .index("by_orgId_expiresAt", byOrg("expiresAt")),
  /**
   * Persisted per-actor counters for rate-limited actions (AI Search). One
   * row per (actor, key); the window resets in place, so it never grows.
   */
  actionQuotas: defineTable(
    tenantFields({
      actorUserId: v.id("users"),
      key: v.string(),
      windowStart: v.number(),
      count: v.number(),
    }),
  ).index("by_orgId_actorUserId_key", byOrg("actorUserId", "key")),
  /** Per member and organization: the ordered Home quick-menu pins. */
  homeQuickMenuPreferences: defineTable(
    tenantFields({
      userId: v.id("users"),
      pinnedKeys: v.array(v.string()),
      version: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_userId", byOrg("userId")),
};
