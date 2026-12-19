/**
 * HR administration: employee registry, schedules, site holidays and HR
 * access grants. Each needs `hr.admin.manage`, or a holiday's own cell; every
 * referenced site, member and supervisor is re-validated against the active
 * organization and the administrator's site scope.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { deleteMemberRole } from "../authorization";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import type { OrganizationMember } from "../lib/memberDirectory";
import { createQueryDocumentReader } from "../lib/queryDocumentReader";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { employeeSaveArgs, planEmployeeSave } from "./employeeSave";
import { HR_PERMISSION } from "../model/authorization/navigationPermissions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { MAX_NAME_LENGTH } from "../model/hr/employee";
import { employmentState, type EmploymentState } from "../model/hr/lifecycle";
import { employmentDateBounds } from "./shared";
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
  type Employee,
  fail,
  holidayOn,
  hrCommand,
  inScope,
  MAX_SITE_EMPLOYEES,
  memberName,
  type MemberNameCache,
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

function employeeItemReaders(ctx: TenantFunctionContext) {
  return {
    member: memoizeLookup(ctx.members.get),
    names: new Map<string, Promise<string | null>>(),
    access: new Map<string, Promise<boolean | undefined>>(),
    branch: createQueryDocumentReader(ctx.tenantDb, "hrBranches"),
    department: createQueryDocumentReader(ctx.tenantDb, "hrDepartments"),
    position: createQueryDocumentReader(ctx.tenantDb, "hrPositions"),
    level: createQueryDocumentReader(ctx.tenantDb, "hrPositionLevels"),
    role: createQueryDocumentReader(ctx.tenantDb, "roles"),
  };
}

type EmployeeItemReaders = ReturnType<typeof employeeItemReaders>;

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
  readers: EmployeeItemReaders,
): Promise<boolean | undefined> {
  if (userId === undefined) return undefined;
  const key = `${userId}:${code}`;
  let entry = readers.access.get(key);
  if (entry === undefined) {
    entry = (async () => {
      const member = await readers.member(userId);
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
        const role = await readers.role(grant.roleId);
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
    readers.access.set(key, entry);
  }
  return await entry;
}

/** One employee as the registry and the editor show it. */
async function employeeItem(
  ctx: TenantFunctionContext,
  employee: Employee,
  site: Doc<"warehouses">,
  readers: EmployeeItemReaders,
) {
  const [
    member,
    linkedSelfAccess,
    supervisorReviewAccess,
    supervisorName,
    branch,
    department,
    position,
    level,
  ] = await Promise.all([
    employee.userId === undefined ? null : readers.member(employee.userId),
    memberHoldsHr(ctx, employee.userId, HR_PERMISSION.selfAccess, readers),
    memberHoldsHr(
      ctx,
      employee.supervisorUserId,
      HR_PERMISSION.teamReview,
      readers,
    ),
    memberName(ctx, employee.supervisorUserId, readers.names),
    employee.branchId ? readers.branch(employee.branchId) : null,
    employee.departmentId ? readers.department(employee.departmentId) : null,
    employee.positionId ? readers.position(employee.positionId) : null,
    employee.levelId ? readers.level(employee.levelId) : null,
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
    supervisorName,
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
    const readers = employeeItemReaders(ctx);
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
          items.push(await employeeItem(ctx, employee, site, readers));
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
    const readers = employeeItemReaders(ctx);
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
          : await employeeItem(ctx, employee, site, readers);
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
        ...(await employeeItem(ctx, record, site, employeeItemReaders(ctx))),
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
    const names: MemberNameCache = new Map();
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
    const names: MemberNameCache = new Map();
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
  args: { ...employeeSaveArgs, requestId: v.string() },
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
        const plan = await planEmployeeSave(ctx, args);
        return "write" in plan ? await plan.write() : plan;
      },
    }),
});

export const listHolidays = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.read,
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
  permissionCode: CODE.companyHolidays.read,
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
  permissionCode: CODE.companyHolidays.create,
  // Saving over an existing date renames it, so it needs Update (E3.3).
  permissionOverride: {
    permissionCode: CODE.companyHolidays.update,
    applies: async (ctx, { warehouseId, date }) =>
      (await holidayOn(ctx, warehouseId, date)) !== null,
  },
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
        const existing = await holidayOn(ctx, site._id, args.date);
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
  permissionCode: CODE.companyHolidays.delete,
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
          await deleteMemberRole(ctx.tenantDb, existing, ctx.scheduler);
          return {
            documentId: existing._id,
            changes: [{ field: args.role, from: "true", to: "false" }],
          };
        }
        return { documentId: existing?._id ?? role._id, changes: [] };
      },
    }),
});
