/**
 * Everything one employee asked for, in one list. Time fixes, leave and the
 * other requests keep records of their own; whoever sent them sees no
 * difference.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { stepOf } from "./leaveApproval";
import { plainStep } from "./reach";
import { paymentOf } from "./requestKinds/payments";
import {
  employeeReviewIdentities,
  linkedEmployee,
  memberName,
  orgClock,
  type Employee,
  type MemberNameCache,
} from "./shared";

type Request = Doc<"hrRequests">;
type Leave = Doc<"hrLeaveRequests">;
type Correction = Doc<"hrCorrectionRequests">;
type Step = Request["steps"][number];

const PAGE = 20;
/** One more is read to know whether the list goes on; 100 is the most. */
const MAX_ITEMS = 99;
/** Names of approvers shown for one step; any of them may decide. */
const MAX_NAMES = 2;

/** What several entries of one list need, read once. */
interface Shared {
  readonly names: MemberNameCache;
  /** Who decides what has no steps of its own. */
  readonly plain: () => Promise<WaitingStep>;
}

type WaitingStep = Pick<Step, "lane"> & {
  readonly approverUserIds: readonly string[];
};

function sharedReads(ctx: TenantFunctionContext, employee: Employee): Shared {
  let step: Promise<WaitingStep> | undefined;
  return {
    names: new Map(),
    plain: () =>
      (step ??= employeeReviewIdentities(ctx, employee).then((identities) =>
        plainStep(
          ctx,
          employee,
          new Set<string>([...(identities ?? []), ctx.tenant.actor._id]),
        ),
      )),
  };
}

/** Who decides next: names, or HR as a whole. */
async function waitingFor(
  ctx: TenantFunctionContext,
  step: WaitingStep | undefined,
  names: MemberNameCache,
) {
  if (step === undefined) return undefined;
  if (step.lane === "HR") return { hr: true, names: [] };
  const found = await Promise.all(
    step.approverUserIds
      .slice(0, MAX_NAMES)
      .map((userId) => memberName(ctx, userId, names)),
  );
  return { hr: false, names: found.filter((name) => name !== null) };
}

/** What the last person to send it back or refuse it wrote. */
const noteOf = (
  status: string,
  history: readonly { readonly action: string; readonly reason?: string }[],
) =>
  status === "RETURNED" || status === "REJECTED"
    ? history.filter((entry) => entry.action === status).at(-1)?.reason
    : undefined;

/** A request to correct and send again shows the files it already has. */
async function filesOf(
  ctx: TenantFunctionContext,
  row: Pick<Request | Leave, "status" | "attachmentIds">,
  receipts: Request["attachmentIds"] = [],
) {
  if (row.status !== "RETURNED") return undefined;
  const files = await Promise.all(
    [...(row.attachmentIds ?? []), ...receipts].map((id) =>
      ctx.tenantDb.get<Doc<"hrAttachments">>("hrAttachments", id),
    ),
  );
  return files.flatMap((file) =>
    file === null ? [] : [{ id: file._id, name: file.fileName }],
  );
}

/** Taken back by its sender: kept as sent back, by the person themselves. */
const takenBack = (row: Correction) =>
  row.status === "RETURNED" &&
  row.history.filter(({ action }) => action === "RETURNED").at(-1)
    ?.actorUserId === row.submittedByUserId;

const correctionItem = async (
  ctx: TenantFunctionContext,
  row: Correction,
  { names, plain }: Shared,
) => ({
  source: "CORRECTION" as const,
  id: row._id,
  kind: "TIME_FIX" as const,
  // A certified fix is an approved request to whoever sent it.
  status: takenBack(row)
    ? ("WITHDRAWN" as const)
    : row.status === "CERTIFIED"
      ? ("APPROVED" as const)
      : row.status,
  from: row.businessDate,
  to: row.businessDate,
  startAt: row.proposedStartAt,
  endAt: row.proposedEndAt,
  reason: row.reason,
  note:
    row.status === "RETURNED" && !takenBack(row)
      ? row.decisionReason
      : undefined,
  submittedAt: row.submittedAt,
  version: row.version,
  waitingFor:
    row.status === "PENDING"
      ? await waitingFor(ctx, await plain(), names)
      : undefined,
});

async function leaveItem(
  ctx: TenantFunctionContext,
  row: Leave,
  { names, plain }: Shared,
) {
  return {
    source: "LEAVE" as const,
    id: row._id,
    kind: "LEAVE" as const,
    status: row.status,
    from: row.from,
    to: row.to,
    leaveType: row.type,
    days: row.days,
    partial: row.partial,
    eventDate: row.eventDate,
    evidence: row.evidence,
    certificateLater: row.certificate === "DEFERRED",
    files: await filesOf(ctx, row),
    reason: row.reason,
    note: noteOf(row.status, row.history),
    submittedAt: row.submittedAt,
    version: row.version,
    waitingFor:
      row.status === "PENDING"
        ? await waitingFor(
            ctx,
            (await stepOf(ctx, row)) ?? (await plain()),
            names,
          )
        : undefined,
  };
}

/** The day money was handed over outside the payroll, once it was. */
async function paidDate(ctx: TenantFunctionContext, row: Request) {
  if (
    row.status !== "APPROVED" ||
    (row.kind !== "EXPENSE" && row.kind !== "ADVANCE")
  )
    return undefined;
  const payment = await paymentOf(ctx, row._id);
  return payment?.status === "PAID" ? payment.paidDate : undefined;
}

async function requestItem(
  ctx: TenantFunctionContext,
  row: Request,
  { names }: Shared,
) {
  const { details } = row;
  const shift =
    details.kind === "SHIFT_CHANGE"
      ? await ctx.tenantDb.get<Doc<"hrShifts">>("hrShifts", details.shiftId)
      : null;
  const colleague =
    details.kind === "SHIFT_SWAP"
      ? await ctx.tenantDb.get<Employee>(
          "hrEmployees",
          details.colleagueEmployeeId,
        )
      : null;
  return {
    source: "REQUEST" as const,
    id: row._id,
    kind: row.kind,
    number: row.number,
    status: row.status,
    from: row.fromDate,
    to: row.toDate,
    details,
    shiftName: shift?.name,
    colleagueName: colleague?.displayName,
    files: await filesOf(
      ctx,
      row,
      details.kind === "EXPENSE"
        ? details.lines.flatMap((line) => line.attachmentIds)
        : [],
    ),
    paidDate: await paidDate(ctx, row),
    reason: row.reason,
    note: noteOf(row.status, row.history),
    submittedAt: row.submittedAt,
    version: row.version,
    waitingFor:
      row.status === "PENDING"
        ? await waitingFor(ctx, row.steps[row.currentStep], names)
        : undefined,
  };
}

/** The caller's own requests, the last one sent first. */
export const list = queryWithOrg({
  args: { limit: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const limit = Number.isInteger(args.limit)
      ? Math.max(1, Math.min(MAX_ITEMS, args.limit!))
      : PAGE;
    const own = [{ field: "employeeId", value: employee._id }];
    const [corrections, leave, requests] = await Promise.all([
      // Fixes are kept by the day they are about, never far from their sending.
      ctx.tenantDb
        .byIndex<Correction>(
          "hrCorrectionRequests",
          "by_orgId_employeeId_businessDate",
          own,
        )
        .take(limit + 1, "desc"),
      ctx.tenantDb
        .byIndex<Leave>(
          "hrLeaveRequests",
          "by_orgId_employeeId_submittedAt",
          own,
        )
        .take(limit + 1, "desc"),
      ctx.tenantDb
        .byIndex<Request>("hrRequests", "by_orgId_employeeId_submittedAt", own)
        .take(limit + 1, "desc"),
    ]);
    const rows = [
      ...corrections.map((row) => ({ source: "CORRECTION" as const, row })),
      ...leave.map((row) => ({ source: "LEAVE" as const, row })),
      ...requests.map((row) => ({ source: "REQUEST" as const, row })),
    ].sort((a, b) => b.row.submittedAt - a.row.submittedAt);
    const shared = sharedReads(ctx, employee);
    return {
      ok: true as const,
      // Names a command's target, so its answer is found again after a reload.
      employeeId: employee._id,
      today: clock.today,
      timezone: clock.timezone,
      items: await Promise.all(
        rows
          .slice(0, limit)
          .map((entry) =>
            entry.source === "CORRECTION"
              ? correctionItem(ctx, entry.row, shared)
              : entry.source === "LEAVE"
                ? leaveItem(ctx, entry.row, shared)
                : requestItem(ctx, entry.row, shared),
          ),
      ),
      complete: rows.length <= limit,
    };
  },
});
