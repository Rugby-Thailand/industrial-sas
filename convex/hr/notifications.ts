/** Durable employee notifications. Read status is distinct from formal acknowledgment. */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  TenantDbError,
  type TenantIndexReader,
  type TenantOwnedDocument,
} from "../lib/tenantDb";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  HR_NOTIFICATION_EVENTS,
  UNREAD_BADGE_CAP,
  ZERO_UNREAD_COUNTS,
  type HrNotificationEvent,
  type HrUnreadSummary,
} from "../model/home/quickMenu";
import { canReviewAs } from "./policies";
import { fail, hrCommand, linkedEmployee } from "./shared";

type Notification = Doc<"hrNotifications">;
/** Complete bounded reads use take internally, avoiding a second reactive paginate call. */
export async function completeRows500<T extends TenantOwnedDocument>(
  reader: TenantIndexReader<T>,
): Promise<readonly T[] | null> {
  try {
    return await reader.all(500);
  } catch (error) {
    if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
      return null;
    throw error;
  }
}
export async function deliverNotification(
  ctx: TenantFunctionContext,
  input: {
    employeeId: Id<"hrEmployees">;
    event: Notification["event"];
    title: string;
    eventKey: string;
    resourceId?: string;
    announcementId?: Id<"hrAnnouncements">;
    subjectEmployeeId?: Id<"hrEmployees">;
    businessDate?: string;
  },
) {
  const existing = await ctx.tenantDb
    .byIndex<Notification>("hrNotifications", "by_orgId_employeeId_eventKey", [
      { field: "employeeId", value: input.employeeId },
      { field: "eventKey", value: input.eventKey },
    ])
    .unique();
  if (existing) return existing._id;
  return await ctx.tenantDb.insert("hrNotifications", {
    ...input,
    unread: true,
    createdAt: Date.now(),
  });
}
/** Reviewers told about one submission at most. */
export const MAX_REVIEW_RECIPIENTS = 3;
/** Members examined for an HR fallback when nobody closer can review. */
export const REVIEW_FALLBACK_MEMBER_SCAN = 100;
type ReviewEvent = "LEAVE_SUBMITTED" | "CORRECTION_SUBMITTED";

/**
 * Tell the people who can act on an employee's new request (UX-032): the
 * employee's supervisor when they can review them; otherwise HR reviewers
 * already associated with the employee (earlier reviewers, the HR member
 * who keeps the record); otherwise up to `MAX_REVIEW_RECIPIENTS` HR
 * reviewers covering the employee's site from a bounded member scan. Each
 * recipient is verified with the same site and permission check, never the
 * employee's own (or former) account. Recipients need a linked employee
 * row, which is where in-app notifications live; delivery is idempotent per
 * recipient and `eventKey`. Returns how many were notified.
 */
export async function notifyReviewers(
  ctx: TenantFunctionContext,
  employee: Doc<"hrEmployees">,
  input: {
    readonly event: ReviewEvent;
    readonly eventKey: string;
    readonly resourceId: string;
    readonly businessDate?: string;
  },
): Promise<number> {
  const tried = new Set<string>();
  const recipients: Id<"hrEmployees">[] = [];
  const consider = async (userId: string, requireAdmin: boolean) => {
    if (recipients.length >= MAX_REVIEW_RECIPIENTS || tried.has(userId)) return;
    tried.add(userId);
    if (employee.reviewExcludedUserIds?.includes(userId as Id<"users">)) return;
    if (!(await canReviewAs(ctx, userId, employee, requireAdmin))) return;
    const row = await ctx.tenantDb
      .byIndex<Doc<"hrEmployees">>("hrEmployees", "by_orgId_userId", [
        { field: "userId", value: userId },
      ])
      .first();
    if (row !== null && row._id !== employee._id) recipients.push(row._id);
  };
  if (employee.supervisorUserId !== undefined)
    await consider(employee.supervisorUserId, false);
  if (recipients.length === 0)
    for (const userId of [
      ...(employee.reviewerUserIds ?? []),
      employee.updatedByUserId,
      employee.createdByUserId,
    ])
      await consider(userId, true);
  if (recipients.length === 0) {
    // An organization above the scan bound needs supervisors assigned; the
    // review queues stay complete either way.
    const members = await ctx.members.listActive(REVIEW_FALLBACK_MEMBER_SCAN);
    for (const member of members ?? []) {
      if (recipients.length >= MAX_REVIEW_RECIPIENTS) break;
      await consider(member.userId, true);
    }
  }
  for (const recipient of recipients)
    await deliverNotification(ctx, {
      employeeId: recipient,
      event: input.event,
      // The employee's name; the screen supplies the localized event text.
      title: `${employee.displayName} · ${employee.code}`,
      eventKey: input.eventKey,
      resourceId: input.resourceId,
      subjectEmployeeId: employee._id,
      ...(input.businessDate === undefined
        ? {}
        : { businessDate: input.businessDate }),
    });
  return recipients.length;
}

/** Bounded: a request reaches at most `MAX_REVIEW_RECIPIENTS` per version. */
const MAX_RESOLVED_PER_REQUEST = 50;

/**
 * Settle every recipient's reviewer notification for one request once it is
 * decided or withdrawn: it leaves their unread badges, and the row records
 * when the work was resolved. Already read rows keep their read time.
 */
export async function resolveReviewNotifications(
  ctx: TenantFunctionContext,
  event: ReviewEvent,
  resourceId: string,
): Promise<void> {
  const rows = await ctx.tenantDb
    .byIndex<Notification>("hrNotifications", "by_orgId_resourceId_event", [
      { field: "resourceId", value: resourceId },
      { field: "event", value: event },
    ])
    .take(MAX_RESOLVED_PER_REQUEST);
  const at = Date.now();
  for (const row of rows)
    if (row.resolvedAt === undefined || row.unread)
      await ctx.tenantDb.patch("hrNotifications", row._id, {
        unread: false,
        readAt: row.readAt ?? at,
        resolvedAt: row.resolvedAt ?? at,
      });
}

export const list = queryWithOrg({
  args: {
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
    unreadOnly: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrNotifications" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return { ok: false as const, code: "HR_NOT_LINKED" };
    const index = args.unreadOnly
      ? "by_orgId_employeeId_unread_createdAt"
      : "by_orgId_employeeId_createdAt";
    const prefix = [
      { field: "employeeId", value: employee._id },
      ...(args.unreadOnly ? [{ field: "unread", value: true }] : []),
    ];
    const limit = Number.isFinite(args.limit)
      ? Math.max(1, Math.min(30, Math.floor(args.limit!)))
      : 20;
    const page = await ctx.tenantDb
      .byIndex<Notification>("hrNotifications", index, prefix)
      .page({
        limit,
        order: "desc",
        ...(args.cursor ? { cursor: args.cursor } : {}),
      });
    const unread = await completeRows500(
      ctx.tenantDb.byIndex<Notification>(
        "hrNotifications",
        "by_orgId_employeeId_unread_createdAt",
        [
          { field: "employeeId", value: employee._id },
          { field: "unread", value: true },
        ],
      ),
    );
    return {
      ok: true as const,
      items: page.page,
      nextCursor: page.isDone ? null : page.continueCursor,
      unreadCount: unread?.length ?? 500,
      unreadCountComplete: unread !== null,
    };
  },
});
/**
 * Unread counts per event for Home badges: four bounded reads of
 * `UNREAD_BADGE_CAP` rows each. A count equal to the cap means "at least".
 * Reading never marks anything read.
 */
export const unreadSummary = queryWithOrg({
  args: {
    expectedClerkScope: v.optional(
      v.object({ clerkOrgId: v.string(), clerkUserId: v.string() }),
    ),
    readRetryAttempt: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  preconditions: {
    expectedClerkScope: (args) => args.expectedClerkScope,
    readRetryAttempt: (args) => args.readRetryAttempt,
  },
  target: { table: "hrNotifications" },
  handler: async (ctx): Promise<HrUnreadSummary> => {
    const clerkScope = {
      clerkOrgId: ctx.tenant.organization.clerkOrganizationId,
      clerkUserId: ctx.tenant.actor.clerkUserId,
    };
    const employee = await linkedEmployee(ctx);
    if (!employee)
      return {
        clerkScope,
        linked: false,
        counts: ZERO_UNREAD_COUNTS,
        total: 0,
      };
    const entries = await Promise.all(
      HR_NOTIFICATION_EVENTS.map(
        async (event): Promise<[HrNotificationEvent, number]> => [
          event,
          (
            await ctx.tenantDb
              .byIndex<Notification>(
                "hrNotifications",
                "by_orgId_employeeId_unread_event_createdAt",
                [
                  { field: "employeeId", value: employee._id },
                  { field: "unread", value: true },
                  { field: "event", value: event },
                ],
              )
              .take(UNREAD_BADGE_CAP)
          ).length,
        ],
      ),
    );
    const counts = Object.fromEntries(entries) as Record<
      HrNotificationEvent,
      number
    >;
    return {
      clerkScope,
      linked: true,
      counts,
      total: entries.reduce((sum, [, count]) => sum + count, 0),
    };
  },
});

export const markOne = mutationWithOrg({
  args: { requestId: v.string(), notificationId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrNotifications" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return fail("HR_NOT_LINKED");
    return await hrCommand(ctx, {
      operation: "hr.notifications.markOne",
      requestId: args.requestId,
      payload: args,
      table: "hrNotifications",
      replay: async (id) => {
        const row = await ctx.tenantDb.get<Notification>("hrNotifications", id);
        return row?.employeeId === employee._id
          ? { readAt: row.readAt ?? null }
          : null;
      },
      run: async () => {
        const row = await ctx.tenantDb.get<Notification>(
          "hrNotifications",
          args.notificationId,
        );
        if (!row || row.employeeId !== employee._id) return fail("NOT_FOUND");
        const readAt = row.readAt ?? Date.now();
        await ctx.tenantDb.patch("hrNotifications", row._id, {
          unread: false,
          readAt,
        });
        return {
          documentId: row._id,
          extra: { readAt },
          changes: [{ field: "unread", to: "false" }],
        };
      },
    });
  },
});
export const markAll = mutationWithOrg({
  args: { requestId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrNotificationBatches" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return fail("HR_NOT_LINKED");
    return await hrCommand(ctx, {
      operation: "hr.notifications.markAll",
      requestId: args.requestId,
      payload: args,
      table: "hrNotificationBatches",
      replay: async (id) => {
        const row = await ctx.tenantDb.get<Doc<"hrNotificationBatches">>(
          "hrNotificationBatches",
          id,
        );
        return row?.employeeId === employee._id
          ? { markedCount: row.markedCount, moreUnread: row.moreUnread }
          : null;
      },
      run: async () => {
        const reader = ctx.tenantDb.byIndex<Notification>(
          "hrNotifications",
          "by_orgId_employeeId_unread_createdAt",
          [
            { field: "employeeId", value: employee._id },
            { field: "unread", value: true },
          ],
        );
        const at = Date.now();
        let markedCount = 0;
        for (let batch = 0; batch < 5; batch++) {
          const rows = await reader.take(100);
          for (const row of rows)
            await ctx.tenantDb.patch("hrNotifications", row._id, {
              unread: false,
              readAt: at,
            });
          markedCount += rows.length;
          if (rows.length < 100) break;
        }
        const moreUnread = (await reader.first()) !== null;
        const documentId = await ctx.tenantDb.insert("hrNotificationBatches", {
          employeeId: employee._id,
          at,
          markedCount,
          moreUnread,
        });
        return {
          documentId,
          extra: { markedCount, moreUnread },
          changes: [
            { field: "markedCount", to: String(markedCount) },
            { field: "moreUnread", to: String(moreUnread) },
          ],
        };
      },
    });
  },
});
