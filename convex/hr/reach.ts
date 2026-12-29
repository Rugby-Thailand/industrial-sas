/**
 * Whose time the actor may review: everybody, the people who report to them,
 * the departments they manage, and the team of somebody they stand in for
 * today.
 *
 * This is about time only. `reviewAccess` (`shared.ts`) stays as it is: it
 * decides who reads leave reasons, medical certificates and clock-in photos,
 * which a department manager or a stand-in for time must not see.
 *
 * Self access opens the time functions, because a stand-in may hold no review
 * role. Nobody gets more by that: everybody, the own team and the own
 * departments count only for somebody who holds Team review, and a stand-in
 * counts only when the person who is away holds it and reaches the site.
 */
import { v, type ObjectType, type PropertyValidators } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  grantedPermissionsForMembership,
  ownerCanAct,
} from "../lib/navigationGrants";
import { HR_PERMISSION } from "../lib/permissions";
import type { TenantTableName } from "../lib/schemaPolicy";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  buildSteps,
  delegationCovers,
  type HrDelegationKind,
  type ResolvedStep,
} from "../model/hr/requests";
import { delegationsToday } from "./approvalFlows";
import type { HrLane } from "./pagination";
import {
  fail,
  holds,
  linkedEmployee,
  orgClock,
  reviewAccess,
  reviewScope,
  type Employee,
  type ReviewScope,
} from "./shared";

/**
 * The gate of what a stand-in may do too. Team review comes first, so it is
 * still the permission named on a reviewer's audit rows.
 */
export const REVIEW_GATE = [
  HR_PERMISSION.teamReview,
  HR_PERMISSION.selfAccess,
] as const;
/** The actor passed the gate but looks after nobody. */
const NO_REACH = "REVIEW_REACH_REQUIRED";
export const noReach = () => fail(NO_REACH);
/** Later departments are left out, never guessed: a denial, not a widening. */
const MAX_MANAGED_DEPARTMENTS = 50;

type Blocker = NonNullable<Awaited<ReturnType<typeof reviewAccess>>>;

/** Somebody who is away, and who set the stand-in up. */
interface StandIn {
  readonly userId: Id<"users">;
  readonly createdByUserId: Id<"users">;
}

type Delegation = Doc<"hrApprovalDelegations">;

interface StandInScope extends ReviewScope {
  /** Every stand-in of the actor today, whatever it covers. */
  readonly delegations: readonly Delegation[];
  readonly standIns: readonly StandIn[];
  /** Whether the person who is away could review at this site themselves. */
  readonly delegatorReaches: (
    userId: string,
    warehouseId: string,
  ) => Promise<boolean>;
}

/** Everybody (`admin`), or the lanes below; see the note at the top. */
export interface TimeScope extends StandInScope {
  readonly ownTeam: boolean;
  readonly departments: readonly Id<"hrDepartments">[];
  /**
   * Everybody is read by site, of closed sites as well: a team is listed
   * wherever its people are, so a file of everybody has to hold them too.
   */
  readonly closedSites?: boolean;
}

/** Leave without approval steps: the supervisor, HR, or their stand-in. */
export interface LeaveScope extends StandInScope {
  readonly reviews: boolean;
}

/** Everybody who is away today, holds Team review and left this to the actor. */
async function standInsOf(
  ctx: TenantFunctionContext,
  kind: HrDelegationKind,
): Promise<Pick<StandInScope, "delegations" | "standIns">> {
  const standIns: StandIn[] = [];
  // Most people stand in for nobody; then the answer never reads the clock.
  const any = await ctx.tenantDb
    .byIndex<Doc<"hrApprovalDelegations">>(
      "hrApprovalDelegations",
      "by_orgId_delegateUserId_toDate",
      [{ field: "delegateUserId", value: ctx.tenant.actor._id }],
    )
    .first();
  const clock = any === null ? null : orgClock(ctx);
  const delegations =
    clock === null ? [] : await delegationsToday(ctx, clock.today);
  if (clock !== null)
    for (const row of delegations) {
      if (!delegationCovers(row, clock.today, kind)) continue;
      const member = await ctx.members.get(row.delegatorUserId);
      const held =
        member === null
          ? []
          : await grantedPermissionsForMembership(
              ctx.tenantDb,
              member.membershipId,
              [HR_PERMISSION.teamReview],
            );
      if (held.length > 0)
        standIns.push({
          userId: row.delegatorUserId,
          createdByUserId: row.createdByUserId,
        });
    }
  return { delegations, standIns };
}

/**
 * Whether the actor looks after somebody else's team today, for the menu: it
 * opens Team today without Team review of their own.
 */
export const standsInForTime = async (
  ctx: TenantFunctionContext,
): Promise<boolean> => (await standInsOf(ctx, "TIME")).standIns.length > 0;

async function standInScope(
  ctx: TenantFunctionContext,
  kind: HrDelegationKind,
  scope: ReviewScope,
): Promise<StandInScope> {
  return {
    ...scope,
    ...(await standInsOf(ctx, kind)),
    delegatorReaches: ownerCanAct(ctx, HR_PERMISSION.teamReview),
  };
}

async function managedDepartments(
  ctx: TenantFunctionContext,
): Promise<readonly Id<"hrDepartments">[]> {
  const own = await linkedEmployee(ctx);
  if (own?.status !== "ACTIVE") return [];
  const rows = await ctx.tenantDb
    .byIndex<Doc<"hrDepartments">>(
      "hrDepartments",
      "by_orgId_managerEmployeeId",
      [{ field: "managerEmployeeId", value: own._id }],
    )
    .take(MAX_MANAGED_DEPARTMENTS);
  return rows.map((row) => row._id);
}

/** Whose time the actor may review, or null when they look after nobody. */
export async function timeScope(
  ctx: TenantFunctionContext,
): Promise<TimeScope | null> {
  const [base, reviews] = await Promise.all([
    reviewScope(ctx),
    holds(ctx, HR_PERMISSION.teamReview),
  ]);
  const admin = reviews && base.admin;
  const scope = await standInScope(ctx, "TIME", { ...base, admin });
  if (!reviews && scope.standIns.length === 0) return null;
  return {
    ...scope,
    ownTeam: reviews,
    departments: reviews && !admin ? await managedDepartments(ctx) : [],
  };
}

/**
 * Whose time a file may hold: everybody the member sees on the pages, and
 * everybody at their workplaces for who handles requests or reads payroll. An
 * export without Team review still holds who reports to the member.
 */
export async function exportScope(ctx: TenantFunctionContext): Promise<
  TimeScope & {
    /** It may hold people that the member's pages do not show. */
    readonly wider: boolean;
  }
> {
  const [page, base, pays] = await Promise.all([
    timeScope(ctx),
    reviewScope(ctx),
    holds(ctx, CODE.hrPayroll.read),
  ]);
  const admin = base.admin || pays;
  return {
    ...(page ?? {
      ...(await standInScope(ctx, "TIME", base)),
      departments: [],
    }),
    admin,
    ownTeam: true,
    closedSites: admin && page !== null && !page.admin,
    wider: page === null || (admin && !page.admin),
  };
}

export async function leaveScope(
  ctx: TenantFunctionContext,
): Promise<LeaveScope> {
  const [base, reviews] = await Promise.all([
    reviewScope(ctx),
    holds(ctx, HR_PERMISSION.teamReview),
  ]);
  return { ...(await standInScope(ctx, "LEAVE", base)), reviews };
}

/**
 * Every check of `reviewAccess` except whose team it is: not the actor's own
 * record under any account it ever had, and a site they may see.
 */
const reviewAnyone = (
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  employee: Employee,
  cache?: Map<string, Promise<boolean>>,
) => reviewAccess(ctx, { ...scope, admin: true }, employee, cache);

/**
 * Why the actor may not review this employee for the supervisor they stand in
 * for, or null. A stand-in never counts for the employee who set it up.
 */
export async function standInBlocker(
  ctx: TenantFunctionContext,
  scope: StandInScope,
  employee: Employee,
  cache?: Map<string, Promise<boolean>>,
): Promise<Blocker | null> {
  const supervisor = employee.supervisorUserId;
  const covering = scope.standIns.filter((row) => row.userId === supervisor);
  if (supervisor === undefined || covering.length === 0) return "NOT_FOUND";
  const blocker = await reviewAnyone(ctx, scope, employee, cache);
  if (blocker !== null) return blocker;
  // `reviewAccess` just read these, and answered when it could not.
  const identities = await scope.identityCache.get(employee._id);
  if (!identities) return "LIMIT_EXCEEDED";
  return !identities.has(supervisor) &&
    covering.some((row) => !identities.has(row.createdByUserId)) &&
    (await scope.delegatorReaches(supervisor, employee.warehouseId))
    ? null
    : "NOT_FOUND";
}

/**
 * Who decides a time fix, and leave without a flow: the supervisor, when they
 * hold Team review and reach the workplace, or else HR. Being named as the
 * supervisor is not enough for these, as it is for the step of a flow.
 */
export async function plainStep(
  ctx: TenantFunctionContext,
  employee: Employee,
  conflictedUserIds: ReadonlySet<string>,
): Promise<ResolvedStep> {
  const supervisor = employee.supervisorUserId;
  const able =
    supervisor !== undefined &&
    (await ownerCanAct(ctx, HR_PERMISSION.teamReview)(
      supervisor,
      employee.warehouseId,
    ));
  return buildSteps(
    [
      {
        label: "SUPERVISOR",
        lane: "USERS",
        candidates: able ? [supervisor] : [],
      },
    ],
    conflictedUserIds,
  )[0]!;
}

/**
 * Whether the actor may read the leave, such as what it pays, of somebody
 * whose time they may see: HR, their Team lead, or who stands in for leave.
 * A stand-in for time or a department manager sees that a day is leave and
 * how long it is, and no more.
 */
export function leaveReader(ctx: TenantFunctionContext, time: ReviewScope) {
  const grants = new Map<string, Promise<boolean>>();
  let scope: Promise<LeaveScope> | undefined;
  return async (employee: Employee): Promise<boolean> => {
    if (time.admin) return true;
    const leave = await (scope ??= leaveScope(ctx));
    return (
      ((leave.reviews || leave.admin) &&
        (await reviewAccess(ctx, leave, employee, grants)) === null) ||
      (await standInBlocker(ctx, leave, employee, grants)) === null
    );
  };
}

const teamLane = (userId: string): HrLane => ({
  key: `team:${userId}`,
  index: "by_orgId_supervisorUserId",
  equality: [{ field: "supervisorUserId", value: userId }],
});
const departmentLane = (departmentId: string): HrLane => ({
  key: `department:${departmentId}`,
  index: "by_orgId_departmentId",
  equality: [{ field: "departmentId", value: departmentId }],
});

/**
 * The employees to read when the actor does not see everybody: one lane per
 * supervisor and per department. A plain scope has the own team only.
 */
export function reachLanes(scope: ReviewScope | TimeScope): readonly HrLane[] {
  if (!("ownTeam" in scope)) return [teamLane(scope.actorUserId)];
  const supervisors = new Set([
    ...(scope.ownTeam ? [scope.actorUserId] : []),
    ...scope.standIns.map((row) => row.userId),
  ]);
  return [
    ...[...supervisors].map(teamLane),
    ...scope.departments.map(departmentLane),
  ];
}

export interface TimeReview {
  readonly blocker: Blocker | null;
  /**
   * The one lane this employee belongs to, null when everybody is read by
   * site. Somebody in both a team and a department is listed once, wherever
   * the pages break.
   */
  readonly lane: string | null;
}

/** Why the actor may not review this employee's time, and where they are read. */
export async function timeReview(
  ctx: TenantFunctionContext,
  scope: ReviewScope | TimeScope,
  employee: Employee,
  cache?: Map<string, Promise<boolean>>,
): Promise<TimeReview> {
  const refused = (blocker: Blocker) => ({ blocker, lane: null });
  const ownTeam = !("ownTeam" in scope) || scope.ownTeam;
  // Nobody reviews their own time, whatever else would reach them.
  const own = await reviewAccess(ctx, scope, employee, cache);
  if (own === null && scope.admin) return { blocker: null, lane: null };
  if (own === null && ownTeam)
    return { blocker: null, lane: teamLane(scope.actorUserId).key };
  if ((own !== null && own !== "NOT_FOUND") || !("ownTeam" in scope))
    return refused(own ?? "NOT_FOUND");
  const standIn = await standInBlocker(ctx, scope, employee, cache);
  if (standIn === null)
    return { blocker: null, lane: teamLane(employee.supervisorUserId!).key };
  if (standIn !== "NOT_FOUND") return refused(standIn);
  if (
    employee.departmentId === undefined ||
    !scope.departments.includes(employee.departmentId)
  )
    return refused("NOT_FOUND");
  return {
    blocker: await reviewAnyone(ctx, scope, employee, cache),
    lane: departmentLane(employee.departmentId).key,
  };
}

export const timeReviewAccess = async (
  ctx: TenantFunctionContext,
  scope: TimeScope,
  employee: Employee,
  cache?: Map<string, Promise<boolean>>,
): Promise<Blocker | null> =>
  (await timeReview(ctx, scope, employee, cache)).blocker;

/**
 * A public read of time. The gate lets in everybody with self access, so this
 * refuses whoever looks after nobody before anything else is looked at.
 */
export const timeReviewQuery = <
  Args extends PropertyValidators,
  Answer,
>(definition: {
  readonly args: Args;
  readonly target: { readonly table: TenantTableName };
  readonly handler: (
    ctx: TenantFunctionContext,
    args: ObjectType<Args>,
    scope: TimeScope,
  ) => Promise<Answer>;
}) =>
  queryWithOrg({
    args: definition.args,
    returns: v.any(),
    anyPermissionCodes: REVIEW_GATE,
    target: definition.target,
    handler: async (ctx, ...[args]) => {
      const scope = await timeScope(ctx);
      return scope === null
        ? { ok: false as const, code: NO_REACH }
        : await definition.handler(ctx, args as ObjectType<Args>, scope);
    },
  });
