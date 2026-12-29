import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../../lib/tenantTable";
import { literalUnion } from "../../lib/validators";
import { INVITATION_STATUSES } from "../../model/hr/invitation";

export const hrInvitationTables = {
  /**
   * One row for each time somebody was invited to the app. Its ID travels with
   * Clerk's invitation and is all that says who joined.
   */
  hrInvitations: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      status: literalUnion(...INVITATION_STATUSES),
      /** Only while it is needed: gone once they joined or it was taken back. */
      email: v.optional(v.string()),
      clerkInvitationId: v.optional(v.string()),
      expiresAt: v.number(),
      /** Why it was not sent, or why whoever joined was not linked. */
      problem: v.optional(v.string()),
      joinedUserId: v.optional(v.id("users")),
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_employeeId", byOrg("employeeId"))
    .index("by_orgId_email", byOrg("email")),
};
