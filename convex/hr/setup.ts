/**
 * HR administration: employee registry, schedules, site holidays and HR
 * access grants. All functions require `hr.admin.manage`; every referenced
 * site, member and supervisor is re-validated against the active organization
 * and the administrator's site scope.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import type { OrganizationMember } from "../lib/memberDirectory";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { foreignOpenBlocker } from "./intervalIntegrity";
import { isIsoDate } from "../model/hr/calendar";
import { MAX_NAME_LENGTH, validateEmployeeDraft } from "../model/hr/employee";
import { employeeOrgFields } from "./schema/org";
import {
  employmentState,
  separationPreserved,
  replaceEmploymentBounds,
  validateEmploymentChronology,
  type EmploymentState,
} from "../model/hr/lifecycle";
import { validateEmployeeOrgReferences } from "./org";
import { employmentDateBounds, excludedAttendanceField } from "./shared";
import { annualPeriod } from "../model/hr/policy";
import { validateSchedule } from "../model/hr/schedule";
import {
  HR_MAX_CHUNK,
  containsSearch,
  hrListInput,
  hrPageArgs,
  hrScanPage,
  staticLanes,
  type HrLaneSource,
  type HrPageSize,
} from "./pagination";
import { MAX_HOLIDAY_YEAR, MIN_HOLIDAY_YEAR } from "./self";
import {
  authorizedSiteLanes,
  closingPeriodCovering,
  closingPeriodAt,
  type Employee,
  employeeReviewIdentities,
  fail,
  diff,
  hrCommand,
  inScope,
  MAX_SITE_EMPLOYEES,
  memberName,
  reviewedByActor,
  scopedSites,
  siteAllowed,
  siteOf,
  type SiteOrder,
  siteResolver,
  siteScope,
  type SiteScope,
} from "./shared";

const ADMIN = HR_PERMISSION.adminManage;
const MAX_MEMBERS = 200;
const MAX_SITE_HOLIDAYS = 99;
const GRANTABLE_ROLES = ["HR_EMPLOYEE", "HR_SUPERVISOR"] as const;

const scheduleValidator = v.object({
  workDays: v.array(v.number()),
  startTime: v.string(),
  endTime: v.string(),
  endsNextDay: v.boolean(),
  breakMinutes: v.number(),
});

type HrAccessCache = Map<string, Promise<boolean | undefined>>;

/**
 * Whether an active member's own active roles grant one HR permission, the
 * same rule `grantedPermissionsAmong` applies to the actor. Display only:
 * it lets HR administrators (who already see every member's HR roles in
 * Settings) notice a linked account or supervisor who still lacks access.
 * It grants nothing; every HR function re-authorizes its caller. Undefined
 * for a missing or inactive member, whose state the registry reports
 * separately.
 */
async function memberHoldsHr(
  ctx: TenantFunctionContext,
  userId: Id<"users"> | undefined,
  code: string,
  cache: HrAccessCache,
): Promise<boolean | undefined> {
  if (userId === undefined) return undefined;
  const key = `${userId}:${code}`;
  let entry = cache.get(key);
  if (entry === undefined) {
    entry = (async () => {
      const member = await ctx.members.get(userId);
      if (member === null || !member.active) return undefined;
      const grants = await ctx.tenantDb
        .byIndex<Doc<"membershipRoles">>(
          "membershipRoles",
          "by_orgId_membershipId_roleId",
          [{ field: "membershipId", value: member.membershipId }],
        )
        .take(MEMBERSHIP_ROLE_LIMIT);
      for (const grant of grants) {
        if (grant.membershipId !== member.membershipId) continue;
        const role = await ctx.tenantDb.get<Doc<"roles">>(
          "roles",
          grant.roleId,
        );
        if (role === null || role.status !== "ACTIVE") continue;
        const row = await ctx.tenantDb
          .byIndex<Doc<"rolePermissions">>(
            "rolePermissions",
            "by_orgId_roleId_permissionCode",
            [
              { field: "roleId", value: role._id },
              { field: "permissionCode", value: code },
            ],
          )
          .unique();
        if (row?.permissionCode === code) return true;
      }
      return false;
    })();
    cache.set(key, entry);
  }
  return await entry;
}

/** One employee as the registry and the editor show it. */
async function employeeItem(
  ctx: TenantFunctionContext,
  employee: Employee,
  site: Doc<"warehouses">,
  names: Map<string, string | null>,
  access: HrAccessCache = new Map(),
) {
  const member =
    employee.userId === undefined
      ? null
      : await ctx.members.get(employee.userId);
  // `false` only when an active member lacks the HR role this link needs.
  const linkedSelfAccess = await memberHoldsHr(
    ctx,
    employee.userId,
    HR_PERMISSION.selfAccess,
    access,
  );
  const supervisorReviewAccess = await memberHoldsHr(
    ctx,
    employee.supervisorUserId,
    HR_PERMISSION.teamReview,
    access,
  );
  const [branch, department, position, level] = await Promise.all([
    employee.branchId
      ? ctx.tenantDb.get<Doc<"hrBranches">>("hrBranches", employee.branchId)
      : null,
    employee.departmentId
      ? ctx.tenantDb.get<Doc<"hrDepartments">>(
          "hrDepartments",
          employee.departmentId,
        )
      : null,
    employee.positionId
      ? ctx.tenantDb.get<Doc<"hrPositions">>("hrPositions", employee.positionId)
      : null,
    employee.levelId
      ? ctx.tenantDb.get<Doc<"hrPositionLevels">>(
          "hrPositionLevels",
          employee.levelId,
        )
      : null,
  ]);
  return {
    id: employee._id,
    code: employee.code,
    displayName: employee.displayName,
    status: employee.status,
    siteId: site._id,
    siteCode: site.code,
    linkedUserId: employee.userId,
    linkedName: member?.displayName,
    linkedActive: member?.active ?? false,
    ...(linkedSelfAccess === undefined ? {} : { linkedSelfAccess }),
    supervisorUserId: employee.supervisorUserId,
    supervisorName: await memberName(ctx, employee.supervisorUserId, names),
    ...(supervisorReviewAccess === undefined ? {} : { supervisorReviewAccess }),
    employmentStartDate: employee.employmentStartDate,
    leaveServiceStartDate: employee.leaveServiceStartDate,
    employmentEndDate: employee.employmentEndDate,
    branchId: employee.branchId,
    branchName: branch?.name,
    branchRevenueBranchNo: branch?.revenueBranchNo,
    branchSsoEmployerAccount: branch?.ssoEmployerAccount,
    departmentId: employee.departmentId,
    departmentName: department?.name,
    positionId: employee.positionId,
    positionName: position?.name,
    levelId: employee.levelId,
    levelName: level?.name,
    employmentType: employee.employmentType,
    probationEndDate: employee.probationEndDate,
    probationConfirmedDate: employee.probationConfirmedDate,
    employmentState: employmentState(employee),
    // The reason stays in the lifecycle history, outside the registry.
    ...(employee.separation === undefined
      ? {}
      : {
          separation: {
            type: employee.separation.type,
            lastWorkingDate: employee.separation.lastWorkingDate,
          },
        }),
    schedule: employee.schedule,
    version: employee.version,
  };
}

export const listEmployees = queryWithOrg({
  args: {
    warehouseId: v.optional(v.id("warehouses")),
    departmentId: v.optional(v.id("hrDepartments")),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const scope = await siteScope(ctx);
    const list = await scopedSites(ctx, scope);
    const sites = list.sites.filter(
      (site) => args.warehouseId === undefined || site._id === args.warehouseId,
    );
    const names = new Map<string, string | null>();
    const access: HrAccessCache = new Map();
    const items = [];
    let complete = list.complete;
    for (const site of sites) {
      const rows = await ctx.tenantDb
        .byIndex<Employee>("hrEmployees", "by_orgId_warehouseId_code", [
          { field: "warehouseId", value: site._id },
        ])
        .take(MAX_SITE_EMPLOYEES + 1);
      if (rows.length > MAX_SITE_EMPLOYEES) complete = false;
      for (const employee of rows.slice(0, MAX_SITE_EMPLOYEES))
        if (
          args.departmentId === undefined ||
          employee.departmentId === args.departmentId
        )
          items.push(await employeeItem(ctx, employee, site, names, access));
    }
    return {
      items,
      complete,
      sites: sites.map((site) => ({
        id: site._id,
        code: site.code,
        name: site.name,
      })),
    };
  },
});

/**
 * The employee registry, one cursor page at a time across every authorized
 * active site (site code, then employee code). Site, status and code/name
 * search apply before a page is filled, so a match anywhere in the
 * authorized registry is reachable; only the shown page is hydrated.
 * `sitesComplete: false` means the actor's site scope itself is bounded.
 */
export const employeesPage = queryWithOrg({
  args: {
    ...hrPageArgs,
    search: v.optional(v.string()),
    // A string, so a stale or edited URL answers SITE_UNAVAILABLE.
    warehouseId: v.optional(v.string()),
    /**
     * Omitted: current employees (everyone not offboarded). ACTIVE and
     * INACTIVE keep their stored-status meaning; PROBATION and FORMER
     * (resigned or terminated) follow the lifecycle; ALL includes everyone.
     */
    status: v.optional(
      v.union(
        v.literal("ACTIVE"),
        v.literal("INACTIVE"),
        v.literal("PROBATION"),
        v.literal("FORMER"),
        v.literal("ALL"),
      ),
    ),
    departmentId: v.optional(v.id("hrDepartments")),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const scope = await siteScope(ctx);
    const siteFor = siteResolver(ctx, scope, true);
    const byCode = (site: Doc<"warehouses">) => ({
      index: "by_orgId_warehouseId_code",
      equality: [{ field: "warehouseId", value: site._id }],
    });
    // A chosen site is authorized exactly, wherever it sorts; otherwise every
    // authorized site is read incrementally (no site-count cap).
    let lanes: HrLaneSource;
    let order: SiteOrder | "site" = "site";
    if (args.warehouseId !== undefined) {
      const site = await siteFor(args.warehouseId);
      if (site === null)
        return { ok: false as const, code: "SITE_UNAVAILABLE" };
      lanes = staticLanes([{ key: site._id, ...byCode(site) }]);
    } else {
      const all = await authorizedSiteLanes(ctx, scope, {
        activeOnly: true,
        lane: byCode,
      });
      lanes = all.source;
      order = all.order;
    }
    const names = new Map<string, string | null>();
    const access: HrAccessCache = new Map();
    // The default (current employees) excludes only offboarded records, which
    // are rare, so it keeps the unfiltered read size; matching still applies.
    const filtered =
      input.search !== "" ||
      args.status !== undefined ||
      args.departmentId !== undefined;
    const page = await hrScanPage<
      Employee,
      Awaited<ReturnType<typeof employeeItem>>
    >(ctx, {
      surface: "employees",
      criteria: {
        search: input.search,
        site: args.warehouseId ?? null,
        status: args.status ?? null,
        departmentId: args.departmentId ?? null,
        order,
      },
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrEmployees",
      lanes,
      chunk: filtered ? HR_MAX_CHUNK : input.pageSize,
      match: async (employee) =>
        (args.warehouseId === undefined ||
          employee.warehouseId === args.warehouseId) &&
        statusMatches(args.status, employee) &&
        (args.departmentId === undefined ||
          employee.departmentId === args.departmentId) &&
        containsSearch(input.search, employee.code, employee.displayName) &&
        (await siteFor(employee.warehouseId)) !== null,
      hydrate: async (employee) => {
        const site = await siteFor(employee.warehouseId);
        return site === null
          ? null
          : await employeeItem(ctx, employee, site, names, access);
      },
    });
    // Every authorized site is reachable, so the list itself is complete.
    return { ok: true as const, ...page, sitesComplete: true };
  },
});

/** Whether an employee belongs to a registry status filter. */
function statusMatches(
  filter: "ACTIVE" | "INACTIVE" | "PROBATION" | "FORMER" | "ALL" | undefined,
  employee: Employee,
): boolean {
  const state: EmploymentState = employmentState(employee);
  const former = state === "RESIGNED" || state === "TERMINATED";
  switch (filter) {
    case undefined:
      return !former;
    case "ALL":
      return true;
    case "FORMER":
      return former;
    case "PROBATION":
      return state === "PROBATION";
    default:
      return employee.status === filter;
  }
}

/**
 * One employee for the editor by ID, independent of the bounded registry
 * list, so a deep link opens a record beyond its first page. The ID is a
 * string so a malformed link answers NOT_FOUND instead of throwing.
 */
export const employee = queryWithOrg({
  args: { employeeId: v.string() },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const record = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      args.employeeId,
    );
    const scope = await siteScope(ctx);
    if (record === null || !(await siteAllowed(ctx, scope, record.warehouseId)))
      return { ok: false as const, code: "NOT_FOUND" };
    const site = await ctx.tenantDb.get<Doc<"warehouses">>(
      "warehouses",
      record.warehouseId,
    );
    // The registry lists active sites only; the editor follows the same rule.
    if (site === null || site.status !== "ACTIVE")
      return { ok: false as const, code: "NOT_FOUND" };
    const bounds = await employmentDateBounds(ctx, record);
    return {
      ok: true as const,
      employee: {
        ...(await employeeItem(ctx, record, site, new Map())),
        employmentIntervals: record.employmentIntervals,
        firstEffectiveDate: bounds.first,
        latestEffectiveDate: bounds.last,
      },
    };
  },
});

export const employeeHistory = queryWithOrg({
  args: { employeeId: v.id("hrEmployees") },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      args.employeeId,
    );
    if (
      employee === null ||
      !inScope(await siteScope(ctx), employee.warehouseId)
    )
      return { ok: false as const, code: "NOT_FOUND" };
    const rows = await ctx.tenantDb
      .byIndex<Doc<"auditEvents">>(
        "auditEvents",
        "by_orgId_entityTable_entityId_occurredAt",
        [
          { field: "entityTable", value: "hrEmployees" },
          { field: "entityId", value: employee._id },
        ],
      )
      .page({ limit: 20, order: "desc" });
    const names = new Map<string, string | null>();
    return {
      ok: true as const,
      // The newest 20 changes; older ones are reported, not silently dropped.
      complete: rows.isDone,
      items: await Promise.all(
        rows.page
          .filter(
            (row) =>
              row.outcome === "ALLOWED" &&
              row.action === "hr.employee.save" &&
              (row.changes?.length ?? 0) > 0,
          )
          .map(async (row) => ({
            at: row.occurredAt,
            action: row.action,
            actorName: await memberName(ctx, row.actorUserId, names),
            changes: row.changes ?? [],
          })),
      ),
    };
  },
});

/**
 * Every saved change of one employee, newest first, a page at a time.
 * Denied attempts and saves without changes are skipped before paging, so
 * a page is never shortened by them and older changes stay reachable.
 */
export const employeeHistoryPage = queryWithOrg({
  args: { ...hrPageArgs, employeeId: v.string() },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      args.employeeId,
    );
    if (
      employee === null ||
      !(await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
    )
      return { ok: false as const, code: "NOT_FOUND" };
    const names = new Map<string, string | null>();
    const page = await hrScanPage(ctx, {
      surface: "employee-history",
      criteria: { employeeId: employee._id },
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "auditEvents",
      lanes: [
        {
          key: employee._id,
          index: "by_orgId_entityTable_entityId_occurredAt",
          equality: [
            { field: "entityTable", value: "hrEmployees" },
            { field: "entityId", value: employee._id },
          ],
          order: "desc",
        },
      ],
      chunk: 50,
      match: (row: Doc<"auditEvents">) =>
        row.entityTable === "hrEmployees" &&
        row.entityId === employee._id &&
        row.outcome === "ALLOWED" &&
        row.action === "hr.employee.save" &&
        (row.changes?.length ?? 0) > 0,
      hydrate: async (row) => ({
        id: row._id,
        at: row.occurredAt,
        action: row.action,
        actorName: await memberName(ctx, row.actorUserId, names),
        changes: row.changes ?? [],
      }),
    });
    return { ok: true as const, ...page };
  },
});

/** A member option, with an employee link only inside the actor's scope. */
async function memberOption(
  ctx: TenantFunctionContext,
  member: { readonly userId: string; readonly displayName: string },
  scope: SiteScope,
  grants: Map<string, Promise<boolean>>,
) {
  const linked = await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
      { field: "userId", value: member.userId },
    ])
    .unique();
  // Link details only inside the actor's exact site scope.
  const visible =
    linked !== null &&
    (await siteAllowed(ctx, scope, linked.warehouseId, grants));
  return {
    userId: member.userId,
    displayName: member.displayName,
    linked: linked !== null,
    ...(visible
      ? { linkedEmployeeId: linked._id, linkedEmployeeCode: linked.code }
      : {}),
  };
}

/**
 * Active members for one page of a searchable picker or access list. The
 * membership index is traversed in account order; the display name search
 * covers every active member, not only a first bounded read.
 */
async function activeMembersPage<Row extends { readonly displayName: string }>(
  ctx: TenantFunctionContext,
  args: {
    readonly cursor?: string | undefined;
    readonly scanCursor?: string | undefined;
  },
  input: { readonly pageSize: HrPageSize; readonly search: string },
  surface: string,
  hydrate: (member: OrganizationMember) => Promise<Row>,
) {
  const members = new Map<string, OrganizationMember | null>();
  const memberOf = async (userId: string) => {
    if (!members.has(userId))
      members.set(userId, await ctx.members.get(userId));
    return members.get(userId) ?? null;
  };
  const page = await hrScanPage(ctx, {
    surface,
    criteria: { search: input.search },
    pageSize: input.pageSize,
    cursor: args.cursor,
    scanCursor: args.scanCursor,
    table: "memberships",
    lanes: [
      {
        key: "ACTIVE",
        index: "by_orgId_status_userId",
        equality: [{ field: "status", value: "ACTIVE" }],
      },
    ],
    chunk: input.search === "" ? input.pageSize : HR_MAX_CHUNK,
    match: async (membership: Doc<"memberships">) => {
      if (membership.status !== "ACTIVE") return false;
      const member = await memberOf(membership.userId);
      return (
        member !== null &&
        member.active &&
        containsSearch(input.search, member.displayName)
      );
    },
    hydrate: async (membership) => {
      const member = await memberOf(membership.userId);
      return member === null ? null : await hydrate(member);
    },
  });
  // Account order across pages; names read alphabetically within a page.
  return {
    ...page,
    page: [...page.page].sort((a, b) =>
      a.displayName.localeCompare(b.displayName),
    ),
  };
}

/** Account and supervisor choices for the employee editor, searchable and paged. */
export const memberOptionsPage = queryWithOrg({
  args: { ...hrPageArgs, search: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const scope = await siteScope(ctx);
    const grants = new Map<string, Promise<boolean>>();
    const page = await activeMembersPage(
      ctx,
      args,
      input,
      "member-options",
      (member) => memberOption(ctx, member, scope, grants),
    );
    return { ok: true as const, ...page };
  },
});

export const memberOptions = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees" },
  handler: async (ctx) => {
    const members = await ctx.members.listActive(MAX_MEMBERS);
    if (members === null) return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const scope = await siteScope(ctx);
    const items = [];
    for (const member of members) {
      const linked = await ctx.tenantDb
        .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
          { field: "userId", value: member.userId },
        ])
        .unique();
      // Account names stay selectable (account and supervisor pickers). A
      // link outside the administrator's site scope is reported only as
      // `linked: true`: no employee ID, code or site leaves the scope.
      // `saveEmployee` still enforces one employee per account.
      const visible = linked !== null && inScope(scope, linked.warehouseId);
      items.push({
        userId: member.userId,
        displayName: member.displayName,
        linked: linked !== null,
        ...(visible
          ? { linkedEmployeeId: linked._id, linkedEmployeeCode: linked.code }
          : {}),
      });
    }
    items.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return { ok: true as const, items };
  },
});

export const saveEmployee = mutationWithOrg({
  args: {
    ...employeeOrgFields,
    // Modern callers replace this complete six-field group; legacy omission
    // preserves each saved value while still accepting supplied updates.
    replaceOrgFields: v.optional(v.literal(true)),
    requestId: v.string(),
    employeeId: v.optional(v.id("hrEmployees")),
    expectedVersion: v.optional(v.number()),
    warehouseId: v.id("warehouses"),
    code: v.string(),
    displayName: v.string(),
    userId: v.optional(v.id("users")),
    supervisorUserId: v.optional(v.id("users")),
    employmentStartDate: v.string(),
    preserveLeaveAnniversary: v.optional(v.literal(true)),
    employmentEndDate: v.optional(v.string()),
    status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
    schedule: v.optional(scheduleValidator),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrEmployees", id: (args) => args.employeeId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.employee.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrEmployees",
      warehouseId: args.warehouseId,
      run: async () => {
        const draft = validateEmployeeDraft(args);
        if (!draft.ok) return fail(draft.error.code, draft.error.field);
        let schedule = undefined;
        if (args.schedule !== undefined) {
          const valid = validateSchedule(args.schedule);
          if (!valid.ok)
            return fail(
              valid.error.code,
              "field" in valid.error ? valid.error.field : "schedule",
            );
          schedule = {
            workDays: [...valid.value.workDays],
            startTime: valid.value.startTime,
            endTime: valid.value.endTime,
            endsNextDay: valid.value.endsNextDay,
            breakMinutes: valid.value.breakMinutes,
          };
        }
        const scope = await siteScope(ctx);
        const site = await siteOf(ctx, scope, args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");

        const before =
          args.employeeId === undefined
            ? null
            : await ctx.tenantDb.get<Employee>("hrEmployees", args.employeeId);
        if (args.employeeId !== undefined) {
          if (
            before === null ||
            !(await siteAllowed(ctx, scope, before.warehouseId))
          )
            return fail("NOT_FOUND", "employeeId");
          if (before.version !== args.expectedVersion)
            return fail("EMPLOYEE_STALE");
          if (before.warehouseId !== args.warehouseId) {
            const [recorded, activeLeave, frozenPeriod] = await Promise.all([
              ctx.tenantDb
                .byIndex<Doc<"hrAttendanceDays">>(
                  "hrAttendanceDays",
                  "by_orgId_employeeId_businessDate",
                  [{ field: "employeeId", value: before._id }],
                )
                .first(),
              ctx.tenantDb
                .byIndex<Doc<"hrLeaveDayClaims">>(
                  "hrLeaveDayClaims",
                  "by_orgId_employeeId_businessDate",
                  [{ field: "employeeId", value: before._id }],
                )
                .first(),
              ctx.tenantDb
                .byIndex<Doc<"hrPeriodRows">>(
                  "hrPeriodRows",
                  "by_orgId_employeeId_businessDate",
                  [{ field: "employeeId", value: before._id }],
                )
                .first(),
            ]);
            if (
              recorded !== null ||
              activeLeave !== null ||
              frozenPeriod !== null
            )
              return fail("EMPLOYEE_SITE_LOCKED", "warehouseId");
          }
        }

        // An offboarded record stays INACTIVE with its last working day
        // until it is reinstated through the lifecycle.
        if (before !== null && !separationPreserved(before, args))
          return fail(
            "EMPLOYEE_SEPARATED",
            args.status === "INACTIVE" ? "employmentEndDate" : "status",
          );

        // A staged close reads the roster in code order from one snapshot:
        // no employee of its site may change until it publishes or cancels.
        for (const warehouseId of new Set([
          site._id,
          ...(before === null ? [] : [before.warehouseId]),
        ]))
          if ((await closingPeriodAt(ctx, warehouseId)) !== null)
            return fail("HR_PERIOD_CLOSING", "warehouseId");

        const sameCode = await ctx.tenantDb
          .byIndex<Employee>("hrEmployees", "by_orgId_code", [
            { field: "code", value: draft.value.code },
          ])
          .unique();
        if (sameCode !== null && sameCode._id !== before?._id)
          return fail("EMPLOYEE_CODE_TAKEN", "code");

        const orgFields = {
          branchId:
            args.branchId ??
            (args.replaceOrgFields ? undefined : before?.branchId),
          departmentId:
            args.departmentId ??
            (args.replaceOrgFields ? undefined : before?.departmentId),
          positionId:
            args.positionId ??
            (args.replaceOrgFields ? undefined : before?.positionId),
          levelId:
            args.levelId ??
            (args.replaceOrgFields ? undefined : before?.levelId),
          employmentType:
            args.employmentType ??
            (args.replaceOrgFields ? undefined : before?.employmentType),
          probationEndDate:
            args.probationEndDate ??
            (args.replaceOrgFields ? undefined : before?.probationEndDate),
        };
        // Validate the same effective values we persist, including retained
        // probation dates and tenant/current-inactive reference constraints.
        const effectiveDraft = validateEmployeeDraft({ ...args, ...orgFields });
        if (!effectiveDraft.ok)
          return fail(effectiveDraft.error.code, effectiveDraft.error.field);
        if (before !== null) {
          const invalidDates = validateEmploymentChronology(
            before,
            { ...args, ...orgFields },
            await employmentDateBounds(ctx, before),
          );
          if (invalidDates) return fail(invalidDates.code, invalidDates.field);
          const excluded = await excludedAttendanceField(
            ctx,
            before,
            args.employmentStartDate,
            args.employmentEndDate,
          );
          if (excluded) return fail("EMPLOYMENT_EXCLUDES_ATTENDANCE", excluded);
        }
        const invalidOrg = await validateEmployeeOrgReferences(
          ctx,
          { ...args, ...orgFields },
          before,
        );
        if (invalidOrg) return invalidOrg;

        if (before?.userId !== args.userId && before?.userId) {
          const open = await ctx.tenantDb
            .byIndex("hrAttendanceDays", "by_orgId_employeeId_open", [
              { field: "employeeId", value: before._id },
              { field: "open", value: true },
            ])
            .first();
          if (open) return fail("HR_LINK_OPEN_PUNCH", "userId");
        }
        if (args.userId !== undefined) {
          const member = await ctx.members.get(args.userId);
          if (member === null || !member.active)
            return fail("MEMBER_UNAVAILABLE", "userId");
          const linked = await ctx.tenantDb
            .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
              { field: "userId", value: args.userId },
            ])
            .unique();
          if (linked !== null && linked._id !== before?._id)
            return fail("MEMBER_ALREADY_LINKED", "userId");
          if (before?.userId !== args.userId) {
            const conflict = await foreignOpenBlocker(
              ctx,
              before?._id,
              args.userId,
            );
            if (conflict) return fail(conflict, "userId");
          }
        }
        if (args.supervisorUserId !== undefined) {
          const supervisor = await ctx.members.get(args.supervisorUserId);
          if (supervisor === null || !supervisor.active)
            return fail("SUPERVISOR_UNAVAILABLE", "supervisorUserId");
        }

        const identities =
          before === null
            ? new Set<Id<"users">>()
            : await employeeReviewIdentities(ctx, before);
        if (identities === null) return fail("LIMIT_EXCEEDED", "userId");
        if (
          args.userId === ctx.tenant.actor._id &&
          !identities.has(args.userId) &&
          before !== null
        ) {
          const reviewed = await reviewedByActor(ctx, before);
          if (reviewed === null) return fail("LIMIT_EXCEEDED", "userId");
          if (reviewed) return fail("EMPLOYEE_SELF_LINK_REVIEWED", "userId");
        }
        if (args.userId !== undefined) identities.add(args.userId);

        let leaveServiceStartDate = before?.leaveServiceStartDate;
        if (
          before &&
          !leaveServiceStartDate &&
          args.employmentStartDate !== before.employmentStartDate
        ) {
          const annualAccounts = await ctx.tenantDb
            .byIndex<Doc<"hrLeaveAccounts">>(
              "hrLeaveAccounts",
              "by_orgId_employeeId_type_periodStart",
              [
                { field: "employeeId", value: before._id },
                { field: "type", value: "ANNUAL" },
              ],
            )
            .all(1000);
          const affected = annualAccounts.some((account) => {
            const proposed = annualPeriod(
              args.employmentStartDate,
              account.asOf,
            );
            return (
              proposed.start !== account.periodStart ||
              proposed.end !== account.periodEnd ||
              proposed.eligible !==
                annualPeriod(before.employmentStartDate, account.asOf).eligible
            );
          });
          if (affected) {
            const establishedYearMatches = annualAccounts.every((account) => {
              const established = annualPeriod(
                before.employmentStartDate,
                account.asOf,
              );
              return (
                established.start === account.periodStart &&
                established.end === account.periodEnd
              );
            });
            if (!establishedYearMatches)
              return fail("LEAVE_PERIOD_OVERLAP", "employmentStartDate");
            if (!args.preserveLeaveAnniversary)
              return fail(
                "LEAVE_ANNIVERSARY_CONFIRMATION_REQUIRED",
                "employmentStartDate",
              );
            leaveServiceStartDate = before.employmentStartDate;
          }
        }
        const fields = {
          warehouseId: site._id,
          code: draft.value.code,
          displayName: draft.value.displayName,
          userId: args.userId,
          reviewExcludedUserIds: [...identities],
          supervisorUserId: args.supervisorUserId,
          employmentStartDate: args.employmentStartDate,
          ...(leaveServiceStartDate ? { leaveServiceStartDate } : {}),
          employmentEndDate: args.employmentEndDate,
          ...(before?.employmentIntervals === undefined
            ? {}
            : {
                employmentIntervals: replaceEmploymentBounds(
                  before,
                  args.employmentStartDate,
                  args.employmentEndDate,
                ),
              }),
          ...orgFields,
          status: args.status,
          schedule,
        };
        let transferLeaveAccounts: Doc<"hrLeaveAccounts">[] = [];
        if (before !== null && before.warehouseId !== site._id) {
          const accounts = await ctx.tenantDb
            .byIndex<Doc<"hrLeaveAccounts">>(
              "hrLeaveAccounts",
              "by_orgId_employeeId",
              [{ field: "employeeId", value: before._id }],
            )
            .all(1001);
          if (accounts.length > 1000)
            return fail("LIMIT_EXCEEDED", "warehouseId");
          transferLeaveAccounts = accounts.filter(
            (account) => account.warehouseId !== site._id,
          );
        }
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        let id: Id<"hrEmployees">;
        if (before === null) {
          id = (await ctx.tenantDb.insert("hrEmployees", {
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            updatedAt: now,
            updatedByUserId: actor,
          })) as Id<"hrEmployees">;
        } else {
          id = before._id;
          await ctx.tenantDb.patch("hrEmployees", before._id, {
            ...fields,
            version: before.version + 1,
            updatedAt: now,
            updatedByUserId: actor,
          });
          for (const account of transferLeaveAccounts) {
            await ctx.tenantDb.patch("hrLeaveAccounts", account._id, {
              warehouseId: site._id,
            });
          }
        }
        return {
          documentId: id,
          warehouseId: site._id,
          changes: diff(before as Record<string, unknown> | null, fields),
        };
      },
    }),
});

export const listHolidays = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) => {
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const rows = await ctx.tenantDb
      .byIndex<Doc<"hrHolidays">>("hrHolidays", "by_orgId_warehouseId_date", [
        { field: "warehouseId", value: site._id },
      ])
      .take(MAX_SITE_HOLIDAYS + 1, "desc");
    // Newest dates first; `complete: false` says older holidays exist.
    return {
      ok: true as const,
      complete: rows.length <= MAX_SITE_HOLIDAYS,
      items: rows
        .slice(0, MAX_SITE_HOLIDAYS)
        .map((row) => ({ id: row._id, date: row.date, name: row.name })),
    };
  },
});

/**
 * One site's holidays, newest date first, a page at a time; optionally one
 * calendar year. A year stops the read at the first earlier date.
 */
export const holidaysPage = queryWithOrg({
  args: {
    ...hrPageArgs,
    warehouseId: v.string(),
    year: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    if (
      args.year !== undefined &&
      (!Number.isInteger(args.year) ||
        args.year < MIN_HOLIDAY_YEAR ||
        args.year > MAX_HOLIDAY_YEAR)
    )
      return { ok: false as const, code: "YEAR_INVALID" };
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const year = args.year === undefined ? null : String(args.year);
    const page = await hrScanPage(ctx, {
      surface: "holidays",
      criteria: { site: site._id, year },
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrHolidays",
      lanes: [
        {
          key: site._id,
          index: "by_orgId_warehouseId_date",
          equality: [{ field: "warehouseId", value: site._id }],
          // A year is one checked date range: no other year is read.
          ...(year === null
            ? {}
            : {
                range: {
                  field: "date",
                  lower: { value: `${year}-01-01`, inclusive: true },
                  upper: { value: `${year}-12-31`, inclusive: true },
                },
              }),
          order: "desc",
        },
      ],
      chunk: input.pageSize,
      match: (row: Doc<"hrHolidays">) =>
        row.warehouseId === site._id &&
        (year === null || row.date.startsWith(`${year}-`)),
      hydrate: async (row) => ({ id: row._id, date: row.date, name: row.name }),
    });
    return { ok: true as const, ...page };
  },
});

export const saveHoliday = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    date: v.string(),
    name: v.string(),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holiday.save",
      requestId: args.requestId,
      payload: {
        warehouseId: args.warehouseId,
        date: args.date,
        name: args.name,
      },
      table: "hrHolidays",
      warehouseId: args.warehouseId,
      run: async () => {
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        if (!isIsoDate(args.date)) return fail("DATE_INVALID", "date");
        const name = args.name.trim();
        if (name.length < 1 || name.length > MAX_NAME_LENGTH)
          return fail("HOLIDAY_NAME_INVALID", "name");
        if ((await closingPeriodCovering(ctx, site._id, args.date)) !== null)
          return fail("HR_PERIOD_CLOSING", "date");
        const existing = await ctx.tenantDb
          .byIndex<Doc<"hrHolidays">>(
            "hrHolidays",
            "by_orgId_warehouseId_date",
            [
              { field: "warehouseId", value: site._id },
              { field: "date", value: args.date },
            ],
          )
          .unique();
        if (existing !== null) {
          await ctx.tenantDb.patch("hrHolidays", existing._id, { name });
          return {
            documentId: existing._id,
            changes: [{ field: "name", from: existing.name, to: name }],
          };
        }
        const id = await ctx.tenantDb.insert("hrHolidays", {
          warehouseId: site._id,
          date: args.date,
          name,
          createdAt: Date.now(),
          createdByUserId: ctx.tenant.actor._id,
        });
        return {
          documentId: id,
          changes: [
            { field: "date", to: args.date },
            { field: "name", to: name },
          ],
        };
      },
    }),
});

export const deleteHoliday = mutationWithOrg({
  args: { requestId: v.string(), holidayId: v.id("hrHolidays") },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrHolidays", id: (args) => args.holidayId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holiday.delete",
      requestId: args.requestId,
      payload: { holidayId: args.holidayId },
      table: "hrHolidays",
      run: async () => {
        const holiday = await ctx.tenantDb.get<Doc<"hrHolidays">>(
          "hrHolidays",
          args.holidayId,
        );
        const scope = await siteScope(ctx);
        if (
          holiday === null ||
          !(await siteAllowed(ctx, scope, holiday.warehouseId))
        )
          return fail("NOT_FOUND", "holidayId");
        if ((await siteOf(ctx, scope, holiday.warehouseId)) === null)
          return fail("SITE_UNAVAILABLE", "holidayId");
        if (
          (await closingPeriodCovering(
            ctx,
            holiday.warehouseId,
            holiday.date,
          )) !== null
        )
          return fail("HR_PERIOD_CLOSING", "holidayId");
        await ctx.tenantDb.delete("hrHolidays", holiday._id);
        return {
          documentId: holiday._id,
          warehouseId: holiday.warehouseId,
          changes: [
            { field: "date", from: holiday.date },
            { field: "name", from: holiday.name },
          ],
        };
      },
    }),
});

async function hrRoles(ctx: TenantFunctionContext) {
  const roles = new Map<string, Doc<"roles">>();
  for (const key of [...GRANTABLE_ROLES, "HR_ADMIN", "ORG_ADMIN"]) {
    const role = await ctx.tenantDb
      .byIndex<Doc<"roles">>("roles", "by_orgId_key", [
        { field: "key", value: key },
      ])
      .unique();
    if (role !== null) roles.set(key, role);
  }
  return roles;
}

export const accessMembers = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "membershipRoles" },
  handler: async (ctx) => {
    const members = await ctx.members.listActive(MAX_MEMBERS);
    if (members === null) return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const roles = await hrRoles(ctx);
    const byId = new Map(
      [...roles.values()].map((role) => [role._id, role.key]),
    );
    const items = [];
    for (const member of members) {
      const grants = await ctx.tenantDb
        .byIndex<Doc<"membershipRoles">>(
          "membershipRoles",
          "by_orgId_membershipId_roleId",
          [{ field: "membershipId", value: member.membershipId }],
        )
        .take(MEMBERSHIP_ROLE_LIMIT);
      const keys = grants
        .map((grant) => byId.get(grant.roleId))
        .filter((key): key is string => key !== undefined);
      items.push({
        userId: member.userId,
        displayName: member.displayName,
        roles: keys,
      });
    }
    items.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return {
      ok: true as const,
      provisioned: GRANTABLE_ROLES.every(
        (key) => roles.get(key)?.status === "ACTIVE",
      ),
      items,
    };
  },
});

/**
 * HR access for every active member, searchable and a page at a time. Each
 * toggle still re-validates the member and role in `setMemberAccess`.
 */
export const accessMembersPage = queryWithOrg({
  args: { ...hrPageArgs, search: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "membershipRoles" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const roles = await hrRoles(ctx);
    const byId = new Map(
      [...roles.values()].map((role) => [role._id as string, role.key]),
    );
    const page = await activeMembersPage(
      ctx,
      args,
      input,
      "access-members",
      async (member) => {
        const grants = await ctx.tenantDb
          .byIndex<Doc<"membershipRoles">>(
            "membershipRoles",
            "by_orgId_membershipId_roleId",
            [{ field: "membershipId", value: member.membershipId }],
          )
          .take(MEMBERSHIP_ROLE_LIMIT);
        return {
          userId: member.userId,
          displayName: member.displayName,
          roles: grants
            .map((grant) => byId.get(grant.roleId))
            .filter((key): key is string => key !== undefined),
        };
      },
    );
    return {
      ok: true as const,
      provisioned: GRANTABLE_ROLES.every(
        (key) => roles.get(key)?.status === "ACTIVE",
      ),
      ...page,
    };
  },
});

export const setMemberAccess = mutationWithOrg({
  args: {
    requestId: v.string(),
    userId: v.id("users"),
    role: v.union(v.literal("HR_EMPLOYEE"), v.literal("HR_SUPERVISOR")),
    granted: v.boolean(),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "membershipRoles" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.access.set",
      requestId: args.requestId,
      payload: { userId: args.userId, role: args.role, granted: args.granted },
      table: "membershipRoles",
      run: async () => {
        const member = await ctx.members.get(args.userId);
        if (member === null || !member.active)
          return fail("MEMBER_UNAVAILABLE", "userId");
        const role = (await hrRoles(ctx)).get(args.role);
        if (role === undefined || role.status !== "ACTIVE")
          return fail("HR_ROLES_NOT_PROVISIONED");
        const existing = await ctx.tenantDb
          .byIndex<Doc<"membershipRoles">>(
            "membershipRoles",
            "by_orgId_membershipId_roleId",
            [
              { field: "membershipId", value: member.membershipId },
              { field: "roleId", value: role._id },
            ],
          )
          .unique();
        if (args.granted && existing === null) {
          const grants = await ctx.tenantDb
            .byIndex<Doc<"membershipRoles">>(
              "membershipRoles",
              "by_orgId_membershipId_roleId",
              [{ field: "membershipId", value: member.membershipId }],
            )
            .take(MEMBERSHIP_ROLE_LIMIT);
          if (grants.length >= MEMBERSHIP_ROLE_LIMIT)
            return fail("ROLE_LIMIT_REACHED");
          const id = await ctx.tenantDb.insert("membershipRoles", {
            membershipId: member.membershipId,
            roleId: role._id,
            grantedAt: Date.now(),
            grantedByUserId: ctx.tenant.actor._id,
          });
          return {
            documentId: id,
            changes: [{ field: args.role, from: "false", to: "true" }],
          };
        }
        if (!args.granted && existing !== null) {
          await ctx.tenantDb.delete("membershipRoles", existing._id);
          return {
            documentId: existing._id,
            changes: [{ field: args.role, from: "true", to: "false" }],
          };
        }
        return { documentId: existing?._id ?? role._id, changes: [] };
      },
    }),
});
