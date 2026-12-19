/**
 * HR requests: submit, decide step by step, return, reject, withdraw and
 * cancel. The engine owns state, routing, history and locking; each kind's
 * rules and effects live in `requestKinds/`.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  authorizeStep,
  MAX_REQUEST_REASON,
  nextState,
  type HrRequestKind,
  type ResolvedStep,
} from "../model/hr/requests";
import { activeDelegators, resolveSteps } from "./approvalFlows";
import { attachmentRefusal, claimAttachments } from "./attachments";
import { nextDocumentNumber } from "./documentNumbers";
import { emitRequestEvent, type RequestEvent } from "./requestEvents";
import { REQUEST_HANDLERS } from "./requestKinds";
import type { RequestDetails, RequestKindHandler } from "./requestKinds/types";
import { requestDetailsValidator } from "./schema/requests";
import {
  employeeReviewIdentities,
  fail,
  hrCommand,
  holds,
  isRefusal,
  linkedEmployee,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
  type OrgClock,
  type Refusal,
} from "./shared";

type Request = Doc<"hrRequests">;
type Assignment = Doc<"hrRequestAssignments">;
const HR_LANE = "HR";
const MAX_HISTORY = 200;

const handlerOf = (kind: HrRequestKind) =>
  // Each entry only ever receives details of its own kind (checked on submit).
  REQUEST_HANDLERS[kind] as RequestKindHandler<HrRequestKind> | undefined;

const getRequest = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Request>("hrRequests", id);
const getEmployee = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Employee>("hrEmployees", id);

const entry = (
  ctx: TenantFunctionContext,
  action: string,
  at: number,
  extra: {
    reason?: string | undefined;
    step?: number;
    onBehalfOfUserId?: string | undefined;
  } = {},
): Request["history"][number] => ({
  action,
  at,
  actorUserId: ctx.tenant.actor._id,
  ...(extra.reason ? { reason: extra.reason } : {}),
  ...(extra.step === undefined ? {} : { step: extra.step }),
  ...(extra.onBehalfOfUserId
    ? { onBehalfOfUserId: extra.onBehalfOfUserId as Id<"users"> }
    : {}),
});

/** The employee's every account and the submitter may never decide. */
async function conflictsOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  submitterUserId: string,
): Promise<ReadonlySet<string> | null> {
  const identities = await employeeReviewIdentities(ctx, employee);
  return identities === null ? null : new Set([...identities, submitterUserId]);
}

async function assignmentsOf(ctx: TenantFunctionContext, requestId: string) {
  return await ctx.tenantDb
    .byIndex<Assignment>("hrRequestAssignments", "by_orgId_requestId", [
      { field: "requestId", value: requestId },
    ])
    .take(50);
}

/** Replace the open assignments with the given step's approvers. */
async function assign(
  ctx: TenantFunctionContext,
  request: Pick<Request, "_id" | "kind" | "submittedAt">,
  step: ResolvedStep | null,
  purpose: Assignment["purpose"],
): Promise<readonly Id<"users">[]> {
  for (const row of await assignmentsOf(ctx, request._id))
    await ctx.tenantDb.delete("hrRequestAssignments", row._id);
  if (step === null) return [];
  const keys = step.lane === "HR" ? [HR_LANE] : step.approverUserIds;
  for (const approverKey of keys)
    await ctx.tenantDb.insert("hrRequestAssignments", {
      requestId: request._id,
      kind: request.kind,
      approverKey,
      purpose,
      submittedAt: request.submittedAt,
    });
  return step.approverUserIds as readonly Id<"users">[];
}

/** Save the new state, then tell the people it concerns. */
async function transition(
  ctx: TenantFunctionContext,
  request: Request,
  fields: Partial<
    Pick<Request, "status" | "steps" | "currentStep" | "history" | "updatedAt">
  >,
  event: RequestEvent,
  approverUserIds: readonly Id<"users">[],
): Promise<Request> {
  const next = { ...request, ...fields, version: request.version + 1 };
  await ctx.tenantDb.patch("hrRequests", request._id, {
    ...fields,
    version: next.version,
  });
  await emitRequestEvent(ctx, { event, request: next, approverUserIds });
  return next;
}

const submitArgs = {
  requestId: v.string(),
  details: requestDetailsValidator,
  reason: v.string(),
  attachmentIds: v.optional(v.array(v.id("hrAttachments"))),
};

/** The employee a submission is for: the actor, or any in HR's scope. */
async function subjectOf(
  ctx: TenantFunctionContext,
  employeeId: string | undefined,
): Promise<Refusal | { employee: Employee; onBehalf: boolean }> {
  const own = await linkedEmployee(ctx);
  if (employeeId === undefined || employeeId === own?._id)
    return own === null
      ? fail("HR_NOT_LINKED")
      : { employee: own, onBehalf: false };
  const employee = (await holds(ctx, HR_PERMISSION.adminManage))
    ? await getEmployee(ctx, employeeId)
    : null;
  if (
    employee === null ||
    !(await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
  )
    return fail("NOT_FOUND", "employeeId");
  return { employee, onBehalf: true };
}

async function prepare(
  ctx: TenantFunctionContext,
  input: {
    employee: Employee;
    onBehalf: boolean;
    clock: OrgClock;
    details: RequestDetails;
    reason: string;
    attachmentIds: readonly Id<"hrAttachments">[];
    currentRequestId?: string;
  },
) {
  const { employee, details, clock } = input;
  const handler = handlerOf(details.kind);
  if (handler === undefined) return fail("REQUEST_KIND_UNAVAILABLE", "details");
  const reason = input.reason.trim();
  if (reason.length === 0 || reason.length > MAX_REQUEST_REASON)
    return fail("REASON_REQUIRED", "reason");
  const valid = await handler.validate(ctx, {
    employee,
    details,
    clock,
    currentRequestId: input.currentRequestId,
    onBehalf: input.onBehalf,
  });
  if (isRefusal(valid)) return valid;
  const files = await attachmentRefusal(
    ctx,
    filesOf(valid.details, input.attachmentIds),
    "REQUEST",
    input.currentRequestId,
  );
  if (files) return files;
  const conflicts = await conflictsOf(ctx, employee, ctx.tenant.actor._id);
  if (conflicts === null) return fail("LIMIT_EXCEEDED");
  const steps = await resolveSteps(ctx, details.kind, employee, conflicts);
  return { handler, reason, valid, steps };
}

/** Apply the kind's effect; a refusal means nothing was written. */
async function finish(
  ctx: TenantFunctionContext,
  request: Request,
  employee: Employee,
): Promise<Refusal | null> {
  const handler = handlerOf(request.kind);
  return handler === undefined
    ? fail("REQUEST_KIND_UNAVAILABLE")
    : await handler.onApproved(ctx, request, employee);
}

const filesOf = (
  details: RequestDetails,
  attachmentIds: readonly Id<"hrAttachments">[],
) => [
  ...attachmentIds,
  ...(details.kind === "EXPENSE"
    ? details.lines.flatMap((line) => line.attachmentIds)
    : []),
];

/** Start the approval of a saved submission. Every check ran before it. */
async function open(
  ctx: TenantFunctionContext,
  request: Request,
  employee: Employee,
  handler: RequestKindHandler<HrRequestKind>,
): Promise<void> {
  await claimAttachments(
    ctx,
    filesOf(request.details, request.attachmentIds),
    request._id,
  );
  await handler.onSubmitted?.(ctx, request, employee);
  let { steps } = request;
  if (steps.length === 0) {
    // A flow with no steps approves on submission (never for money). If the
    // effect no longer applies, HR decides instead.
    if ((await finish(ctx, request, employee)) === null) {
      await transition(ctx, request, { status: "APPROVED" }, "APPROVED", []);
      return;
    }
    steps = [{ label: "HR", lane: "HR", approverUserIds: [] }];
    await ctx.tenantDb.patch("hrRequests", request._id, { steps });
  }
  await emitRequestEvent(ctx, {
    event: "SUBMITTED",
    request: { ...request, steps },
    approverUserIds: await assign(ctx, request, steps[0]!, "DECISION"),
  });
}

export const submit = mutationWithOrg({
  args: { ...submitArgs, employeeId: v.optional(v.id("hrEmployees")) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.request.submit",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const subject = await subjectOf(ctx, args.employeeId);
        if (isRefusal(subject)) return subject;
        const { employee } = subject;
        if (employee.status !== "ACTIVE")
          return fail("EMPLOYEE_INACTIVE", "employeeId");
        const ready = await prepare(ctx, {
          ...subject,
          clock,
          details: args.details,
          reason: args.reason,
          attachmentIds: args.attachmentIds ?? [],
        });
        if (isRefusal(ready)) return ready;
        const fields = {
          number: await nextDocumentNumber(ctx, args.details.kind, clock.today),
          kind: args.details.kind,
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          submittedByUserId: ctx.tenant.actor._id,
          status: "PENDING" as const,
          fromDate: ready.valid.fromDate,
          toDate: ready.valid.toDate,
          reason: ready.reason,
          details: ready.valid.details,
          attachmentIds: args.attachmentIds ?? [],
          steps: ready.steps as Request["steps"],
          currentStep: 0,
          revision: 1,
          version: 1,
          history: [entry(ctx, "SUBMITTED", clock.now)],
          submittedAt: clock.now,
          updatedAt: clock.now,
        };
        const id = await ctx.tenantDb.insert("hrRequests", fields);
        await open(ctx, (await getRequest(ctx, id))!, employee, ready.handler);
        return {
          documentId: id,
          warehouseId: employee.warehouseId,
          extra: { number: fields.number },
        };
      },
      replay: async (id) => {
        const row = await getRequest(ctx, id);
        return row === null ? null : { number: row.number };
      },
    }),
});

/** Edit and send back a returned request; approval starts over. */
export const resubmit = mutationWithOrg({
  args: {
    ...submitArgs,
    id: v.id("hrRequests"),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.request.resubmit",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const request = await getRequest(ctx, args.id);
        if (request === null) return fail("NOT_FOUND", "id");
        const subject = await subjectOf(ctx, request.employeeId);
        if (isRefusal(subject)) return fail("NOT_FOUND", "id");
        if (request.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (request.status !== "RETURNED") return fail("REQUEST_NOT_EDITABLE");
        if (request.kind !== args.details.kind)
          return fail("REQUEST_KIND_FIXED", "details");
        const ready = await prepare(ctx, {
          ...subject,
          clock,
          details: args.details,
          reason: args.reason,
          attachmentIds: args.attachmentIds ?? [],
          currentRequestId: request._id,
        });
        if (isRefusal(ready)) return ready;
        const { _id, _creationTime, orgId, ...snapshot } =
          request as Request & { orgId: string };
        void _creationTime;
        void orgId;
        await ctx.tenantDb.insert("hrRequestRevisions", {
          requestId: _id,
          revision: request.revision,
          snapshot,
          archivedAt: clock.now,
        });
        await ctx.tenantDb.patch("hrRequests", _id, {
          submittedByUserId: ctx.tenant.actor._id,
          status: "PENDING",
          fromDate: ready.valid.fromDate,
          toDate: ready.valid.toDate,
          reason: ready.reason,
          details: ready.valid.details,
          attachmentIds: args.attachmentIds ?? [],
          steps: ready.steps,
          currentStep: 0,
          revision: request.revision + 1,
          version: request.version + 1,
          history: [
            ...request.history,
            entry(ctx, "RESUBMITTED", clock.now),
          ].slice(-MAX_HISTORY),
          submittedAt: clock.now,
          updatedAt: clock.now,
        });
        await open(
          ctx,
          (await getRequest(ctx, _id))!,
          subject.employee,
          ready.handler,
        );
        return { documentId: _id, warehouseId: request.warehouseId };
      },
    }),
});

/** Actor facts for deciding the request's current or final step. */
async function decisionFacts(
  ctx: TenantFunctionContext,
  request: Request,
  employee: Employee,
  today: string,
) {
  const conflicts = await conflictsOf(ctx, employee, request.submittedByUserId);
  if (conflicts === null) return null;
  const actorIsHr =
    (await holds(ctx, HR_PERMISSION.adminManage)) &&
    (await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId));
  return {
    conflictedUserIds: conflicts,
    actorIsHr,
    actorUserId: ctx.tenant.actor._id,
    delegatorUserIds: await activeDelegators(ctx, request.kind, today),
  };
}

export const decide = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.id("hrRequests"),
    outcome: v.union(
      v.literal("APPROVED"),
      v.literal("RETURNED"),
      v.literal("REJECTED"),
    ),
    reason: v.optional(v.string()),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.request.decide",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const request = await getRequest(ctx, args.id);
        const employee =
          request === null ? null : await getEmployee(ctx, request.employeeId);
        if (request === null || employee === null)
          return fail("NOT_FOUND", "id");
        const facts = await decisionFacts(ctx, request, employee, clock.today);
        if (facts === null) return fail("LIMIT_EXCEEDED");
        const allowed = authorizeStep({
          ...facts,
          status: request.status,
          expectedStatus: "PENDING",
          version: request.version,
          expectedVersion: args.expectedVersion,
          step: request.steps[request.currentStep],
          reason: args.reason,
          reasonRequired: args.outcome !== "APPROVED",
        });
        if (!allowed.ok) return fail(allowed.error);
        const reason = args.reason?.trim() || undefined;
        const { onBehalfOfUserId } = allowed.value;
        const state = nextState(
          args.outcome,
          request.currentStep,
          request.steps.length,
        );
        if (state.status === "APPROVED") {
          const refused = await finish(ctx, request, employee);
          if (refused) return refused;
        } else if (args.outcome !== "APPROVED")
          await handlerOf(request.kind)?.onClosed?.(ctx, request);
        const steps = request.steps.map((step, index) =>
          index === request.currentStep
            ? {
                ...step,
                outcome: args.outcome,
                decidedByUserId: ctx.tenant.actor._id,
                decidedAt: clock.now,
                ...(reason ? { reason } : {}),
                ...(onBehalfOfUserId
                  ? { onBehalfOfUserId: onBehalfOfUserId as Id<"users"> }
                  : {}),
              }
            : step,
        );
        const approvers = await assign(
          ctx,
          request,
          state.status === "PENDING" ? steps[state.currentStep]! : null,
          "DECISION",
        );
        await transition(
          ctx,
          request,
          {
            steps,
            status: state.status,
            currentStep: state.currentStep,
            updatedAt: clock.now,
            history: [
              ...request.history,
              entry(ctx, args.outcome, clock.now, {
                reason,
                step: request.currentStep,
                onBehalfOfUserId,
              }),
            ].slice(-MAX_HISTORY),
          },
          state.status === "PENDING"
            ? "STEP_APPROVED"
            : (state.status as "APPROVED" | "RETURNED" | "REJECTED"),
          approvers,
        );
        return {
          documentId: request._id,
          warehouseId: request.warehouseId,
          extra: { status: state.status },
        };
      },
      replay: async (id) => {
        const row = await getRequest(ctx, id);
        return row === null ? null : { status: row.status };
      },
    }),
});

/**
 * The employee (or HR for them) withdraws a request nobody finished, or asks
 * to cancel an approved one, which the final approver must confirm.
 */
export const cancel = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.id("hrRequests"),
    reason: v.optional(v.string()),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.request.cancel",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const request = await getRequest(ctx, args.id);
        if (request === null) return fail("NOT_FOUND", "id");
        const subject = await subjectOf(ctx, request.employeeId);
        if (isRefusal(subject)) return fail("NOT_FOUND", "id");
        if (request.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const reason = args.reason?.trim() ?? "";
        if (reason.length > MAX_REQUEST_REASON)
          return fail("REASON_REQUIRED", "reason");
        const now = Date.now();
        if (request.status === "PENDING" || request.status === "RETURNED") {
          if (request.status === "PENDING")
            await handlerOf(request.kind)?.onClosed?.(ctx, request);
          await assign(ctx, request, null, "DECISION");
          await transition(
            ctx,
            request,
            {
              status: "WITHDRAWN",
              updatedAt: now,
              history: [
                ...request.history,
                entry(ctx, "WITHDRAWN", now, { reason }),
              ].slice(-MAX_HISTORY),
            },
            "WITHDRAWN",
            [],
          );
          return { documentId: request._id, warehouseId: request.warehouseId };
        }
        if (request.status !== "APPROVED")
          return fail("REQUEST_NOT_CANCELLABLE");
        if (reason === "") return fail("REASON_REQUIRED", "reason");
        const step: ResolvedStep = request.steps.at(-1) ?? {
          label: "HR",
          lane: "HR",
          approverUserIds: [],
        };
        const approvers = await assign(ctx, request, step, "CANCELLATION");
        await transition(
          ctx,
          request,
          {
            status: "CANCELLATION_REQUESTED",
            updatedAt: now,
            history: [
              ...request.history,
              entry(ctx, "CANCELLATION_REQUESTED", now, { reason }),
            ].slice(-MAX_HISTORY),
          },
          "CANCELLATION_REQUESTED",
          approvers,
        );
        return { documentId: request._id, warehouseId: request.warehouseId };
      },
    }),
});

export const decideCancellation = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.id("hrRequests"),
    confirm: v.boolean(),
    reason: v.optional(v.string()),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.request.decideCancellation",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const request = await getRequest(ctx, args.id);
        const employee =
          request === null ? null : await getEmployee(ctx, request.employeeId);
        if (request === null || employee === null)
          return fail("NOT_FOUND", "id");
        const facts = await decisionFacts(ctx, request, employee, clock.today);
        if (facts === null) return fail("LIMIT_EXCEEDED");
        const allowed = authorizeStep({
          ...facts,
          status: request.status,
          expectedStatus: "CANCELLATION_REQUESTED",
          version: request.version,
          expectedVersion: args.expectedVersion,
          step: request.steps.at(-1) ?? {
            label: "HR",
            lane: "HR",
            approverUserIds: [],
          },
          reason: args.reason,
          reasonRequired: !args.confirm,
        });
        if (!allowed.ok) return fail(allowed.error);
        if (args.confirm) {
          const refused = await handlerOf(request.kind)?.onCancelled(
            ctx,
            request,
            employee,
          );
          if (refused) return refused;
        }
        await assign(ctx, request, null, "CANCELLATION");
        const action = args.confirm ? "CANCELLED" : "CANCELLATION_REFUSED";
        await transition(
          ctx,
          request,
          {
            status: args.confirm ? "CANCELLED" : "APPROVED",
            updatedAt: clock.now,
            history: [
              ...request.history,
              entry(ctx, action, clock.now, {
                reason: args.reason?.trim(),
                onBehalfOfUserId: allowed.value.onBehalfOfUserId,
              }),
            ].slice(-MAX_HISTORY),
          },
          action,
          [],
        );
        return { documentId: request._id, warehouseId: request.warehouseId };
      },
    }),
});

/** Move a stuck step (an approver who left) to another member. */
export const reassign = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.id("hrRequests"),
    userId: v.id("users"),
    reason: v.string(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.adminManage,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.request.reassign",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const request = await getRequest(ctx, args.id);
        const employee =
          request === null ? null : await getEmployee(ctx, request.employeeId);
        if (
          request === null ||
          employee === null ||
          !(await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
        )
          return fail("NOT_FOUND", "id");
        if (request.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (request.status !== "PENDING") return fail("REQUEST_NOT_PENDING");
        const reason = args.reason.trim();
        if (reason === "" || reason.length > MAX_REQUEST_REASON)
          return fail("REASON_REQUIRED", "reason");
        const conflicts = await conflictsOf(
          ctx,
          employee,
          request.submittedByUserId,
        );
        if (conflicts === null) return fail("LIMIT_EXCEEDED");
        if (
          conflicts.has(args.userId) ||
          // The person moving the step may not hand it to themselves.
          args.userId === ctx.tenant.actor._id ||
          (await ctx.members.get(args.userId))?.active !== true
        )
          return fail("APPROVER_INVALID", "userId");
        const steps = request.steps.map((step, index) =>
          index === request.currentStep
            ? {
                ...step,
                lane: "USERS" as const,
                approverUserIds: [args.userId],
              }
            : step,
        );
        const approvers = await assign(
          ctx,
          request,
          steps[request.currentStep]!,
          "DECISION",
        );
        const now = Date.now();
        await transition(
          ctx,
          request,
          {
            steps,
            updatedAt: now,
            history: [
              ...request.history,
              entry(ctx, "REASSIGNED", now, { reason }),
            ].slice(-MAX_HISTORY),
          },
          "SUBMITTED",
          approvers,
        );
        return { documentId: request._id, warehouseId: request.warehouseId };
      },
    }),
});
