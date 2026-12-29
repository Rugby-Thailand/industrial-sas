/**
 * What the approvals list draws beside a row, such as the days left or the
 * overtime of that week. Read only for the rows a page shows.
 */
import type { Doc } from "../_generated/dataModel";
import { createQueryDocumentReader } from "../lib/queryDocumentReader";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  ACCOUNT_TYPES,
  type AccountType,
  type LeaveType,
} from "../model/hr/policy";
import {
  WEEKLY_OVERTIME_LIMIT_MINUTES,
  weekOf,
  type TimeSpan,
} from "../model/hr/overtime";
import { delegationCovers, type HrDelegationKind } from "../model/hr/requests";
import { delegationsToday } from "./approvalFlows";
import { attachmentViews } from "./attachments";
import { grantedOn, type LeaveRequest } from "./leaveLedger";
import { leaveFacts, uncountedBefore } from "./leaveOpening";
import { overtimeRequests, requestSpans } from "./overtimeEntries";
import { leaveAccount } from "./policies";
import { COLLEAGUE } from "./requests";
import { memberName, orgClock, type Employee } from "./shared";

type Request = Doc<"hrRequests">;

/** Employees and names of one answer, each read once. */
export function inboxReaders(ctx: TenantFunctionContext, today: string) {
  const names = new Map<string, Promise<string | null>>();
  let standIns: ReturnType<typeof delegationsToday> | undefined;
  const name = (id: string | undefined) => memberName(ctx, id, names);
  return {
    employee: createQueryDocumentReader(ctx.tenantDb, "hrEmployees"),
    request: createQueryDocumentReader(ctx.tenantDb, "hrRequests"),
    name,
    /** The person who is away and until when, when the actor decides for them. */
    standsInFor: async (
      kind: HrDelegationKind,
      approverIds: readonly (string | undefined)[],
    ) => {
      if (approverIds.includes(ctx.tenant.actor._id)) return null;
      standIns ??= delegationsToday(ctx, today);
      const [row] = (await standIns)
        .filter(
          (item) =>
            approverIds.includes(item.delegatorUserId) &&
            delegationCovers(item, today, kind),
        )
        .sort((left, right) => right.toDate.localeCompare(left.toDate));
      return row === undefined
        ? null
        : { name: await name(row.delegatorUserId), until: row.toDate };
    },
  };
}
export type InboxReaders = ReturnType<typeof inboxReaders>;

/** What the clock recorded on a day, and the shift it is held against. */
export const dayTimes = (day: Doc<"hrAttendanceDays"> | null) => ({
  clocked: {
    startAt: day?.clockInAt ?? null,
    endAt: day?.clockOutAt ?? null,
  },
  planned: {
    startAt: day?.plan.startAt ?? null,
    endAt: day?.plan.endAt ?? null,
  },
});

/**
 * Days left in the leave's own account once this request is taken, and the
 * day before which nobody has counted that account.
 */
export async function leaveLeft(
  ctx: TenantFunctionContext,
  employee: Employee,
  row: LeaveRequest,
): Promise<{ left: number | null; uncountedBefore: string | null }> {
  const counted = (type: LeaveType): type is AccountType =>
    (ACCOUNT_TYPES as readonly string[]).includes(type);
  if (!counted(row.type)) return { left: null, uncountedBefore: null };
  const account = await leaveAccount(ctx, employee, row.type, row.from);
  if (account === null) return { left: null, uncountedBefore: null };
  const facts =
    account.fromRule === true ? await leaveFacts(ctx, employee) : null;
  return {
    left: Math.max(
      0,
      grantedOn(account, row.from) - account.used - account.reserved,
    ),
    uncountedBefore:
      facts === null ? null : uncountedBefore(account, employee, facts),
  };
}

const minutesOf = (spans: readonly TimeSpan[]) =>
  spans.reduce((sum, span) => sum + span.endAt - span.startAt, 0) / 60_000;

/** The hours asked for beside those already approved in the same week. */
async function overtimeWeek(ctx: TenantFunctionContext, request: Request) {
  const offset = orgClock(ctx)?.offset;
  if (request.details.kind !== "OVERTIME" || offset === undefined) return null;
  const week = weekOf(request.details.date);
  const approved = await overtimeRequests(
    ctx,
    request.employeeId,
    week.from,
    week.to,
  );
  return {
    weekFrom: week.from,
    askedMinutes: minutesOf(requestSpans(request, offset)),
    approvedMinutes: approved
      .filter((other) => other._id !== request._id)
      .reduce((sum, other) => sum + minutesOf(requestSpans(other, offset)), 0),
    limitMinutes: WEEKLY_OVERTIME_LIMIT_MINUTES,
  };
}

async function newShift(ctx: TenantFunctionContext, request: Request) {
  if (request.details.kind !== "SHIFT_CHANGE") return null;
  const shift = await ctx.tenantDb.get<Doc<"hrShifts">>(
    "hrShifts",
    request.details.shiftId,
  );
  return shift === null
    ? null
    : {
        name: shift.name,
        color: shift.color,
        startTime: shift.startTime,
        endTime: shift.endTime,
      };
}

async function expenseLines(ctx: TenantFunctionContext, request: Request) {
  if (request.details.kind !== "EXPENSE") return [];
  return await Promise.all(
    request.details.lines.map(async (line) => {
      const category = await ctx.tenantDb.get<Doc<"hrExpenseCategories">>(
        "hrExpenseCategories",
        line.categoryId,
      );
      return {
        name: category?.name ?? "",
        nameEn: category?.nameEn ?? null,
        description: line.description ?? null,
        amountSatang: line.amountSatang,
      };
    }),
  );
}

export async function requestFacts(
  ctx: TenantFunctionContext,
  request: Request,
  read: InboxReaders,
) {
  const { details, steps, currentStep } = request;
  const pending = request.status === "PENDING";
  const before = pending ? steps[currentStep - 1] : undefined;
  const files = [
    ...request.attachmentIds,
    ...(details.kind === "EXPENSE"
      ? details.lines.flatMap((line) => line.attachmentIds)
      : []),
  ];
  const [colleague, shift, overtime, lines, approvedBy, attachments] =
    await Promise.all([
      details.kind === "SHIFT_SWAP"
        ? read.employee(details.colleagueEmployeeId)
        : null,
      newShift(ctx, request),
      overtimeWeek(ctx, request),
      expenseLines(ctx, request),
      // A colleague agrees to a swap; that is no approval.
      before === undefined || before.label === COLLEAGUE
        ? null
        : read.name(before.decidedByUserId),
      attachmentViews(ctx, files),
    ]);
  return {
    details,
    colleague:
      colleague === null
        ? null
        : {
            displayName: colleague.displayName,
            code: colleague.code,
            agreed: steps.some(
              (step) => step.label === COLLEAGUE && step.outcome === "APPROVED",
            ),
          },
    /** The actor is the colleague, asked to agree to their own new shift. */
    agrees: pending && steps[currentStep]?.label === COLLEAGUE,
    shift,
    overtime,
    lines,
    approvedBy,
    attachments,
  };
}
