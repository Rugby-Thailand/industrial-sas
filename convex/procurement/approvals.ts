import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  authorizeDecision,
  decisionTransition,
  type DecisionOutcome,
} from "../model/procurement/approval";
import { ok } from "../model/result";
import {
  APPROVER,
  POLICY_ADMIN,
  activeDelegators,
  commandOutcome,
  conflictedUsers,
  currentAssignments,
  describeRequest,
  isEligibleApprover,
  loadRequest,
  nameReader,
  openDemand,
  refuse,
  requestDetail,
  requestSummary,
  routedToActor,
  runCommand,
  summarize,
} from "./shared";
import { reachable, scopedRows } from "./destinations";

/*
 * The approver's side: the queue of requests routed to the actor (directly
 * or through an active delegation) and the decision on the current
 * revision. Self-approval is refused here, on the server, whatever the
 * client shows.
 */

const QUEUE_LIMIT = 50;
type Assignment = Doc<"procurementApprovalAssignments">;

const target = {
  table: "procurementRequests",
  id: ({ purchaseRequestId }: { purchaseRequestId: string }) =>
    purchaseRequestId,
} as const;

async function assignmentsOf(
  ctx: TenantFunctionContext,
  approverUserId: string,
): Promise<readonly Assignment[]> {
  return await ctx.tenantDb
    .byIndex<Assignment>(
      "procurementApprovalAssignments",
      "by_orgId_approverUserId_state_assignedAt",
      [
        { field: "approverUserId", value: approverUserId },
        { field: "state", value: "OPEN" },
      ],
    )
    .take(QUEUE_LIMIT + 1, "desc");
}

/** Whether the actor decides this request now, and why not. */
function decisionCheck(
  row: Doc<"procurementRequests">,
  actorUserId: string,
  delegatorUserIds: readonly string[],
  openApproverIds: ReadonlySet<string>,
  outcome: DecisionOutcome = "APPROVED",
  reason?: string,
  expected = { revision: row.revision, version: row.version },
) {
  return authorizeDecision({
    status: row.status,
    revision: row.revision,
    version: row.version,
    expectedRevision: expected.revision,
    expectedVersion: expected.version,
    outcome,
    ...(reason === undefined ? {} : { reason }),
    actorUserId,
    approverUserIds: (row.route?.approverUserIds ?? []).filter((id) =>
      openApproverIds.has(id),
    ),
    delegatorUserIds,
    conflictedUserIds: conflictedUsers(row),
  });
}

function openApprovers(assignments: readonly Assignment[]) {
  return new Set<string>(
    assignments
      .filter((assignment) => assignment.state === "OPEN")
      .map((assignment) => assignment.approverUserId),
  );
}

export const listAssigned = queryWithOrg({
  ...APPROVER,
  target: { table: "procurementApprovalAssignments" },
  args: {},
  returns: v.object({ items: v.array(requestSummary), isDone: v.boolean() }),
  handler: async (ctx) => {
    const actor = ctx.tenant.actor._id;
    const delegators = await activeDelegators(ctx, Date.now());
    const perPrincipal = await Promise.all(
      [actor, ...delegators].map((id) => assignmentsOf(ctx, id)),
    );
    const assignments = perPrincipal
      .flat()
      .sort((left, right) => right.assignedAt - left.assignedAt);
    const openByRequest = new Map<string, Set<string>>();
    for (const assignment of assignments) {
      const key = `${assignment.requestId}:${assignment.revision}`;
      const approvers = openByRequest.get(key) ?? new Set<string>();
      approvers.add(assignment.approverUserId);
      openByRequest.set(key, approvers);
    }
    const seen = new Set<string>();
    const rows: Doc<"procurementRequests">[] = [];
    for (const assignment of assignments) {
      if (seen.has(assignment.requestId)) continue;
      const row = await loadRequest(ctx.tenantDb, assignment.requestId);
      // Only what the actor can decide now: a conflicted request is not theirs.
      if (
        row !== null &&
        row.revision === assignment.revision &&
        decisionCheck(
          row,
          actor,
          delegators,
          openByRequest.get(`${row._id}:${row.revision}`)!,
        ).ok
      ) {
        seen.add(assignment.requestId);
        rows.push(row);
        if (rows.length > QUEUE_LIMIT) break;
      }
    }
    const names = nameReader(ctx);
    return {
      items: await Promise.all(
        rows.slice(0, QUEUE_LIMIT).map((row) => summarize(names, row)),
      ),
      isDone:
        rows.length <= QUEUE_LIMIT &&
        perPrincipal.every((items) => items.length <= QUEUE_LIMIT),
    };
  },
});

export const getAssigned = queryWithOrg({
  ...APPROVER,
  target,
  args: { purchaseRequestId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      request: requestDetail,
      canDecide: v.boolean(),
      blockedBy: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, { purchaseRequestId }) => {
    const row = await loadRequest(ctx.tenantDb, purchaseRequestId);
    if (row === null || row.status === "DRAFT") return null;
    const actor = ctx.tenant.actor._id;
    const delegators = await activeDelegators(ctx, Date.now());
    const routed = await currentAssignments(ctx, row);
    if (!routedToActor(ctx, routed, delegators)) return null;
    const check = decisionCheck(row, actor, delegators, openApprovers(routed));
    const frozen =
      row.status === "RETURNED"
        ? await ctx.tenantDb
            .byIndex<Doc<"procurementRequestRevisions">>(
              "procurementRequestRevisions",
              "by_orgId_requestId_revision",
              [
                { field: "requestId", value: row._id },
                { field: "revision", value: row.revision },
              ],
            )
            .unique()
        : row;
    if (frozen === null) return null;
    return {
      request: await describeRequest(ctx, row, frozen),
      canDecide: check.ok,
      ...(check.ok ? {} : { blockedBy: check.error }),
    };
  },
});

export const decide = mutationWithOrg({
  ...APPROVER,
  target,
  args: {
    requestId: v.string(),
    purchaseRequestId: v.string(),
    expectedRevision: v.number(),
    expectedVersion: v.number(),
    outcome: v.union(
      v.literal("APPROVED"),
      v.literal("RETURNED"),
      v.literal("REJECTED"),
    ),
    reason: v.optional(v.string()),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...args }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.request.decide",
        requestId,
        table: "procurementRequests",
        fingerprint: args,
      },
      async (audit) => {
        const row = await loadRequest(ctx.tenantDb, args.purchaseRequestId);
        if (row === null) return refuse("NOT_FOUND");
        const actor = ctx.tenant.actor._id;
        const now = Date.now();
        const [assignments, delegators] = await Promise.all([
          currentAssignments(ctx, row),
          activeDelegators(ctx, now),
        ]);
        // An unassigned approver cannot use refusals to inspect an unseen request.
        if (
          !conflictedUsers(row).has(actor) &&
          !routedToActor(ctx, assignments, delegators)
        )
          return refuse("NOT_FOUND");
        const accepted = decisionCheck(
          row,
          actor,
          delegators,
          openApprovers(assignments),
          args.outcome,
          args.reason,
          { revision: args.expectedRevision, version: args.expectedVersion },
        );
        if (!accepted.ok) return refuse(accepted.error);
        const next = decisionTransition(row, accepted.value.outcome);
        if (!next.ok) return refuse(next.error);

        await ctx.tenantDb.insert("procurementRequestDecisions", {
          requestId: row._id,
          revision: row.revision,
          outcome: accepted.value.outcome,
          ...(accepted.value.reason === undefined
            ? {}
            : { reason: accepted.value.reason }),
          actorUserId: actor,
          ...(accepted.value.onBehalfOfUserId === undefined
            ? {}
            : {
                onBehalfOfUserId: accepted.value
                  .onBehalfOfUserId as Id<"users">,
              }),
          policyVersion: row.route?.policyVersion ?? 0,
          decidedAt: now,
        });
        await ctx.tenantDb.patch("procurementRequests", row._id, {
          status: next.value.status,
          version: row.version + 1,
          decidedAt: now,
          updatedAt: now,
          updatedByUserId: actor,
        });
        for (const assignment of assignments)
          if (assignment.state === "OPEN")
            await ctx.tenantDb.patch(
              "procurementApprovalAssignments",
              assignment._id,
              { state: "CLOSED" as const },
            );
        if (next.value.status === "APPROVED")
          await openDemand(ctx.tenantDb, row, now);
        await audit(row._id, ["status", "decision"]);
        return ok(row._id);
      },
    ),
});

const MAX_REASSIGN_REASON = 500;
const ORPHAN_SCAN_LIMIT = 100;

/**
 * Open approvers of `row`'s current revision who can still legally decide it:
 * active member, live approval grant, and not conflicted on this request.
 */
async function liveEligibleOpenApprovers(
  ctx: TenantFunctionContext,
  row: Doc<"procurementRequests">,
  assignments: readonly Assignment[],
): Promise<readonly string[]> {
  const conflicts = conflictedUsers(row);
  const openIds = [...openApprovers(assignments)];
  const checks = await Promise.all(
    openIds.map(
      async (userId) =>
        !conflicts.has(userId) && (await isEligibleApprover(ctx, userId)),
    ),
  );
  return openIds.filter((_, index) => checks[index]);
}

const orphanedSummary = v.object({
  purchaseRequestId: v.string(),
  number: v.string(),
  title: v.string(),
  status: v.literal("SUBMITTED"),
  revision: v.number(),
  version: v.number(),
  department: v.string(),
  currency: v.string(),
  totalMinor: v.number(),
  requesterName: v.string(),
  unavailableApprovers: v.array(
    v.object({ userId: v.string(), name: v.string() }),
  ),
  updatedAt: v.number(),
});

/**
 * Submitted requests in the policy admin's warehouse scope whose open
 * assignments have no currently eligible nonconflicted approver.
 */
export const listOrphaned = queryWithOrg({
  ...POLICY_ADMIN,
  target: { table: "procurementRequests" },
  args: { number: v.optional(v.string()) },
  returns: v.object({ items: v.array(orphanedSummary), isDone: v.boolean() }),
  handler: async (ctx, { number }) => {
    const byNumber = async (value: string) => {
      const match = /^PR-(\d+)$/i.exec(value.trim());
      const sequence = Number(match?.[1]);
      if (!Number.isSafeInteger(sequence)) return [];
      const row = await reachable(
        ctx,
        await ctx.tenantDb
          .byIndex<Doc<"procurementRequests">>(
            "procurementRequests",
            "by_orgId_sequence",
            [{ field: "sequence", value: sequence }],
          )
          .unique(),
      );
      return row?.status === "SUBMITTED" ? [row] : [];
    };
    const { rows, complete } = number
      ? { rows: await byNumber(number), complete: true }
      : await scopedRows(ctx, (warehouseId) =>
          warehouseId === undefined
            ? ctx.tenantDb
                .byIndex<Doc<"procurementRequests">>(
                  "procurementRequests",
                  "by_orgId_status_updatedAt",
                  [{ field: "status", value: "SUBMITTED" }],
                )
                .take(ORPHAN_SCAN_LIMIT, "desc")
            : ctx.tenantDb
                .byIndex<Doc<"procurementRequests">>(
                  "procurementRequests",
                  "by_orgId_destinationWarehouseId_status_updatedAt",
                  [
                    { field: "destinationWarehouseId", value: warehouseId },
                    { field: "status", value: "SUBMITTED" },
                  ],
                )
                .take(ORPHAN_SCAN_LIMIT, "desc"),
        );
    const ordered = [...rows].sort((a, b) => b.updatedAt - a.updatedAt);
    const names = nameReader(ctx);
    const items: {
      purchaseRequestId: string;
      number: string;
      title: string;
      status: "SUBMITTED";
      revision: number;
      version: number;
      department: string;
      currency: string;
      totalMinor: number;
      requesterName: string;
      unavailableApprovers: { userId: string; name: string }[];
      updatedAt: number;
    }[] = [];
    for (const row of ordered) {
      const assignments = await currentAssignments(ctx, row);
      const eligible = await liveEligibleOpenApprovers(ctx, row, assignments);
      if (eligible.length > 0) continue;
      const openIds = [...openApprovers(assignments)];
      items.push({
        ...(await summarize(names, row)),
        status: "SUBMITTED",
        revision: row.revision,
        version: row.version,
        unavailableApprovers: await Promise.all(
          openIds.map(async (userId) => ({
            userId,
            name: await names(userId),
          })),
        ),
      });
      if (items.length > QUEUE_LIMIT) break;
    }
    return {
      items: items.slice(0, QUEUE_LIMIT),
      isDone:
        complete &&
        items.length <= QUEUE_LIMIT &&
        rows.length < ORPHAN_SCAN_LIMIT,
    };
  },
});

export const getOrphaned = queryWithOrg({
  ...POLICY_ADMIN,
  target,
  args: { purchaseRequestId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      request: requestDetail,
      orphanedApproval: v.boolean(),
      unavailableApprovers: v.array(
        v.object({ userId: v.string(), name: v.string() }),
      ),
    }),
  ),
  handler: async (ctx, { purchaseRequestId }) => {
    const row = await reachable(
      ctx,
      await loadRequest(ctx.tenantDb, purchaseRequestId),
    );
    if (row?.status !== "SUBMITTED") return null;
    const assignments = await currentAssignments(ctx, row);
    const eligible = await liveEligibleOpenApprovers(ctx, row, assignments);
    if (eligible.length > 0) return null;
    const names = nameReader(ctx);
    const openIds = [...openApprovers(assignments)];
    return {
      request: await describeRequest(ctx, row),
      orphanedApproval: true,
      unavailableApprovers: await Promise.all(
        openIds.map(async (userId) => ({ userId, name: await names(userId) })),
      ),
    };
  },
});

/**
 * Audited recovery of a submitted request whose open approvers are all
 * ineligible (departed or grant revoked). Retains the original route snapshot
 * and assigns the current revision to a current eligible, nonconflicted approver.
 */
export const reassignOrphaned = mutationWithOrg({
  ...POLICY_ADMIN,
  target,
  args: {
    requestId: v.string(),
    purchaseRequestId: v.string(),
    expectedRevision: v.number(),
    expectedVersion: v.number(),
    replacementApproverUserId: v.id("users"),
    reason: v.string(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...args }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.approval.reassignOrphaned",
        requestId,
        table: "procurementRequests",
        fingerprint: args,
      },
      async (audit) => {
        const row = await reachable(
          ctx,
          await loadRequest(ctx.tenantDb, args.purchaseRequestId),
        );
        if (row === null) return refuse("NOT_FOUND");
        if (row.status !== "SUBMITTED" || row.route === undefined)
          return refuse("NOT_SUBMITTED");
        if (
          row.revision !== args.expectedRevision ||
          row.version !== args.expectedVersion
        )
          return refuse("STALE_REVISION");
        const reason = args.reason.trim();
        if (reason.length === 0 || reason.length > MAX_REASSIGN_REASON)
          return refuse("REASON_REQUIRED", "reason");

        const assignments = await currentAssignments(ctx, row);
        const liveEligible = await liveEligibleOpenApprovers(
          ctx,
          row,
          assignments,
        );
        if (liveEligible.length > 0) return refuse("APPROVER_STILL_ELIGIBLE");

        if (!(await isEligibleApprover(ctx, args.replacementApproverUserId)))
          return refuse("APPROVER_INELIGIBLE");
        if (conflictedUsers(row).has(args.replacementApproverUserId))
          return refuse("SELF_APPROVAL");

        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fromApproverUserIds = [
          ...new Set(
            assignments
              .filter((assignment) => assignment.state === "OPEN")
              .map((assignment) => assignment.approverUserId),
          ),
        ];
        for (const assignment of assignments) {
          if (assignment.state === "OPEN") {
            await ctx.tenantDb.patch(
              "procurementApprovalAssignments",
              assignment._id,
              { state: "CLOSED" as const },
            );
          }
        }
        await ctx.tenantDb.insert("procurementApprovalAssignments", {
          requestId: row._id,
          revision: row.revision,
          approverUserId: args.replacementApproverUserId,
          state: "OPEN" as const,
          assignedAt: now,
        });
        const originalApproverUserIds =
          row.route.originalApproverUserIds ?? row.route.approverUserIds;
        const nextRoute = {
          ...row.route,
          originalApproverUserIds,
          approverUserIds: [args.replacementApproverUserId],
        };
        const nextReassignments = [
          ...(row.reassignments ?? []),
          {
            revision: row.revision,
            fromApproverUserIds,
            toApproverUserId: args.replacementApproverUserId,
            reason,
            reassignedByUserId: actor,
            reassignedAt: now,
          },
        ];
        await ctx.tenantDb.patch("procurementRequests", row._id, {
          route: nextRoute,
          reassignments: nextReassignments,
          version: row.version + 1,
          updatedAt: now,
          updatedByUserId: actor,
        });
        await audit(row._id, ["route", "reassignments", "version"]);
        return ok(row._id);
      },
    ),
});
