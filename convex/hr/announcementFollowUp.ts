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
 *   the recipient row and on the notification event key; only notifications
 *   actually created count as sent;
 * - the 500-recipient audience limit applies to the whole frozen audience, on
 *   every path (counting and reminding alike).
 *
 * Reminder state is per recipient. The manage screen disables Remind again
 * only from the caller's own latest run for today under the same site scope,
 * never from another manager's (possibly partial) run.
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
import { acknowledgmentCountsOf } from "./announcementCounts";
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

/** A stable name for the caller's site scope; "PARTIAL" never matches. */
function scopeKeyOf(scope: SiteScope) {
  if (scope.all) return "ALL";
  if (!scope.complete) return "PARTIAL";
  return `SITES:${[...scope.ids].sort().join(",")}`;
}
/** The whole frozen audience, or null above the shared 500 limit. */
async function audienceOf(ctx: TenantFunctionContext, announcementId: string) {
  return await completeRows500(
    ctx.tenantDb.byIndex<Recipient>(
      "hrAnnouncementRecipients",
      "by_orgId_announcementId",
      [{ field: "announcementId", value: announcementId }],
    ),
  );
}
/**
 * The local date of the caller's latest run on this notice, when it ran under
 * the caller's current scope; after it, every recipient this caller can
 * remind has been reminded that day.
 */
async function remindedByCallerOn(
  ctx: TenantFunctionContext,
  announcement: Announcement,
  scopeKey: string,
) {
  if (scopeKey === "PARTIAL") return null;
  // One indexed row per notice: never a paginated read, since a query may
  // paginate only once and the manage page asks for up to 30 notices.
  const [batch] = await ctx.tenantDb
    .byIndex<Batch>(
      "hrAnnouncementReminderBatches",
      "by_orgId_announcementId_requestedByUserId_createdAt",
      [
        { field: "announcementId", value: announcement._id },
        { field: "requestedByUserId", value: ctx.tenant.actor._id },
      ],
    )
    .take(1, "desc");
  return batch &&
    batch.scopeKey === scopeKey &&
    batch.contentVersion === announcement.publishedVersion
    ? batch.localDate
    : null;
}

/**
 * Counts for one manage page in a single bounded read: at most
 * `MAX_COUNT_IDS` notices, one counter row and one batch row each, no
 * recipient scans. `UNCOUNTED` marks a notice without a counter; the client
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
      scopeKey = scopeKeyOf(scope),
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
      const remindedOn = await remindedByCallerOn(ctx, announcement, scopeKey);
      items.push(
        counts && counts.contentVersion === announcement.publishedVersion
          ? {
              announcementId,
              status: "COUNTED" as const,
              recipientCount: counts.recipientCount,
              acknowledged: counts.acknowledgedCount,
              pending: counts.recipientCount - counts.acknowledgedCount,
              remindable: remindable(announcement),
              remindedByYouOn: remindedOn,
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

/** Opt-in exact count for one notice without a counter (up to 500 rows). */
export const countOnDemand = queryWithOrg({
  args: { announcementId: v.string() },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrAnnouncementRecipients" },
  handler: async (ctx, args) => {
    const scope = await siteScope(ctx);
    const announcement = await followUpTarget(
      ctx,
      scope,
      args.announcementId,
      new Map(),
    );
    if (!announcement) return { ok: false as const, code: "NOT_FOUND" };
    const recipients = await audienceOf(ctx, announcement._id);
    if (!recipients)
      return { ok: false as const, code: "ANNOUNCEMENT_AUDIENCE_LIMIT" };
    const acknowledged = recipients.filter(
      (row) => row.acknowledgedAt !== undefined,
    ).length;
    return {
      ok: true as const,
      announcementId: announcement._id,
      status: "COUNTED" as const,
      recipientCount: recipients.length,
      acknowledged,
      pending: recipients.length - acknowledged,
      remindable: remindable(announcement),
      remindedByYouOn: await remindedByCallerOn(
        ctx,
        announcement,
        scopeKeyOf(scope),
      ),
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
/** The stored run for this actor's request ID, if it ever committed. */
export async function reminderBatchFor(
  ctx: TenantFunctionContext,
  requestId: string,
) {
  return await ctx.tenantDb
    .byIndex<Batch>(
      "hrAnnouncementReminderBatches",
      "by_orgId_requestedByUserId_requestId",
      [
        { field: "requestedByUserId", value: ctx.tenant.actor._id },
        { field: "requestId", value: requestId },
      ],
    )
    .unique();
}
async function replayBatch(ctx: TenantFunctionContext, batch: Batch) {
  const announcement = await followUpTarget(
    ctx,
    await siteScope(ctx),
    batch.announcementId,
    new Map(),
  );
  return announcement ? batchResult(batch) : null;
}

export const remind = mutationWithOrg({
  args: {
    requestId: v.string(),
    announcementId: v.string(),
    contentVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrAnnouncementReminderBatches" },
  handler: async (ctx, args) => {
    // The stored batch is the durable answer for this request ID; it outlives
    // the idempotency ledger's retention, so an old retry never sends again.
    const stored = await reminderBatchFor(ctx, args.requestId);
    if (stored) {
      if (
        stored.announcementId !== args.announcementId ||
        stored.contentVersion !== args.contentVersion
      )
        return fail("REQUEST_ARGUMENT_CONFLICT", "requestId");
      const result = await replayBatch(ctx, stored);
      if (!result) return fail("REPLAY_RESULT_UNAVAILABLE");
      return {
        written: true as const,
        documentId: stored._id,
        replayed: true,
        ...result,
      };
    }
    return await hrCommand(ctx, {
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
        return batch ? await replayBatch(ctx, batch) : null;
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
        // The same cap rule as counting: the whole audience, not just pending.
        const audience = await audienceOf(ctx, announcement._id);
        if (!audience) return fail("ANNOUNCEMENT_AUDIENCE_LIMIT");
        const pending = audience.filter(
          (row) => row.acknowledgedAt === undefined,
        );
        const today = clock.today,
          key = reminderKey(announcement, today);
        const tally = {
          sent: 0,
          alreadyReminded: 0,
          notEmployed: 0,
          outOfScope: 0,
        };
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
            tally.outOfScope += 1;
            continue;
          }
          // Only a notification created now counts as sent; an existing one
          // for today's key (for example after a timezone change) does not.
          const existing = await ctx.tenantDb
            .byIndex<Doc<"hrNotifications">>(
              "hrNotifications",
              "by_orgId_employeeId_eventKey",
              [
                { field: "employeeId", value: recipient.employeeId },
                { field: "eventKey", value: key },
              ],
            )
            .unique();
          if (existing) tally.alreadyReminded += 1;
          else {
            await deliverNotification(ctx, {
              employeeId: recipient.employeeId,
              announcementId: announcement._id,
              event: "ANNOUNCEMENT_PUBLISHED",
              title: announcement.title,
              eventKey: key,
            });
            tally.sent += 1;
          }
          await ctx.tenantDb.patch("hrAnnouncementRecipients", recipient._id, {
            lastReminderDate: today,
          });
        }
        const batch = {
          announcementId: announcement._id,
          contentVersion: announcement.publishedVersion!,
          localDate: today,
          requestedByUserId: ctx.tenant.actor._id,
          requestId: args.requestId,
          scopeKey: scopeKeyOf(scope),
          createdAt: clock.now,
          pending: pending.length,
          ...tally,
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
    });
  },
});

/**
 * Operator-run, resumable counter maintenance, at most `MAX_BATCH` notices
 * (each at most 500 recipients) per call:
 * - `missing` (default) creates counters for notices that have none;
 * - `verify` also compares existing counters with the recipient rows and
 *   reports every mismatch, writing nothing;
 * - `repair` creates missing counters and rewrites mismatched ones.
 * Run `repair` after redeploying over a rollback (acknowledgments recorded by
 * older code do not move counters), then a `verify` pass must report none.
 */
export const MAX_BATCH = 4;
export const backfillCounts = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
    mode: v.optional(
      v.union(v.literal("missing"), v.literal("verify"), v.literal("repair")),
    ),
  },
  returns: v.object({
    announcements: v.number(),
    missing: v.number(),
    mismatched: v.array(v.string()),
    written: v.number(),
    oversized: v.array(v.string()),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? MAX_BATCH;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH)
      throw new Error(`batchSize must be an integer from 1 to ${MAX_BATCH}`);
    const mode = args.mode ?? "missing";
    const write = args.dryRun !== true && mode !== "verify";
    const page = await ctx.db
      .query("hrAnnouncements")
      .paginate({ cursor: args.cursor ?? null, numItems: batchSize });
    const report = {
      announcements: page.page.length,
      missing: 0,
      mismatched: [] as string[],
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
      if (existing && mode === "missing") continue;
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
      const expected = {
        contentVersion: announcement.publishedVersion,
        recipientCount: recipients.length,
        acknowledgedCount: recipients.filter(
          (row) => row.acknowledgedAt !== undefined,
        ).length,
      };
      if (!existing) {
        report.missing += 1;
        if (!write) continue;
        await ctx.db.insert("hrAnnouncementAcknowledgmentCounts", {
          orgId: announcement.orgId,
          announcementId: announcement._id as Id<"hrAnnouncements">,
          ...expected,
        });
        report.written += 1;
        continue;
      }
      if (
        existing.contentVersion === expected.contentVersion &&
        existing.recipientCount === expected.recipientCount &&
        existing.acknowledgedCount === expected.acknowledgedCount
      )
        continue;
      report.mismatched.push(announcement._id);
      if (!write) continue;
      await ctx.db.patch(existing._id, expected);
      report.written += 1;
    }
    return {
      ...report,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Operator-run, resumable removal of the deprecated notice-wide reminder
 * fields that a b426686f deploy wrote on counters. At most 100 counters per
 * call; a rerun is a no-op. Reminder batches from that deploy are history
 * and are kept as they are.
 */
export const cleanupLegacyFields = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    scanned: v.number(),
    legacy: v.number(),
    written: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("hrAnnouncementAcknowledgmentCounts")
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    let legacy = 0,
      written = 0;
    for (const row of page.page) {
      if (
        row.lastReminderDate === undefined &&
        row.lastReminderAt === undefined
      )
        continue;
      legacy += 1;
      if (args.dryRun === true) continue;
      await ctx.db.patch(row._id, {
        lastReminderDate: undefined,
        lastReminderAt: undefined,
      });
      written += 1;
    }
    return {
      scanned: page.page.length,
      legacy,
      written,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
