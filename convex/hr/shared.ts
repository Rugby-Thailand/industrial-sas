/**
 * Server-side HR building blocks shared by the HR functions: organization
 * time, site and reporting scope, captured day plans, period locks and the
 * idempotent, audited command envelope.
 *
 * Every helper reads through `ctx.tenantDb`, so a forged ID from another
 * organization resolves as absent.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  checkIdempotency,
  fingerprintArguments,
  resultIdentityDigest,
  verifiedResultIdentity,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { HR_PERMISSION, HR_PERMISSION_CODES } from "../lib/permissions";
import type { TenantTableName } from "../lib/schemaPolicy";
import {
  TENANT_INDEX_MAX_BATCH_SIZE,
  TENANT_INDEX_MAX_PAGE_SIZE,
  TenantDbError,
  type TenantIndexReader,
} from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { refusal } from "../lib/writeEnvelope";
import {
  compareDates,
  inclusiveDayCount,
  timezoneOffsetMinutes,
  toLocal,
  type IsoDate,
} from "../model/hr/calendar";
import { type RecordedDay } from "../model/hr/period";
import { rosterPlanFor, type RosterAssignment } from "../model/hr/roster";
import {
  isEmployedInRange,
  isEmployedOn,
  type DayPlan,
  type RosterProvenance,
  type Schedule,
} from "../model/hr/schedule";
import { staticLanes, type HrLane, type HrLaneSource } from "./pagination";

export type Employee = Doc<"hrEmployees">;
export type AttendanceDay = Doc<"hrAttendanceDays">;
export type StoredPlan = Doc<"hrAttendanceDays">["plan"];

export const MAX_SCOPE_SITES = 50;
export const MAX_SITE_EMPLOYEES = 99;
export const MAX_HR_EMPLOYEE_SCAN = TENANT_INDEX_MAX_BATCH_SIZE;
export const MAX_HR_IDENTITY_SCAN = TENANT_INDEX_MAX_BATCH_SIZE;
export const MAX_SITE_PERIODS = 1000;

export const fail = (code: string, field?: string, reason?: string) =>
  refusal({ code, field, reason });
export type Refusal = ReturnType<typeof fail>;
export const isRefusal = (value: unknown): value is Refusal =>
  typeof value === "object" &&
  value !== null &&
  (value as { written?: unknown }).written === false;

export const localTimeValidator = v.object({
  minute: v.number(),
  nextDay: v.boolean(),
});

/* Organization time -------------------------------------------------------- */

export interface OrgClock {
  readonly timezone: string;
  readonly offset: number;
  readonly now: number;
  readonly today: IsoDate;
}

export function orgClock(ctx: TenantFunctionContext): OrgClock | null {
  const timezone = ctx.tenant.organization.settings.timezone;
  const offset = timezoneOffsetMinutes(timezone);
  if (!offset.ok) return null;
  const now = Date.now();
  return {
    timezone,
    offset: offset.value,
    now,
    today: toLocal(now, offset.value).date,
  };
}

/* Permissions and scope ---------------------------------------------------- */

export async function heldHrPermissions(
  ctx: TenantFunctionContext,
): Promise<readonly string[]> {
  return await grantedPermissionsAmong(ctx, HR_PERMISSION_CODES);
}

export async function holds(
  ctx: TenantFunctionContext,
  code: string,
): Promise<boolean> {
  return (await grantedPermissionsAmong(ctx, [code])).length === 1;
}

/**
 * The actor's HR site scope. A warehouse-scoped membership with more than
 * `MAX_SCOPE_SITES` sites keeps only the first ones (a conservative denial,
 * never a widening) and reports `complete: false` so lists can say so.
 */
export type SiteScope =
  | { readonly all: true; readonly complete: true }
  | {
      readonly all: false;
      readonly ids: ReadonlySet<string>;
      readonly complete: boolean;
    };

export async function siteScope(
  ctx: TenantFunctionContext,
): Promise<SiteScope> {
  if (ctx.tenant.membership.scopeMode === "ORG_WIDE")
    return { all: true, complete: true };
  const rows = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [{ field: "membershipId", value: ctx.tenant.membership._id }],
    )
    .take(MAX_SCOPE_SITES + 1);
  return {
    all: false,
    ids: new Set(rows.slice(0, MAX_SCOPE_SITES).map((row) => row.warehouseId)),
    complete: rows.length <= MAX_SCOPE_SITES,
  };
}

/**
 * Synchronous check against the preloaded scope. For a warehouse-scoped
 * membership with more than `MAX_SCOPE_SITES` grants this conservatively
 * denies the later grants; use `siteAllowed` where a record must resolve.
 */
export const inScope = (scope: SiteScope, warehouseId: string): boolean =>
  scope.all || scope.ids.has(warehouseId);

/**
 * Whether the actor's HR site scope includes this site, exactly: grants
 * beyond the preloaded first `MAX_SCOPE_SITES` are confirmed by one exact
 * grant lookup, so an authorized site is never unreachable and a revoked
 * grant is denied at once. Pass a per-request `cache` when checking many
 * rows.
 */
export async function siteAllowed(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  warehouseId: string,
  cache?: Map<string, Promise<boolean>>,
): Promise<boolean> {
  if (scope.all || scope.ids.has(warehouseId)) return true;
  if (scope.complete) return false;
  const cached = cache?.get(warehouseId);
  if (cached !== undefined) return await cached;
  const lookup = ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [
        { field: "membershipId", value: ctx.tenant.membership._id },
        { field: "warehouseId", value: warehouseId },
      ],
    )
    .unique()
    .then((grant) => grant !== null);
  cache?.set(warehouseId, lookup);
  return await lookup;
}

/** A bounded site list; `complete: false` means more sites exist than shown. */
export interface SiteList {
  readonly sites: readonly Doc<"warehouses">[];
  readonly complete: boolean;
}

const byCode = (a: Doc<"warehouses">, b: Doc<"warehouses">) =>
  a.code < b.code ? -1 : a.code > b.code ? 1 : 0;

async function listSites(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  activeOnly: boolean,
): Promise<SiteList> {
  if (scope.all) {
    const rows = activeOnly
      ? await ctx.tenantDb
          .byIndex<Doc<"warehouses">>("warehouses", "by_orgId_status_code", [
            { field: "status", value: "ACTIVE" },
          ])
          .take(MAX_SCOPE_SITES + 1)
      : await ctx.tenantDb
          .byIndex<Doc<"warehouses">>("warehouses", "by_orgId_code")
          .take(MAX_SCOPE_SITES + 1);
    return {
      sites: rows.slice(0, MAX_SCOPE_SITES),
      complete: rows.length <= MAX_SCOPE_SITES,
    };
  }
  const rows = await Promise.all(
    Array.from(scope.ids, (id) =>
      ctx.tenantDb.get<Doc<"warehouses">>("warehouses", id),
    ),
  );
  const sites = rows.filter(
    (site): site is Doc<"warehouses"> =>
      site !== null && (!activeOnly || site.status === "ACTIVE"),
  );
  return { sites: sites.sort(byCode), complete: scope.complete };
}

/** Active warehouses the actor may see HR data for, in code order. */
export const scopedSites = (ctx: TenantFunctionContext, scope: SiteScope) =>
  listSites(ctx, scope, true);

/** In-scope sites of any status, so closed history stays discoverable. */
export const scopedSitesAnyStatus = (
  ctx: TenantFunctionContext,
  scope: SiteScope,
) => listSites(ctx, scope, false);

/**
 * A per-request resolver of authorized sites: the site when the actor's
 * scope includes it exactly (`siteAllowed`, so grants beyond the preloaded
 * bound resolve and a revoked grant does not) and it has the wanted status.
 * Cached per site, so checking many rows costs one lookup per site.
 */
export function siteResolver(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  activeOnly: boolean,
): (warehouseId: string) => Promise<Doc<"warehouses"> | null> {
  const grants = new Map<string, Promise<boolean>>();
  const sites = new Map<string, Promise<Doc<"warehouses"> | null>>();
  return (warehouseId) => {
    let entry = sites.get(warehouseId);
    if (entry === undefined) {
      entry = (async () => {
        if (!(await siteAllowed(ctx, scope, warehouseId, grants))) return null;
        const site = await ctx.tenantDb.get<Doc<"warehouses">>(
          "warehouses",
          warehouseId,
        );
        return site !== null && (!activeOnly || site.status === "ACTIVE")
          ? site
          : null;
      })();
      sites.set(warehouseId, entry);
    }
    return entry;
  };
}

/** How a list orders authorized sites (part of every cursor binding). */
export type SiteOrder = "code" | "grant";

/**
 * Every authorized site as an incrementally read, ordered lane source, so a
 * list reaches the 51st and later sites without loading them all.
 *
 * - Organization-wide: the organization's site index in code order (ties
 *   in creation order); each lane is re-resolved by its site ID, and a site
 *   whose code changed or that no longer qualifies resets the cursor.
 * - Warehouse-scoped with a complete preloaded scope: those sites in code
 *   order, as before.
 * - Warehouse-scoped beyond the preload bound: the actor's grants in site
 *   ID order (`order: "grant"`); a revoked grant no longer resolves.
 *
 * `lane` describes the record range inside one site.
 */
export async function authorizedSiteLanes(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  options: {
    readonly activeOnly: boolean;
    readonly lane: (site: Doc<"warehouses">) => Omit<HrLane, "key">;
  },
): Promise<{ readonly source: HrLaneSource; readonly order: SiteOrder }> {
  const resolveSite = siteResolver(ctx, scope, options.activeOnly);
  const laneOf = (key: string, site: Doc<"warehouses">): HrLane => ({
    ...options.lane(site),
    key,
  });
  if (scope.all) {
    const index = options.activeOnly ? "by_orgId_status_code" : "by_orgId_code";
    const prefix = options.activeOnly
      ? [{ field: "status", value: "ACTIVE" }]
      : [];
    const keyOf = (site: Doc<"warehouses">) =>
      JSON.stringify([site.code, site._creationTime, site._id]);
    const parse = (key: string) => {
      try {
        const value: unknown = JSON.parse(key);
        return Array.isArray(value) &&
          value.length === 3 &&
          typeof value[0] === "string" &&
          typeof value[1] === "number" &&
          typeof value[2] === "string"
          ? { code: value[0], at: value[1], id: value[2] }
          : null;
      } catch {
        return null;
      }
    };
    return {
      order: "code",
      source: {
        resolve: async (key) => {
          const parsed = parse(key);
          if (parsed === null) return null;
          const site = await resolveSite(parsed.id);
          return site !== null && keyOf(site) === key
            ? laneOf(key, site)
            : null;
        },
        after: async (key, limit) => {
          const sites: Doc<"warehouses">[] = [];
          const parsed = key === null ? null : parse(key);
          if (key !== null && parsed === null) return [];
          if (parsed !== null) {
            // Later sites with the same code, then later codes.
            sites.push(
              ...(await ctx.tenantDb
                .byIndex<Doc<"warehouses">>(
                  "warehouses",
                  index,
                  [...prefix, { field: "code", value: parsed.code }],
                  {
                    field: "_creationTime",
                    lower: { value: parsed.at, inclusive: false },
                  },
                )
                .take(limit)),
            );
          }
          if (sites.length < limit)
            sites.push(
              ...(await ctx.tenantDb
                .byIndex<Doc<"warehouses">>(
                  "warehouses",
                  index,
                  prefix,
                  parsed === null
                    ? undefined
                    : {
                        field: "code",
                        lower: { value: parsed.code, inclusive: false },
                      },
                )
                .take(limit - sites.length)),
            );
          return sites.map((site) => laneOf(keyOf(site), site));
        },
      },
    };
  }
  if (scope.complete) {
    const { sites } = await listSites(ctx, scope, options.activeOnly);
    return {
      order: "code",
      source: staticLanes(sites.map((site) => laneOf(site._id, site))),
    };
  }
  const membershipId = ctx.tenant.membership._id;
  return {
    order: "grant",
    source: {
      resolve: async (key) => {
        const site = await resolveSite(key);
        return site === null ? null : laneOf(key, site);
      },
      after: async (key, limit) => {
        const grants = await ctx.tenantDb
          .byIndex<Doc<"membershipWarehouses">>(
            "membershipWarehouses",
            "by_orgId_membershipId_warehouseId",
            [{ field: "membershipId", value: membershipId }],
            key === null
              ? undefined
              : {
                  field: "warehouseId",
                  lower: { value: key, inclusive: false },
                },
          )
          .take(limit);
        const lanes: HrLane[] = [];
        for (const grant of grants) {
          const site = await resolveSite(grant.warehouseId);
          // A closed site keeps its position but holds nothing to show.
          lanes.push(
            site === null
              ? {
                  key: grant.warehouseId,
                  index: "by_orgId_code",
                  equality: [],
                  skip: true,
                }
              : laneOf(grant.warehouseId, site),
          );
        }
        return lanes;
      },
    },
  };
}

export async function siteOf(
  ctx: TenantFunctionContext,
  scope: SiteScope,
  warehouseId: string,
): Promise<Doc<"warehouses"> | null> {
  if (!(await siteAllowed(ctx, scope, warehouseId))) return null;
  const site = await ctx.tenantDb.get<Doc<"warehouses">>(
    "warehouses",
    warehouseId,
  );
  return site?.status === "ACTIVE" ? site : null;
}

export interface ReviewScope {
  readonly admin: boolean;
  readonly sites: SiteScope;
  readonly actorUserId: Id<"users">;
  readonly identityScanBudget: { remaining: number };
  readonly identityCache: Map<string, Promise<Set<Id<"users">> | null>>;
}

export async function reviewScope(
  ctx: TenantFunctionContext,
): Promise<ReviewScope> {
  return {
    admin: await holds(ctx, HR_PERMISSION.adminManage),
    sites: await siteScope(ctx),
    actorUserId: ctx.tenant.actor._id,
    identityScanBudget: { remaining: MAX_HR_IDENTITY_SCAN },
    identityCache: new Map(),
  };
}

/**
 * Why the actor may not review this employee, or null. A supervisor needs the
 * reporting relationship and the site; HR needs the site. Nobody reviews
 * their own attendance.
 */
export async function reviewBlocker(
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  employee: Employee,
): Promise<"SELF_REVIEW" | "NOT_FOUND" | "LIMIT_EXCEEDED" | null> {
  if (!inScope(scope.sites, employee.warehouseId)) return "NOT_FOUND";
  return await reviewAccess(ctx, scope, employee);
}

/** Exact site access and all retained account affiliations, cached per request. */
export async function reviewAccess(
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  employee: Employee,
  cache?: Map<string, Promise<boolean>>,
): Promise<"SELF_REVIEW" | "NOT_FOUND" | "LIMIT_EXCEEDED" | null> {
  if (
    employee.userId === scope.actorUserId ||
    employee.reviewExcludedUserIds?.includes(scope.actorUserId)
  )
    return "SELF_REVIEW";
  if (!scope.admin && employee.supervisorUserId !== scope.actorUserId)
    return "NOT_FOUND";
  if (!(await siteAllowed(ctx, scope.sites, employee.warehouseId, cache)))
    return "NOT_FOUND";
  let entry = scope.identityCache.get(employee._id);
  if (entry === undefined) {
    entry = employeeReviewIdentities(ctx, employee, scope.identityScanBudget);
    scope.identityCache.set(employee._id, entry);
  }
  const identities = await entry;
  if (identities === null) return "LIMIT_EXCEEDED";
  return identities.has(scope.actorUserId) ? "SELF_REVIEW" : null;
}

/**
 * Previously unlinked employees have no identity set yet. Allowed employee
 * saves record JSON-encoded before/after userId values in tenant-owned audit
 * rows. Read that complete bounded history until the next save persists it.
 */
export async function employeeReviewIdentities(
  ctx: TenantFunctionContext,
  employee: Employee,
  budget = { remaining: MAX_HR_IDENTITY_SCAN },
): Promise<Set<Id<"users">> | null> {
  const identities = new Set(employee.reviewExcludedUserIds ?? []);
  if (employee.userId !== undefined) identities.add(employee.userId);
  if (employee.reviewExcludedUserIds !== undefined) return identities;
  const reader = ctx.tenantDb.byIndex<Doc<"auditEvents">>(
    "auditEvents",
    "by_orgId_entityTable_entityId_occurredAt",
    [
      { field: "entityTable", value: "hrEmployees" },
      { field: "entityId", value: employee._id },
    ],
  );
  try {
    if (budget.remaining === 0)
      return (await reader.first()) === null ? identities : null;
    const rows = await reader.all(budget.remaining);
    budget.remaining -= rows.length;
    for (const row of rows) {
      if (row.outcome !== "ALLOWED" || row.action !== "hr.employee.save")
        continue;
      for (const change of row.changes ?? []) {
        if (change.field !== "userId") continue;
        for (const text of [change.from, change.to]) {
          if (text === undefined) continue;
          try {
            const id: unknown = JSON.parse(text);
            if (typeof id !== "string") return null;
            // The audit is generated from schema-validated employee user IDs.
            identities.add(id as Id<"users">);
          } catch {
            // Unreadable affiliation history must never grant review access.
            return null;
          }
        }
      }
    }
    return identities;
  } catch (error) {
    if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
      return null;
    throw error;
  }
}

/** Persist the affiliation even if the underlying decision is later revised. */
export async function retainReviewer(
  ctx: TenantFunctionContext,
  employee: Employee,
): Promise<void> {
  const reviewerUserIds = employee.reviewerUserIds ?? [];
  if (reviewerUserIds.includes(ctx.tenant.actor._id)) return;
  await ctx.tenantDb.patch("hrEmployees", employee._id, {
    reviewerUserIds: [...reviewerUserIds, ctx.tenant.actor._id],
  });
}

/**
 * Legacy decisions predate reviewerUserIds. A first self-link checks their
 * complete retained history too; an incomplete bounded read denies linkage.
 */
export async function reviewedByActor(
  ctx: TenantFunctionContext,
  employee: Employee,
): Promise<boolean | null> {
  const actor = ctx.tenant.actor._id;
  if (employee.reviewerUserIds?.includes(actor)) return true;
  try {
    const days = await ctx.tenantDb
      .byIndex<AttendanceDay>(
        "hrAttendanceDays",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employee._id }],
      )
      .all(MAX_HR_IDENTITY_SCAN);
    if (
      days.some(
        (day) =>
          day.certification?.decidedByUserId === actor ||
          day.certificationHistory?.some(
            (entry) => entry.decidedByUserId === actor,
          ),
      )
    )
      return true;
    const requests = await ctx.tenantDb
      .byIndex<Doc<"hrCorrectionRequests">>(
        "hrCorrectionRequests",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employee._id }],
      )
      .all(MAX_HR_IDENTITY_SCAN);
    if (
      requests.some(
        (request) =>
          request.decidedByUserId === actor ||
          request.history.some(
            (entry) =>
              entry.action !== "SUBMITTED" && entry.actorUserId === actor,
          ),
      )
    )
      return true;
    const leaveRequests = await ctx.tenantDb
      .byIndex<Doc<"hrLeaveRequests">>(
        "hrLeaveRequests",
        "by_orgId_employeeId_submittedAt",
        [{ field: "employeeId", value: employee._id }],
      )
      .all(MAX_HR_IDENTITY_SCAN);
    return leaveRequests.some((request) =>
      request.history.some(
        (entry) =>
          ["APPROVED", "RETURNED", "CANCELLED", "HR_ADJUSTMENT"].includes(
            entry.action,
          ) && entry.actorUserId === actor,
      ),
    );
  } catch (error) {
    if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
      return null;
    throw error;
  }
}

/* Employees, holidays and plans -------------------------------------------- */

export async function linkedEmployee(
  ctx: TenantFunctionContext,
): Promise<Employee | null> {
  return await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
      { field: "userId", value: ctx.tenant.actor._id },
    ])
    .unique();
}

export const scheduleOf = (employee: Employee): Schedule | undefined =>
  employee.schedule;

export const employmentOf = (employee: Employee) => ({
  startDate: employee.employmentStartDate,
  endDate: employee.employmentEndDate,
  intervals: employee.employmentIntervals,
});

/** The site's holiday on `date`, or null. */
export const holidayOn = (
  { tenantDb }: Pick<TenantFunctionContext, "tenantDb">,
  warehouseId: string,
  date: IsoDate,
) =>
  tenantDb
    .byIndex<Doc<"hrHolidays">>("hrHolidays", "by_orgId_warehouseId_date", [
      { field: "warehouseId", value: warehouseId },
      { field: "date", value: date },
    ])
    .unique();

export async function dayOf(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<AttendanceDay | null> {
  return await ctx.tenantDb
    .byIndex<AttendanceDay>(
      "hrAttendanceDays",
      "by_orgId_employeeId_businessDate",
      [
        { field: "employeeId", value: employeeId },
        { field: "businessDate", value: date },
      ],
    )
    .unique();
}

export async function openDays(
  ctx: TenantFunctionContext,
  employeeId: string,
): Promise<readonly AttendanceDay[]> {
  const days = await ctx.tenantDb
    .byIndex<AttendanceDay>(
      "hrAttendanceDays",
      "by_orgId_employeeId_open_businessDate",
      [
        { field: "employeeId", value: employeeId },
        { field: "open", value: true },
      ],
    )
    .take(2, "desc");
  return days;
}

const storedRoster = (roster: RosterProvenance | undefined) =>
  roster === undefined
    ? {}
    : {
        roster: {
          kind: roster.kind,
          revision: roster.revision,
          ...(roster.shiftId === undefined ? {} : { shiftId: roster.shiftId }),
          ...(roster.shiftCode === undefined
            ? {}
            : { shiftCode: roster.shiftCode }),
          ...(roster.shiftVersion === undefined
            ? {}
            : { shiftVersion: roster.shiftVersion }),
        },
      };

export function storedPlan(plan: DayPlan): StoredPlan {
  return plan.kind === "SCHEDULED"
    ? {
        kind: "SCHEDULED",
        startAt: plan.startAt,
        endAt: plan.endAt,
        startTime: plan.startTime,
        endTime: plan.endTime,
        endsNextDay: plan.endsNextDay,
        breakMinutes: plan.breakMinutes,
        ...storedRoster(plan.roster),
      }
    : {
        kind: "NONWORKING",
        breakMinutes: 0,
        reason: plan.reason,
        ...(plan.holidayName === undefined
          ? {}
          : { holidayName: plan.holidayName }),
        ...storedRoster(plan.roster),
      };
}

export function planFromStored(plan: StoredPlan): DayPlan {
  if (
    plan.kind === "SCHEDULED" &&
    plan.startAt !== undefined &&
    plan.endAt !== undefined
  )
    return {
      kind: "SCHEDULED",
      startAt: plan.startAt,
      endAt: plan.endAt,
      startTime: plan.startTime ?? "",
      endTime: plan.endTime ?? "",
      endsNextDay: plan.endsNextDay ?? false,
      breakMinutes: plan.breakMinutes,
      ...storedRoster(plan.roster),
    };
  return {
    kind: "NONWORKING",
    reason: plan.reason ?? "NO_SCHEDULE",
    ...(plan.holidayName === undefined
      ? {}
      : { holidayName: plan.holidayName }),
    breakMinutes: 0,
    ...storedRoster(plan.roster),
  };
}

export type RosterRow = Doc<"hrRosterAssignments">;

/** Once frozen, an employee/date cannot use ordinary roster recalculation. */
export async function hasFrozenPlan(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<boolean> {
  return (
    (await ctx.tenantDb
      .byIndex<Doc<"hrPeriodRows">>(
        "hrPeriodRows",
        "by_orgId_employeeId_businessDate",
        [
          { field: "employeeId", value: employeeId },
          { field: "businessDate", value: date },
        ],
      )
      .first()) !== null
  );
}

/**
 * `hasFrozenPlan` for one employee over date ranges, with one bounded range
 * read per range instead of a lookup per date. A range that fills its bound
 * (more than two versions per date on average) falls back to point lookups
 * for its dates after the last row read, so every answer equals
 * `hasFrozenPlan` for any data.
 */
export async function frozenPlanReader(
  ctx: TenantFunctionContext,
  employeeId: string,
  ranges: readonly (readonly [IsoDate, IsoDate])[],
): Promise<(date: IsoDate) => boolean | Promise<boolean>> {
  const frozen = new Set<string>();
  const unread: (readonly [string, IsoDate])[] = [];
  await Promise.all(
    ranges.map(async ([from, to]) => {
      const bound = Math.min(
        TENANT_INDEX_MAX_PAGE_SIZE,
        inclusiveDayCount(from, to) * 2,
      );
      const rows = await ctx.tenantDb
        .byIndex<Doc<"hrPeriodRows">>(
          "hrPeriodRows",
          "by_orgId_employeeId_businessDate",
          [{ field: "employeeId", value: employeeId }],
          {
            field: "businessDate",
            lower: { value: from, inclusive: true },
            upper: { value: to, inclusive: true },
          },
        )
        .take(bound);
      for (const row of rows) frozen.add(row.businessDate);
      // Rows arrive in date order: only later dates can have unread rows.
      if (rows.length === bound)
        unread.push([rows[bound - 1]!.businessDate, to]);
    }),
  );
  return (date) =>
    frozen.has(date) ||
    (unread.some(([after, to]) => after < date && date <= to) &&
      hasFrozenPlan(ctx, employeeId, date));
}

/** The plan input of a stored assignment row; a CLEARED tombstone is none. */
export function rosterAssignment(
  row: RosterRow | null | undefined,
): RosterAssignment | undefined {
  if (row === null || row === undefined || row.kind === "CLEARED")
    return undefined;
  if (row.kind === "OFF") return { kind: "OFF", revision: row.revision };
  if (row.shift === undefined) return undefined;
  return {
    kind: "SHIFT",
    revision: row.revision,
    shiftId: row.shift.shiftId,
    shiftCode: row.shift.code,
    shiftVersion: row.shift.version,
    times: {
      startTime: row.shift.startTime,
      endTime: row.shift.endTime,
      endsNextDay: row.shift.endsNextDay,
      breakMinutes: row.shift.breakMinutes,
    },
  };
}

export async function rosterRowOf(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<RosterRow | null> {
  return await ctx.tenantDb
    .byIndex<RosterRow>(
      "hrRosterAssignments",
      "by_orgId_employeeId_businessDate",
      [
        { field: "employeeId", value: employeeId },
        { field: "businessDate", value: date },
      ],
    )
    .unique();
}

/**
 * A site's roster rows in `[from, to]`, keyed `employeeId:date`, in one
 * checked range read; fails rather than truncates beyond the bound.
 */
export async function siteRosterInRange(
  ctx: TenantFunctionContext,
  warehouseId: string,
  from: IsoDate,
  to: IsoDate,
): Promise<ReadonlyMap<string, RosterRow>> {
  const rows = new Map<string, RosterRow>();
  if (inclusiveDayCount(from, to) < 1) return rows;
  const found = await ctx.tenantDb
    .byIndex<RosterRow>(
      "hrRosterAssignments",
      "by_orgId_warehouseId_businessDate",
      [{ field: "warehouseId", value: warehouseId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(TENANT_INDEX_MAX_BATCH_SIZE);
  for (const row of found) {
    const key = `${row.employeeId}:${row.businessDate}`;
    if (rows.has(key))
      throw new TenantDbError("INVALID_INDEX_RESULT", ctx.requestId);
    rows.set(key, row);
  }
  return rows;
}

/** Raw revisions follow the employee/date key even after a site transfer. */
export async function employeeRosterRowsInRange(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
): Promise<ReadonlyMap<IsoDate, RosterRow>> {
  const assignments = new Map<IsoDate, RosterRow>();
  const count = inclusiveDayCount(from, to);
  if (count < 1) return assignments;
  const rows = await ctx.tenantDb
    .byIndex<RosterRow>(
      "hrRosterAssignments",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(Math.min(count * 2, TENANT_INDEX_MAX_BATCH_SIZE));
  for (const row of rows) {
    if (assignments.has(row.businessDate))
      throw new TenantDbError("INVALID_INDEX_RESULT", ctx.requestId);
    assignments.set(row.businessDate, row);
  }
  return assignments;
}

/** One employee's live roster assignments in `[from, to]` by date (own site only). */
export async function employeeRosterInRange(
  ctx: TenantFunctionContext,
  employee: Employee,
  from: IsoDate,
  to: IsoDate,
): Promise<ReadonlyMap<IsoDate, RosterAssignment>> {
  const assignments = new Map<IsoDate, RosterAssignment>();
  const rows = await employeeRosterRowsInRange(ctx, employee._id, from, to);
  for (const row of rows.values()) {
    const assignment =
      row.warehouseId === employee.warehouseId
        ? rosterAssignment(row)
        : undefined;
    if (assignment !== undefined) assignments.set(row.businessDate, assignment);
  }
  return assignments;
}

/**
 * The current plan for a date that has no recorded day yet: site holiday,
 * then the dated roster assignment (FIXED shift snapshot or explicit OFF),
 * then the weekly schedule fallback.
 *
 * Employee-eligibility seam: this resolves a plan for whichever employee
 * the caller already selected. It deliberately does not decide whether the
 * employee is employed/eligible on `date`; callers keep their existing
 * eligibility checks (employment window, lifecycle/offboarding). The
 * employee-lifecycle lane's chronology/eligibility helper should be applied
 * by those callers, not here, so plan resolution and eligibility stay
 * separately testable. A roster row only exists for dates the roster
 * command accepted under `rosterCellEligible` (convex/hr/roster.ts).
 */
export async function livePlan(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: IsoDate,
  offset: number,
): Promise<DayPlan> {
  const [holiday, row] = await Promise.all([
    holidayOn(ctx, employee.warehouseId, date).then((day) => day?.name),
    rosterRowOf(ctx, employee._id, date),
  ]);
  return rosterPlanFor({
    date,
    schedule: scheduleOf(employee),
    // A row from another site (moved employee) never applies here.
    assignment:
      row !== null && row.warehouseId === employee.warehouseId
        ? rosterAssignment(row)
        : undefined,
    holidayName: holiday,
    offsetMinutes: offset,
  });
}

/** A leave certification withdrawn before the business date keeps its history,
 * but the otherwise empty row no longer captures the schedule. This also
 * recognizes cancellations created before the calendar was released on read.
 */
export function hasCapturedPlan(
  day: AttendanceDay,
  offset: number | undefined,
): boolean {
  return (
    day.open ||
    day.clockInAt !== undefined ||
    day.clockOutAt !== undefined ||
    day.certification !== undefined ||
    day.approvedLeaveRequestId !== undefined ||
    day.pendingCorrectionId !== undefined ||
    day.certificationHistory?.at(-1)?.disposition !== "LEAVE" ||
    offset === undefined ||
    toLocal(day.updatedAt, offset).date >= day.businessDate
  );
}

export function recordedDay(
  day: AttendanceDay,
  offset: number,
): RecordedDay | undefined {
  if (!hasCapturedPlan(day, offset)) return undefined;
  return {
    plan: planFromStored(day.plan),
    revision: day.revision,
    clockInAt: day.clockInAt,
    clockOutAt: day.clockOutAt,
    certification:
      day.certification === undefined
        ? undefined
        : {
            disposition: day.certification.disposition,
            startAt: day.certification.startAt,
            endAt: day.certification.endAt,
            revision: day.certification.revision,
            reason: day.certification.reason,
          },
  };
}

/** Create the day record with its captured plan, or return the existing one. */
export async function ensureDay(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: IsoDate,
  offset: number,
): Promise<AttendanceDay> {
  const existing = await dayOf(ctx, employee._id, date);
  if (existing !== null) return existing;
  const now = Date.now();
  const id = await ctx.tenantDb.insert("hrAttendanceDays", {
    employeeId: employee._id,
    warehouseId: employee.warehouseId,
    businessDate: date,
    plan: storedPlan(await livePlan(ctx, employee, date, offset)),
    open: false,
    revision: 0,
    createdAt: now,
    updatedAt: now,
  });
  return await ctx.tenantDb.getX<AttendanceDay>("hrAttendanceDays", id);
}

/* Periods and locks -------------------------------------------------------- */

const ascendingDates = (dates: readonly IsoDate[]) =>
  [...dates].sort(compareDates);

/**
 * One employee's recorded days in `[from, to]` by business date: a single
 * checked date-range read instead of one lookup per date. A business date
 * has at most one day record (`ensureDay`); a duplicate fails exactly as
 * the per-date `unique()` did.
 */
export async function employeeDaysInRange(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
): Promise<ReadonlyMap<IsoDate, AttendanceDay>> {
  const days = new Map<IsoDate, AttendanceDay>();
  const count = inclusiveDayCount(from, to);
  if (count < 1) return days;
  const rows = await ctx.tenantDb
    .byIndex<AttendanceDay>(
      "hrAttendanceDays",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(Math.min(count * 2, TENANT_INDEX_MAX_BATCH_SIZE));
  for (const row of rows) {
    if (days.has(row.businessDate))
      throw new TenantDbError("INVALID_INDEX_RESULT", ctx.requestId);
    days.set(row.businessDate, row);
  }
  return days;
}

/**
 * A site's holidays in `[from, to]` by date, in one checked range read. One
 * holiday per site date; a duplicate fails as the per-date `unique()` did.
 */
export async function holidaysInRange(
  ctx: TenantFunctionContext,
  warehouseId: string,
  from: IsoDate,
  to: IsoDate,
): Promise<ReadonlyMap<IsoDate, string>> {
  const holidays = new Map<IsoDate, string>();
  const count = inclusiveDayCount(from, to);
  if (count < 1) return holidays;
  const rows = await ctx.tenantDb
    .byIndex<Doc<"hrHolidays">>(
      "hrHolidays",
      "by_orgId_warehouseId_date",
      [{ field: "warehouseId", value: warehouseId }],
      {
        field: "date",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(Math.min(count * 2, TENANT_INDEX_MAX_BATCH_SIZE));
  for (const row of rows) {
    if (holidays.has(row.date))
      throw new TenantDbError("INVALID_INDEX_RESULT", ctx.requestId);
    holidays.set(row.date, row.name);
  }
  return holidays;
}

/**
 * All recorded days and holidays of one site for the given dates: one date
 * range read per kind over the dates' span, filtered to the dates. Each date
 * keeps its former bound of `MAX_SITE_EMPLOYEES * 2` day records and fails
 * rather than truncates beyond it.
 */
export async function loadSiteDays(
  ctx: TenantFunctionContext,
  warehouseId: string,
  dates: readonly IsoDate[],
): Promise<{
  readonly days: ReadonlyMap<string, AttendanceDay>;
  readonly holidays: ReadonlyMap<IsoDate, string>;
}> {
  const days = new Map<string, AttendanceDay>();
  const holidays = new Map<IsoDate, string>();
  if (dates.length === 0) return { days, holidays };
  const sorted = ascendingDates(dates);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const wanted = new Set(dates);
  const perDate = MAX_SITE_EMPLOYEES * 2;
  const span = inclusiveDayCount(first, last);
  const [rows, siteHolidays] = await Promise.all([
    ctx.tenantDb
      .byIndex<AttendanceDay>(
        "hrAttendanceDays",
        "by_orgId_warehouseId_businessDate",
        [{ field: "warehouseId", value: warehouseId }],
        {
          field: "businessDate",
          lower: { value: first, inclusive: true },
          upper: { value: last, inclusive: true },
        },
      )
      .all(Math.min(perDate * span, TENANT_INDEX_MAX_BATCH_SIZE)),
    holidaysInRange(ctx, warehouseId, first, last),
  ]);
  const perDateCount = new Map<IsoDate, number>();
  for (const row of rows) {
    const date = row.businessDate;
    if (!wanted.has(date)) continue;
    const seen = (perDateCount.get(date) ?? 0) + 1;
    if (seen > perDate)
      throw new TenantDbError("CAPACITY_DATA_LIMIT", ctx.requestId);
    perDateCount.set(date, seen);
    days.set(`${row.employeeId}:${date}`, row);
  }
  for (const [date, name] of siteHolidays)
    if (wanted.has(date)) holidays.set(date, name);
  return { days, holidays };
}

/** Atomic policy/audience limit applies to active employees on active sites on the effective date.
 * Page through equal hire dates by employee code, which is unique per tenant. */
export async function eligibleEmployees(
  ctx: TenantFunctionContext,
  date: string,
  limit: number,
  warehouseId?: string,
) {
  const activeSites = new Map<string, boolean>();
  const siteActive = async (id: string) => {
    const cached = activeSites.get(id);
    if (cached !== undefined) return cached;
    const site = await ctx.tenantDb.get<Doc<"warehouses">>("warehouses", id);
    const active = site?.status === "ACTIVE";
    activeSites.set(id, active);
    return active;
  };
  if (warehouseId !== undefined && !(await siteActive(warehouseId))) return [];
  const scope = warehouseId
    ? [{ field: "warehouseId", value: warehouseId }]
    : [];
  const prefix = [...scope, { field: "status", value: "ACTIVE" }];
  const index = warehouseId
    ? "by_orgId_warehouseId_status_employmentStartDate_code"
    : "by_orgId_status_employmentStartDate_code";
  const result: Employee[] = [];
  const include = async (rows: readonly Employee[]) => {
    for (const employee of rows) {
      if (
        isEmployedOn(employmentOf(employee), date) &&
        (warehouseId !== undefined || (await siteActive(employee.warehouseId)))
      )
        result.push(employee);
      if (result.length > limit) return false;
    }
    return true;
  };
  let upper = { value: date, inclusive: true };
  for (;;) {
    const rows = await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", index, prefix, {
        field: "employmentStartDate",
        upper,
      })
      .take(100, "desc");
    if (!(await include(rows))) return null;
    if (rows.length < 100) break;
    const last = rows[rows.length - 1]!;
    let code = last.code;
    for (;;) {
      const sameDate = await ctx.tenantDb
        .byIndex<Employee>(
          "hrEmployees",
          index,
          [
            ...prefix,
            { field: "employmentStartDate", value: last.employmentStartDate },
          ],
          { field: "code", upper: { value: code, inclusive: false } },
        )
        .take(100, "desc");
      if (!(await include(sameDate))) return null;
      if (sameDate.length < 100) break;
      code = sameDate[sameDate.length - 1]!.code;
    }
    upper = { value: last.employmentStartDate, inclusive: false };
  }
  return result.sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
  );
}

/** Site employees employed at any point of the range, or null over the bound. */
export const employedInRange = (
  employee: Employee,
  startDate: IsoDate,
  endDate: IsoDate,
) => isEmployedInRange(employmentOf(employee), startDate, endDate);

export interface EmployeeScanBudget {
  remaining: number;
}

/** A bounded complete index read: never report a partial period or queue. */
export async function employeesInRange(
  reader: TenantIndexReader<Employee>,
  startDate: IsoDate,
  endDate: IsoDate,
  limit: number,
  budget: EmployeeScanBudget = { remaining: MAX_HR_EMPLOYEE_SCAN },
): Promise<readonly Employee[] | null> {
  try {
    if (budget.remaining === 0)
      return (await reader.first()) === null ? [] : null;
    const rows = await reader.all(budget.remaining);
    budget.remaining -= rows.length;
    const employed = rows.filter((row) =>
      employedInRange(row, startDate, endDate),
    );
    return employed.length > limit ? null : employed;
  } catch (error) {
    if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
      return null;
    throw error;
  }
}

/**
 * `employeesInRange` over one site, read in code-ordered chunks so that a site
 * with more than `limit` employed rows is refused (null) as soon as the
 * `limit + 1`-th is seen, instead of after reading the whole workforce. The
 * answer equals `employeesInRange` on the complete site range: the employed
 * rows in index order, or null when there are more than `limit` of them or
 * more rows than the budget allows.
 */
export async function siteEmployeesInRange(
  ctx: TenantFunctionContext,
  warehouseId: string,
  startDate: IsoDate,
  endDate: IsoDate,
  limit: number,
  budget: EmployeeScanBudget = { remaining: MAX_HR_EMPLOYEE_SCAN },
): Promise<readonly Employee[] | null> {
  const site = [{ field: "warehouseId", value: warehouseId }] as const;
  const whole = () =>
    employeesInRange(
      ctx.tenantDb.byIndex<Employee>(
        "hrEmployees",
        "by_orgId_warehouseId_code",
        [...site],
      ),
      startDate,
      endDate,
      limit,
      budget,
    );
  const employed: Employee[] = [];
  // Rows already read at the current lower bound's code (ties share a code).
  let after: { code: string; ids: Set<string> } | undefined;
  let consumed = 0;
  for (;;) {
    const seen = after?.ids.size ?? 0;
    const want = Math.min(
      TENANT_INDEX_MAX_PAGE_SIZE,
      seen + budget.remaining - consumed + 1,
    );
    // So many rows share one code that a chunk cannot move past them.
    if (want <= seen) return await whole();
    const rows = await ctx.tenantDb
      .byIndex<Employee>(
        "hrEmployees",
        "by_orgId_warehouseId_code",
        [...site],
        after
          ? {
              field: "code",
              lower: { value: after.code, inclusive: true },
            }
          : undefined,
      )
      .take(want);
    const fresh = after
      ? rows.filter(
          (row) => !(row.code === after!.code && after!.ids.has(row._id)),
        )
      : rows;
    if (consumed + fresh.length > budget.remaining) {
      budget.remaining = 0;
      return null;
    }
    consumed += fresh.length;
    for (const row of fresh)
      if (employedInRange(row, startDate, endDate)) employed.push(row);
    if (employed.length > limit) {
      budget.remaining -= consumed;
      return null;
    }
    if (rows.length < want) {
      budget.remaining -= consumed;
      return employed;
    }
    if (!fresh.length) return await whole();
    const last = fresh.at(-1)!;
    after = {
      code: last.code,
      ids: new Set([
        ...(after?.code === last.code ? after.ids : []),
        ...fresh.filter((row) => row.code === last.code).map((row) => row._id),
      ]),
    };
  }
}

export async function sitePeriods(
  ctx: TenantFunctionContext,
  warehouseId: string,
): Promise<readonly Doc<"hrPeriods">[]> {
  return await ctx.tenantDb
    .byIndex<Doc<"hrPeriods">>("hrPeriods", "by_orgId_warehouseId_startDate", [
      { field: "warehouseId", value: warehouseId },
    ])
    .all(MAX_SITE_PERIODS);
}

/**
 * Site periods that end on or after `date`, one checked index range. Legacy
 * imports may violate period length and non-overlap invariants, so callers
 * filter starts themselves; reading every period ending later is exact for
 * any data, and fails (never truncates) beyond `MAX_SITE_PERIODS`.
 */
export async function sitePeriodsEndingFrom(
  ctx: TenantFunctionContext,
  warehouseId: string,
  date: IsoDate,
): Promise<readonly Doc<"hrPeriods">[]> {
  return await ctx.tenantDb
    .byIndex<Doc<"hrPeriods">>(
      "hrPeriods",
      "by_orgId_warehouseId_endDate",
      [{ field: "warehouseId", value: warehouseId }],
      { field: "endDate", lower: { value: date, inclusive: true } },
    )
    .all(MAX_SITE_PERIODS);
}

/**
 * A closed or closing period covering this site date, which no normal write
 * may change. A CLOSING period is frozen too: its staged close reads a
 * consistent snapshot. Writers refuse with `periodLockCode`.
 */
export async function closedPeriodCovering(
  ctx: TenantFunctionContext,
  warehouseId: string,
  date: IsoDate,
): Promise<Doc<"hrPeriods"> | null> {
  return periodCovering(
    await sitePeriodsEndingFrom(ctx, warehouseId, date),
    date,
  );
}

function periodCovering(periods: readonly Doc<"hrPeriods">[], date: IsoDate) {
  return (
    periods.find(
      (period) =>
        period.status !== "DRAFT" &&
        compareDates(period.startDate, date) <= 0 &&
        compareDates(date, period.endDate) <= 0,
    ) ?? null
  );
}

/** Holiday edits may change closed history's source calendar, but never a
 * live staged close. Legacy overlapping CLOSED rows must not hide its lock.
 */
export async function closingPeriodCovering(
  ctx: TenantFunctionContext,
  warehouseId: string,
  date: IsoDate,
): Promise<Doc<"hrPeriods"> | null> {
  const periods = await sitePeriodsEndingFrom(ctx, warehouseId, date);
  return (
    periods.find(
      (period) =>
        period.status === "CLOSING" &&
        compareDates(period.startDate, date) <= 0 &&
        compareDates(date, period.endDate) <= 0,
    ) ?? null
  );
}

/** The refusal code for a write on a frozen site date, or null when open. */
export async function periodLockCode(
  ctx: TenantFunctionContext,
  warehouseId: string,
  date: IsoDate,
): Promise<"HR_PERIOD_CLOSED" | "HR_PERIOD_CLOSING" | null> {
  const period = await closedPeriodCovering(ctx, warehouseId, date);
  if (period === null) return null;
  return period.status === "CLOSING" ? "HR_PERIOD_CLOSING" : "HR_PERIOD_CLOSED";
}

/**
 * Reuse one end-date-bounded read while checking a command's dates in their
 * original order. Load lazily so an earlier employment/attendance refusal still
 * wins. If an unsorted request's combined range exceeds the existing cap,
 * fall back to per-date reads so a later first date can still refuse before
 * reaching the oversized earlier history. Keep this reader local to an
 * execution that does not change periods.
 */
export function periodLockReader(
  ctx: TenantFunctionContext,
  warehouseId: string,
  dates: readonly IsoDate[],
) {
  const from = dates.reduce<IsoDate | undefined>(
    (earliest, date) =>
      earliest === undefined || date < earliest ? date : earliest,
    undefined,
  );
  let periods: Promise<readonly Doc<"hrPeriods">[] | null> | undefined;
  return async (
    date: IsoDate,
  ): Promise<"HR_PERIOD_CLOSED" | "HR_PERIOD_CLOSING" | null> => {
    periods ??= sitePeriodsEndingFrom(ctx, warehouseId, from ?? date).catch(
      (error: unknown) => {
        if (
          from !== undefined &&
          from < date &&
          error instanceof TenantDbError &&
          error.code === "CAPACITY_DATA_LIMIT"
        )
          return null;
        throw error;
      },
    );
    const loaded = await periods;
    if (loaded === null) return periodLockCode(ctx, warehouseId, date);
    const period = periodCovering(loaded, date);
    if (period === null) return null;
    return period.status === "CLOSING"
      ? "HR_PERIOD_CLOSING"
      : "HR_PERIOD_CLOSED";
  };
}

/** A site period whose staged close is in progress, if any. */
export async function closingPeriodAt(
  ctx: TenantFunctionContext,
  warehouseId: string,
): Promise<Doc<"hrPeriods"> | null> {
  return await ctx.tenantDb
    .byIndex<Doc<"hrPeriods">>("hrPeriods", "by_orgId_warehouseId_status", [
      { field: "warehouseId", value: warehouseId },
      { field: "status", value: "CLOSING" },
    ])
    .first();
}

/* Command envelope --------------------------------------------------------- */

export interface AuditChange {
  readonly field: string;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

export const diff = (
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
) =>
  Object.keys(after)
    .filter(
      (key) => JSON.stringify(before?.[key]) !== JSON.stringify(after[key]),
    )
    .map((key) => ({
      field: key,
      ...(before?.[key] === undefined
        ? {}
        : { from: JSON.stringify(before[key]) }),
      ...(after[key] === undefined ? {} : { to: JSON.stringify(after[key]) }),
    }));

export interface CommandSuccess<Extra> {
  readonly documentId: string;
  readonly extra?: Extra;
  readonly changes?: readonly AuditChange[];
  readonly warehouseId?: Id<"warehouses"> | undefined;
}

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
export const validHrRequestId = (requestId: string) =>
  REQUEST_ID.test(requestId);

/** Actor-scoped durable cancellation records share the tenant-owned ledger. */
export const hrRequestFenceOperation = (
  operation: string,
  actorUserId: string,
) => `hr.request.fence:${actorUserId}:${operation}`;

const compactChanges = (changes: readonly AuditChange[]) =>
  changes.slice(0, 40).map((change) => ({
    field: change.field.slice(0, 80),
    ...(change.from === undefined ? {} : { from: change.from.slice(0, 300) }),
    ...(change.to === undefined ? {} : { to: change.to.slice(0, 300) }),
  }));

/**
 * Run one HR write exactly once per (operation, request ID).
 *
 * The fingerprint covers the arguments and the actor, so a reused request ID
 * with a different payload or a different user is rejected, while the same
 * retry replays the saved result. Refusals are returned (not thrown) so the
 * authorization audit row and this command's DENIED audit row both persist.
 */
export async function hrCommand<Extra extends Record<string, unknown>>(
  ctx: TenantFunctionContext,
  input: {
    readonly operation: string;
    readonly requestId: string;
    readonly payload: Record<string, unknown>;
    readonly table: TenantTableName;
    readonly warehouseId?: Id<"warehouses"> | undefined;
    readonly run: () => Promise<Refusal | CommandSuccess<Extra>>;
    /** Rebuild the saved answer; a refusal when current access forbids it. */
    readonly replay?: (documentId: string) => Promise<Extra | Refusal | null>;
  },
): Promise<
  | Refusal
  | ({ written: true; documentId: string; replayed: boolean } & Partial<Extra>)
> {
  const actorUserId = ctx.tenant.actor._id;
  if (!REQUEST_ID.test(input.requestId))
    return fail("REQUEST_IDENTITY_INVALID", "requestId");
  const fence = await ctx.tenantDb
    .byIndex<Doc<"idempotencyRecords">>(
      "idempotencyRecords",
      "by_orgId_operation_requestId",
      [
        {
          field: "operation",
          value: hrRequestFenceOperation(input.operation, actorUserId),
        },
        { field: "requestId", value: input.requestId },
      ],
    )
    .unique();
  if (fence !== null) return fail("REQUEST_RETIRED", "requestId");
  const hash = await fingerprintArguments({
    ...JSON.parse(JSON.stringify(input.payload)),
    requestId: input.requestId,
    actorUserId,
  });
  if (!hash.ok) return fail("REQUEST_IDENTITY_INVALID", "requestId");
  const decision = await checkIdempotency({
    tenantDb: ctx.tenantDb,
    operation: input.operation,
    requestId: input.requestId,
    requestHash: hash.value,
  });
  if (!decision.ok) return fail(decision.error.code, "requestId");
  if (decision.value.kind === "REPLAY") {
    const id = await verifiedResultIdentity(decision.value.record, input.table);
    if (id === null) return fail("REPLAY_RESULT_UNVERIFIABLE");
    // A command that answers with data must be able to rebuild it now, under
    // current access; otherwise a replay is refused rather than reported as
    // a success without its result.
    const extra = input.replay ? await input.replay(id) : null;
    if (isRefusal(extra)) return extra;
    if (input.replay !== undefined && extra === null)
      return fail("REPLAY_RESULT_UNAVAILABLE");
    return {
      written: true as const,
      documentId: id,
      replayed: true,
      ...(extra ?? {}),
    } as {
      written: true;
      documentId: string;
      replayed: boolean;
    } & Partial<Extra>;
  }

  const result = await input.run();
  const now = Date.now();
  const audit = {
    occurredAt: now,
    actorKind: "USER" as const,
    actorUserId,
    action: input.operation,
    permissionCode: ctx.permission.code,
    entityTable: input.table,
    requestId: input.requestId,
  };
  if (isRefusal(result)) {
    await ctx.tenantDb.insert("auditEvents", {
      ...audit,
      ...(input.warehouseId === undefined
        ? {}
        : { warehouseId: input.warehouseId }),
      outcome: "DENIED",
      changes: [{ field: "error", to: result.error.code }],
    });
    return result;
  }
  const warehouseId = result.warehouseId ?? input.warehouseId;
  await ctx.tenantDb.insert("auditEvents", {
    ...audit,
    entityId: result.documentId,
    ...(warehouseId === undefined ? {} : { warehouseId }),
    outcome: "ALLOWED",
    ...(result.changes === undefined || result.changes.length === 0
      ? {}
      : { changes: compactChanges(result.changes) }),
  });
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation: input.operation,
    requestId: input.requestId,
    requestHash: hash.value,
    resultRef: result.documentId,
    resultHash: await resultIdentityDigest(input.table, result.documentId),
    actorUserId,
    now,
  });
  return {
    written: true as const,
    documentId: result.documentId,
    replayed: false,
    ...(result.extra ?? {}),
  } as {
    written: true;
    documentId: string;
    replayed: boolean;
  } & Partial<Extra>;
}

/* Presentation ------------------------------------------------------------- */

type DefinedFields<Fields extends Record<string, unknown>> = {
  [
    Key in keyof Fields as undefined extends Fields[Key] ? never : Key
  ]: Fields[Key];
} & {
  [
    Key in keyof Fields as undefined extends Fields[Key] ? Key : never
  ]?: Exclude<Fields[Key], undefined>;
};

/** Match Convex object serialization for optional projection fields. */
export function definedFields<Fields extends Record<string, unknown>>(
  fields: Fields,
): DefinedFields<Fields> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as DefinedFields<Fields>;
}

export function planView(plan: DayPlan) {
  const shiftCode =
    plan.roster?.shiftCode === undefined
      ? {}
      : { shiftCode: plan.roster.shiftCode };
  return plan.kind === "SCHEDULED"
    ? {
        kind: plan.kind,
        startAt: plan.startAt,
        endAt: plan.endAt,
        startTime: plan.startTime,
        endTime: plan.endTime,
        endsNextDay: plan.endsNextDay,
        breakMinutes: plan.breakMinutes,
        ...shiftCode,
      }
    : {
        kind: plan.kind,
        reason: plan.reason,
        ...(plan.holidayName === undefined
          ? {}
          : { holidayName: plan.holidayName }),
      };
}

export type MemberNameCache = Map<string, Promise<string | null>>;

export async function memberName(
  ctx: TenantFunctionContext,
  userId: string | undefined,
  cache?: MemberNameCache,
): Promise<string | null> {
  if (userId === undefined) return null;
  let pending = cache?.get(userId);
  if (!pending) {
    // Name only: no membership-window evaluation, so labels never read the clock.
    pending = ctx.members.displayName(userId);
    cache?.set(userId, pending);
  }
  return await pending;
}

/** Find a recorded day that a narrower employment window would remove from payroll. */
export async function excludedAttendanceField(
  ctx: TenantFunctionContext,
  employee: Employee,
  start: string,
  end?: string,
) {
  const outside = (bound: "upper" | "lower", date: string) =>
    ctx.tenantDb
      .byIndex<AttendanceDay>(
        "hrAttendanceDays",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employee._id }],
        { field: "businessDate", [bound]: { value: date, inclusive: false } },
      )
      .first();
  if (start > employee.employmentStartDate && (await outside("upper", start)))
    return "employmentStartDate";
  if (
    end &&
    (!employee.employmentEndDate || end < employee.employmentEndDate) &&
    (await outside("lower", end))
  )
    return "employmentEndDate";
  return null;
}

/** Authoritative event bounds, read in the same transaction as employee writes. */
export async function employmentDateBounds(
  ctx: TenantFunctionContext,
  employee: Employee,
) {
  const events = () =>
    ctx.tenantDb.byIndex<Doc<"hrEmploymentEvents">>(
      "hrEmploymentEvents",
      "by_orgId_employeeId_effectiveDate",
      [{ field: "employeeId", value: employee._id }],
    );
  const [first, last] = await Promise.all([
    events().take(1, "asc"),
    events().take(1, "desc"),
  ]);
  const dates = [
    first[0]?.effectiveDate,
    last[0]?.effectiveDate,
    employee.probationConfirmedDate,
    employee.separation?.lastWorkingDate,
  ]
    .filter((value): value is string => value !== undefined)
    .sort();
  return { first: dates[0], last: dates.at(-1) };
}
