import { defineTable } from "convex/server";
import { v, type Infer } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";
import type { RequestEvent } from "../../model/hr/requestRules";

export const requestEventValidator = v.union(
  v.literal("SUBMITTED"),
  v.literal("STEP_APPROVED"),
  v.literal("APPROVED"),
  v.literal("RETURNED"),
  v.literal("REJECTED"),
  v.literal("WITHDRAWN"),
  v.literal("CANCELLATION_REQUESTED"),
  v.literal("CANCELLATION_REFUSED"),
  v.literal("CANCELLED"),
);
type Assert<Condition extends true> = Condition;
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type RequestEventsMatch = Assert<
  Equal<Infer<typeof requestEventValidator>, RequestEvent>
>;

export const channelTypeValidator = v.union(
  v.literal("WEBHOOK"),
  v.literal("DISCORD"),
  v.literal("TELEGRAM"),
  v.literal("LINE_OA"),
);

const audit = {
  version: v.number(),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};
const limit = v.optional(v.number());
/** Rules of one request kind ("OFFSITE") or leave type ("LEAVE:SICK"). */
export const requestSettingFields = {
  enabled: v.boolean(),
  name: v.optional(v.string()),
  nameEn: v.optional(v.string()),
  abbreviation: v.optional(v.string()),
  /** Days of notice before the first date; HR submissions are exempt. */
  minAdvanceDays: limit,
  /** How far back the first date may lie; absent means no limit. */
  maxBackdateDays: limit,
  /** Shortest hourly request; whole days always pass. */
  minMinutes: limit,
  maxPerDay: limit,
  maxPerWeek: limit,
  maxPerMonth: limit,
  gender: v.optional(v.union(v.literal("MALE"), v.literal("FEMALE"))),
  reasonRequired: v.boolean(),
  attachmentRequired: v.boolean(),
  /** Pay of an ordination leave day; every other type follows the policy. */
  payPercent: limit,
};

export const hrRequestSettingTables = {
  hrRequestSettings: defineTable(
    tenantFields({ key: v.string(), ...requestSettingFields, ...audit }),
  ).index("by_orgId_key", byOrg("key")),
  /** A missing row means in-app on and external channels off. */
  hrRequestEventSwitches: defineTable(
    tenantFields({
      event: requestEventValidator,
      inApp: v.boolean(),
      external: v.boolean(),
      ...audit,
    }),
  ).index("by_orgId_event", byOrg("event")),
  /**
   * Where external messages go. The address or access value itself stays in
   * the deployment variable `variableName`; it never enters the database.
   */
  hrNotificationChannels: defineTable(
    tenantFields({
      type: channelTypeValidator,
      name: v.string(),
      variableName: v.string(),
      /** Telegram chat or LINE user/group ID; unused by the others. */
      recipient: v.optional(v.string()),
      active: v.boolean(),
      ...audit,
    }),
  ).index("by_orgId_active", byOrg("active")),
  /** One message per channel and event; `eventKey` makes it exactly once. */
  hrNotificationOutbox: defineTable(
    tenantFields({
      channelId: v.id("hrNotificationChannels"),
      eventKey: v.string(),
      event: requestEventValidator,
      resourceId: v.string(),
      text: v.string(),
      status: v.union(
        v.literal("QUEUED"),
        v.literal("SENDING"),
        v.literal("SENT"),
        v.literal("FAILED"),
      ),
      attempts: v.number(),
      nextAttemptAt: v.number(),
      lastError: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_channelId_eventKey", byOrg("channelId", "eventKey"))
    .index("by_orgId_status_nextAttemptAt", byOrg("status", "nextAttemptAt")),
};
