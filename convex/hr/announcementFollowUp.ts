/**
 * Manager follow-up for announcements that require acknowledgment (UX-177):
 * acknowledged/pending counts and an in-app "remind again".
 *
 * Access: every read and write requires `hr.admin.manage` and a site scope
 * that covers the whole frozen audience (`canManageAnnouncement`). A notice
 * that is missing, belongs to another organization, is outside that scope or
 * does not require acknowledgment answers the same way, so a caller learns
 * nothing about it.
 *
 * Reminder policy (deliberately explicit):
 * - only while the notice is PUBLISHED, still requires acknowledgment, is the
 *   content version the manager saw, and the ANNOUNCEMENTS policy is active;
 * - only recipients who have not acknowledged that version;
 * - only staff who are ACTIVE *and* employed on the organization-local date
 *   (an ended employment that is still marked ACTIVE is skipped);
 * - only staff whose current site is inside the manager's current scope (a
 *   recipient transferred to a site the manager cannot see is skipped and
 *   counted, never named);
 * - at most one reminder per recipient per organization-local date, keyed on
 *   the recipient row and on the notification event key;
 * - in-app notification only; nothing leaves the system.
 */
import { v } from "convex/values";

import { internalMutation } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isEmployedOn } from "../model/hr/schedule";
import {
  acknowledgmentCountsOf,
  startAcknowledgmentCounts,
} from "./announcementCounts";
import { activePolicy } from "./policies";
import { completeRows500, deliverNotification } from "./notifications";
import {
  employmentOf,
  fail,
  hrCommand,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
  type SiteScope,
} from "./shared";

type Announcement = Doc<"hrAnnouncements">;
type Recipient = Doc<"hrAnnouncementRecipients">;
type Batch = Doc<"hrAnnouncementReminderBatches">;
const ADMIN = HR_PERMISSION.adminManage;
/** One manage page (the manage list pages at most 30). */
export const MAX_COUNT_IDS = 30;
export const AUDIENCE_LIMIT = 500;

async function manageable(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  announcement: Announcement,
  cache: Map<string, Promise<boolean>>,
) {
  if (announcement.audience.mode === "ORGANIZATION") return scope.all;
  for (const id of announcement.audience.warehouseIds)
    if (!(await siteAllowed(ctx, scope, id, cache))) return false;
  return true;
}
/** The notice when this manager may follow it up, otherwise null. */
async function followUpTarget(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  announcementId: string,
  cache: Map<string, Promise<boolean>>,
) {
  const announcement = await ctx.tenantDb.get<Announcement>(
    "hrAnnouncements",
    announcementId,
  );
  return announcement &&
    announcement.acknowledgmentRequired &&
    announcement.publishedVersion !== undefined &&
    (announcement.status === "PUBLISHED" ||
      announcement.status === "ARCHIVED") &&
    (await manageable(ctx, scope, announcement, cache))
    ? announcement
    : null;
}
const remindable = (announcement: Announcement) =>
  announcement.status === "PUBLISHED";

/**
 * Counts for one manage page in a single bounded read: at most
 * `MAX_COUNT_IDS` notices, one counter row each, no recipient scans.
 * `UNCOUNTED` marks a notice published before counters existed; the client
 * may then ask `countOnDemand` for it explicitly.
 */
export const acknowledgmentCounts = queryWithOrg({
  args: { announcementIds: v.array(v.string()) },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrAnnouncementAcknowledgmentCounts" },
  handler: async (ctx, args) => {
    const ids = [...new Set(args.announcementIds)];
    if (ids.length > MAX_COUNT_IDS)
      return { ok: false as const, code: "VALIDATION_FAILED" };
    const scope = await siteScope(ctx),
      cache = new Map<string, Promise<boolean>>();
    const items = [];
    for (const announcementId of ids) {
      const announcement = await followUpTarget(
        ctx,
        scope,
        announcementId,
        cache,
      );
      if (!announcement) {
        items.push({ announcementId, status: "UNAVAILABLE" as const });
        continue;
      }
      const counts = await acknowledgmentCountsOf(ctx, announcement._id);
      items.push(
        counts && counts.contentVersion === announcement.publishedVersion
          ? {
              announcementId,
              status: "COUNTED" as const,
              recipientCount: counts.recipientCount,
              acknowledged: counts.acknowledgedCount,
              pending: counts.recipientCount - counts.acknowledgedCount,
              remindable: remindable(announcement),
              lastReminderDate: counts.lastReminderDate ?? null,
            }
          : {
              announcementId,
              status: "UNCOUNTED" as const,
              remindable: remindable(announcement),
            },
      );
    }
    return { ok: true as const, items };
  },
});

/** Opt-in exact count for one legacy notice (reads up to 500 recipients). */
export const countOnDemand = queryWithOrg({
  args: { announcementId: v.string() },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrAnnouncementRecipients" },
  handler: async (ctx, args) => {
    const announcement = await followUpTarget(
      ctx,
      await siteScope(ctx),
      args.announcementId,
      new Map(),
    );
    if (!announcement) return { ok: false as const, code: "NOT_FOUND" };
    const recipients = await completeRows500(
      ctx.tenantDb.byIndex<Recipient>(
        "hrAnnouncementRecipients",
        "by_orgId_announcementId",
        [{ field: "announcementId", value: announcement._id }],
      ),
    );
    if (!recipients)
      return { ok: false as const, code: "ANNOUNCEMENT_AUDIENCE_LIMIT" };
    const acknowledged = recipients.filter(
      (row) => row.acknowledgedAt !== undefined,
    ).length;
    const latest = await ctx.tenantDb
      .byIndex<Batch>(
        "hrAnnouncementReminderBatches",
        "by_orgId_announcementId_createdAt",
        [{ field: "announcementId", value: announcement._id }],
      )
      .page({ limit: 1, order: "desc" });
    return {
      ok: true as const,
      status: "COUNTED" as const,
      recipientCount: recipients.length,
      acknowledged,
      pending: recipients.length - acknowledged,
      remindable: remindable(announcement),
      lastReminderDate: latest.page[0]?.localDate ?? null,
    };
  },
});

const reminderKey = (announcement: Announcement, today: string) =>
  `announcement-reminder:${announcement._id}:${announcement.publishedVersion}:${today}`;
const batchResult = (batch: Batch) => ({
  localDate: batch.localDate,
  pending: batch.pending,
  sent: batch.sent,
  alreadyReminded: batch.alreadyReminded,
  notEmployed: batch.notEmployed,
  outOfScope: batch.outOfScope,
});

export const remind = mutationWithOrg({
  args: {
    requestId: v.string(),
    announcementId: v.string(),
    contentVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrAnnouncementReminderBatches" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.announcements.remindPending",
      requestId: args.requestId,
      payload: args,
      table: "hrAnnouncementReminderBatches",
      // A replay returns the stored counts of the original run, under the
      // caller's current access, never a recount.
      replay: async (id) => {
        const batch = await ctx.tenantDb.get<Batch>(
          "hrAnnouncementReminderBatches",
          id,
        );
        if (!batch) return null;
        const announcement = await followUpTarget(
          ctx,
          await siteScope(ctx),
          batch.announcementId,
          new Map(),
        );
        return announcement ? batchResult(batch) : null;
      },
      run: async () => {
        const scope = await siteScope(ctx),
          cache = new Map<string, Promise<boolean>>();
        const announcement = await followUpTarget(
          ctx,
          scope,
          args.announcementId,
          cache,
        );
        if (!announcement) return fail("NOT_FOUND");
        if (!remindable(announcement))
          return fail("ANNOUNCEMENT_ACKNOWLEDGMENT_UNAVAILABLE");
        if (announcement.publishedVersion !== args.contentVersion)
          return fail("ANNOUNCEMENT_STALE");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        if (!(await activePolicy(ctx, "ANNOUNCEMENTS", clock.today)))
          return fail("POLICY_NOT_ACTIVE");
        const pending = await completeRows500(
          ctx.tenantDb.byIndex<Recipient>(
            "hrAnnouncementRecipients",
            "by_orgId_announcementId_acknowledgedAt",
            [
              { field: "announcementId", value: announcement._id },
              { field: "acknowledgedAt", value: undefined, missing: true },
            ],
          ),
        );
        if (!pending) return fail("ANNOUNCEMENT_AUDIENCE_LIMIT");
        const today = clock.today,
          key = reminderKey(announcement, today);
        const tally = { sent: 0, alreadyReminded: 0, notEmployed: 0 };
        let outOfScope = 0;
        for (const recipient of pending) {
          if (recipient.lastReminderDate === today) {
            tally.alreadyReminded += 1;
            continue;
          }
          const employee = await ctx.tenantDb.get<Employee>(
            "hrEmployees",
            recipient.employeeId,
          );
          if (
            !employee ||
            employee.status !== "ACTIVE" ||
            !isEmployedOn(employmentOf(employee), today)
          ) {
            tally.notEmployed += 1;
            continue;
          }
          if (!(await siteAllowed(ctx, scope, employee.warehouseId, cache))) {
            outOfScope += 1;
            continue;
          }
          await deliverNotification(ctx, {
            employeeId: recipient.employeeId,
            announcementId: announcement._id,
            event: "ANNOUNCEMENT_PUBLISHED",
            title: announcement.title,
            eventKey: key,
          });
          await ctx.tenantDb.patch("hrAnnouncementRecipients", recipient._id, {
            lastReminderDate: today,
          });
          tally.sent += 1;
        }
        const counts =
          (await acknowledgmentCountsOf(ctx, announcement._id)) ??
          (await startAcknowledgmentCounts(
            ctx,
            announcement._id,
            announcement.publishedVersion!,
            announcement.recipientCount ?? pending.length,
            (announcement.recipientCount ?? pending.length) - pending.length,
          ));
        if (counts)
          await ctx.tenantDb.patch(
            "hrAnnouncementAcknowledgmentCounts",
            counts._id,
            { lastReminderDate: today, lastReminderAt: clock.now },
          );
        const batch = {
          announcementId: announcement._id,
          contentVersion: announcement.publishedVersion!,
          localDate: today,
          requestedByUserId: ctx.tenant.actor._id,
          createdAt: clock.now,
          pending: pending.length,
          ...tally,
          outOfScope,
        };
        const documentId = await ctx.tenantDb.insert(
          "hrAnnouncementReminderBatches",
          batch,
        );
        return {
          documentId,
          extra: batchResult(batch as Batch),
          changes: [
            { field: "announcementId", to: announcement._id },
            { field: "localDate", to: today },
            { field: "pending", to: String(batch.pending) },
            { field: "sent", to: String(batch.sent) },
            { field: "alreadyReminded", to: String(batch.alreadyReminded) },
            { field: "notEmployed", to: String(batch.notEmployed) },
            { field: "outOfScope", to: String(batch.outOfScope) },
          ],
        };
      },
    }),
});

/**
 * Operator-run, resumable creation of counters for notices published before
 * they existed. At most `MAX_BATCH` notices (each at most 500 recipients) per
 * call; a notice that already has a counter is never changed.
 */
export const MAX_BATCH = 4;
export const backfillCounts = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    announcements: v.number(),
    missing: v.number(),
    written: v.number(),
    oversized: v.array(v.string()),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? MAX_BATCH;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH)
      throw new Error(`batchSize must be an integer from 1 to ${MAX_BATCH}`);
    const page = await ctx.db
      .query("hrAnnouncements")
      .paginate({ cursor: args.cursor ?? null, numItems: batchSize });
    const report = {
      announcements: page.page.length,
      missing: 0,
      written: 0,
      oversized: [] as string[],
    };
    for (const announcement of page.page) {
      if (
        !announcement.acknowledgmentRequired ||
        announcement.publishedVersion === undefined ||
        (announcement.status !== "PUBLISHED" &&
          announcement.status !== "ARCHIVED")
      )
        continue;
      const existing = await ctx.db
        .query("hrAnnouncementAcknowledgmentCounts")
        .withIndex("by_orgId_announcementId", (q) =>
          q
            .eq("orgId", announcement.orgId)
            .eq("announcementId", announcement._id),
        )
        .unique();
      if (existing) continue;
      const recipients = await ctx.db
        .query("hrAnnouncementRecipients")
        .withIndex("by_orgId_announcementId", (q) =>
          q
            .eq("orgId", announcement.orgId)
            .eq("announcementId", announcement._id),
        )
        .take(AUDIENCE_LIMIT + 1);
      if (recipients.length > AUDIENCE_LIMIT) {
        report.oversized.push(announcement._id);
        continue;
      }
      report.missing += 1;
      if (args.dryRun === true) continue;
      await ctx.db.insert("hrAnnouncementAcknowledgmentCounts", {
        orgId: announcement.orgId,
        announcementId: announcement._id as Id<"hrAnnouncements">,
        contentVersion: announcement.publishedVersion,
        recipientCount: recipients.length,
        acknowledgedCount: recipients.filter(
          (row) => row.acknowledgedAt !== undefined,
        ).length,
      });
      report.written += 1;
    }
    return {
      ...report,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
