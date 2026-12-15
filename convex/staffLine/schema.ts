import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import { INTENT_ACTIONS, tools, type Tool } from "../model/chat/intent";
const tool = v.union(
  ...(Object.keys(tools) as Tool[]).map((key) => v.literal(key)),
);
export const askIntent = v.union(
  v.object({
    tool,
    argument: v.string(),
    action: v.optional(
      v.union(...INTENT_ACTIONS.map((action) => v.literal(action))),
    ),
  }),
  v.object({
    tool: v.literal("clarify"),
    choices: v.array(tool),
    date: v.boolean(),
  }),
);

/**
 * Staff LINE connector: one Staff Official Account per organization, used by every
 * member. Raw LINE user IDs, sealed provider material, link handles and
 * reply handles never leave the backend; refs are stored only as hashes.
 */
export const staffLineConnectionState = v.union(
  v.literal("active"),
  v.literal("disconnected"),
);
export const staffLineAttemptState = v.union(
  v.literal("issued"),
  v.literal("confirmed"),
  v.literal("consumed"),
  v.literal("failed"),
  v.literal("superseded"),
);
export const staffLineWorkKind = v.union(
  v.literal("unbound"),
  v.literal("link_result"),
  /** A linked person sent a sticker, photo, voice message or location. */
  v.literal("text_only"),
  v.literal("ask"),
  /** An action button, Confirm, Cancel or a typed reason (4.1–4.10). */
  v.literal("act"),
);
export const staffLineWorkState = v.union(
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

export const staffLineTables = {
  staffLineConnections: defineTable(
    tenantFields({
      botUserId: v.string(),
      basicId: v.string(),
      name: v.string(),
      state: staffLineConnectionState,
      /** Organization flag; Off suppresses replies. */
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
  staffLineFences: defineTable(
    tenantFields({
      membershipId: v.id("memberships"),
      generation: v.number(),
    }),
  ).index("by_orgId_membershipId", byOrg("membershipId")),
  staffLineLinkAttempts: defineTable(
    tenantFields({
      refHash: v.string(),
      connectionId: v.id("staffLineConnections"),
      connectionRevision: v.number(),
      lineUserId: v.string(),
      seq: v.number(),
      state: staffLineAttemptState,
      /** LINE's one-time account-link handle (10 minutes). */
      linkHandle: v.string(),
      expiresAt: v.number(),
      createdAt: v.number(),
      membershipId: v.optional(v.id("memberships")),
      userId: v.optional(v.id("users")),
      fenceGeneration: v.optional(v.number()),
      nonceHash: v.optional(v.string()),
      replace: v.optional(
        v.object({
          bindingId: v.id("staffLineBindings"),
          generation: v.number(),
        }),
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
    .index(
      "by_orgId_membershipId_createdAt",
      byOrg("membershipId", "createdAt"),
    )
    /** Daily retention deletes attempts after 30 days (chat/retention.ts). */
    .index("by_orgId_createdAt", byOrg("createdAt")),
  staffLineBindings: defineTable(
    tenantFields({
      connectionId: v.id("staffLineConnections"),
      lineUserId: v.string(),
      membershipId: v.id("memberships"),
      userId: v.id("users"),
      /** Membership fence generation at link time. */
      generation: v.number(),
      state: v.union(v.literal("active"), v.literal("revoked")),
      reachable: v.boolean(),
      reachabilityAt: v.number(),
      linkedAt: v.number(),
      revokedAt: v.optional(v.number()),
      revokedReason: v.optional(v.string()),
      /** Set when this LINE user's rich menu must be synced (menus.ts). */
      menuPending: v.optional(v.boolean()),
      /** Bumped on each sync request; a sync clears only what it read. */
      menuSeq: v.optional(v.number()),
      /** The rich menu key last linked for this binding. */
      menuKey: v.optional(v.string()),
      /** Set at unlink while this binding's chat text is being deleted. */
      chatPurgePending: v.optional(v.boolean()),
    }),
  )
    .index("by_orgId_lineUserId_state", byOrg("lineUserId", "state"))
    .index("by_orgId_menuPending", byOrg("menuPending"))
    .index("by_orgId_membershipId_state", byOrg("membershipId", "state"))
    .index("by_orgId_userId_state", byOrg("userId", "state"))
    .index("by_orgId_state", byOrg("state"))
    .index("by_orgId_chatPurgePending", byOrg("chatPurgePending")),
  staffLineReachability: defineTable(
    tenantFields({
      connectionId: v.id("staffLineConnections"),
      lineUserId: v.string(),
      reachable: v.boolean(),
      timestamp: v.number(),
    }),
  ).index(
    "by_orgId_connectionId_lineUserId",
    byOrg("connectionId", "lineUserId"),
  ),
  staffLineEvents: defineTable(
    tenantFields({
      connectionId: v.id("staffLineConnections"),
      eventId: v.string(),
      receivedAt: v.number(),
    }),
  )
    .index("by_orgId_connectionId_eventId", byOrg("connectionId", "eventId"))
    .index("by_orgId_receivedAt", byOrg("receivedAt")),
  staffLineWork: defineTable(
    tenantFields({
      kind: staffLineWorkKind,
      eventId: v.string(),
      connectionId: v.id("staffLineConnections"),
      acceptedRevision: v.number(),
      lineUserId: v.string(),
      receivedAt: v.number(),
      /** LINE reply handle; cleared at the terminal state. */
      replyHandle: v.optional(v.string()),
      intent: v.optional(askIntent),
      question: v.optional(v.string()),
      quoteHandle: v.optional(v.string()),
      selection: v.optional(v.string()),
      /**
       * Act work only: the postback data until prepared, with a Confirm or
       * Cancel token replaced by its hash (sealTap in convex/chat/confirm.ts).
       */
      act: v.optional(v.string()),
      /**
       * Act work, typed actions and agent answers: the reply built when the
       * action ran, until terminal. A card's buttons hold a seed, not the
       * token; revealCards derives the token at each send attempt.
       */
      reply: v.optional(v.string()),
      replyExpiresAt: v.number(),
      /** Ask work over the message limit (5.10): answer Slow down. */
      slowDownUntil: v.optional(v.number()),
      bindingId: v.optional(v.id("staffLineBindings")),
      bindingGeneration: v.optional(v.number()),
      language: v.union(v.literal("en"), v.literal("th")),
      state: staffLineWorkState,
      leaseId: v.optional(v.string()),
      leaseExpiresAt: v.optional(v.number()),
      attempts: v.number(),
      /** True once any attempt passed authorizeDispatch. */
      dispatched: v.boolean(),
      prepared: v.optional(v.boolean()),
      linkAttemptId: v.optional(v.id("staffLineLinkAttempts")),
      finishedAt: v.optional(v.number()),
    }),
  )
    .index(
      "by_orgId_connectionId_lineUserId_receivedAt",
      byOrg("connectionId", "lineUserId", "receivedAt"),
    )
    .index("by_orgId_receivedAt", byOrg("receivedAt")),
  /** Replies LINE accepted, one row per connection and Bangkok month (7.6). */
  staffLineReplyCounts: defineTable(
    tenantFields({
      connectionId: v.id("staffLineConnections"),
      /** "YYYY-MM", see replyMonth in convex/model/chat/retention.ts. */
      month: v.string(),
      count: v.number(),
    }),
  ).index("by_orgId_connectionId_month", byOrg("connectionId", "month")),
  /** Rich menus this deployment created on the connection's bot, by key. */
  staffLineMenus: defineTable(
    tenantFields({
      connectionId: v.id("staffLineConnections"),
      key: v.string(),
      richMenuId: v.string(),
      /** menuLayoutHash at creation; a different hash rebuilds the menu. */
      layoutHash: v.string(),
      createdAt: v.number(),
    }),
  ).index("by_orgId_connectionId_key", byOrg("connectionId", "key")),
  /** One row per connection: the menu-sync lease and pending build work. */
  staffLineMenuState: defineTable(
    tenantFields({
      connectionId: v.id("staffLineConnections"),
      leaseId: v.optional(v.string()),
      leaseExpiresAt: v.optional(v.number()),
      /** Create every menu, not just the ones pending members need. */
      buildRequested: v.boolean(),
      /** Compare with LINE's menu and alias lists before building. */
      verifyRequested: v.boolean(),
      defaultRichMenuId: v.optional(v.string()),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_connectionId", byOrg("connectionId")),
};
// Route rows double as exclusive bot claims. Both provisioning mutations check
// both route indexes in the transaction that reserves the bot.
export const staffLineGlobalTables = {
  staffLineRoutes: defineTable({
    webhookKey: v.string(),
    botUserId: v.string(),
    ownerOrganizationId: v.id("organizations"),
    connectionId: v.id("staffLineConnections"),
  })
    .index("by_webhookKey", ["webhookKey"])
    .index("by_botUserId", ["botUserId"])
    .index("by_ownerOrganizationId", ["ownerOrganizationId"]),
};
