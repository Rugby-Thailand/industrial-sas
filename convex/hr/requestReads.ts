/** HR request lists, the approval queue, details and their files. */
import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { delegationCovers } from "../model/hr/requests";
import { delegationsToday } from "./approvalFlows";
import { attachmentViews, signAttachment } from "./attachments";
import { HR_LANE } from "./requests";
import {
  requestKindValidator,
  requestStatusValidator,
} from "./schema/requests";
import {
  fail,
  holds,
  linkedEmployee,
  memberName,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

type Request = Doc<"hrRequests">;
type Assignment = Doc<"hrRequestAssignments">;
const getRequest = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Request>("hrRequests", id);
const getEmployee = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Employee>("hrEmployees", id);

export async function summary(ctx: TenantFunctionContext, request: Request) {
  const employee = await getEmployee(ctx, request.employeeId);
  return {
    id: request._id,
    number: request.number,
    kind: request.kind,
    status: request.status,
    employee: {
      id: request.employeeId,
      code: employee?.code ?? "",
      displayName: employee?.displayName ?? "",
    },
    fromDate: request.fromDate,
    toDate: request.toDate,
    reason: request.reason,
    currentStep: request.currentStep,
    stepCount: request.steps.length,
    submittedAt: request.submittedAt,
    version: request.version,
  };
}

/** Why the actor oversees an employee, without HR administration. */
const relationValidator = v.union(
  v.literal("REPORTING_LINE"),
  v.literal("DEPARTMENT"),
);
type Relation = Infer<typeof relationValidator>;

/** The relations the actor holds over one employee, inside their sites. */
async function relationsTo(
  ctx: TenantFunctionContext,
  employee: Employee,
  own: Employee | null,
): Promise<readonly Relation[]> {
  if (own?._id === employee._id) return [];
  const relations: Relation[] = [];
  if (employee.supervisorUserId === ctx.tenant.actor._id)
    relations.push("REPORTING_LINE");
  if (own !== null && employee.departmentId !== undefined) {
    const department = await ctx.tenantDb.get<Doc<"hrDepartments">>(
      "hrDepartments",
      employee.departmentId,
    );
    if (department?.managerEmployeeId === own._id) relations.push("DEPARTMENT");
  }
  return relations.length > 0 &&
    (await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
    ? relations
    : [];
}

/** The queue's tabs; leave and time corrections keep their own queues. */
const KIND_GROUPS = {
  GENERAL: ["OVERTIME", "OFFSITE"],
  SHIFT: ["SHIFT_CHANGE", "SHIFT_SWAP"],
  HOLIDAY: ["HOLIDAY_CHANGE"],
  MONEY: ["EXPENSE", "ADVANCE"],
} as const satisfies Record<string, readonly Request["kind"][]>;
const filterArgs = {
  group: v.optional(
    v.union(
      v.literal("GENERAL"),
      v.literal("SHIFT"),
      v.literal("HOLIDAY"),
      v.literal("MONEY"),
    ),
  ),
  /** Part of the document number, employee code or name. */
  search: v.optional(v.string()),
  /** Requests whose own dates touch this range. */
  from: v.optional(v.string()),
  to: v.optional(v.string()),
};
function matches(
  item: Awaited<ReturnType<typeof summary>>,
  filter: {
    readonly group?: keyof typeof KIND_GROUPS | undefined;
    readonly search?: string | undefined;
    readonly from?: string | undefined;
    readonly to?: string | undefined;
  },
) {
  const text = filter.search?.trim().toLowerCase();
  return (
    (filter.group === undefined ||
      (KIND_GROUPS[filter.group] as readonly string[]).includes(item.kind)) &&
    (filter.from === undefined || item.toDate >= filter.from) &&
    (filter.to === undefined || item.fromDate <= filter.to) &&
    (!text ||
      [item.number, item.employee.code, item.employee.displayName].some(
        (value) => value.toLowerCase().includes(text),
      ))
  );
}

const pageArgs = {
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};
const pageLimit = (limit: number | undefined) =>
  Number.isFinite(limit) ? Math.max(1, Math.min(50, Math.floor(limit!))) : 20;

/** The actor's own requests, newest first. */
export const mine = queryWithOrg({
  args: { ...pageArgs, status: v.optional(requestStatusValidator) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const page = await ctx.tenantDb
      .byIndex<Request>("hrRequests", "by_orgId_employeeId_submittedAt", [
        { field: "employeeId", value: employee._id },
      ])
      .page({
        limit: pageLimit(args.limit),
        order: "desc",
        ...(args.cursor ? { cursor: args.cursor } : {}),
      });
    return {
      ok: true as const,
      // A filtered page may be short; the cursor still advances.
      items: await Promise.all(
        page.page
          .filter((row) => !args.status || row.status === args.status)
          .map((row) => summary(ctx, row)),
      ),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/**
 * The organization's date, when it is the one the client asked with. The
 * client sends its date only to ask again after midnight. Trusting it would
 * let a former stand-in go on reading with an old one.
 */
export function businessToday(ctx: TenantFunctionContext, asked: string) {
  const clock = orgClock(ctx);
  if (clock === null)
    return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
  return clock.today === asked
    ? { ok: true as const, today: clock.today, now: clock.now }
    : { ok: false as const, code: "BUSINESS_DATE_CHANGED" };
}

/** Waiting for the actor, for people they stand in for, or for HR. */
export const queue = queryWithOrg({
  args: {
    /** See `businessToday`. */
    today: v.string(),
    kind: v.optional(requestKindValidator),
    ...filterArgs,
    limit: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestAssignments" },
  handler: async (ctx, args) => {
    const day = businessToday(ctx, args.today);
    if (!day.ok) return day;
    const limit = pageLimit(args.limit);
    const hr = await holds(ctx, HR_PERMISSION.requestsManage);
    const scope = hr ? await siteScope(ctx) : null;
    const active = await delegationsToday(ctx, day.today);
    const keys = [
      ctx.tenant.actor._id as string,
      ...new Set(active.map((row) => row.delegatorUserId as string)),
      ...(hr ? [HR_LANE] : []),
    ];
    const seen = new Set<string>();
    const items: (Awaited<ReturnType<typeof summary>> & {
      purpose: Assignment["purpose"];
      onBehalfOfUserId?: string;
    })[] = [];
    let complete = true;
    const read = async (key: string) => {
      // A site-scoped HR administrator reads the HR lane site by site, so
      // other sites' requests never crowd theirs out.
      const sites =
        key === HR_LANE && scope !== null && !scope.all && scope.complete
          ? [...scope.ids]
          : null;
      const batches = await Promise.all(
        (sites ?? [null]).map((site) =>
          ctx.tenantDb
            .byIndex<Assignment>(
              "hrRequestAssignments",
              site === null
                ? "by_orgId_approverKey_submittedAt"
                : "by_orgId_approverKey_warehouseId_submittedAt",
              [
                { field: "approverKey", value: key },
                ...(site === null
                  ? []
                  : [{ field: "warehouseId", value: site }]),
              ],
            )
            .take(100),
        ),
      );
      if (batches.some((rows) => rows.length === 100)) complete = false;
      return batches.flat();
    };
    for (const key of keys) {
      const rows = await read(key);
      for (const row of rows) {
        if (seen.has(row.requestId) || (args.kind && row.kind !== args.kind))
          continue;
        const delegated = key !== HR_LANE && key !== ctx.tenant.actor._id;
        if (
          delegated &&
          !active.some(
            (item) =>
              item.delegatorUserId === key &&
              delegationCovers(item, day.today, row.kind),
          )
        )
          continue;
        const request = await getRequest(ctx, row.requestId);
        if (request === null) continue;
        if (
          key === HR_LANE &&
          !(await siteAllowed(ctx, scope!, request.warehouseId))
        )
          continue;
        seen.add(row.requestId);
        const item = await summary(ctx, request);
        if (!matches(item, args)) continue;
        items.push({
          ...item,
          purpose: row.purpose,
          ...(delegated ? { onBehalfOfUserId: key } : {}),
        });
      }
    }
    items.sort((a, b) => a.submittedAt - b.submittedAt);
    return {
      ok: true as const,
      items: items.slice(0, limit),
      total: items.length,
      complete: complete && items.length <= limit,
    };
  },
});

/**
 * Requests of people the actor supervises, or of the department they manage.
 * Reading never grants a decision: only the current step's approvers decide.
 */
export const team = queryWithOrg({
  args: {
    ...pageArgs,
    relation: relationValidator,
    kind: requestKindValidator,
    status: v.optional(requestStatusValidator),
    ...filterArgs,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const own = await linkedEmployee(ctx);
    const page = await ctx.tenantDb
      .byIndex<Request>("hrRequests", "by_orgId_kind_submittedAt", [
        { field: "kind", value: args.kind },
      ])
      .page({
        limit: pageLimit(args.limit),
        order: "desc",
        ...(args.cursor ? { cursor: args.cursor } : {}),
      });
    const overseen = new Map<string, boolean>();
    const items = [];
    for (const row of page.page) {
      if (args.status && row.status !== args.status) continue;
      let visible = overseen.get(row.employeeId);
      if (visible === undefined) {
        const employee = await getEmployee(ctx, row.employeeId);
        visible =
          employee !== null &&
          (await relationsTo(ctx, employee, own)).includes(args.relation);
        overseen.set(row.employeeId, visible);
      }
      if (!visible) continue;
      const item = await summary(ctx, row);
      if (matches(item, args)) items.push(item);
    }
    // A filtered page may be short; the cursor still advances.
    return { items, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

/**
 * The employee, their supervisor or department manager, anyone on the chain
 * or standing in, or HR in scope.
 */
export async function canRead(ctx: TenantFunctionContext, request: Request) {
  const actor = ctx.tenant.actor._id;
  const own = await linkedEmployee(ctx);
  if (own?._id === request.employeeId || request.submittedByUserId === actor)
    return true;
  if (request.steps.some((step) => step.approverUserIds.includes(actor)))
    return true;
  if (
    (await holds(ctx, HR_PERMISSION.requestsManage)) &&
    (await siteAllowed(ctx, await siteScope(ctx), request.warehouseId))
  )
    return true;
  const employee = await getEmployee(ctx, request.employeeId);
  if (employee !== null && (await relationsTo(ctx, employee, own)).length > 0)
    return true;
  // Reading accepts a stand-in that has started or is still running.
  const today = orgClock(ctx)?.today;
  if (today === undefined) return false;
  const delegations = await ctx.tenantDb
    .byIndex<Doc<"hrApprovalDelegations">>(
      "hrApprovalDelegations",
      "by_orgId_delegateUserId_toDate",
      [{ field: "delegateUserId", value: actor }],
      { field: "toDate", lower: { value: today, inclusive: true } },
    )
    .take(50, "desc");
  return delegations.some(
    (row) =>
      row.revokedAt === undefined &&
      row.fromDate <= today &&
      (row.kinds === undefined || row.kinds.includes(request.kind)) &&
      request.steps.some((step) =>
        step.approverUserIds.includes(row.delegatorUserId),
      ),
  );
}

export const detail = queryWithOrg({
  args: { id: v.id("hrRequests") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const request = await getRequest(ctx, args.id);
    if (request === null || !(await canRead(ctx, request)))
      return { ok: false as const, code: "NOT_FOUND" };
    const names = new Map<string, Promise<string | null>>();
    const name = (id: string | undefined) => memberName(ctx, id, names);
    return {
      ok: true as const,
      ...(await summary(ctx, request)),
      details: request.details,
      revision: request.revision,
      attachments: await attachmentViews(ctx, request.attachmentIds),
      steps: await Promise.all(
        request.steps.map(async (step) => ({
          ...step,
          approvers: await Promise.all(step.approverUserIds.map(name)),
          decidedBy: await name(step.decidedByUserId),
          onBehalfOf: await name(step.onBehalfOfUserId),
        })),
      ),
      history: await Promise.all(
        request.history.map(async (item) => ({
          ...item,
          actor: await name(item.actorUserId),
        })),
      ),
    };
  },
});

export const openAttachment = mutationWithOrg({
  args: { id: v.id("hrRequests"), attachmentId: v.id("hrAttachments") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrAttachments" },
  handler: async (ctx, args) => {
    const request = await getRequest(ctx, args.id);
    if (request === null || !(await canRead(ctx, request)))
      return fail("NOT_FOUND", "id");
    return await signAttachment(ctx, args.attachmentId, request._id, [
      ...request.attachmentIds,
      ...(request.details.kind === "EXPENSE"
        ? request.details.lines.flatMap((line) => line.attachmentIds)
        : []),
    ]);
  },
});

/** Every request of a kind in HR's sites, newest first. */
export const list = queryWithOrg({
  args: {
    ...pageArgs,
    kind: requestKindValidator,
    status: v.optional(requestStatusValidator),
    employeeId: v.optional(v.id("hrEmployees")),
    ...filterArgs,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.requestsManage,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const scope = await siteScope(ctx);
    const page = await ctx.tenantDb
      .byIndex<Request>("hrRequests", "by_orgId_kind_submittedAt", [
        { field: "kind", value: args.kind },
      ])
      .page({
        limit: pageLimit(args.limit),
        order: "desc",
        ...(args.cursor ? { cursor: args.cursor } : {}),
      });
    const items = [];
    for (const row of page.page) {
      if (args.status && row.status !== args.status) continue;
      if (args.employeeId && row.employeeId !== args.employeeId) continue;
      if (!(await siteAllowed(ctx, scope, row.warehouseId))) continue;
      const item = await summary(ctx, row);
      if (matches(item, args)) items.push(item);
    }
    return { items, nextCursor: page.isDone ? null : page.continueCursor };
  },
});
