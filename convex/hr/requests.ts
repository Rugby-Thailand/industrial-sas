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
import { fileLimit } from "../model/hr/files";
import {
  authorizeStep,
  MAX_REQUEST_REASON,
  nextState,
  type HrRequestKind,
  type ResolvedStep,
} from "../model/hr/requests";
import {
  delegationsToday,
  delegatorsFor,
  resolveSteps,
  type Delegation,
} from "./approvalFlows";
import { attachmentRefusal, claimAttachments } from "./attachments";
import { nextDocumentNumber } from "./documentNumbers";
import { emitRequestEvent, sentAnswer } from "./requestEvents";
import { REQUEST_HANDLERS } from "./requestKinds";
import { liveRequests, settingsRefusal } from "./requestSettings";
import { rangeMinutes, type RequestEvent } from "../model/hr/requestRules";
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
  type SiteScope,
} from "./shared";

type Request = Doc<"hrRequests">;
type Assignment = Doc<"hrRequestAssignments">;
export const HR_LANE = "HR";
/** The step in which the other employee of a swap agrees. */
export const COLLEAGUE = "COLLEAGUE";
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
  counterparty: Employee | null = null,
  identitiesOf = (of: Employee) => employeeReviewIdentities(ctx, of),
): Promise<ReadonlySet<string> | null> {
  const identities = await identitiesOf(employee);
  const others = counterparty === null ? [] : await identitiesOf(counterparty);
  return identities === null || others === null
    ? null
    : new Set([...identities, ...others, submitterUserId]);
}
const counterpartyOf = async (
  ctx: TenantFunctionContext,
  details: RequestDetails,
) => (await handlerOf(details.kind)?.counterparty?.(ctx, details)) ?? null;

/**
 * Who may neither move a request to another person nor receive it: the
 * employee's every account, a swap's colleague and whoever sent it.
 */
export const movingConflicts = async (
  ctx: TenantFunctionContext,
  request: Request,
  employee: Employee,
  identitiesOf?: Parameters<typeof conflictsOf>[4],
) =>
  await conflictsOf(
    ctx,
    employee,
    request.submittedByUserId,
    await counterpartyOf(ctx, request.details),
    identitiesOf,
  );

/** Hours asked for, when the kind has any. */
function minutesOf(details: RequestDetails): number | undefined {
  if (details.kind === "OFFSITE")
    return details.hours === undefined
      ? undefined
      : (rangeMinutes(details.hours) ?? 0);
  return details.kind === "OVERTIME"
    ? details.intervals.reduce(
        (sum, range) => sum + (rangeMinutes(range) ?? 0),
        0,
      )
    : undefined;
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
  request: Pick<Request, "_id" | "kind" | "submittedAt" | "warehouseId">,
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
      warehouseId: request.warehouseId,
    });
  return step.approverUserIds as readonly Id<"users">[];
}

/** Save the new state, then tell the people it concerns. */
async function transition(
  ctx: TenantFunctionContext,
  request: Request,
  fields: Partial<Omit<Request, "_id" | "_creationTime" | "orgId" | "version">>,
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
  const employee = (await holds(ctx, HR_PERMISSION.requestsManage))
    ? await getEmployee(ctx, employeeId)
    : null;
  if (
    employee === null ||
    !(await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
  )
    return fail("NOT_FOUND", "employeeId");
  return { employee, onBehalf: true };
}

/** Every check of one submission; nothing is written. */
export async function prepareRequest(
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
  if (reason.length > MAX_REQUEST_REASON)
    return fail("REASON_REQUIRED", "reason");
  const valid = await handler.validate(ctx, {
    employee,
    details,
    clock,
    currentRequestId: input.currentRequestId,
    onBehalf: input.onBehalf,
  });
  if (isRefusal(valid)) return valid;
  const attachmentIds = filesOf(valid.details, input.attachmentIds);
  if (valid.attachmentRequired && attachmentIds.length === 0)
    return fail("REQUEST_ATTACHMENT_REQUIRED", "attachmentIds");
  const refused =
    (await settingsRefusal(ctx, {
      key: details.kind,
      employee,
      fromDate: valid.fromDate,
      today: clock.today,
      minutes: minutesOf(valid.details),
      reason,
      hasAttachment: attachmentIds.length > 0,
      onBehalf: input.onBehalf,
      count: async (from, to) =>
        (
          await liveRequests(
            ctx,
            employee._id,
            details.kind,
            from,
            to,
            input.currentRequestId,
          )
        ).length,
    })) ??
    (await attachmentRefusal(
      ctx,
      attachmentIds,
      "REQUEST",
      input.currentRequestId,
      fileLimit(details.kind),
    ));
  if (refused) return refused;
  const other = await counterpartyOf(ctx, valid.details);
  const own = await conflictsOf(ctx, employee, ctx.tenant.actor._id);
  const conflicts = await conflictsOf(
    ctx,
    employee,
    ctx.tenant.actor._id,
    other,
  );
  if (own === null || conflicts === null) return fail("LIMIT_EXCEEDED");
  let steps = await resolveSteps(ctx, details.kind, employee, conflicts);
  if (other !== null) {
    if (
      other.userId === undefined ||
      own.has(other.userId) ||
      (await ctx.members.get(other.userId))?.active !== true
    )
      return fail("COLLEAGUE_NOT_LINKED", "details");
    steps = [
      { label: COLLEAGUE, lane: "USERS", approverUserIds: [other.userId] },
      ...steps,
    ];
  }
  return {
    employee,
    handler,
    reason,
    valid,
    steps,
    attachmentIds: input.attachmentIds,
  };
}
export type PreparedRequest = Exclude<
  Awaited<ReturnType<typeof prepareRequest>>,
  Refusal
>;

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

/** Number, save and route one submission that passed every check. */
export async function saveRequest(
  ctx: TenantFunctionContext,
  ready: PreparedRequest,
  clock: OrgClock,
): Promise<{ readonly id: string; readonly number: string }> {
  const { employee, valid } = ready;
  const number = await nextDocumentNumber(ctx, valid.details.kind, clock.today);
  const id = await ctx.tenantDb.insert("hrRequests", {
    number,
    kind: valid.details.kind,
    employeeId: employee._id,
    warehouseId: employee.warehouseId,
    submittedByUserId: ctx.tenant.actor._id,
    status: "PENDING" as const,
    fromDate: valid.fromDate,
    toDate: valid.toDate,
    reason: ready.reason,
    details: valid.details,
    attachmentIds: ready.attachmentIds,
    steps: ready.steps,
    currentStep: 0,
    revision: 1,
    version: 1,
    history: [entry(ctx, "SUBMITTED", clock.now)],
    submittedAt: clock.now,
    updatedAt: clock.now,
  });
  await open(ctx, (await getRequest(ctx, id))!, employee, ready.handler);
  return { id, number };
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
        const ready = await prepareRequest(ctx, {
          ...subject,
          clock,
          details: args.details,
          reason: args.reason,
          attachmentIds: args.attachmentIds ?? [],
        });
        if (isRefusal(ready)) return ready;
        const saved = await saveRequest(ctx, ready, clock);
        return {
          documentId: saved.id,
          warehouseId: employee.warehouseId,
          extra: (await sentAnswer(ctx, saved.id))!,
        };
      },
      replay: async (id) => await sentAnswer(ctx, id),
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
        const ready = await prepareRequest(ctx, {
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
        // The employee may have moved since; see `requestMoves.ts`.
        const { warehouseId } = subject.employee;
        await ctx.tenantDb.patch("hrRequests", _id, {
          warehouseId,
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
        const extra = (await sentAnswer(ctx, _id))!;
        return { documentId: _id, warehouseId, extra };
      },
      replay: async (id) => await sentAnswer(ctx, id),
    }),
});

/** What the actor may decide with: the same for every request. */
export interface DecidingActor {
  readonly today: string;
  /** HR's sites when the actor may decide HR's steps, else null. */
  readonly hrSites: SiteScope | null;
  readonly delegations: readonly Delegation[];
  readonly identitiesOf?: (
    employee: Employee,
  ) => ReturnType<typeof employeeReviewIdentities>;
}

export async function decidingActor(
  ctx: TenantFunctionContext,
  today: string,
): Promise<DecidingActor> {
  return {
    today,
    hrSites: (await holds(ctx, HR_PERMISSION.requestsManage))
      ? await siteScope(ctx)
      : null,
    delegations: await delegationsToday(ctx, today),
  };
}

/** Actor facts for deciding the request's current or final step. */
async function decisionFacts(
  ctx: TenantFunctionContext,
  request: Request,
  employee: Employee,
  actor: DecidingActor,
) {
  const agreeing =
    request.status === "PENDING" &&
    request.steps[request.currentStep]?.label === COLLEAGUE;
  const conflicts = await conflictsOf(
    ctx,
    employee,
    request.submittedByUserId,
    agreeing ? null : await counterpartyOf(ctx, request.details),
    actor.identitiesOf,
  );
  if (conflicts === null) return null;
  return {
    conflictedUserIds: conflicts,
    actorIsHr:
      actor.hrSites !== null &&
      (await siteAllowed(ctx, actor.hrSites, employee.warehouseId)),
    actorUserId: ctx.tenant.actor._id,
    // Only the colleague can agree to their own change of shift.
    delegatorUserIds: agreeing
      ? []
      : delegatorsFor(actor.delegations, request.kind, actor.today, conflicts),
  };
}

/**
 * The approver key under which the actor may decide this request now: their
 * own, that of somebody they stand in for, or HR's. The rule is the one of
 * `decide` and `decideCancellation`; null when the decision is not theirs.
 */
export async function decidableUnder(
  ctx: TenantFunctionContext,
  request: Request,
  employee: Employee,
  actor: DecidingActor,
): Promise<{ readonly key: string } | null | "LIMIT_EXCEEDED"> {
  const { status, version } = request;
  if (status !== "PENDING" && status !== "CANCELLATION_REQUESTED") return null;
  const facts = await decisionFacts(ctx, request, employee, actor);
  if (facts === null) return "LIMIT_EXCEEDED";
  const step =
    status === "PENDING"
      ? request.steps[request.currentStep]
      : await cancellationStep(ctx, request);
  const allowed = authorizeStep({
    ...facts,
    status,
    expectedStatus: status,
    version,
    expectedVersion: version,
    step,
    reason: undefined,
    reasonRequired: false,
  });
  if (!allowed.ok) return null;
  return {
    key:
      step?.lane === "HR"
        ? HR_LANE
        : (allowed.value.onBehalfOfUserId ?? facts.actorUserId),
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
        const facts = await decisionFacts(
          ctx,
          request,
          employee,
          await decidingActor(ctx, clock.today),
        );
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

const HR_STEP: ResolvedStep = { label: "HR", lane: "HR", approverUserIds: [] };

/**
 * Who confirms a cancellation: the final approver. A colleague's agreement is
 * not an approval, and a final step whose approvers have all left can never
 * act, so both go to HR instead.
 */
async function cancellationStep(
  ctx: TenantFunctionContext,
  request: Request,
): Promise<ResolvedStep> {
  const last = request.steps.at(-1);
  if (last === undefined || last.label === COLLEAGUE) return HR_STEP;
  if (last.lane === "HR") return last;
  for (const userId of last.approverUserIds)
    if ((await ctx.members.get(userId))?.active === true) return last;
  return HR_STEP;
}

/**
 * The employee (or HR for them) withdraws a request nobody finished, asks
 * to cancel an approved one, which the final approver must confirm, or takes
 * back a request to cancel.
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
        if (request.status === "CANCELLATION_REQUESTED") {
          await assign(ctx, request, null, "CANCELLATION");
          await transition(
            ctx,
            request,
            {
              status: "APPROVED",
              updatedAt: now,
              history: [
                ...request.history,
                entry(ctx, "CANCELLATION_WITHDRAWN", now, { reason }),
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
        const step = await cancellationStep(ctx, request);
        // The employee may have moved since; see `requestMoves.ts`.
        const { warehouseId } = subject.employee;
        const approvers = await assign(
          ctx,
          { ...request, warehouseId },
          step,
          "CANCELLATION",
        );
        await transition(
          ctx,
          request,
          {
            warehouseId,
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
        return { documentId: request._id, warehouseId };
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
        const facts = await decisionFacts(
          ctx,
          request,
          employee,
          await decidingActor(ctx, clock.today),
        );
        if (facts === null) return fail("LIMIT_EXCEEDED");
        const allowed = authorizeStep({
          ...facts,
          status: request.status,
          expectedStatus: "CANCELLATION_REQUESTED",
          version: request.version,
          expectedVersion: args.expectedVersion,
          step: await cancellationStep(ctx, request),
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
  permissionCode: HR_PERMISSION.requestsManage,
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
        if (request.steps[request.currentStep]?.label === COLLEAGUE)
          return fail("APPROVER_INVALID", "userId");
        const reason = args.reason.trim();
        if (reason === "" || reason.length > MAX_REQUEST_REASON)
          return fail("REASON_REQUIRED", "reason");
        const conflicts = await movingConflicts(ctx, request, employee);
        if (conflicts === null) return fail("LIMIT_EXCEEDED");
        // Nobody routes their own request, or a colleague's swap with them.
        if (conflicts.has(ctx.tenant.actor._id)) return fail("SELF_REVIEW");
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
