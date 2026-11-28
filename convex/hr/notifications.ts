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
/** All rows when at most `limit`, else null; never a second paginate call. */
async function completeRows<T extends TenantOwnedDocument>(
  reader: TenantIndexReader<T>,
  limit: number,
): Promise<readonly T[] | null> {
  try {
    return await reader.all(limit);
  } catch (error) {
    if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
      return null;
    throw error;
  }
}
/** Complete bounded reads use take internally, avoiding a second reactive paginate call. */
export async function completeRows500<T extends TenantOwnedDocument>(
  reader: TenantIndexReader<T>,
): Promise<readonly T[] | null> {
  return await completeRows(reader, 500);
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
 * Eligible HR administrators whose full review access is checked when
 * nobody closer can review. Only members already known to cover the
 * employee's site and to hold an administering role count against it.
 */
export const REVIEW_FALLBACK_CANDIDATES = 60;
/**
 * Index rows read on each path of the fallback search (the site's scoped
 * members; organization-wide role holders). Members of other sites are
 * never read, so they cannot use up the search.
 */
export const REVIEW_FALLBACK_SCAN = 200;
/** Roles granting HR administration read before the search is partial. */
const MAX_ADMIN_ROLES = 25;
/** Who was told about a submission, and whether the search was exhaustive. */
export type ReviewersNotified = {
  readonly notified: number;
  /**
   * False when nobody was found and a bound stopped the search before every
   * possible reviewer was read; the request still waits in Approvals.
   */
  readonly complete: boolean;
};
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
 * administrators covering the site, found through the site and role-grant
 * indexes (`hrAdministratorCandidates`). Notices are bound to the
 * reviewer's user (an employee row is not needed and relinking one moves
 * nothing) and are idempotent per recipient and `eventKey`. Reads re-check
 * access, so a notice never outlives the reviewer's scope. Returns how many
 * reviewers were notified and whether a bound cut the search short.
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
): Promise<ReviewersNotified> {
  if (!reviewNoticesEnabled()) return { notified: 0, complete: true };
  let complete = true;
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
  if (recipients.length === 0) {
    const fallback = await hrAdministratorCandidates(ctx, employee);
    for (const userId of fallback.users) {
      if (recipients.length >= MAX_REVIEW_RECIPIENTS) break;
      await consider(userId);
    }
    complete = recipients.length > 0 || fallback.complete;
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
  return { notified: recipients.length, complete };
}

/**
 * Up to `limit` rows of one index prefix, oldest first, in keyset batches
 * of the tenant read size; `more` says whether rows remain beyond it.
 */
async function keysetRows<
  T extends TenantOwnedDocument & { _creationTime: number },
>(
  read: (after: number | undefined) => TenantIndexReader<T>,
  limit: number,
): Promise<{ rows: T[]; more: boolean }> {
  const rows: T[] = [];
  let after: number | undefined;
  for (;;) {
    const want = Math.min(100, limit - rows.length);
    const batch = await read(after).take(want);
    rows.push(...batch);
    if (batch.length < want) return { rows, more: false };
    after = batch[batch.length - 1]!._creationTime;
    if (rows.length >= limit)
      return { rows, more: (await read(after).first()) !== null };
  }
}

/** The audit lines that record who was told: never silent. */
export const reviewersNotifiedChanges = (result: ReviewersNotified) => [
  { field: "reviewersNotified", to: String(result.notified) },
  ...(result.complete
    ? []
    : [{ field: "reviewerSearchComplete", to: "false" }]),
];

/**
 * Active members who hold a role granting HR administration and whose scope
 * covers the employee's site. Three bounded indexed reads, each at most
 * `REVIEW_FALLBACK_SCAN` rows in keyset batches:
 *
 * 1. every holder of an administering role (`membershipRoles` by role),
 *    kept when org-wide or scoped to the site; exhaustive in most orgs;
 * 2. otherwise members scoped to the site (`membershipWarehouses` by site)
 *    who hold an administering role;
 * 3. and active org-wide members (`memberships` by status and scope) who
 *    hold one, so grants scoped to other sites never use up the search.
 *
 * The search is complete when (1) read every holder, or (2) and (3) both
 * read everything they cover. `userMayReview` still verifies each
 * candidate's live membership, permissions and identity exclusions.
 */
async function hrAdministratorCandidates(
  ctx: TenantFunctionContext,
  employee: Employee,
): Promise<{ users: string[]; complete: boolean }> {
  const grants = await ctx.tenantDb
    .byIndex<Doc<"rolePermissions">>(
      "rolePermissions",
      "by_orgId_permissionCode",
      [{ field: "permissionCode", value: HR_PERMISSION.adminManage }],
    )
    .take(MAX_ADMIN_ROLES + 1);
  const rolesComplete = grants.length <= MAX_ADMIN_ROLES;
  const roleIds = new Set<string>(
    grants.slice(0, MAX_ADMIN_ROLES).map((grant) => grant.roleId),
  );
  const users: string[] = [];
  let truncated = false;
  const full = () => users.length >= REVIEW_FALLBACK_CANDIDATES;
  const add = (membership: Doc<"memberships">) => {
    if (users.includes(membership.userId)) return;
    if (full()) truncated = true;
    else users.push(membership.userId);
  };
  const memberships = new Map<string, Promise<Doc<"memberships"> | null>>();
  const membershipOf = (id: string) => {
    let entry = memberships.get(id);
    if (entry === undefined) {
      entry = ctx.tenantDb.get<Doc<"memberships">>("memberships", id);
      memberships.set(id, entry);
    }
    return entry;
  };
  const holdsAdmin = async (membershipId: string) =>
    (
      await ctx.tenantDb
        .byIndex<Doc<"membershipRoles">>(
          "membershipRoles",
          "by_orgId_membershipId_roleId",
          [{ field: "membershipId", value: membershipId }],
        )
        .take(32)
    ).some((grant) => roleIds.has(grant.roleId));
  const after = (value: number | undefined) =>
    value === undefined
      ? undefined
      : { field: "_creationTime", lower: { value, inclusive: false } };

  // 1. Holders of each administering role, any scope.
  let byRole = rolesComplete;
  let budget = REVIEW_FALLBACK_SCAN;
  for (const roleId of roleIds) {
    if (full()) {
      truncated = true;
      break;
    }
    if (budget === 0) {
      byRole = false;
      break;
    }
    const holders = await keysetRows(
      (from) =>
        ctx.tenantDb.byIndex<Doc<"membershipRoles">>(
          "membershipRoles",
          "by_orgId_roleId",
          [{ field: "roleId", value: roleId }],
          after(from),
        ),
      budget,
    );
    if (holders.more) byRole = false;
    for (const holder of holders.rows) {
      const membership = await membershipOf(holder.membershipId);
      if (membership?.status !== "ACTIVE") continue;
      if (
        membership.scopeMode === "ORG_WIDE" ||
        (await ctx.tenantDb
          .byIndex<Doc<"membershipWarehouses">>(
            "membershipWarehouses",
            "by_orgId_membershipId_warehouseId",
            [
              { field: "membershipId", value: membership._id },
              { field: "warehouseId", value: employee.warehouseId },
            ],
          )
          .first()) !== null
      )
        add(membership);
    }
    budget -= holders.rows.length;
  }
  if (byRole) return { users, complete: !truncated };

  // 2. Members scoped to this site who hold an administering role.
  const sited = await keysetRows(
    (from) =>
      ctx.tenantDb.byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_warehouseId",
        [{ field: "warehouseId", value: employee.warehouseId }],
        after(from),
      ),
    REVIEW_FALLBACK_SCAN,
  );
  for (const row of sited.rows) {
    if (full()) {
      truncated = true;
      break;
    }
    if (!(await holdsAdmin(row.membershipId))) continue;
    const membership = await membershipOf(row.membershipId);
    if (membership?.status === "ACTIVE") add(membership);
  }
  // 3. Active organization-wide members who hold an administering role.
  const orgWide = await keysetRows(
    (from) =>
      ctx.tenantDb.byIndex<Doc<"memberships">>(
        "memberships",
        "by_orgId_status_scopeMode",
        [
          { field: "status", value: "ACTIVE" },
          { field: "scopeMode", value: "ORG_WIDE" },
        ],
        after(from),
      ),
    REVIEW_FALLBACK_SCAN,
  );
  for (const membership of orgWide.rows) {
    if (full()) {
      truncated = true;
      break;
    }
    if (await holdsAdmin(membership._id)) add(membership);
  }
  return {
    users,
    complete: !truncated && rolesComplete && !sited.more && !orgWide.more,
  };
}

/** Unsettled notices one resolution settles; any beyond wait for the next. */
export const MAX_RESOLVED_PER_REQUEST = 500;
/** Legacy employee-row copies settled per resolution, newest first. */
const MAX_LEGACY_RESOLVED = 50;

/**
 * Settle every recipient's notice for one request once it is decided,
 * withdrawn or adjusted by HR: it leaves their unread badges and records
 * when the work was resolved. Only unsettled notices are read (an index on
 * `resolvedAt`), in batches, so a request returned and resubmitted many
 * times still settles its newest copies. Legacy copies stored as employee
 * notifications (before reviewer notices had their own table) are settled
 * newest first; nothing is deleted. Returns false when a bound left some
 * unsettled.
 */
export async function resolveReviewNotifications(
  ctx: TenantFunctionContext,
  event: ReviewEvent,
  resourceId: string,
): Promise<boolean> {
  const at = Date.now();
  const unsettled = () =>
    ctx.tenantDb.byIndex<ReviewNotice>(
      "hrReviewNotices",
      "by_orgId_resourceId_event_resolvedAt",
      [
        { field: "resourceId", value: resourceId },
        { field: "event", value: event },
        { field: "resolvedAt", value: undefined, missing: true },
      ],
    );
  let budget = MAX_RESOLVED_PER_REQUEST;
  while (budget > 0) {
    // Settled rows leave the index range, so each batch reads new ones.
    const rows = await unsettled().take(Math.min(100, budget));
    for (const row of rows)
      await ctx.tenantDb.patch("hrReviewNotices", row._id, {
        unread: false,
        readAt: row.readAt ?? at,
        resolvedAt: at,
      });
    budget -= rows.length;
    if (rows.length < 100) break;
  }
  const legacy = await ctx.tenantDb
    .byIndex<Notification>("hrNotifications", "by_orgId_resourceId_event", [
      { field: "resourceId", value: resourceId },
      { field: "event", value: event },
    ])
    .take(MAX_LEGACY_RESOLVED, "desc");
  for (const row of legacy)
    if (row.resolvedAt === undefined || row.unread)
      await ctx.tenantDb.patch("hrNotifications", row._id, {
        unread: false,
        readAt: row.readAt ?? at,
        resolvedAt: row.resolvedAt ?? at,
      });
  return budget > 0 || (await unsettled().first()) === null;
}

/** Per-read caches: review grants and each request's live state. */
type NoticeReads = {
  readonly grants: Map<string, Promise<boolean>>;
  readonly requests: Map<string, Promise<RequestState>>;
};
type RequestState = { readonly open: boolean; readonly closedAt?: number };
const noticeReads = (): NoticeReads => ({
  grants: new Map(),
  requests: new Map(),
});
/** The request version a notice was created for (its key's last segment). */
const noticeVersion = (eventKey: string) => {
  const match = /:(\d+)$/.exec(eventKey);
  return match === null ? null : Number(match[1]);
};
/**
 * Whether a notice's request still waits for this notice's review, read
 * live: the request awaits a decision and is still at the version the
 * notice was created for. A notice whose request was decided, withdrawn,
 * adjusted or resubmitted since is treated as settled at once, however many
 * copies a resolution has yet to write (UX-032).
 */
function requestState(
  ctx: TenantFunctionContext,
  row: ReviewNotice,
  reads: NoticeReads,
): Promise<RequestState> {
  const version = noticeVersion(row.eventKey);
  const key = `${row.event}:${row.resourceId}:${version ?? ""}`;
  let entry = reads.requests.get(key);
  if (entry === undefined) {
    entry = (async (): Promise<RequestState> => {
      const request =
        row.event === "LEAVE_SUBMITTED"
          ? await ctx.tenantDb.get<Doc<"hrLeaveRequests">>(
              "hrLeaveRequests",
              row.resourceId,
            )
          : await ctx.tenantDb.get<Doc<"hrCorrectionRequests">>(
              "hrCorrectionRequests",
              row.resourceId,
            );
      if (request === null) return { open: false };
      const awaiting =
        request.status === "PENDING" ||
        request.status === "CANCELLATION_REQUESTED";
      if (awaiting && (version === null || version === request.version))
        return { open: true };
      return {
        open: false,
        closedAt:
          "updatedAt" in request
            ? request.updatedAt
            : (request.decidedAt ?? request.submittedAt),
      };
    })();
    reads.requests.set(key, entry);
  }
  return entry;
}

/**
 * The actor's view of one of their notices, or null when it is not theirs
 * or they may no longer review its employee (revoked role or site, changed
 * reporting line, the actor's own or former record). Names come from the
 * current employee row, never from a stored copy. A notice whose request no
 * longer waits for it reads as resolved and never unread.
 */
async function visibleNotice(
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  row: ReviewNotice | null,
  reads: NoticeReads,
) {
  if (row === null || row.recipientUserId !== ctx.tenant.actor._id) return null;
  const employee = await ctx.tenantDb.get<Employee>(
    "hrEmployees",
    row.subjectEmployeeId,
  );
  if (
    employee === null ||
    (await reviewAccess(ctx, scope, employee, reads.grants)) !== null
  )
    return null;
  const state = await requestState(ctx, row, reads);
  const resolvedAt =
    row.resolvedAt ??
    (state.open ? undefined : (state.closedAt ?? row.createdAt));
  return {
    _id: row._id,
    event: row.event,
    resourceId: row.resourceId,
    subjectEmployeeId: row.subjectEmployeeId,
    ...(row.businessDate === undefined
      ? {}
      : { businessDate: row.businessDate }),
    title: `${employee.displayName} · ${employee.code}`,
    unread: row.unread && state.open,
    createdAt: row.createdAt,
    ...(row.readAt === undefined ? {} : { readAt: row.readAt }),
    ...(resolvedAt === undefined ? {} : { resolvedAt }),
  };
}

/** Live-checked unread reviewer notices per event, `UNREAD_BADGE_CAP` max. */
async function reviewUnreadCounts(
  ctx: TenantFunctionContext,
  capped?: Set<ReviewEvent>,
): Promise<Record<ReviewEvent, number>> {
  const scope = await reviewScope(ctx);
  const reads = noticeReads();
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
      // Newest first: old rows the reviewer can no longer see must not
      // fill the cap ahead of new work.
      .take(UNREAD_BADGE_CAP, "desc");
    // A capped read may hold more visible rows beyond it.
    if (rows.length >= UNREAD_BADGE_CAP) capped?.add(event);
    for (const row of rows)
      if ((await visibleNotice(ctx, scope, row, reads))?.unread)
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
    const reads = noticeReads();
    const items = [];
    for (const row of page.page) {
      const notice = await visibleNotice(ctx, scope, row, reads);
      // The unread view leaves out notices whose request no longer waits.
      if (notice !== null && (!args.unreadOnly || notice.unread))
        items.push(notice);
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
          (await visibleNotice(
            ctx,
            await reviewScope(ctx),
            row,
            noticeReads(),
          )) === null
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
          (await visibleNotice(
            ctx,
            await reviewScope(ctx),
            row,
            noticeReads(),
          )) === null ||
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

/** The employee's own events: never reviewer work stored against them. */
const OWN_EVENTS = HR_NOTIFICATION_EVENTS.filter(
  (event) => !REVIEW_EVENTS.has(event),
);
/** Own unread notifications counted (and marked by Mark all) per call. */
export const OWN_UNREAD_LIMIT = 500;
const ownUnread = (
  ctx: TenantFunctionContext,
  employeeId: Id<"hrEmployees">,
  event: HrNotificationEvent,
) =>
  ctx.tenantDb.byIndex<Notification>(
    "hrNotifications",
    "by_orgId_employeeId_unread_event_createdAt",
    [
      { field: "employeeId", value: employeeId },
      { field: "unread", value: true },
      { field: "event", value: event },
    ],
  );
/**
 * The employee's own unread count, read per own event so legacy reviewer
 * rows stored against them never fill the bound; "at least" past it.
 */
async function ownUnreadCount(
  ctx: TenantFunctionContext,
  employeeId: Id<"hrEmployees">,
): Promise<{ count: number; complete: boolean }> {
  let count = 0;
  for (const event of OWN_EVENTS) {
    const remaining = OWN_UNREAD_LIMIT - count;
    if (remaining === 0) {
      if ((await ownUnread(ctx, employeeId, event).first()) !== null)
        return { count, complete: false };
      continue;
    }
    const rows = await completeRows(
      ownUnread(ctx, employeeId, event),
      remaining,
    );
    if (rows === null) return { count: OWN_UNREAD_LIMIT, complete: false };
    count += rows.length;
  }
  return { count, complete: true };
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
    const unread = await ownUnreadCount(ctx, employee._id);
    // Reviewer work never appears among an employee's own notices; legacy
    // copies stored here before `hrReviewNotices` stay, unshown.
    const items = page.page.filter((row) => !REVIEW_EVENTS.has(row.event));
    return {
      ok: true as const,
      items,
      /** Rows of this page not shown; the next page may still hold some. */
      hiddenOnPage: page.page.length - items.length,
      nextCursor: page.isDone ? null : page.continueCursor,
      unreadCount: unread.count,
      unreadCountComplete: unread.complete,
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
    // A capped read can be filled by notices the reviewer may no longer
    // see, masking older work: report "at least" instead of a false zero.
    const capped = new Set<ReviewEvent>();
    const review = (await holds(ctx, HR_PERMISSION.teamReview))
      ? await reviewUnreadCounts(ctx, capped)
      : { LEAVE_SUBMITTED: 0, CORRECTION_SUBMITTED: 0 };
    const reviewTotal = review.LEAVE_SUBMITTED + review.CORRECTION_SUBMITTED;
    const reviewIncomplete = capped.size > 0;
    const reviewIncompleteEvents = [...capped].sort();
    const employee = await linkedEmployee(ctx);
    if (!employee)
      return {
        clerkScope,
        linked: false,
        counts: { ...ZERO_UNREAD_COUNTS, ...review },
        total: 0,
        reviewTotal,
        reviewIncomplete,
        reviewIncompleteEvents,
      };
    // The same own-event index as the list's count and Mark all.
    const entries = await Promise.all(
      OWN_EVENTS.map(async (event): Promise<[HrNotificationEvent, number]> => [
        event,
        (await ownUnread(ctx, employee._id, event).take(UNREAD_BADGE_CAP))
          .length,
      ]),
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
      reviewIncomplete,
      reviewIncompleteEvents,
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
        const readerOf = (event: HrNotificationEvent) =>
          ownUnread(ctx, employee._id, event);
        const at = Date.now();
        let markedCount = 0;
        let budget = OWN_UNREAD_LIMIT;
        for (const event of OWN_EVENTS) {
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
        for (const event of OWN_EVENTS)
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
