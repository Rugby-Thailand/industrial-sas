/**
 * Optional multi-step approval for leave. Without a configured LEAVE flow a
 * request has no steps and the supervisor or HR decides it once, as before.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  activeDelegators,
  configuredFlow,
  resolveSteps,
} from "./approvalFlows";
import { HR_REVIEW, hrDeciders } from "./hrPeople";
import type { LeaveRequest } from "./leaveLedger";
import { plainStep, standInBlocker, type LeaveScope } from "./reach";
import { emitEvent } from "./requestEvents";
import {
  employeeReviewIdentities,
  fail,
  orgClock,
  reviewAccess,
  siteAllowed,
  type Employee,
  type Refusal,
} from "./shared";

type Steps = NonNullable<LeaveRequest["steps"]>;

/** The chain of a new submission, empty when leave needs one decision. */
export async function leaveSteps(
  ctx: TenantFunctionContext,
  employee: Employee,
): Promise<Refusal | { steps?: Steps; currentStep?: number }> {
  if ((await configuredFlow(ctx, "LEAVE", employee.departmentId)) === null)
    return {};
  const conflicts = await employeeReviewIdentities(ctx, employee);
  if (conflicts === null) return fail("LIMIT_EXCEEDED");
  return {
    steps: (await resolveSteps(
      ctx,
      "LEAVE",
      employee,
      conflicts,
    )) as unknown as Steps,
    currentStep: 0,
  };
}

/**
 * The step a request waits at; cancelling an approved one goes back to its
 * final approver. Approvers who have all left can never act, and leave cannot
 * be moved to somebody else, so their step is HR's.
 */
export async function stepOf(
  ctx: TenantFunctionContext,
  row: LeaveRequest,
): Promise<Steps[number] | undefined> {
  const step =
    row.status === "PENDING"
      ? row.steps?.[row.currentStep ?? 0]
      : row.steps?.at(-1);
  if (step === undefined || step.lane === "HR") return step;
  for (const userId of step.approverUserIds)
    if ((await ctx.members.get(userId))?.active === true) return step;
  return { ...step, lane: "HR", approverUserIds: [] };
}

/** Why the actor may not decide this leave request now, or null. */
export async function leaveBlocker(
  ctx: TenantFunctionContext,
  scope: LeaveScope,
  employee: Employee,
  row: LeaveRequest,
  cache?: Map<string, Promise<boolean>>,
): Promise<string | null> {
  const step = await stepOf(ctx, row);
  if (step === undefined) {
    // The supervisor or HR, who hold Team review, or the supervisor's
    // stand-in for leave, who may not.
    const blocker = await reviewAccess(ctx, scope, employee, cache);
    if (blocker === null ? scope.reviews : blocker !== "NOT_FOUND")
      return blocker;
    return await standInBlocker(ctx, scope, employee, cache);
  }
  const identities = await employeeReviewIdentities(
    ctx,
    employee,
    scope.identityScanBudget,
  );
  if (identities === null) return "LIMIT_EXCEEDED";
  const actor = ctx.tenant.actor._id;
  if (identities.has(actor)) return "SELF_REVIEW";
  if (step.lane === "HR")
    return scope.admin &&
      (await siteAllowed(ctx, scope.sites, employee.warehouseId, cache))
      ? null
      : "NOT_CURRENT_APPROVER";
  if (step.approverUserIds.includes(actor)) return null;
  const clock = orgClock(ctx);
  const standsIn =
    clock !== null &&
    (await activeDelegators(ctx, "LEAVE", clock.today, identities)).some(
      (id) => step.approverUserIds.includes(id) && !identities.has(id),
    );
  return standsIn ? null : "NOT_CURRENT_APPROVER";
}

/**
 * Whoever decides or decided may read the request, and so may HR and a Team
 * lead for their people. Being named as the supervisor is not enough alone:
 * its files may be medical.
 */
export async function canReadLeave(
  ctx: TenantFunctionContext,
  scope: LeaveScope,
  employee: Employee,
  row: LeaveRequest,
): Promise<boolean> {
  return (
    ((scope.reviews || scope.admin) &&
      (await reviewAccess(ctx, scope, employee)) === null) ||
    (row.steps?.some((step) =>
      step.approverUserIds.includes(ctx.tenant.actor._id),
    ) ??
      false) ||
    (await leaveBlocker(ctx, scope, employee, row)) === null
  );
}

/** Record the actor's decision on the current step. */
export function advanceStep(
  ctx: TenantFunctionContext,
  row: LeaveRequest,
  outcome: "APPROVED" | "RETURNED" | "REJECTED",
  now: number,
  reason: string | null,
): { readonly fields: object; readonly final: boolean } {
  if (row.steps === undefined) return { fields: {}, final: true };
  const current = row.currentStep ?? 0;
  const final = outcome !== "APPROVED" || current + 1 >= row.steps.length;
  return {
    final,
    fields: {
      steps: row.steps.map((step, index) =>
        index === current
          ? {
              ...step,
              outcome,
              decidedByUserId: ctx.tenant.actor._id,
              decidedAt: now,
              ...(reason ? { reason } : {}),
            }
          : step,
      ),
      currentStep: final ? current : current + 1,
    },
  };
}

/** Whoever may decide the leave now: the people of its step, or HR. */
async function decidersOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  row: LeaveRequest,
): Promise<readonly Id<"users">[]> {
  const conflicts = await employeeReviewIdentities(ctx, employee);
  // Then nobody can decide it: `leaveBlocker` refuses with LIMIT_EXCEEDED.
  if (conflicts === null) return [];
  const flow = await stepOf(ctx, row);
  const step = flow ?? (await plainStep(ctx, employee, conflicts));
  return step.lane === "HR"
    ? await hrDeciders(
        ctx,
        employee.warehouseId,
        conflicts,
        flow === undefined ? HR_REVIEW : undefined,
      )
    : (step.approverUserIds as readonly Id<"users">[]);
}

/**
 * Tell whoever must act next; the employee hears through LEAVE_DECIDED.
 * Leave without approval steps works as it did before requests existed, so
 * it tells approvers only once HR has saved a switch for the event. The form
 * names the same people: the supervisor when they may decide it, else HR.
 */
export async function notifyLeaveApprovers(
  ctx: TenantFunctionContext,
  id: string,
  event: "SUBMITTED" | "STEP_APPROVED" | "CANCELLATION_REQUESTED",
): Promise<void> {
  const row = await ctx.tenantDb.getX<LeaveRequest>("hrLeaveRequests", id);
  const employee = await ctx.tenantDb.getX<Doc<"hrEmployees">>(
    "hrEmployees",
    row.employeeId,
  );
  await emitEvent(ctx, {
    event,
    kind: "LEAVE",
    title: `${employee.code} ${row.type} ${row.from}`,
    resourceId: row._id,
    key: `leave:${row._id}:${row.version}:${event}`,
    approverUserIds: await decidersOf(ctx, employee, row),
    onlyWhenSwitched: row.steps === undefined,
  });
}
