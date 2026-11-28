import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

export const announcementAudienceValidator = v.object({
  mode: v.union(v.literal("ORGANIZATION"), v.literal("SITES")),
  warehouseIds: v.array(v.id("warehouses")),
});
export const hrAnnouncementTables = {
  hrAnnouncements: defineTable(
    tenantFields({
      title: v.string(),
      pinned: v.boolean(),
      replacesId: v.optional(v.id("hrAnnouncements")),
      body: v.string(),
      audience: announcementAudienceValidator,
      acknowledgmentRequired: v.boolean(),
      status: v.union(
        v.literal("DRAFT"),
        v.literal("SCHEDULED"),
        v.literal("PUBLISHED"),
        v.literal("ARCHIVED"),
      ),
      version: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
      createdByUserId: v.id("users"),
      updatedByUserId: v.id("users"),
      publishAt: v.optional(v.number()),
      scheduledByUserId: v.optional(v.id("users")),
      scheduledAt: v.optional(v.number()),
      scheduledFunctionId: v.optional(v.id("_scheduled_functions")),
      scheduleError: v.optional(v.string()),
      scheduleFailedAt: v.optional(v.number()),
      publishedAt: v.optional(v.number()),
      publishedByUserId: v.optional(v.id("users")),
      publishedAuthorName: v.optional(v.string()),
      publishedVersion: v.optional(v.number()),
      policyVersionId: v.optional(v.id("hrPolicyVersions")),
      recipientCount: v.optional(v.number()),
      archivedAt: v.optional(v.number()),
    }),
  ).index("by_orgId_createdAt", byOrg("createdAt")),
  hrAnnouncementRecipients: defineTable(
    tenantFields({
      announcementId: v.id("hrAnnouncements"),
      employeeId: v.id("hrEmployees"),
      employeeName: v.string(),
      employeeCode: v.string(),
      contentVersion: v.number(),
      pinned: v.boolean(),
      publishedAt: v.number(),
      warehouseId: v.id("warehouses"),
      readAt: v.optional(v.number()),
      acknowledgedAt: v.optional(v.number()),
      /**
       * True while this recipient still owes a formal acknowledgment of a
       * published notice; false once acknowledged, archived or not required.
       * Rows published before this field existed are filled by
       * `hr/announcementAcknowledgmentBackfill:backfill`.
       */
      acknowledgmentDue: v.optional(v.boolean()),
    }),
  )
    .index(
      "by_orgId_announcementId_employeeId",
      byOrg("announcementId", "employeeId"),
    )
    .index(
      "by_orgId_employeeId_publishedAt",
      byOrg("employeeId", "publishedAt"),
    )
    .index("by_orgId_announcementId", byOrg("announcementId"))
    .index(
      "by_orgId_employeeId_pinned_publishedAt",
      byOrg("employeeId", "pinned", "publishedAt"),
    )
    .index(
      "by_orgId_employeeId_acknowledgmentDue_publishedAt",
      byOrg("employeeId", "acknowledgmentDue", "publishedAt"),
    ),
  hrNotifications: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      announcementId: v.optional(v.id("hrAnnouncements")),
      resourceId: v.optional(v.string()),
      event: v.union(
        v.literal("ANNOUNCEMENT_PUBLISHED"),
        v.literal("LEAVE_DECIDED"),
        v.literal("CORRECTION_DECIDED"),
        v.literal("PAYSLIP_PUBLISHED"),
        // Reviewer work: a request waiting for this recipient's decision.
        v.literal("LEAVE_SUBMITTED"),
        v.literal("CORRECTION_SUBMITTED"),
      ),
      title: v.string(),
      eventKey: v.string(),
      unread: v.boolean(),
      createdAt: v.number(),
      readAt: v.optional(v.number()),
      /** Reviewer work: the employee and day the request is about. */
      subjectEmployeeId: v.optional(v.id("hrEmployees")),
      businessDate: v.optional(v.string()),
      /** Reviewer work that someone decided or the employee withdrew. */
      resolvedAt: v.optional(v.number()),
    }),
  )
    .index("by_orgId_employeeId_createdAt", byOrg("employeeId", "createdAt"))
    .index(
      "by_orgId_employeeId_unread_createdAt",
      byOrg("employeeId", "unread", "createdAt"),
    )
    .index(
      "by_orgId_employeeId_announcementId",
      byOrg("employeeId", "announcementId"),
    )
    .index("by_orgId_employeeId_eventKey", byOrg("employeeId", "eventKey"))
    .index(
      "by_orgId_employeeId_unread_event_createdAt",
      byOrg("employeeId", "unread", "event", "createdAt"),
    )
    // Every recipient's copy of one request's reviewer notification.
    .index("by_orgId_resourceId_event", byOrg("resourceId", "event")),
  /**
   * Reviewer work notices (UX-032), bound to the reviewer's user, never to an
   * employee record, so relinking an employee row moves nothing. Every read,
   * count and mark re-checks the reviewer's current access to the subject.
   */
  hrReviewNotices: defineTable(
    tenantFields({
      recipientUserId: v.id("users"),
      event: v.union(
        v.literal("LEAVE_SUBMITTED"),
        v.literal("CORRECTION_SUBMITTED"),
      ),
      eventKey: v.string(),
      resourceId: v.string(),
      subjectEmployeeId: v.id("hrEmployees"),
      businessDate: v.optional(v.string()),
      unread: v.boolean(),
      createdAt: v.number(),
      readAt: v.optional(v.number()),
      resolvedAt: v.optional(v.number()),
    }),
  )
    .index(
      "by_orgId_recipientUserId_createdAt",
      byOrg("recipientUserId", "createdAt"),
    )
    .index(
      "by_orgId_recipientUserId_unread_createdAt",
      byOrg("recipientUserId", "unread", "createdAt"),
    )
    .index(
      "by_orgId_recipientUserId_unread_event_createdAt",
      byOrg("recipientUserId", "unread", "event", "createdAt"),
    )
    .index(
      "by_orgId_recipientUserId_eventKey",
      byOrg("recipientUserId", "eventKey"),
    )
    // Resolution reads only a request's unsettled notices, oldest first.
    .index(
      "by_orgId_resourceId_event_resolvedAt",
      byOrg("resourceId", "event", "resolvedAt"),
    ),
  hrNotificationBatches: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      at: v.number(),
      markedCount: v.number(),
      moreUnread: v.boolean(),
    }),
  ).index("by_orgId_employeeId", byOrg("employeeId")),
};
