/** HR request lists, the approval queue, details and their files. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { attachmentViews, signAttachment } from "./attachments";
import {
  requestKindValidator,
  requestStatusValidator,
} from "./schema/requests";
import {
  fail,
  holds,
  linkedEmployee,
  memberName,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

type Request = Doc<"hrRequests">;
type Assignment = Doc<"hrRequestAssignments">;
const HR_LANE = "HR";
const getRequest = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Request>("hrRequests", id);
const getEmployee = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Employee>("hrEmployees", id);

async function summary(ctx: TenantFunctionContext, request: Request) {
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

/** Waiting for the actor, for people they stand in for, or for HR. */
export const queue = queryWithOrg({
  args: {
    /** The caller's business date; the query itself never reads the clock. */
    today: v.string(),
    kind: v.optional(requestKindValidator),
    limit: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestAssignments" },
  handler: async (ctx, args) => {
    const limit = pageLimit(args.limit);
    const hr = await holds(ctx, HR_PERMISSION.adminManage);
    const scope = hr ? await siteScope(ctx) : null;
    const delegations = await ctx.tenantDb
      .byIndex<Doc<"hrApprovalDelegations">>(
        "hrApprovalDelegations",
        "by_orgId_delegateUserId_toDate",
        [{ field: "delegateUserId", value: ctx.tenant.actor._id }],
        { field: "toDate", lower: { value: args.today, inclusive: true } },
      )
      .take(50);
    const active = delegations.filter(
      (row) => row.revokedAt === undefined && row.fromDate <= args.today,
    );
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
    for (const key of keys) {
      const rows = await ctx.tenantDb
        .byIndex<Assignment>(
          "hrRequestAssignments",
          "by_orgId_approverKey_submittedAt",
          [{ field: "approverKey", value: key }],
        )
        .take(100);
      if (rows.length === 100) complete = false;
      for (const row of rows) {
        if (seen.has(row.requestId) || (args.kind && row.kind !== args.kind))
          continue;
        const delegated = key !== HR_LANE && key !== ctx.tenant.actor._id;
        if (
          delegated &&
          !active.some(
            (item) =>
              item.delegatorUserId === key &&
              (item.kinds === undefined || item.kinds.includes(row.kind)),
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
        items.push({
          ...(await summary(ctx, request)),
          purpose: row.purpose,
          ...(delegated ? { onBehalfOfUserId: key } : {}),
        });
      }
    }
    items.sort((a, b) => a.submittedAt - b.submittedAt);
    return {
      items: items.slice(0, limit),
      total: items.length,
      complete: complete && items.length <= limit,
    };
  },
});

/** The employee, anyone on the chain or standing in, or HR in scope. */
async function canRead(ctx: TenantFunctionContext, request: Request) {
  const actor = ctx.tenant.actor._id;
  const own = await linkedEmployee(ctx);
  if (own?._id === request.employeeId || request.submittedByUserId === actor)
    return true;
  if (request.steps.some((step) => step.approverUserIds.includes(actor)))
    return true;
  if (
    (await holds(ctx, HR_PERMISSION.adminManage)) &&
    (await siteAllowed(ctx, await siteScope(ctx), request.warehouseId))
  )
    return true;
  // Deciding checks the delegation's dates; reading accepts any live one.
  const delegations = await ctx.tenantDb
    .byIndex<Doc<"hrApprovalDelegations">>(
      "hrApprovalDelegations",
      "by_orgId_delegateUserId_toDate",
      [{ field: "delegateUserId", value: actor }],
    )
    .take(50, "desc");
  return delegations.some(
    (row) =>
      row.revokedAt === undefined &&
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
    return await signAttachment(ctx, args.attachmentId, request._id);
  },
});

/** Every request of a kind in HR's sites, newest first. */
export const list = queryWithOrg({
  args: {
    ...pageArgs,
    kind: requestKindValidator,
    status: v.optional(requestStatusValidator),
    employeeId: v.optional(v.id("hrEmployees")),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.adminManage,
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
      items.push(await summary(ctx, row));
    }
    return { items, nextCursor: page.isDone ? null : page.continueCursor };
  },
});
