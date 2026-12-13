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
};
