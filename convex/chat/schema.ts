import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import { chatTopic } from "../lib/validators";
import { CHAT_ACTION_KEYS } from "../model/chat/actions";
import { AGENT_PROVIDERS, CHAT_AGENT_KEYS } from "../model/chat/agents";

export const chatAction = v.union(
  ...CHAT_ACTION_KEYS.map((key) => v.literal(key)),
);

export const chatAgentKey = v.union(
  ...CHAT_AGENT_KEYS.map((key) => v.literal(key)),
);
export const chatAgentProvider = v.union(
  ...AGENT_PROVIDERS.map((key) => v.literal(key)),
);

/**
 * The USD/THB rate Staff LINE agent spend is priced at: one row, fetched
 * daily from Frankfurter (convex/chat/usdThbRate.ts). A global, public fact
 * with no tenant data.
 */
export const chatGlobalTables = {
  usdThbRates: defineTable({
    rate: v.number(),
    /** The publisher's rate date, `YYYY-MM-DD`. */
    date: v.string(),
    fetchedAt: v.number(),
  }),
};

export const chatTables = {
  /**
   * The organization's Staff LINE agents (5.11), seeded when Staff LINE is
   * enabled. Topics and top levels are fixed in model/chat/agents.ts.
   */
  chatAgents: defineTable(
    tenantFields({
      key: chatAgentKey,
      enabled: v.boolean(),
      provider: chatAgentProvider,
      model: v.string(),
      budgetThb: v.number(),
      updatedAt: v.optional(v.number()),
      updatedByUserId: v.optional(v.id("users")),
    }),
  ).index("by_orgId_key", byOrg("key")),
  /**
   * One agent's spend in one Bangkok month, from provider-reported cost
   * (5.12, 5.13). Holds amounts only, never chat text.
   */
  chatAgentSpend: defineTable(
    tenantFields({
      agent: chatAgentKey,
      month: v.string(),
      costUsdNano: v.number(),
      /** THB × 100 at the USD/THB rate when each cost was recorded. */
      spentSatang: v.number(),
      /** When spend first reached 80% and 100% of the budget then. */
      warnedAt: v.optional(v.number()),
      reachedAt: v.optional(v.number()),
    }),
  ).index("by_orgId_agent_month", byOrg("agent", "month")),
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
      /** An inbound question's work row, so its context stops before it. */
      workId: v.optional(v.id("staffLineWork")),
      createdAt: v.number(),
    }),
  )
    .index("by_orgId_createdAt", byOrg("createdAt"))
    .index("by_orgId_bindingId_createdAt", byOrg("bindingId", "createdAt")),
  /**
   * One confirm card (4.1–4.5): what the Confirm tap performs, for the LINE
   * binding it was shown to, for 10 minutes. Consuming a card deletes it; a
   * scheduled run deletes it at expiry. Holds no message text but the
   * reason the person typed for Return or Reject, and only the hash of the
   * card's token, which no table stores (convex/chat/confirm.ts).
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
    .index("by_orgId_bindingId_cardHash", byOrg("bindingId", "cardHash")),
};
