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
      /** Organization-local date of this recipient's latest reminder. */
      lastReminderDate: v.optional(v.string()),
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
    )
    .index(
      "by_orgId_announcementId_acknowledgedAt",
      byOrg("announcementId", "acknowledgedAt"),
    ),
  /**
   * One row per published notice that requires acknowledgment, maintained in
   * the same transactions as its recipient rows: publication creates it,
   * a first acknowledgment increments it. Notices published before it existed
   * get one from `hr/announcementAcknowledgmentCounts:backfill` or the first
   * reminder; until then managers count on demand.
   */
  hrAnnouncementAcknowledgmentCounts: defineTable(
    tenantFields({
      announcementId: v.id("hrAnnouncements"),
      contentVersion: v.number(),
      recipientCount: v.number(),
      acknowledgedCount: v.number(),
      /**
       * Deprecated, never written: a deploy of b426686f stored a notice-wide
       * reminder date here. Kept optional so those rows still validate;
       * `hr/announcementFollowUp:cleanupLegacyFields` removes them.
       */
      lastReminderDate: v.optional(v.string()),
      /** Deprecated, never written; see `lastReminderDate`. */
      lastReminderAt: v.optional(v.number()),
    }),
  ).index("by_orgId_announcementId", byOrg("announcementId")),
  /**
   * The exact audited result of one reminder request. A retry of the same
   * request ID by the same actor returns it, independent of the idempotency
   * ledger's retention.
   */
  hrAnnouncementReminderBatches: defineTable(
    tenantFields({
      announcementId: v.id("hrAnnouncements"),
      contentVersion: v.number(),
      localDate: v.string(),
      requestedByUserId: v.id("users"),
      /**
       * Always written now. Optional only because batches stored by a
       * b426686f deploy have none; those replay through the idempotency
       * ledger alone and never match by request ID.
       */
      requestId: v.optional(v.string()),
      /**
       * The requester's site scope when it ran ("ALL", sites, or "PARTIAL").
       * Optional for b426686f batches, which never disable Remind again.
       */
      scopeKey: v.optional(v.string()),
      createdAt: v.number(),
      pending: v.number(),
      sent: v.number(),
      alreadyReminded: v.number(),
      notEmployed: v.number(),
      outOfScope: v.number(),
    }),
  )
    .index(
      "by_orgId_announcementId_createdAt",
      byOrg("announcementId", "createdAt"),
    )
    .index(
      "by_orgId_announcementId_requestedByUserId_createdAt",
      byOrg("announcementId", "requestedByUserId", "createdAt"),
    )
    .index(
      "by_orgId_requestedByUserId_requestId",
      byOrg("requestedByUserId", "requestId"),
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
      ),
      title: v.string(),
      eventKey: v.string(),
      unread: v.boolean(),
      createdAt: v.number(),
      readAt: v.optional(v.number()),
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
