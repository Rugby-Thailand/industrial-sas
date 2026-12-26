/** Real leave requests; atomic reservations, decisions and attendance snapshots. */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { sha256Hex } from "../lib/idempotency";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { isEmployedOn } from "../model/hr/schedule";
import {
  ACCOUNT_TYPES,
  accountPeriod,
  grantFor,
  paidShare,
  type AccountType,
} from "../model/hr/policy";
import { attachmentViews, claimAttachments } from "./attachments";
import {
  canReadLeave,
  leaveBlocker,
  leaveSteps,
  notifyLeaveApprovers,
} from "./leaveApproval";
import {
  decideLeaveRequest,
  leaveDecisionArgs,
  reviewReceipt,
} from "./leaveDecisions";
import {
  charge,
  cleanReason,
  effectiveBase,
  grantedOn,
  releaseClaims,
} from "./leaveLedger";
import { leaveDraftArgs, pendingConflict, planLeaveRequest } from "./leavePlan";
import {
  activePolicy,
  annualAccountsInPeriod,
  leaveAccount,
  pendingImportedCarryover,
} from "./policies";
import { deliverNotification } from "./notifications";
import { hrListInput, hrPageArgs, hrScanPage } from "./pagination";
import { enabledLeaveTypes } from "./requestSettings";
import {
  periodLockReader,
  dayOf,
  fail,
  hrCommand,
  linkedEmployee,
  employmentOf,
  orgClock,
  holds,
  reviewAccess,
  reviewBlocker,
  reviewScope,
  retainReviewer,
  type Employee,
} from "./shared";
const SELF = HR_PERMISSION.selfAccess,
  REVIEW = HR_PERMISSION.teamReview;
type Request = Doc<"hrLeaveRequests">;
type Account = Doc<"hrLeaveAccounts">;
/** Both entry points must page the same index range for their cursors to match. */
function employeeLeavePage(
  ctx: TenantFunctionContext,
  employeeId: Employee["_id"],
  limit: number,
  cursor: string | null = null,
) {
  return ctx.tenantDb
    .byIndex<Request>("hrLeaveRequests", "by_orgId_employeeId_submittedAt", [
      { field: "employeeId", value: employeeId },
    ])
    .page({ limit, order: "desc", ...(cursor ? { cursor } : {}) });
}

async function selfLeaveContext(ctx: TenantFunctionContext) {
  const employee = await linkedEmployee(ctx);
  if (!employee) return { ok: false as const, code: "HR_NOT_LINKED" as const };
  const clock = orgClock(ctx);
  if (!clock)
    return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" as const };
  const active = await activePolicy(ctx, "LEAVE", clock.today);
  return { ok: true as const, employee, today: clock.today, active };
}

function selfLeaveAccounts(
  ctx: TenantFunctionContext,
  employee: Employee,
  today: string,
) {
  return Promise.all(
    ACCOUNT_TYPES.map((type) => leaveAccount(ctx, employee, type, today)),
  );
}

function openingBalanceRequired(
  accounts: readonly (Account | null)[],
  active: Doc<"hrPolicyVersions">,
  employee: Employee,
  today: string,
) {
  return accounts.some(
    (account) =>
      !account ||
      effectiveBase(account, today) <
        grantFor(
          account.type as AccountType,
          active.config,
          accountPeriod(
            account.type as AccountType,
            employee.leaveServiceStartDate ?? employee.employmentStartDate,
            today,
          ).eligible,
        ),
  );
}

function availableOn(account: Account, date: string) {
  return Math.max(
    0,
    grantedOn(account, date) - account.used - account.reserved,
  );
}

export const self = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx) => {
    const context = await selfLeaveContext(ctx);
    if (!context.ok) return context;
    const { employee, today, active } = context;
    const accounts = await selfLeaveAccounts(ctx, employee, today);
    const requests = await employeeLeavePage(ctx, employee._id, 50);
    return {
      ok: true as const,
      employeeId: employee._id,
      today,
      active,
      accounts: accounts
        .filter((account) => account !== null)
        .map((account) => ({
          ...account,
          available: availableOn(account, today),
          paidAvailable: Math.max(
            0,
            grantedOn(account, today) - account.paidUsed - account.paidReserved,
          ),
        })),
      requests: requests.page,
      requestsComplete: requests.isDone,
      /** `history` cursor after `requests`: Browse reuses this live first page
       * and subscribes to `history` only once the user advances. */
      requestsCursor: requests.continueCursor,
      gate: !active
        ? "POLICY_NOT_ACTIVE"
        : openingBalanceRequired(accounts, active, employee, today)
          ? "OPENING_BALANCE_REQUIRED"
          : null,
      types: await enabledLeaveTypes(ctx),
    };
  },
});

export const homeBalance = queryWithOrg({
  args: {},
  returns: v.union(
    v.object({
      ok: v.literal(false),
      code: v.union(
        v.literal("HR_NOT_LINKED"),
        v.literal("TIMEZONE_UNSUPPORTED"),
      ),
    }),
    v.object({
      ok: v.literal(true),
      gate: v.union(
        v.literal("POLICY_NOT_ACTIVE"),
        v.literal("OPENING_BALANCE_REQUIRED"),
      ),
      annualAvailable: v.null(),
    }),
    v.object({
      ok: v.literal(true),
      gate: v.null(),
      annualAvailable: v.union(v.number(), v.null()),
    }),
  ),
  permissionCode: SELF,
  target: { table: "hrLeaveAccounts" },
  handler: async (ctx) => {
    const context = await selfLeaveContext(ctx);
    if (!context.ok) return context;
    const { employee, today, active } = context;
    if (!active)
      return {
        ok: true,
        gate: "POLICY_NOT_ACTIVE",
        annualAvailable: null,
      } as const;

    // Every account type contributes to the opening-balance gate.
    const accounts = await selfLeaveAccounts(ctx, employee, today);
    if (openingBalanceRequired(accounts, active, employee, today))
      return {
        ok: true,
        gate: "OPENING_BALANCE_REQUIRED",
        annualAvailable: null,
      } as const;

    const annual = accounts.find((account) => account?.type === "ANNUAL");
    return {
      ok: true,
      gate: null,
      annualAvailable: annual ? availableOn(annual, today) : null,
    } as const;
  },
});
export const history = queryWithOrg({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return { ok: false as const, code: "HR_NOT_LINKED" };
    const page = await employeeLeavePage(
      ctx,
      employee._id,
      Math.min(50, Math.max(1, args.paginationOpts.numItems)),
      args.paginationOpts.cursor,
    );
    return { ok: true as const, ...page };
  },
});
export const queue = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx) => {
    const scope = await reviewScope(ctx);
    if (!scope.sites.complete)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const items = [];
    for (const status of ["PENDING", "CANCELLATION_REQUESTED"] as const) {
      const rows = await ctx.tenantDb
        .byIndex<Request>("hrLeaveRequests", "by_orgId_status_submittedAt", [
          { field: "status", value: status },
        ])
        .all(501);
      if (rows.length > 500)
        return { ok: false as const, code: "LIMIT_EXCEEDED" };
      for (const request of rows) {
        const employee = await ctx.tenantDb.get<Employee>(
          "hrEmployees",
          request.employeeId,
        );
        const blocker = employee
          ? request.steps === undefined
            ? await reviewBlocker(ctx, scope, employee)
            : await leaveBlocker(ctx, scope, employee, request)
          : "NOT_FOUND";
        if (blocker === "LIMIT_EXCEEDED")
          return { ok: false as const, code: "LIMIT_EXCEEDED" };
        if (employee && blocker === null)
          items.push({
            ...request,
            employeeName: employee.displayName,
            employeeCode: employee.code,
          });
      }
    }
    return {
      ok: true as const,
      items: items.sort((a, b) => b.submittedAt - a.submittedAt),
      complete: true,
    };
  },
});
/**
 * The leave review queue a page at a time: pending requests, then
 * cancellation requests, newest submission first within each. Requests the
 * actor may not review are skipped before paging, so no total cap applies.
 */
export const queuePage = queryWithOrg({
  args: { ...hrPageArgs },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const scope = await reviewScope(ctx);
    // Exact site authorization: requests at sites beyond the preloaded scope
    // bound stay reachable, and a revoked site's requests disappear.
    const grants = new Map<string, Promise<boolean>>();
    const employees = new Map<string, Promise<Employee | null>>();
    const employeeOf = (id: string) => {
      let entry = employees.get(id);
      if (entry === undefined) {
        entry = ctx.tenantDb.get<Employee>("hrEmployees", id);
        employees.set(id, entry);
      }
      return entry;
    };
    let identitiesComplete = true;
    const page = await hrScanPage(ctx, {
      surface: "leave-queue",
      criteria: {},
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrLeaveRequests",
      lanes: (["PENDING", "CANCELLATION_REQUESTED"] as const).map((status) => ({
        key: status,
        index: "by_orgId_status_submittedAt",
        equality: [{ field: "status", value: status }],
        order: "desc" as const,
      })),
      chunk: input.pageSize,
      match: async (request: Request) => {
        if (
          request.status !== "PENDING" &&
          request.status !== "CANCELLATION_REQUESTED"
        )
          return false;
        const employee = await employeeOf(request.employeeId);
        if (employee === null) return false;
        const blocker = await leaveBlocker(
          ctx,
          scope,
          employee,
          request,
          grants,
        );
        if (blocker === "LIMIT_EXCEEDED") identitiesComplete = false;
        return blocker === null;
      },
      hydrate: async (request) => {
        const employee = await employeeOf(request.employeeId);
        return employee === null
          ? null
          : {
              ...request,
              employeeName: employee.displayName,
              employeeCode: employee.code,
            };
      },
    });
    if (!identitiesComplete)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    return { ok: true as const, ...page };
  },
});
async function returnedRequest(
  ctx: TenantFunctionContext,
  employee: Employee,
  id: string,
  expectedVersion: number,
) {
  const row = await ctx.tenantDb.get<Request>("hrLeaveRequests", id);
  if (!row || row.employeeId !== employee._id) return fail("NOT_FOUND");
  if (row.status !== "RETURNED" || row.version !== expectedVersion)
    return fail("LEAVE_STALE");
  if (row.version >= 100) return fail("LEAVE_REVISION_LIMIT");
  return { row };
}
async function selfReceipt(
  ctx: TenantFunctionContext,
  employee: Employee,
  id: string,
) {
  const row = await ctx.tenantDb.get<Request>("hrLeaveRequests", id);
  if (!row || row.employeeId !== employee._id) return fail("NOT_FOUND");
  return {
    version: row.version,
    status: row.status,
    days: row.days,
    paidDays: row.paidDays,
  };
}
export const preview = queryWithOrg({
  args: {
    ...leaveDraftArgs,
    leaveRequestId: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return { ok: false as const, code: "HR_NOT_LINKED" };
    let revision: number | undefined;
    if (args.leaveRequestId !== undefined) {
      if (args.expectedVersion === undefined)
        return { ok: false as const, code: "LEAVE_STALE" };
      const retained = await returnedRequest(
        ctx,
        employee,
        args.leaveRequestId,
        args.expectedVersion,
      );
      if ("written" in retained)
        return { ok: false as const, code: retained.error.code };
      revision = retained.row.version;
    } else if (args.expectedVersion !== undefined)
      return { ok: false as const, code: "LEAVE_STALE" };
    const plan = await planLeaveRequest(
      ctx,
      employee,
      args,
      args.leaveRequestId,
    );
    if ("written" in plan) return { ok: false as const, code: plan.error.code };
    const previewHash =
      args.leaveRequestId === undefined
        ? plan.previewHash
        : await sha256Hex(
            `${plan.previewHash}:${args.leaveRequestId}:${revision}`,
          );
    return { ok: true as const, previewHash, ...plan.fields };
  },
});
export const submit = mutationWithOrg({
  args: {
    requestId: v.string(),
    expectedPreviewHash: v.string(),
    ...leaveDraftArgs,
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return fail("HR_NOT_LINKED");
    return await hrCommand(ctx, {
      operation: "hr.leave.submit",
      requestId: args.requestId,
      payload: { ...args, employeeId: employee._id },
      table: "hrLeaveRequests",
      replay: async (id) => selfReceipt(ctx, employee, id),
      run: async () => {
        const plan = await planLeaveRequest(ctx, employee, args);
        if ("written" in plan) return plan;
        if (!args.expectedPreviewHash) return fail("LEAVE_PREVIEW_REQUIRED");
        if (args.expectedPreviewHash !== plan.previewHash)
          return fail("LEAVE_PREVIEW_STALE");
        const routing = await leaveSteps(ctx, employee);
        if ("written" in routing) return routing;
        const id = await ctx.tenantDb.insert("hrLeaveRequests", {
          ...plan.fields,
          ...routing,
          status: "PENDING",
          version: 1,
          history: [
            {
              action: "SUBMITTED",
              at: plan.now,
              actorUserId: ctx.tenant.actor._id,
            },
          ],
          submittedAt: plan.now,
          updatedAt: plan.now,
        });
        for (const date of plan.fields.dates)
          await ctx.tenantDb.insert("hrLeaveDayClaims", {
            employeeId: employee._id,
            businessDate: date,
            leaveRequestId: id,
          });
        const request = await ctx.tenantDb.getX<Request>("hrLeaveRequests", id);
        await charge(ctx, request, "RESERVE", "Leave submitted");
        await claimAttachments(ctx, request.attachmentIds ?? [], id);
        await notifyLeaveApprovers(ctx, id, "SUBMITTED");
        return {
          documentId: id,
          warehouseId: employee.warehouseId,
          extra: {
            version: 1,
            status: "PENDING",
            days: plan.fields.days,
            paidDays: plan.fields.paidDays,
          },
          changes: [
            { field: "type", to: args.type },
            { field: "status", to: "PENDING" },
          ],
        };
      },
    });
  },
});
export const resubmit = mutationWithOrg({
  args: {
    requestId: v.string(),
    leaveRequestId: v.string(),
    expectedVersion: v.number(),
    expectedPreviewHash: v.string(),
    ...leaveDraftArgs,
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return fail("HR_NOT_LINKED");
    return await hrCommand(ctx, {
      operation: "hr.leave.resubmit",
      requestId: args.requestId,
      payload: { ...args, employeeId: employee._id },
      table: "hrLeaveRequests",
      replay: async (id) => selfReceipt(ctx, employee, id),
      run: async () => {
        const retained = await returnedRequest(
          ctx,
          employee,
          args.leaveRequestId,
          args.expectedVersion,
        );
        if ("written" in retained) return retained;
        const plan = await planLeaveRequest(
          ctx,
          employee,
          args,
          retained.row._id,
        );
        if ("written" in plan) return plan;
        const hash = await sha256Hex(
          `${plan.previewHash}:${args.leaveRequestId}:${retained.row.version}`,
        );
        if (!args.expectedPreviewHash) return fail("LEAVE_PREVIEW_REQUIRED");
        if (args.expectedPreviewHash !== hash)
          return fail("LEAVE_PREVIEW_STALE");
        const routing = await leaveSteps(ctx, employee);
        if ("written" in routing) return routing;
        const {
          _id: _originalId,
          _creationTime: _originalAt,
          orgId: _originalOrg,
          ...snapshot
        } = retained.row;
        await ctx.tenantDb.insert("hrLeaveRequestRevisions", {
          leaveRequestId: retained.row._id,
          version: retained.row.version,
          snapshot,
          archivedAt: plan.now,
          archivedByUserId: ctx.tenant.actor._id,
        });
        const version = retained.row.version + 1;
        await ctx.tenantDb.replace("hrLeaveRequests", retained.row._id, {
          ...plan.fields,
          ...routing,
          status: "PENDING",
          version,
          history: [
            ...retained.row.history,
            {
              action: "RESUBMITTED",
              at: plan.now,
              actorUserId: ctx.tenant.actor._id,
            },
          ],
          submittedAt: plan.now,
          updatedAt: plan.now,
        });
        for (const date of plan.fields.dates)
          await ctx.tenantDb.insert("hrLeaveDayClaims", {
            employeeId: employee._id,
            businessDate: date,
            leaveRequestId: retained.row._id,
          });
        const request = await ctx.tenantDb.getX<Request>(
          "hrLeaveRequests",
          retained.row._id,
        );
        await charge(ctx, request, "RESERVE", "Returned leave resubmitted");
        await claimAttachments(ctx, request.attachmentIds ?? [], request._id);
        await notifyLeaveApprovers(ctx, request._id, "SUBMITTED");
        return {
          documentId: retained.row._id,
          warehouseId: employee.warehouseId,
          extra: {
            version,
            status: "PENDING",
            days: plan.fields.days,
            paidDays: plan.fields.paidDays,
          },
          changes: [
            { field: "status", from: "RETURNED", to: "PENDING" },
            {
              field: "version",
              from: String(retained.row.version),
              to: String(version),
            },
          ],
        };
      },
    });
  },
});
export const cancel = mutationWithOrg({
  args: {
    requestId: v.string(),
    leaveRequestId: v.string(),
    expectedVersion: v.number(),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return fail("HR_NOT_LINKED");
    return await hrCommand(ctx, {
      operation: "hr.leave.cancel",
      requestId: args.requestId,
      payload: { ...args, employeeId: employee._id },
      table: "hrLeaveRequests",
      replay: async (id) => selfReceipt(ctx, employee, id),
      run: async () => {
        const row = await ctx.tenantDb.get<Request>(
          "hrLeaveRequests",
          args.leaveRequestId,
        );
        if (!row || row.employeeId !== employee._id) return fail("NOT_FOUND");
        if (row.version !== args.expectedVersion) return fail("LEAVE_STALE");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        if (row.status !== "PENDING" && row.status !== "APPROVED")
          return fail("LEAVE_STALE");
        if (row.status === "APPROVED" && row.from <= clock.today)
          return fail("LEAVE_STARTED_HR_ADJUSTMENT_REQUIRED");
        const status =
          row.status === "PENDING" ? "WITHDRAWN" : "CANCELLATION_REQUESTED";
        if (status === "WITHDRAWN") {
          await releaseClaims(ctx, row);
          await charge(
            ctx,
            row,
            "RELEASE",
            "Employee withdrew undecided request",
          );
        }
        await ctx.tenantDb.patch("hrLeaveRequests", row._id, {
          status,
          version: row.version + 1,
          updatedAt: clock.now,
          history: [
            ...row.history,
            {
              action: status,
              at: clock.now,
              actorUserId: ctx.tenant.actor._id,
              ...(args.reason ? { reason: args.reason.slice(0, 1000) } : {}),
            },
          ],
        });
        if (status === "CANCELLATION_REQUESTED")
          await notifyLeaveApprovers(ctx, row._id, status);
        return {
          documentId: row._id,
          warehouseId: employee.warehouseId,
          extra: { version: row.version + 1, status },
          changes: [{ field: "status", from: row.status, to: status }],
        };
      },
    });
  },
});
export const decide = mutationWithOrg({
  args: leaveDecisionArgs,
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => await decideLeaveRequest(ctx, args),
});

/** New periods derive from captured, reconciled prior periods; never seed initial usage. */
export const renewEntitlements = mutationWithOrg({
  args: { requestId: v.string(), asOf: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveAccounts" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return fail("HR_NOT_LINKED");
    return await hrCommand(ctx, {
      operation: "hr.leave.renewEntitlements",
      requestId: args.requestId,
      payload: {
        employeeId: employee._id,
        ...(args.asOf ? { asOf: args.asOf } : {}),
      },
      table: "hrLeaveAccounts",
      replay: async (id) => {
        const account = await ctx.tenantDb.get<Doc<"hrLeaveAccounts">>(
          "hrLeaveAccounts",
          id,
        );
        return account?.employeeId === employee._id ? {} : fail("NOT_FOUND");
      },
      run: async () => {
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        const site = await ctx.tenantDb.get<Doc<"warehouses">>(
          "warehouses",
          employee.warehouseId,
        );
        if (site?.status !== "ACTIVE") return fail("SITE_UNAVAILABLE");
        const asOf = args.asOf ?? clock.today;
        if (!isIsoDate(asOf) || asOf < clock.today)
          return fail("DATE_INVALID", "asOf");
        if (!isEmployedOn(employmentOf(employee), asOf))
          return fail("HR_OUTSIDE_EMPLOYMENT");
        if (!(await activePolicy(ctx, "LEAVE", clock.today)))
          return fail("POLICY_NOT_ACTIVE");
        const policy = await activePolicy(ctx, "LEAVE", asOf);
        if (!policy) return fail("POLICY_NOT_ACTIVE");
        const changes = [];
        let documentId: string | undefined;
        // Validate the entire renewal before mutation, including unresolved reservations.
        const plans = [];
        let settle:
          { previous: Account; current: Account; days: number } | undefined;
        const topups: {
          account: Doc<"hrLeaveAccounts">;
          delta: number;
          schedule: Account["benefitSchedule"];
          baseGrant: number;
        }[] = [];
        for (const type of ACCOUNT_TYPES) {
          const period = accountPeriod(
            type,
            employee.leaveServiceStartDate ?? employee.employmentStartDate,
            asOf,
          );
          const current = await leaveAccount(ctx, employee, type, asOf);
          if (current) {
            documentId = current._id;
            const baseGrant = grantFor(type, policy.config, period.eligible);
            const delta = Math.max(
              0,
              baseGrant - (current.baseGrant ?? current.granted),
            );
            if (baseGrant > effectiveBase(current, asOf)) {
              // HR must first establish how much of the signed opening is base grant.
              if (await pendingImportedCarryover(ctx, employee, current))
                continue;
              const dated =
                policy.effectiveDate > clock.today || current.benefitSchedule;
              const from =
                policy.effectiveDate > period.start
                  ? policy.effectiveDate
                  : period.start;
              const schedule = dated
                ? [
                    ...(current.benefitSchedule ?? [
                      {
                        from: period.start,
                        base: current.baseGrant ?? current.granted,
                      },
                    ]),
                    { from, base: baseGrant },
                  ]
                : undefined;
              topups.push({
                account: current,
                delta,
                baseGrant: Math.max(
                  current.baseGrant ?? current.granted,
                  baseGrant,
                ),
                schedule,
              });
            }
            if (current.rolloverPending && current.periodStart <= clock.today) {
              const previous = await leaveAccount(
                ctx,
                employee,
                "ANNUAL",
                addDays(current.periodStart, -1),
              );
              if (!previous) return fail("OPENING_BALANCE_REQUIRED");
              if (previous.reserved > 0)
                return fail("ANNUAL_ROLLOVER_PENDING_RESERVATIONS");
              settle = {
                previous,
                current,
                days: Math.max(0, previous.granted - previous.used),
              };
            }
            continue;
          }
          if (
            type === "ANNUAL" &&
            (await annualAccountsInPeriod(ctx, employee._id, period)).length
          )
            return fail("LEAVE_PERIOD_OVERLAP");
          if (!(await activePolicy(ctx, "LEAVE", period.start)))
            return fail("OPENING_BALANCE_REQUIRED");
          const previous = await leaveAccount(
            ctx,
            employee,
            type,
            addDays(period.start, -1),
          );
          if (previous && previous.periodStart > clock.today)
            return fail("OPENING_BALANCE_REQUIRED");
          if (!previous && employee.employmentStartDate < period.start)
            return fail("OPENING_BALANCE_REQUIRED");
          if (
            type === "ANNUAL" &&
            period.start <= clock.today &&
            previous &&
            previous.reserved > 0
          )
            return fail("ANNUAL_ROLLOVER_PENDING_RESERVATIONS");
          const carryover =
            type === "ANNUAL" && previous && period.start <= clock.today
              ? Math.max(
                  0,
                  previous.granted - previous.used - previous.reserved,
                )
              : 0;
          // Preserve an imported higher annual contractual benefit conservatively.
          const baseGrant = grantFor(type, policy.config, period.eligible);
          const granted =
            (type === "ANNUAL" && previous && period.eligible
              ? Math.max(baseGrant, previous.baseGrant ?? previous.granted)
              : baseGrant) + carryover;
          const initialPolicy =
            policy.effectiveDate > period.start
              ? await activePolicy(ctx, "LEAVE", period.start)
              : policy;
          const initialBase = Math.max(
            type === "ANNUAL" && period.eligible && previous
              ? (previous.baseGrant ?? previous.granted)
              : 0,
            grantFor(type, (initialPolicy ?? policy).config, period.eligible),
          );
          plans.push({
            schedule:
              initialBase < granted - carryover &&
              policy.effectiveDate > period.start
                ? [
                    { from: period.start, base: initialBase },
                    { from: policy.effectiveDate, base: granted - carryover },
                  ]
                : undefined,
            pending:
              type === "ANNUAL" && !!previous && period.start > clock.today,
            type,
            period,
            previous,
            carryover,
            granted,
            baseGrant: granted - carryover,
          });
        }
        for (const topup of topups) {
          await ctx.tenantDb.patch("hrLeaveAccounts", topup.account._id, {
            granted: topup.account.granted + topup.delta,
            baseGrant: topup.baseGrant,
            benefitSchedule: topup.schedule,
            version: topup.account.version + 1,
          });
          await ctx.tenantDb.insert("hrLeaveLedger", {
            accountId: topup.account._id,
            employeeId: employee._id,
            kind: "POLICY_GRANT",
            grantedDelta: topup.delta,
            usedDelta: 0,
            reservedDelta: 0,
            paidUsedDelta: 0,
            paidReservedDelta: 0,
            at: clock.now,
            actorUserId: ctx.tenant.actor._id,
            reason: `Effective policy ${policy._id} benefit increase`,
          });
          changes.push({ field: topup.account.type, to: String(topup.delta) });
        }
        if (settle) {
          const { previous, current, days } = settle;
          const latest = await ctx.tenantDb.getX<Account>(
            "hrLeaveAccounts",
            current._id,
          );
          await ctx.tenantDb.patch("hrLeaveAccounts", latest._id, {
            granted: latest.granted + days,
            version: latest.version + 1,
            rolloverPending: false,
          });
          if (days) {
            await ctx.tenantDb.patch("hrLeaveAccounts", previous._id, {
              granted: previous.granted - days,
              version: previous.version + 1,
            });
            for (const [accountId, grantedDelta] of [
              [previous._id, -days],
              [current._id, days],
            ] as const) {
              await ctx.tenantDb.insert("hrLeaveLedger", {
                accountId,
                employeeId: employee._id,
                kind: "CARRYOVER",
                grantedDelta,
                usedDelta: 0,
                reservedDelta: 0,
                paidUsedDelta: 0,
                paidReservedDelta: 0,
                at: clock.now,
                actorUserId: ctx.tenant.actor._id,
                reason: `Carryover from ${previous.periodStart} to ${current.periodStart}`,
              });
            }
          }
          changes.push({ field: "annualCarryover", to: String(days) });
        }
        for (const plan of plans) {
          const id = await ctx.tenantDb.insert("hrLeaveAccounts", {
            employeeId: employee._id,
            warehouseId: employee.warehouseId,
            type: plan.type,
            periodStart: plan.period.start,
            periodEnd: plan.period.end,
            granted: plan.granted,
            baseGrant: plan.baseGrant,
            benefitSchedule: plan.schedule,
            ...(plan.pending ? { rolloverPending: true } : {}),
            used: 0,
            reserved: 0,
            paidUsed: 0,
            paidReserved: 0,
            asOf: plan.period.start,
            sourceReference: `Policy ${policy._id}; preserved annual carryover ${plan.carryover}`,
            version: 1,
            reconciledByUserId: ctx.tenant.actor._id,
            reconciledAt: clock.now,
          });
          documentId = id;
          await ctx.tenantDb.insert("hrLeaveLedger", {
            accountId: id,
            employeeId: employee._id,
            kind: "OPENING",
            grantedDelta: plan.granted,
            usedDelta: 0,
            reservedDelta: 0,
            paidUsedDelta: 0,
            paidReservedDelta: 0,
            at: clock.now,
            actorUserId: ctx.tenant.actor._id,
            reason: `Policy ${policy._id} period grant including preserved carryover ${plan.carryover}`,
          });
          if (plan.carryover && plan.previous) {
            await ctx.tenantDb.patch("hrLeaveAccounts", plan.previous._id, {
              granted: plan.previous.granted - plan.carryover,
              version: plan.previous.version + 1,
            });
            await ctx.tenantDb.insert("hrLeaveLedger", {
              accountId: plan.previous._id,
              employeeId: employee._id,
              kind: "CARRYOVER",
              grantedDelta: -plan.carryover,
              usedDelta: 0,
              reservedDelta: 0,
              paidUsedDelta: 0,
              paidReservedDelta: 0,
              at: clock.now,
              actorUserId: ctx.tenant.actor._id,
              reason: `Unused annual days transferred to ${id}`,
            });
          }
          changes.push({ field: plan.type, to: plan.period.start });
        }
        if (!documentId) return fail("OPENING_BALANCE_REQUIRED");
        return {
          documentId,
          warehouseId: employee.warehouseId,
          extra: { renewed: plans.length + topups.length },
          changes,
        };
      },
    });
  },
});

/** HR can correct started leave after a closed period has entered its existing revision flow. */
export const adjust = mutationWithOrg({
  args: {
    requestId: v.string(),
    leaveRequestId: v.string(),
    expectedVersion: v.number(),
    restoreDates: v.array(v.string()),
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.requestsManage,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.leave.adjust",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveRequests",
      replay: async (id) => reviewReceipt(ctx, id),
      run: async () => {
        const row = await ctx.tenantDb.get<Request>(
          "hrLeaveRequests",
          args.leaveRequestId,
        );
        if (!row) return fail("NOT_FOUND");
        const employee = await ctx.tenantDb.get<Employee>(
          "hrEmployees",
          row.employeeId,
        );
        if (!employee) return fail("NOT_FOUND");
        const blocker = await reviewAccess(
          ctx,
          await reviewScope(ctx),
          employee,
        );
        if (blocker) return fail(blocker);
        if (!(await holds(ctx, HR_PERMISSION.requestsManage)))
          return fail("NOT_FOUND");
        if (
          row.version !== args.expectedVersion ||
          !(
            row.status === "APPROVED" || row.status === "CANCELLATION_REQUESTED"
          )
        )
          return fail("LEAVE_STALE");
        const reason = cleanReason(args.reason);
        if (!reason) return fail("REASON_REQUIRED");
        const restore = [...new Set(args.restoreDates)];
        if (
          !restore.length ||
          restore.some((date) => !row.dates.includes(date))
        )
          return fail("LEAVE_ADJUST_DATES_INVALID");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        const lockForDate = periodLockReader(
          ctx,
          employee.warehouseId,
          restore,
        );
        for (const date of restore) {
          const periodLock = await lockForDate(date);
          if (periodLock !== null) return fail(periodLock);
          // Hourly leave never took over the attendance day.
          if (row.partial !== undefined) continue;
          const day = await dayOf(ctx, employee._id, date);
          if (
            !day ||
            day.approvedLeaveRequestId !== row._id ||
            day.revision !==
              row.attendanceRevisions?.find((item) => item.date === date)
                ?.revision
          )
            return fail("LEAVE_ATTENDANCE_CONFLICT");
          if ((day.certificationHistory?.length ?? 0) >= 50)
            return fail("CERTIFICATION_HISTORY_LIMIT");
        }
        const days = row.partial === undefined ? restore.length : row.days;
        const paidRestored =
          row.partial === undefined
            ? restore.reduce((sum, date) => sum + paidShare(row, date), 0)
            : row.paidDays;
        for (const date of row.partial === undefined ? restore : []) {
          const day = (await dayOf(ctx, employee._id, date))!;
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            certification: undefined,
            approvedLeaveRequestId: undefined,
            revision: day.revision + 1,
            updatedAt: clock.now,
            ...(day.certification
              ? {
                  certificationHistory: [
                    ...(day.certificationHistory ?? []),
                    {
                      disposition: day.certification.disposition,
                      reason: day.certification.reason,
                      decidedByUserId: day.certification.decidedByUserId,
                      decidedAt: day.certification.decidedAt,
                    },
                  ],
                }
              : {}),
          });
        }
        await releaseClaims(ctx, row, restore);
        await charge(
          ctx,
          { ...row, days, paidDays: paidRestored },
          "RESTORE",
          reason,
        );
        const dates = row.dates.filter((date) => !restore.includes(date));
        const status = dates.length ? "APPROVED" : "CANCELLED";
        await ctx.tenantDb.patch("hrLeaveRequests", row._id, {
          dates,
          days: row.days - days,
          paidDays: row.paidDays - paidRestored,
          status,
          version: row.version + 1,
          updatedAt: clock.now,
          attendanceRevisions: row.attendanceRevisions?.filter(
            (item) => !restore.includes(item.date),
          ),
          history: [
            ...row.history,
            {
              action: "HR_ADJUSTMENT",
              at: clock.now,
              actorUserId: ctx.tenant.actor._id,
              reason: `${reason}; restored dates ${restore.join(", ")}`,
            },
          ],
        });
        await retainReviewer(ctx, employee);
        await deliverNotification(ctx, {
          employeeId: row.employeeId,
          event: "LEAVE_DECIDED",
          title: "Leave request updated",
          resourceId: row._id,
          eventKey: `leave:${row._id}:${row.version + 1}`,
        });
        return {
          documentId: row._id,
          warehouseId: employee.warehouseId,
          extra: { version: row.version + 1, status },
          changes: [
            { field: "restoredDates", to: restore.join(",") },
            { field: "reason", to: reason },
          ],
        };
      },
    }),
});

async function requestRevisions(
  ctx: TenantFunctionContext,
  leaveRequestId: string,
) {
  const revisions = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveRequestRevisions">>(
      "hrLeaveRequestRevisions",
      "by_orgId_leaveRequestId_version",
      [{ field: "leaveRequestId", value: leaveRequestId }],
    )
    .all(101);
  return revisions.map((revision) => ({
    version: revision.version,
    snapshot: revision.snapshot,
    archivedAt: revision.archivedAt,
  }));
}

export const detail = queryWithOrg({
  args: { leaveRequestId: v.string() },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const request = await ctx.tenantDb.get<Request>(
      "hrLeaveRequests",
      args.leaveRequestId,
    );
    if (!request) return { ok: false as const, code: "NOT_FOUND" };
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      request.employeeId,
    );
    if (
      !employee ||
      !(await canReadLeave(ctx, await reviewScope(ctx), employee, request))
    )
      return { ok: false as const, code: "NOT_FOUND" };
    const clock = orgClock(ctx);
    return {
      ok: true as const,
      request,
      attachments: await attachmentViews(ctx, request.attachmentIds ?? []),
      employeeName: employee.displayName,
      employeeCode: employee.code,
      conflict:
        request.status === "PENDING" && clock
          ? await pendingConflict(ctx, employee, request, clock.offset)
          : null,
      canAdjust: await holds(ctx, HR_PERMISSION.requestsManage),
      revisions: await requestRevisions(ctx, request._id),
    };
  },
});

/** Exact retained employee history, independent of current policy activation. */
export const selfDetail = queryWithOrg({
  args: { leaveRequestId: v.string() },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (!employee) return { ok: false as const, code: "HR_NOT_LINKED" };
    const request = await ctx.tenantDb.get<Request>(
      "hrLeaveRequests",
      args.leaveRequestId,
    );
    if (!request || request.employeeId !== employee._id)
      return { ok: false as const, code: "NOT_FOUND" };
    const clock = orgClock(ctx);
    if (!clock) return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    return {
      ok: true as const,
      item: request,
      attachments: await attachmentViews(ctx, request.attachmentIds ?? []),
      today: clock.today,
      revisions: await requestRevisions(ctx, request._id),
    };
  },
});
