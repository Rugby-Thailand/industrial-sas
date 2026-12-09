import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import {
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_ENTRY_PERMISSION_CODES,
} from "../model/authorization/navigationPermissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  isEditable,
  routeRequest,
  ruleMatches,
  type RoutingFacts,
  submitTransition,
} from "../model/procurement/approval";
import { requestNumber, validateDraft } from "../model/procurement/requests";
import { ok } from "../model/result";
import {
  chooseDestination,
  destinationAccess,
  destinationOption,
  destinationOptions,
  scopedRows,
} from "./destinations";
import {
  MAX_ACTIVE_RULES,
  DRAFT_EDITOR,
  REQUEST_CREATOR,
  REQUESTER,
  commandOutcome,
  conflictedUsers,
  describeRequest,
  isEligibleApprover,
  loadRequest,
  loadSettings,
  nameReader,
  refuse,
  requestDetail,
  requestSummary,
  runCommand,
  summarize,
} from "./shared";

/*
 * The requester's side of a purchase request: draft, edit, submit once and
 * read one's own requests. Approvers decide in `approvals.ts`.
 */

const LIST_LIMIT = 50;

const draftArgs = {
  title: v.string(),
  department: v.string(),
  category: v.string(),
  currency: v.string(),
  /** A warehouse the requester's membership scope reaches. */
  destinationWarehouseId: v.string(),
  neededBy: v.optional(v.string()),
  notes: v.optional(v.string()),
  lines: v.array(
    v.object({
      lineKey: v.optional(v.string()),
      description: v.string(),
      quantityUnits: v.number(),
      quantityScale: v.number(),
      unit: v.string(),
      unitPriceMinor: v.number(),
    }),
  ),
};
const target = {
  table: "procurementRequests",
  id: ({ purchaseRequestId }: { purchaseRequestId?: string }) =>
    purchaseRequestId,
} as const;

/**
 * The actor's own request at a destination they reach, or null: another
 * member's request, or one outside their warehouse scope, reads as missing.
 */
async function ownRequest(ctx: TenantFunctionContext, id: string) {
  const row = await loadRequest(ctx.tenantDb, id);
  const actor = ctx.tenant.actor._id;
  return row !== null &&
    (row.requesterUserId === actor || row.preparerUserId === actor) &&
    (await destinationAccess(ctx)(row.destinationWarehouseId))
    ? row
    : null;
}

export const access = queryWithOrg({
  anyPermissionCodes: PROCUREMENT_ENTRY_PERMISSION_CODES,
  target: { table: "procurementSettings" },
  args: {},
  returns: v.object({ permissions: v.array(v.string()) }),
  handler: async (ctx) => {
    // OR gates do not declare an entitlement. Verify it here before exposing any grants.
    const entitlement = await ctx.tenantDb
      .byIndex<Doc<"entitlements">>("entitlements", "by_orgId_key", [
        { field: "key", value: PROCUREMENT_ENTITLEMENT },
      ])
      .unique();
    return {
      permissions: entitlement?.enabled
        ? await grantedPermissionsAmong(ctx, PROCUREMENT_ENTRY_PERMISSION_CODES)
        : [],
    };
  },
});

export const listMine = queryWithOrg({
  ...REQUESTER,
  target: { table: "procurementRequests" },
  args: {},
  returns: v.object({ items: v.array(requestSummary), isDone: v.boolean() }),
  handler: async (ctx) => {
    const requester = {
      field: "requesterUserId",
      value: ctx.tenant.actor._id,
    } as const;
    // Scope applies at the index, so requests elsewhere never crowd out
    // the requester's own requests at the warehouses they reach.
    const { rows, complete } = await scopedRows(ctx, (destination) =>
      (destination === undefined
        ? ctx.tenantDb.byIndex<Doc<"procurementRequests">>(
            "procurementRequests",
            "by_orgId_requesterUserId_updatedAt",
            [requester],
          )
        : ctx.tenantDb.byIndex<Doc<"procurementRequests">>(
            "procurementRequests",
            "by_orgId_requesterUserId_destinationWarehouseId_updatedAt",
            [
              requester,
              { field: "destinationWarehouseId", value: destination },
            ],
          )
      ).take(LIST_LIMIT + 1, "desc"),
    );
    const latest = [...rows].sort((a, b) => b.updatedAt - a.updatedAt);
    const names = nameReader(ctx);
    return {
      items: await Promise.all(
        latest.slice(0, LIST_LIMIT).map((row) => summarize(names, row)),
      ),
      isDone: complete && latest.length <= LIST_LIMIT,
    };
  },
});

/** Destinations the requester may choose: warehouses in their scope. */
export const destinations = queryWithOrg({
  ...REQUESTER,
  target: { table: "procurementRequests" },
  args: {},
  returns: v.object({
    items: v.array(destinationOption),
    isDone: v.boolean(),
  }),
  handler: (ctx) => destinationOptions(ctx),
});

export const getMine = queryWithOrg({
  ...REQUESTER,
  target,
  args: { purchaseRequestId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ request: requestDetail, canEdit: v.boolean() }),
  ),
  handler: async (ctx, { purchaseRequestId }) => {
    const row = await ownRequest(ctx, purchaseRequestId);
    if (row === null) return null;
    return {
      request: await describeRequest(ctx, row),
      canEdit:
        isEditable(row.status) && row.requesterUserId === ctx.tenant.actor._id,
    };
  },
});

export const createDraft = mutationWithOrg({
  ...REQUEST_CREATOR,
  target: { table: "procurementRequests" },
  args: { requestId: v.string(), ...draftArgs },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.request.create",
        requestId,
        table: "procurementRequests",
        fingerprint: input,
        // As a fresh attempt: its destination is out of reach too.
        unreachable: {
          code: "DESTINATION_UNAVAILABLE",
          field: "destinationWarehouseId",
        },
        // The request itself records its create, so a resend after the
        // receipt expires still finds it instead of adding a second draft.
        findDurableReplay: async () => {
          const row = await ctx.tenantDb
            .byIndex<Doc<"procurementRequests">>(
              "procurementRequests",
              "by_orgId_creationRequestId",
              [{ field: "creationRequestId", value: requestId }],
            )
            .unique();
          return row?.creationRequestHash === undefined
            ? null
            : {
                id: row._id,
                actorUserId: row.createdByUserId,
                hash: row.creationRequestHash,
              };
        },
      },
      async (audit, fingerprint) => {
        const settings = await loadSettings(ctx.tenantDb);
        if (settings === null) return refuse("MODULE_NOT_CONFIGURED");
        const draft = validateDraft(input, new Set(), 1);
        if (!draft.ok) return refuse(draft.error.code, draft.error.field);
        const destination = await chooseDestination(
          ctx,
          input.destinationWarehouseId,
          "destinationWarehouseId",
        );
        if (!destination.ok) return destination;
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const sequence = settings.requestSequence + 1;
        await ctx.tenantDb.patch("procurementSettings", settings._id, {
          requestSequence: sequence,
        });
        const id = await ctx.tenantDb.insert("procurementRequests", {
          ...draft.value,
          destinationWarehouseId: destination.value._id,
          destination: destination.value.name,
          number: requestNumber(sequence),
          sequence,
          status: "DRAFT" as const,
          revision: 0,
          version: 1,
          requesterUserId: actor,
          preparerUserId: actor,
          editorUserIds: [actor],
          creationRequestId: requestId,
          creationRequestHash: fingerprint,
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        });
        await audit(id, ["status", "lines"]);
        return ok(id);
      },
    ),
});

export const updateDraft = mutationWithOrg({
  ...DRAFT_EDITOR,
  target,
  args: {
    requestId: v.string(),
    purchaseRequestId: v.string(),
    expectedVersion: v.number(),
    ...draftArgs,
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, purchaseRequestId, expectedVersion, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.request.update",
        requestId,
        table: "procurementRequests",
        fingerprint: { purchaseRequestId, expectedVersion, input },
      },
      async (audit) => {
        const row = await ownRequest(ctx, purchaseRequestId);
        if (row === null) return refuse("NOT_FOUND");
        if (row.version !== expectedVersion) return refuse("VERSION_CONFLICT");
        if (
          !isEditable(row.status) ||
          row.requesterUserId !== ctx.tenant.actor._id
        )
          return refuse("NOT_EDITABLE");
        const draft = validateDraft(
          input,
          new Set(row.lines.map((line) => line.lineKey)),
          row.nextLineNumber,
        );
        if (!draft.ok) return refuse(draft.error.code, draft.error.field);
        const destination = await chooseDestination(
          ctx,
          input.destinationWarehouseId,
          "destinationWarehouseId",
        );
        if (!destination.ok) return destination;
        const actor = ctx.tenant.actor._id;
        await ctx.tenantDb.patch("procurementRequests", row._id, {
          ...draft.value,
          destinationWarehouseId: destination.value._id,
          destination: destination.value.name,
          // Optional fields cleared in the form are removed.
          neededBy: draft.value.neededBy,
          notes: draft.value.notes,
          editorUserIds: row.editorUserIds.includes(actor)
            ? row.editorUserIds
            : [...row.editorUserIds, actor],
          version: row.version + 1,
          updatedAt: Date.now(),
          updatedByUserId: actor,
        });
        await audit(row._id, ["lines"]);
        return ok(row._id);
      },
    ),
});

export const submit = mutationWithOrg({
  ...REQUEST_CREATOR,
  target,
  args: {
    requestId: v.string(),
    purchaseRequestId: v.string(),
    expectedVersion: v.number(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, purchaseRequestId, expectedVersion }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.request.submit",
        requestId,
        table: "procurementRequests",
        fingerprint: { purchaseRequestId, expectedVersion },
      },
      async (audit) => {
        const row = await ownRequest(ctx, purchaseRequestId);
        if (row === null) return refuse("NOT_FOUND");
        if (row.version !== expectedVersion) return refuse("VERSION_CONFLICT");
        if (row.requesterUserId !== ctx.tenant.actor._id)
          return refuse("NOT_EDITABLE");
        const next = submitTransition(row);
        if (!next.ok) return refuse(next.error);
        // Buyers order for an active destination only.
        const destination = await chooseDestination(
          ctx,
          row.destinationWarehouseId,
          "destinationWarehouseId",
        );
        if (!destination.ok) return destination;
        const settings = await loadSettings(ctx.tenantDb);
        if (settings === null) return refuse("MODULE_NOT_CONFIGURED");
        const rules = await matchingRule(ctx, row);
        const route = routeRequest({
          rules,
          policyVersion: settings.policyVersion,
          ...(settings.policyOwnerUserId !== undefined &&
          (await isEligibleApprover(ctx, settings.policyOwnerUserId))
            ? { policyOwnerUserId: settings.policyOwnerUserId }
            : {}),
          facts: row,
          conflictedUserIds: conflictedUsers(row),
        });
        if (!route.ok) return refuse(route.error);

        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const matched = rules.find(
          (rule) => rule.ruleId === route.value.ruleId,
        );
        const snapshot = {
          ...route.value,
          ...(matched === undefined
            ? {}
            : { ruleConditions: ruleConditions(matched) }),
          approverUserIds: route.value.approverUserIds.map(
            (userId) => userId as Id<"users">,
          ),
        };
        await ctx.tenantDb.patch("procurementRequests", row._id, {
          status: next.value.status,
          revision: next.value.revision,
          version: row.version + 1,
          route: snapshot,
          submittedAt: now,
          decidedAt: undefined,
          updatedAt: now,
          updatedByUserId: actor,
        });
        await ctx.tenantDb.insert("procurementRequestRevisions", {
          requestId: row._id,
          revision: next.value.revision,
          title: row.title,
          department: row.department,
          departmentKey: row.departmentKey,
          category: row.category,
          categoryKey: row.categoryKey,
          currency: row.currency,
          destinationWarehouseId: row.destinationWarehouseId,
          destination: row.destination,
          ...(row.neededBy === undefined ? {} : { neededBy: row.neededBy }),
          ...(row.notes === undefined ? {} : { notes: row.notes }),
          lines: row.lines,
          totalMinor: row.totalMinor,
          route: snapshot,
          submittedAt: now,
          submittedByUserId: actor,
        });
        for (const approverUserId of snapshot.approverUserIds)
          await ctx.tenantDb.insert("procurementApprovalAssignments", {
            requestId: row._id,
            revision: next.value.revision,
            approverUserId,
            state: "OPEN" as const,
            assignedAt: now,
          });
        await audit(row._id, ["status", "revision", "route"]);
        return ok(row._id);
      },
    ),
});

/**
 * Only the first matching rule can route the request. Saving caps active
 * rules at `MAX_ACTIVE_RULES`; more would fail here, never route past one.
 */
/** A rule's version and routing conditions, frozen on a submitted route. */
function ruleConditions(rule: Doc<"procurementApprovalRules">) {
  return {
    version: rule.version,
    priority: rule.priority,
    ...(rule.department === undefined ? {} : { department: rule.department }),
    ...(rule.category === undefined ? {} : { category: rule.category }),
    currency: rule.currency,
    minTotalMinor: rule.minTotalMinor,
    ...(rule.maxTotalMinor === undefined
      ? {}
      : { maxTotalMinor: rule.maxTotalMinor }),
  };
}

async function matchingRule(ctx: TenantFunctionContext, facts: RoutingFacts) {
  const rules = await ctx.tenantDb
    .byIndex<Doc<"procurementApprovalRules">>(
      "procurementApprovalRules",
      "by_orgId_status_priority",
      [{ field: "status", value: "ACTIVE" }],
    )
    .all(MAX_ACTIVE_RULES);
  const rule = rules.find((candidate) =>
    ruleMatches({ ...candidate, ruleId: candidate._id }, facts),
  );
  if (rule === undefined) return [];
  const eligible = await Promise.all(
    rule.approverUserIds.map((userId) => isEligibleApprover(ctx, userId)),
  );
  return [
    {
      ...rule,
      ruleId: rule._id,
      approverUserIds: rule.approverUserIds.filter(
        (_, index) => eligible[index],
      ),
    },
  ];
}
