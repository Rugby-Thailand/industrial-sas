import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import { chatTopic } from "../lib/validators";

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
};
