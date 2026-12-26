/** Who approves which HR request, in what order, and who stands in. */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import {
  buildSteps,
  delegationCovers,
  MAX_FLOW_STEPS,
  MAX_STEP_APPROVERS,
  MONEY_KINDS,
  type HrDelegationKind,
  type HrFlowKind,
  type ResolvedStep,
} from "../model/hr/requests";
import {
  delegationKindValidator,
  flowKindValidator,
  flowNodeValidator,
} from "./schema/requests";
import {
  fail,
  hrCommand,
  holds,
  orgClock,
  type Employee,
  type Refusal,
} from "./shared";

type Flow = Doc<"hrApprovalFlows">;
export type Delegation = Doc<"hrApprovalDelegations">;
type FlowNode = Infer<typeof flowNodeValidator>;
const ANY_DEPARTMENT = "*";
/** Occupants of one position or level read per step. */
const MAX_OCCUPANTS = 100;

async function flowRow(
  ctx: TenantFunctionContext,
  kind: HrFlowKind,
  departmentKey: string,
) {
  return await ctx.tenantDb
    .byIndex<Flow>("hrApprovalFlows", "by_orgId_kind_departmentKey", [
      { field: "kind", value: kind },
      { field: "departmentKey", value: departmentKey },
    ])
    .unique();
}

/** The department's own active flow, else the organization's, else null. */
export async function configuredFlow(
  ctx: TenantFunctionContext,
  kind: HrFlowKind,
  departmentId: string | undefined,
): Promise<readonly FlowNode[] | null> {
  if (departmentId !== undefined) {
    const own = await flowRow(ctx, kind, departmentId);
    if (own?.active) return own.nodes;
  }
  const shared = await flowRow(ctx, kind, ANY_DEPARTMENT);
  return shared?.active ? shared.nodes : null;
}

async function occupants(
  ctx: TenantFunctionContext,
  employee: Employee,
  index: "by_orgId_levelId" | "by_orgId_positionId",
  field: "levelId" | "positionId",
  value: string,
): Promise<readonly string[]> {
  const rows = (
    await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", index, [{ field, value }])
      .take(MAX_OCCUPANTS)
  ).filter((row) => row.status === "ACTIVE" && row.userId !== undefined);
  // The same department decides first; a company-wide post covers the rest.
  const near = rows.filter((row) => row.departmentId === employee.departmentId);
  return (near.length > 0 ? near : rows)
    .slice(0, MAX_STEP_APPROVERS)
    .map((row) => row.userId!);
}

async function candidatesOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  node: FlowNode,
): Promise<readonly string[]> {
  switch (node.type) {
    case "SUPERVISOR":
      return employee.supervisorUserId ? [employee.supervisorUserId] : [];
    case "DEPARTMENT_MANAGER": {
      if (employee.departmentId === undefined) return [];
      const department = await ctx.tenantDb.get<Doc<"hrDepartments">>(
        "hrDepartments",
        employee.departmentId,
      );
      if (department?.managerEmployeeId === undefined) return [];
      const manager = await ctx.tenantDb.get<Employee>(
        "hrEmployees",
        department.managerEmployeeId,
      );
      return manager?.status === "ACTIVE" && manager.userId
        ? [manager.userId]
        : [];
    }
    case "LEVEL":
      return await occupants(
        ctx,
        employee,
        "by_orgId_levelId",
        "levelId",
        node.levelId,
      );
    case "POSITION":
      return await occupants(
        ctx,
        employee,
        "by_orgId_positionId",
        "positionId",
        node.positionId,
      );
    case "USERS":
      return node.userIds;
    case "HR":
      return [];
  }
}

/** Candidates who are still active members; a step of none goes to HR. */
async function activeCandidates(
  ctx: TenantFunctionContext,
  employee: Employee,
  node: FlowNode,
): Promise<readonly string[]> {
  const active: string[] = [];
  for (const userId of await candidatesOf(ctx, employee, node))
    if ((await ctx.members.get(userId))?.active === true) active.push(userId);
  return active;
}

/** Snapshot the chain for one submission. Default: the supervisor, else HR. */
export async function resolveSteps(
  ctx: TenantFunctionContext,
  kind: HrFlowKind,
  employee: Employee,
  conflictedUserIds: ReadonlySet<string>,
): Promise<readonly ResolvedStep[]> {
  const nodes = (await configuredFlow(ctx, kind, employee.departmentId)) ?? [
    { type: "SUPERVISOR" as const },
  ];
  return buildSteps(
    await Promise.all(
      nodes.map(async (node) => ({
        label: node.type,
        lane: node.type === "HR" ? ("HR" as const) : ("USERS" as const),
        candidates: await activeCandidates(ctx, employee, node),
      })),
    ),
    conflictedUserIds,
  );
}

/**
 * The actor's stand-ins today, whatever they cover. One counts only while the
 * person it stands in for is still an active member.
 */
export async function delegationsToday(
  ctx: TenantFunctionContext,
  today: string,
): Promise<readonly Delegation[]> {
  const rows = await ctx.tenantDb
    .byIndex<Delegation>(
      "hrApprovalDelegations",
      "by_orgId_delegateUserId_toDate",
      [{ field: "delegateUserId", value: ctx.tenant.actor._id }],
      { field: "toDate", lower: { value: today, inclusive: true } },
    )
    .take(MAX_OCCUPANTS);
  const active: Delegation[] = [];
  for (const row of rows)
    if (
      row.revokedAt === undefined &&
      row.fromDate <= today &&
      (await ctx.members.get(row.delegatorUserId))?.active === true
    )
      active.push(row);
  return active;
}

/** The actor's stand-ins that cover this kind today. */
export const activeDelegations = async (
  ctx: TenantFunctionContext,
  kind: HrDelegationKind,
  today: string,
): Promise<readonly Delegation[]> =>
  (await delegationsToday(ctx, today)).filter((row) =>
    delegationCovers(row, today, kind),
  );

/**
 * People whose approvals the actor may decide today for this kind, never on a
 * request whose employee or submitter set the stand-in up.
 */
export const delegatorsFor = (
  delegations: readonly Delegation[],
  kind: HrFlowKind,
  today: string,
  conflictedUserIds: ReadonlySet<string>,
): readonly Id<"users">[] =>
  delegations
    .filter(
      (row) =>
        delegationCovers(row, today, kind) &&
        !conflictedUserIds.has(row.createdByUserId),
    )
    .map((row) => row.delegatorUserId);

export const activeDelegators = async (
  ctx: TenantFunctionContext,
  kind: HrFlowKind,
  today: string,
  conflictedUserIds: ReadonlySet<string>,
): Promise<readonly Id<"users">[]> =>
  delegatorsFor(
    await delegationsToday(ctx, today),
    kind,
    today,
    conflictedUserIds,
  );

export const flows = queryWithOrg({
  args: { kind: flowKindValidator },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrApprovalFlows" },
  handler: async (ctx, args) =>
    await ctx.tenantDb
      .byIndex<Flow>("hrApprovalFlows", "by_orgId_kind_departmentKey", [
        { field: "kind", value: args.kind },
      ])
      .all(1000),
});

async function nodeRefusal(
  ctx: TenantFunctionContext,
  node: FlowNode,
): Promise<Refusal | null> {
  if (node.type === "LEVEL") {
    const row = await ctx.tenantDb.get("hrPositionLevels", node.levelId);
    return row === null ? fail("NOT_FOUND", "levelId") : null;
  }
  if (node.type === "POSITION") {
    const row = await ctx.tenantDb.get("hrPositions", node.positionId);
    return row === null ? fail("NOT_FOUND", "positionId") : null;
  }
  if (node.type !== "USERS") return null;
  if (
    node.userIds.length === 0 ||
    node.userIds.length > MAX_STEP_APPROVERS ||
    new Set(node.userIds).size !== node.userIds.length
  )
    return fail("FLOW_APPROVERS_INVALID", "userIds");
  for (const userId of node.userIds)
    if ((await ctx.members.get(userId))?.active !== true)
      return fail("FLOW_APPROVERS_INVALID", "userIds");
  return null;
}

export const saveFlow = mutationWithOrg({
  args: {
    requestId: v.string(),
    kind: flowKindValidator,
    departmentId: v.optional(v.id("hrDepartments")),
    nodes: v.array(flowNodeValidator),
    active: v.boolean(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrApprovalFlows" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.approvalFlow.save",
      requestId: args.requestId,
      payload: args,
      table: "hrApprovalFlows",
      run: async () => {
        if (args.nodes.length > MAX_FLOW_STEPS)
          return fail("FLOW_TOO_LONG", "nodes");
        // No steps means approved on submission; never for money or leave.
        if (
          args.nodes.length === 0 &&
          (MONEY_KINDS.has(args.kind) || args.kind === "LEAVE")
        )
          return fail("FLOW_APPROVAL_REQUIRED", "nodes");
        if (
          args.departmentId !== undefined &&
          (await ctx.tenantDb.get("hrDepartments", args.departmentId)) === null
        )
          return fail("NOT_FOUND", "departmentId");
        for (const node of args.nodes) {
          const refused = await nodeRefusal(ctx, node);
          if (refused) return refused;
        }
        const departmentKey = args.departmentId ?? ANY_DEPARTMENT;
        const row = await flowRow(ctx, args.kind, departmentKey);
        if ((row?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const fields = {
          kind: args.kind,
          departmentKey,
          nodes: args.nodes,
          active: args.active,
          version: args.expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert("hrApprovalFlows", fields),
          };
        await ctx.tenantDb.patch("hrApprovalFlows", row._id, fields);
        return { documentId: row._id };
      },
    }),
});

/** Delegations the actor gave or received; HR may read another member's. */
export const delegations = queryWithOrg({
  args: { userId: v.optional(v.id("users")) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrApprovalDelegations" },
  handler: async (ctx, args) => {
    const userId = args.userId ?? ctx.tenant.actor._id;
    if (
      userId !== ctx.tenant.actor._id &&
      !(await holds(ctx, HR_PERMISSION.requestsManage))
    )
      return { given: [], received: [] };
    const read = (index: string, field: string) =>
      ctx.tenantDb
        .byIndex<Doc<"hrApprovalDelegations">>("hrApprovalDelegations", index, [
          { field, value: userId },
        ])
        .take(50, "desc");
    return {
      given: await read("by_orgId_delegatorUserId_toDate", "delegatorUserId"),
      received: await read("by_orgId_delegateUserId_toDate", "delegateUserId"),
    };
  },
});

export const createDelegation = mutationWithOrg({
  args: {
    requestId: v.string(),
    /** HR may set one up for an approver who is away. */
    delegatorUserId: v.optional(v.id("users")),
    delegateUserId: v.id("users"),
    fromDate: v.string(),
    toDate: v.string(),
    kinds: v.optional(v.array(delegationKindValidator)),
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrApprovalDelegations" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.approvalDelegation.create",
      requestId: args.requestId,
      payload: args,
      table: "hrApprovalDelegations",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const delegatorUserId = args.delegatorUserId ?? ctx.tenant.actor._id;
        // Only an organization-wide HR administrator sets one up for someone
        // else, since an approver's requests can come from any site, and
        // never naming themselves, as with reassigning a step.
        if (
          delegatorUserId !== ctx.tenant.actor._id &&
          (ctx.tenant.membership.scopeMode !== "ORG_WIDE" ||
            !(await holds(ctx, HR_PERMISSION.requestsManage)))
        )
          return fail("NOT_FOUND", "delegatorUserId");
        if (
          delegatorUserId !== ctx.tenant.actor._id &&
          args.delegateUserId === ctx.tenant.actor._id
        )
          return fail("DELEGATE_INVALID", "delegateUserId");
        if (delegatorUserId === args.delegateUserId)
          return fail("DELEGATE_INVALID", "delegateUserId");
        for (const [field, userId] of [
          ["delegatorUserId", delegatorUserId],
          ["delegateUserId", args.delegateUserId],
        ] as const)
          if ((await ctx.members.get(userId))?.active !== true)
            return fail("DELEGATE_INVALID", field);
        if (
          !isIsoDate(args.fromDate) ||
          !isIsoDate(args.toDate) ||
          args.toDate < args.fromDate ||
          args.toDate < clock.today
        )
          return fail("DATE_RANGE_INVALID", "toDate");
        const reason = args.reason.trim();
        if (reason.length === 0 || reason.length > 300)
          return fail("REASON_REQUIRED", "reason");
        return {
          documentId: await ctx.tenantDb.insert("hrApprovalDelegations", {
            delegatorUserId,
            delegateUserId: args.delegateUserId,
            fromDate: args.fromDate,
            toDate: args.toDate,
            ...(args.kinds === undefined ? {} : { kinds: args.kinds }),
            reason,
            createdAt: clock.now,
            createdByUserId: ctx.tenant.actor._id,
          }),
        };
      },
    }),
});

export const revokeDelegation = mutationWithOrg({
  args: { requestId: v.string(), delegationId: v.id("hrApprovalDelegations") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrApprovalDelegations" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.approvalDelegation.revoke",
      requestId: args.requestId,
      payload: args,
      table: "hrApprovalDelegations",
      run: async () => {
        const row = await ctx.tenantDb.get<Doc<"hrApprovalDelegations">>(
          "hrApprovalDelegations",
          args.delegationId,
        );
        if (
          row === null ||
          (row.delegatorUserId !== ctx.tenant.actor._id &&
            !(await holds(ctx, HR_PERMISSION.requestsManage)))
        )
          return fail("NOT_FOUND", "delegationId");
        if (row.revokedAt === undefined)
          await ctx.tenantDb.patch("hrApprovalDelegations", row._id, {
            revokedAt: Date.now(),
            revokedByUserId: ctx.tenant.actor._id,
          });
        return { documentId: row._id };
      },
    }),
});
