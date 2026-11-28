import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";

/**
 * HR LINE connector: one HR Official Account per organization, used by every
 * employee. Raw LINE user IDs, sealed provider material, link handles and
 * reply handles never leave the backend; refs are stored only as hashes.
 */
export const hrLineConnectionState = v.union(
  v.literal("active"),
  v.literal("disconnected"),
);
export const hrLineTarget = v.union(
  v.literal("LEAVE"),
  v.literal("PERSONAL_LEAVE"),
  v.literal("CORRECTION"),
  v.literal("REQUESTS"),
  v.literal("TASKS"),
  v.literal("TODAY"),
);
/** A rich-menu/typed category; `MENU` answers with every target. */
export const hrLineCategory = v.union(hrLineTarget, v.literal("MENU"));
export const hrLineAttemptState = v.union(
  v.literal("issued"),
  v.literal("confirmed"),
  v.literal("consumed"),
  v.literal("failed"),
  v.literal("superseded"),
);
export const hrLineWorkKind = v.union(
  v.literal("unbound"),
  v.literal("bound"),
  v.literal("link_result"),
);
export const hrLineWorkState = v.union(
  v.literal("queued"),
  v.literal("leased"),
  v.literal("dispatching"),
  v.literal("accepted"),
  v.literal("expired"),
  v.literal("failed"),
  v.literal("uncertain"),
  v.literal("stale"),
  v.literal("cancelled"),
);

export const hrLineTables = {
  hrLineConnections: defineTable(
    tenantFields({
      botUserId: v.string(),
      basicId: v.string(),
      name: v.string(),
      state: hrLineConnectionState,
      /** Organization flag; off answers every event with the disabled card. */
      enabled: v.boolean(),
      webhookKey: v.string(),
      /** Bumped on reconnect/disconnect so in-flight work and refs go stale. */
      revision: v.number(),
      sealedVerifier: v.optional(v.string()),
      sealedSender: v.optional(v.string()),
      identityVerifiedAt: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId", byOrg()),
  /** Bumped on every unlink/revoke so confirmed attempts cannot resurrect. */
  hrLineFences: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      generation: v.number(),
    }),
  ).index("by_orgId_employeeId", byOrg("employeeId")),
  hrLineLinkAttempts: defineTable(
    tenantFields({
      refHash: v.string(),
      connectionId: v.id("hrLineConnections"),
      connectionRevision: v.number(),
      lineUserId: v.string(),
      seq: v.number(),
      state: hrLineAttemptState,
      /** LINE's one-time account-link handle (10 minutes). */
      linkHandle: v.string(),
      expiresAt: v.number(),
      createdAt: v.number(),
      employeeId: v.optional(v.id("hrEmployees")),
      userId: v.optional(v.id("users")),
      fenceGeneration: v.optional(v.number()),
      nonceHash: v.optional(v.string()),
      replace: v.optional(
        v.object({ bindingId: v.id("hrLineBindings"), generation: v.number() }),
      ),
      finishedAt: v.optional(v.number()),
    }),
  )
    .index("by_orgId_refHash", byOrg("refHash"))
    .index("by_orgId_nonceHash", byOrg("nonceHash"))
    .index(
      "by_orgId_connectionId_lineUserId_seq",
      byOrg("connectionId", "lineUserId", "seq"),
    )
    .index("by_orgId_userId_createdAt", byOrg("userId", "createdAt")),
  hrLineBindings: defineTable(
    tenantFields({
      connectionId: v.id("hrLineConnections"),
      lineUserId: v.string(),
      employeeId: v.id("hrEmployees"),
      userId: v.id("users"),
      /** Employee fence generation at link time. */
      generation: v.number(),
      state: v.union(v.literal("active"), v.literal("revoked")),
      reachable: v.boolean(),
      reachabilityAt: v.number(),
      linkedAt: v.number(),
      revokedAt: v.optional(v.number()),
      revokedReason: v.optional(v.string()),
    }),
  )
    .index(
      "by_orgId_connectionId_lineUserId_state",
      byOrg("connectionId", "lineUserId", "state"),
    )
    .index(
      "by_orgId_connectionId_employeeId_state",
      byOrg("connectionId", "employeeId", "state"),
    )
    .index("by_orgId_employeeId_state", byOrg("employeeId", "state"))
    .index("by_orgId_userId_state", byOrg("userId", "state")),
  hrLineEvents: defineTable(
    tenantFields({
      connectionId: v.id("hrLineConnections"),
      eventId: v.string(),
      receivedAt: v.number(),
    }),
  ).index("by_orgId_connectionId_eventId", byOrg("connectionId", "eventId")),
  hrLineWork: defineTable(
    tenantFields({
      kind: hrLineWorkKind,
      eventId: v.string(),
      connectionId: v.id("hrLineConnections"),
      acceptedRevision: v.number(),
      lineUserId: v.string(),
      receivedAt: v.number(),
      /** LINE reply handle; cleared at the terminal state. */
      replyHandle: v.optional(v.string()),
      replyExpiresAt: v.number(),
      bindingId: v.optional(v.id("hrLineBindings")),
      bindingGeneration: v.optional(v.number()),
      category: v.optional(hrLineCategory),
      state: hrLineWorkState,
      leaseId: v.optional(v.string()),
      leaseExpiresAt: v.optional(v.number()),
      attempts: v.number(),
      /** True once any attempt passed authorizeDispatch. */
      dispatched: v.boolean(),
      /** Fixed body prepared once; every retry sends exactly this. */
      preparedBody: v.optional(v.string()),
      preparedEnabled: v.optional(v.boolean()),
      linkAttemptId: v.optional(v.id("hrLineLinkAttempts")),
      finishedAt: v.optional(v.number()),
    }),
  )
    .index("by_orgId_eventId", byOrg("eventId"))
    .index(
      "by_orgId_connectionId_lineUserId_receivedAt",
      byOrg("connectionId", "lineUserId", "receivedAt"),
    ),
  hrLineHandoffs: defineTable(
    tenantFields({
      refHash: v.string(),
      connectionId: v.id("hrLineConnections"),
      connectionRevision: v.number(),
      bindingId: v.id("hrLineBindings"),
      bindingGeneration: v.number(),
      employeeId: v.id("hrEmployees"),
      userId: v.id("users"),
      target: hrLineTarget,
      expiresAt: v.number(),
      createdAt: v.number(),
    }),
  ).index("by_orgId_refHash", byOrg("refHash")),
};

/**
 * Global routing and the cross-domain OA claim. A claim makes one LINE bot
 * belong to exactly one (domain, organization); Customer and HR both write it
 * in the same transaction as their route.
 */
export const hrLineGlobalTables = {
  hrLineRoutes: defineTable({
    webhookKey: v.string(),
    botUserId: v.string(),
    ownerOrganizationId: v.id("organizations"),
    connectionId: v.id("hrLineConnections"),
  })
    .index("by_webhookKey", ["webhookKey"])
    .index("by_botUserId", ["botUserId"])
    .index("by_ownerOrganizationId", ["ownerOrganizationId"]),
  lineOaClaims: defineTable({
    botUserId: v.string(),
    domain: v.union(v.literal("customer"), v.literal("hr")),
    ownerOrganizationId: v.id("organizations"),
    connectionId: v.string(),
    claimedAt: v.number(),
  }).index("by_botUserId", ["botUserId"]),
};
