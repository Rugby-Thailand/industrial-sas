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
  MAX_RULE_APPROVERS,
  activeDelegators,
  commandOutcome,
  conflictedUsers,
  describeRequest,
  loadRequest,
  nameReader,
  openDemand,
  refuse,
  requestDetail,
  requestSummary,
  runCommand,
  summarize,
} from "./shared";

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

/**
 * Every approver of the current revision. A rule names at most
 * `MAX_RULE_APPROVERS`; a larger set fails rather than closing only some.
 */
async function currentAssignments(
  ctx: TenantFunctionContext,
  row: Doc<"procurementRequests">,
) {
  return await ctx.tenantDb
    .byIndex<Assignment>(
      "procurementApprovalAssignments",
      "by_orgId_requestId_revision",
      [
        { field: "requestId", value: row._id },
        { field: "revision", value: row.revision },
      ],
    )
    .all(MAX_RULE_APPROVERS);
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
    // A prior assignment does not expose a new revision or unsubmitted edits.
    const routed = await currentAssignments(ctx, row);
    const principals = new Set([actor, ...delegators]);
    if (!routed.some((assignment) => principals.has(assignment.approverUserId)))
      return null;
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
        const principals = new Set([actor, ...delegators]);
        // An unassigned approver cannot use refusals to inspect an unseen request.
        if (
          !conflictedUsers(row).has(actor) &&
          !assignments.some((assignment) =>
            principals.has(assignment.approverUserId),
          )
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
