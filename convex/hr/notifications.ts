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
import {
  employeeReviewIdentities,
  fail,
  holds,
  hrCommand,
  linkedEmployee,
  reviewAccess,
  reviewScope,
  type Employee,
  type ReviewScope,
} from "./shared";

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
/**
 * HR administrators examined, by role grant, when nobody closer can review.
 * The lookup follows role grants rather than scanning every member, so it
 * works the same in an organization of any size.
 */
export const REVIEW_FALLBACK_CANDIDATES = 60;
export type ReviewEvent = "LEAVE_SUBMITTED" | "CORRECTION_SUBMITTED";
/** Review events live in `hrReviewNotices`; never in an employee's own list. */
export const REVIEW_EVENTS: ReadonlySet<string> = new Set<ReviewEvent>([
  "LEAVE_SUBMITTED",
  "CORRECTION_SUBMITTED",
]);
type ReviewNotice = Doc<"hrReviewNotices">;

/** Operators can stop creating reviewer notices without touching data. */
export const reviewNoticesEnabled = () =>
  process.env.HR_REVIEW_NOTICES_DISABLED !== "true";

/**
 * Whether a member (by user) may review this employee right now, with the
 * same rules as `reviewAccess` for a signed-in reviewer: never the
 * employee's current or any former account (complete bounded identity
 * history), an HR administrator covering the site, or the employee's
 * supervisor holding team review for the site.
 */
export async function userMayReview(
  ctx: TenantFunctionContext,
  userId: string,
  employee: Employee,
): Promise<boolean> {
  if (
    employee.userId === userId ||
    employee.reviewExcludedUserIds?.includes(userId as Id<"users">)
  )
    return false;
  const identities = await employeeReviewIdentities(ctx, employee);
  if (identities === null || identities.has(userId as Id<"users">))
    return false;
  if (await canReviewAs(ctx, userId, employee, true)) return true;
  return (
    employee.supervisorUserId === userId &&
    (await canReviewAs(ctx, userId, employee))
  );
}

/**
 * Tell the people who can act on an employee's new request (UX-032): the
 * employee's supervisor when they may review them; otherwise HR reviewers
 * already associated with the employee (earlier reviewers, the HR member
 * who keeps the record); otherwise up to `MAX_REVIEW_RECIPIENTS` HR
 * reviewers covering the site from a bounded member scan. Notices are bound
 * to the reviewer's user (an employee row is not needed and relinking one
 * moves nothing) and are idempotent per recipient and `eventKey`. Reads
 * re-check access, so a notice never outlives the reviewer's scope.
 * Returns how many reviewers were notified.
 */
export async function notifyReviewers(
  ctx: TenantFunctionContext,
  employee: Employee,
  input: {
    readonly event: ReviewEvent;
    readonly eventKey: string;
    readonly resourceId: string;
    readonly businessDate?: string;
  },
): Promise<number> {
  if (!reviewNoticesEnabled()) return 0;
  const tried = new Set<string>();
  const recipients: Id<"users">[] = [];
  const consider = async (userId: string) => {
    if (recipients.length >= MAX_REVIEW_RECIPIENTS || tried.has(userId)) return;
    tried.add(userId);
    if (await userMayReview(ctx, userId, employee))
      recipients.push(userId as Id<"users">);
  };
  if (employee.supervisorUserId !== undefined)
    await consider(employee.supervisorUserId);
  if (recipients.length === 0)
    for (const userId of [
      ...(employee.reviewerUserIds ?? []),
      employee.updatedByUserId,
      employee.createdByUserId,
    ])
      await consider(userId);
  if (recipients.length === 0)
    for (const userId of await hrAdministratorCandidates(ctx)) {
      if (recipients.length >= MAX_REVIEW_RECIPIENTS) break;
      await consider(userId);
    }
  for (const recipientUserId of recipients) {
    const existing = await ctx.tenantDb
      .byIndex<ReviewNotice>(
        "hrReviewNotices",
        "by_orgId_recipientUserId_eventKey",
        [
          { field: "recipientUserId", value: recipientUserId },
          { field: "eventKey", value: input.eventKey },
        ],
      )
      .unique();
    if (existing !== null) continue;
    await ctx.tenantDb.insert("hrReviewNotices", {
      recipientUserId,
      event: input.event,
      eventKey: input.eventKey,
      resourceId: input.resourceId,
      subjectEmployeeId: employee._id,
      ...(input.businessDate === undefined
        ? {}
        : { businessDate: input.businessDate }),
      unread: true,
      createdAt: Date.now(),
    });
  }
  return recipients.length;
}

/**
 * Users holding a role that grants HR administration, through the role
 * grant indexes (bounded). `userMayReview` still verifies each one's live
 * membership, site coverage, permissions and identity exclusions.
 */
async function hrAdministratorCandidates(
  ctx: TenantFunctionContext,
): Promise<string[]> {
  const users: string[] = [];
  const grants = await ctx.tenantDb
    .byIndex<Doc<"rolePermissions">>(
      "rolePermissions",
      "by_orgId_permissionCode",
      [{ field: "permissionCode", value: HR_PERMISSION.adminManage }],
    )
    .take(25);
  for (const grant of grants) {
    const holders = await ctx.tenantDb
      .byIndex<Doc<"membershipRoles">>("membershipRoles", "by_orgId_roleId", [
        { field: "roleId", value: grant.roleId },
      ])
      .take(REVIEW_FALLBACK_CANDIDATES);
    for (const holder of holders) {
      const membership = await ctx.tenantDb.get<Doc<"memberships">>(
        "memberships",
        holder.membershipId,
      );
      if (membership?.status === "ACTIVE" && !users.includes(membership.userId))
        users.push(membership.userId);
      if (users.length >= REVIEW_FALLBACK_CANDIDATES) return users;
    }
  }
  return users;
}

/** Bounded: a request reaches at most `MAX_REVIEW_RECIPIENTS` per version. */
const MAX_RESOLVED_PER_REQUEST = 50;

/**
 * Settle every recipient's notice for one request once it is decided,
 * withdrawn or adjusted by HR: it leaves their unread badges and records
 * when the work was resolved. Legacy copies stored as employee
 * notifications (before reviewer notices had their own table) are settled
 * too; nothing is deleted.
 */
export async function resolveReviewNotifications(
  ctx: TenantFunctionContext,
  event: ReviewEvent,
  resourceId: string,
): Promise<void> {
  const at = Date.now();
  const notices = await ctx.tenantDb
    .byIndex<ReviewNotice>("hrReviewNotices", "by_orgId_resourceId_event", [
      { field: "resourceId", value: resourceId },
      { field: "event", value: event },
    ])
    .take(MAX_RESOLVED_PER_REQUEST);
  for (const row of notices)
    if (row.resolvedAt === undefined || row.unread)
      await ctx.tenantDb.patch("hrReviewNotices", row._id, {
        unread: false,
        readAt: row.readAt ?? at,
        resolvedAt: row.resolvedAt ?? at,
      });
  const legacy = await ctx.tenantDb
    .byIndex<Notification>("hrNotifications", "by_orgId_resourceId_event", [
      { field: "resourceId", value: resourceId },
      { field: "event", value: event },
    ])
    .take(MAX_RESOLVED_PER_REQUEST);
  for (const row of legacy)
    if (row.resolvedAt === undefined || row.unread)
      await ctx.tenantDb.patch("hrNotifications", row._id, {
        unread: false,
        readAt: row.readAt ?? at,
        resolvedAt: row.resolvedAt ?? at,
      });
}

/**
 * The actor's view of one of their notices, or null when it is not theirs
 * or they may no longer review its employee (revoked role or site, changed
 * reporting line, the actor's own or former record). Names come from the
 * current employee row, never from a stored copy.
 */
async function visibleNotice(
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  row: ReviewNotice | null,
  grants: Map<string, Promise<boolean>>,
) {
  if (row === null || row.recipientUserId !== ctx.tenant.actor._id) return null;
  const employee = await ctx.tenantDb.get<Employee>(
    "hrEmployees",
    row.subjectEmployeeId,
  );
  if (
    employee === null ||
    (await reviewAccess(ctx, scope, employee, grants)) !== null
  )
    return null;
  return {
    _id: row._id,
    event: row.event,
    resourceId: row.resourceId,
    subjectEmployeeId: row.subjectEmployeeId,
    ...(row.businessDate === undefined
      ? {}
      : { businessDate: row.businessDate }),
    title: `${employee.displayName} · ${employee.code}`,
    unread: row.unread,
    createdAt: row.createdAt,
    ...(row.readAt === undefined ? {} : { readAt: row.readAt }),
    ...(row.resolvedAt === undefined ? {} : { resolvedAt: row.resolvedAt }),
  };
}

/** Live-checked unread reviewer notices per event, `UNREAD_BADGE_CAP` max. */
async function reviewUnreadCounts(
  ctx: TenantFunctionContext,
  capped?: Set<ReviewEvent>,
): Promise<Record<ReviewEvent, number>> {
  const scope = await reviewScope(ctx);
  const grants = new Map<string, Promise<boolean>>();
  const counts: Record<ReviewEvent, number> = {
    LEAVE_SUBMITTED: 0,
    CORRECTION_SUBMITTED: 0,
  };
  for (const event of REVIEW_EVENTS as ReadonlySet<ReviewEvent>) {
    const rows = await ctx.tenantDb
      .byIndex<ReviewNotice>(
        "hrReviewNotices",
        "by_orgId_recipientUserId_unread_event_createdAt",
        [
          { field: "recipientUserId", value: ctx.tenant.actor._id },
          { field: "unread", value: true },
          { field: "event", value: event },
        ],
      )
      .take(UNREAD_BADGE_CAP);
    // A capped read may hold more visible rows beyond it.
    if (rows.length >= UNREAD_BADGE_CAP) capped?.add(event);
    for (const row of rows)
      if ((await visibleNotice(ctx, scope, row, grants)) !== null)
        counts[event] += 1;
  }
  return counts;
}

/**
 * The actor's reviewer notices, newest first, a page at a time. Rows they
 * may no longer act on are left out (their state is kept, not deleted).
 */
export const reviewList = queryWithOrg({
  args: {
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
    unreadOnly: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.teamReview,
  target: { table: "hrReviewNotices" },
  handler: async (ctx, args) => {
    const limit = Number.isFinite(args.limit)
      ? Math.max(1, Math.min(30, Math.floor(args.limit!)))
      : 20;
    const recipient = [
      { field: "recipientUserId", value: ctx.tenant.actor._id },
      ...(args.unreadOnly ? [{ field: "unread", value: true }] : []),
    ];
    const page = await ctx.tenantDb
      .byIndex<ReviewNotice>(
        "hrReviewNotices",
        args.unreadOnly
          ? "by_orgId_recipientUserId_unread_createdAt"
          : "by_orgId_recipientUserId_createdAt",
        recipient,
      )
      .page({
        limit,
        order: "desc",
        ...(args.cursor ? { cursor: args.cursor } : {}),
      });
    const scope = await reviewScope(ctx);
    const grants = new Map<string, Promise<boolean>>();
    const items = [];
    for (const row of page.page) {
      const notice = await visibleNotice(ctx, scope, row, grants);
      if (notice !== null) items.push(notice);
    }
    const capped = new Set<ReviewEvent>();
    const counts = await reviewUnreadCounts(ctx, capped);
    const unread = counts.LEAVE_SUBMITTED + counts.CORRECTION_SUBMITTED;
    return {
      ok: true as const,
      items,
      /** Notices of this page the reviewer may no longer see. */
      hiddenOnPage: page.page.length - items.length,
      nextCursor: page.isDone ? null : page.continueCursor,
      unreadCount: unread,
      unreadCountComplete: capped.size === 0,
    };
  },
});

/** Mark one reviewer notice read, only while the actor may still see it. */
export const reviewMarkOne = mutationWithOrg({
  args: { requestId: v.string(), noticeId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.teamReview,
  target: { table: "hrReviewNotices" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.reviewNotices.markOne",
      requestId: args.requestId,
      payload: args,
      table: "hrReviewNotices",
      // A replay answers only while the reviewer may still see the notice.
      replay: async (id) => {
        const row = await ctx.tenantDb.get<ReviewNotice>("hrReviewNotices", id);
        if (
          row === null ||
          (await visibleNotice(ctx, await reviewScope(ctx), row, new Map())) ===
            null
        )
          return fail("NOT_FOUND");
        return { readAt: row.readAt ?? null };
      },
      run: async () => {
        const row = await ctx.tenantDb.get<ReviewNotice>(
          "hrReviewNotices",
          args.noticeId,
        );
        if (
          (await visibleNotice(ctx, await reviewScope(ctx), row, new Map())) ===
            null ||
          row === null
        )
          return fail("NOT_FOUND");
        const readAt = row.readAt ?? Date.now();
        await ctx.tenantDb.patch("hrReviewNotices", row._id, {
          unread: false,
          readAt,
        });
        return {
          documentId: row._id,
          extra: { readAt },
          changes: [{ field: "unread", to: "false" }],
        };
      },
    }),
});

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
    // Reviewer work never appears among an employee's own notices; legacy
    // copies stored here before `hrReviewNotices` stay, unshown.
    const items = page.page.filter((row) => !REVIEW_EVENTS.has(row.event));
    return {
      ok: true as const,
      items,
      /** Rows of this page not shown; the next page may still hold some. */
      hiddenOnPage: page.page.length - items.length,
      nextCursor: page.isDone ? null : page.continueCursor,
      unreadCount:
        unread?.filter((row) => !REVIEW_EVENTS.has(row.event)).length ?? 500,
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
    // Reviewer work is counted for the reviewer's user, live-checked, linked
    // or not; it is kept out of `total` so an older client's Notifications
    // badge still matches the list it can show.
    const review = (await holds(ctx, HR_PERMISSION.teamReview))
      ? await reviewUnreadCounts(ctx)
      : { LEAVE_SUBMITTED: 0, CORRECTION_SUBMITTED: 0 };
    const reviewTotal = review.LEAVE_SUBMITTED + review.CORRECTION_SUBMITTED;
    const employee = await linkedEmployee(ctx);
    if (!employee)
      return {
        clerkScope,
        linked: false,
        counts: { ...ZERO_UNREAD_COUNTS, ...review },
        total: 0,
        reviewTotal,
      };
    const entries = await Promise.all(
      HR_NOTIFICATION_EVENTS.filter((event) => !REVIEW_EVENTS.has(event)).map(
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
    const counts = {
      ...ZERO_UNREAD_COUNTS,
      ...(Object.fromEntries(entries) as Partial<
        Record<HrNotificationEvent, number>
      >),
      ...review,
    };
    return {
      clerkScope,
      linked: true,
      counts,
      total: entries.reduce((sum, [, count]) => sum + count, 0),
      reviewTotal,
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
        return row?.employeeId === employee._id && !REVIEW_EVENTS.has(row.event)
          ? { readAt: row.readAt ?? null }
          : null;
      },
      run: async () => {
        const row = await ctx.tenantDb.get<Notification>(
          "hrNotifications",
          args.notificationId,
        );
        // Legacy reviewer rows stored here are hidden from the employee: they
        // answer as absent and are never marked through the employee's list.
        if (
          !row ||
          row.employeeId !== employee._id ||
          REVIEW_EVENTS.has(row.event)
        )
          return fail("NOT_FOUND");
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
        // Only the employee's own events: legacy reviewer rows stored here
        // stay untouched and never count as unread for the employee.
        const own = HR_NOTIFICATION_EVENTS.filter(
          (event) => !REVIEW_EVENTS.has(event),
        );
        const readerOf = (event: HrNotificationEvent) =>
          ctx.tenantDb.byIndex<Notification>(
            "hrNotifications",
            "by_orgId_employeeId_unread_event_createdAt",
            [
              { field: "employeeId", value: employee._id },
              { field: "unread", value: true },
              { field: "event", value: event },
            ],
          );
        const at = Date.now();
        let markedCount = 0;
        let budget = 500;
        for (const event of own) {
          const reader = readerOf(event);
          while (budget > 0) {
            const rows = await reader.take(Math.min(100, budget));
            for (const row of rows)
              await ctx.tenantDb.patch("hrNotifications", row._id, {
                unread: false,
                readAt: at,
              });
            markedCount += rows.length;
            budget -= rows.length;
            if (rows.length < 100) break;
          }
          if (budget === 0) break;
        }
        let moreUnread = false;
        for (const event of own)
          if ((await readerOf(event).first()) !== null) {
            moreUnread = true;
            break;
          }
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
