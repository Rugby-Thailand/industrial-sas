import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import { chatTopic } from "../lib/validators";
import { CHAT_ACTION_KEYS } from "../model/chat/actions";

export const chatAction = v.union(
  ...CHAT_ACTION_KEYS.map((key) => v.literal(key)),
);

export const chatTables = {
  roleChatLevels: defineTable(
    tenantFields({
      roleId: v.id("roles"),
      topic: chatTopic,
      // Ask and do is always a derived default, never a reduction.
      level: v.union(v.literal("off"), v.literal("ask")),
    }),
  ).index("by_orgId_roleId_topic", byOrg("roleId", "topic")),
  /**
   * Staff LINE chat text, kept 30 days and deleted at unlink (5.15). Only
   * internal helpers in convex/lib/chatMessages.ts read it; no public
   * function returns its text (5.16).
   */
  chatMessages: defineTable(
    tenantFields({
      bindingId: v.id("staffLineBindings"),
      membershipId: v.id("memberships"),
      lineUserId: v.string(),
      direction: v.union(v.literal("in"), v.literal("out")),
      text: v.string(),
      agent: v.optional(v.string()),
      topic: v.optional(chatTopic),
      createdAt: v.number(),
    }),
  )
    .index("by_orgId_createdAt", byOrg("createdAt"))
    .index("by_orgId_bindingId_createdAt", byOrg("bindingId", "createdAt")),
  /**
   * One confirm card (4.1–4.5): what the Confirm tap performs, for the LINE
   * binding it was shown to, for 10 minutes. Consuming a card deletes it; a
   * scheduled run deletes it at expiry. Holds no message text but the
   * reason the person typed for Return or Reject.
   */
  chatConfirmTokens: defineTable(
    tenantFields({
      /** Absent while a Return or Reject waits for the typed reason. */
      cardHash: v.optional(v.string()),
      bindingId: v.id("staffLineBindings"),
      bindingGeneration: v.number(),
      action: chatAction,
      /** The record the button named: an id, or `employeeId~date`. */
      target: v.string(),
      /** The record the mutation writes, with its revision and version. */
      recordId: v.optional(v.string()),
      revision: v.optional(v.number()),
      version: v.optional(v.number()),
      reason: v.optional(v.string()),
      expiresAt: v.number(),
    }),
  )
    .index("by_orgId_cardHash", byOrg("cardHash"))
    .index("by_orgId_bindingId", byOrg("bindingId")),
};
