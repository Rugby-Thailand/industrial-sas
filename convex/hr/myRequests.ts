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
import { attachmentViews } from "./attachments";
import { dayTimes } from "./inboxFacts";
import { requestRevisions } from "./leave";
import { stepOf } from "./leaveApproval";
import { plainStep } from "./reach";
import { paymentOf } from "./requestKinds/payments";
import {
  employeeReviewIdentities,
  linkedEmployee,
  memberName,
  orgClock,
  type AttendanceDay,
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
          // Whoever reads this may be the one who decides, so only the sender
          // is left out.
          new Set<string>([
            ...(identities ?? []),
            ...(employee.userId === undefined ? [] : [employee.userId]),
          ]),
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
  args: {
    limit: v.optional(v.number()),
    /**
     * Only what was sent at this moment or before: the last item of a page
     * gives the next one. That item is in both, so the caller keeps it once.
     */
    before: v.optional(v.number()),
  },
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
    const sent = Number.isFinite(args.before)
      ? {
          field: "submittedAt",
          upper: { value: args.before!, inclusive: true },
        }
      : undefined;
    const newest = <Row extends Request | Leave | Correction>(
      table: "hrCorrectionRequests" | "hrLeaveRequests" | "hrRequests",
    ) =>
      ctx.tenantDb
        .byIndex<Row>(table, "by_orgId_employeeId_submittedAt", own, sent)
        .take(limit + 1, "desc");
    const [corrections, leave, requests] = await Promise.all([
      newest<Correction>("hrCorrectionRequests"),
      newest<Leave>("hrLeaveRequests"),
      newest<Request>("hrRequests"),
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

/**
 * One request with everything that happened to it, for whoever may read it:
 * its sender here, and who reviews leave in `leaveReview.ts`.
 */
export async function requestStory(
  ctx: TenantFunctionContext,
  found:
    | { readonly source: "LEAVE"; readonly row: Leave }
    | { readonly source: "CORRECTION"; readonly row: Correction }
    | { readonly source: "REQUEST"; readonly row: Request },
  /** Whose request it is. */
  employee: Employee,
) {
  const shared = sharedReads(ctx, employee);
  const { names } = shared;
  const history: readonly {
    readonly action: string;
    readonly at: number;
    readonly actorUserId: string;
    readonly reason?: string;
  }[] = found.row.history;
  const day =
    found.source === "CORRECTION"
      ? await ctx.tenantDb.get<AttendanceDay>(
          "hrAttendanceDays",
          found.row.dayId,
        )
      : null;
  return {
    item:
      found.source === "LEAVE"
        ? await leaveItem(ctx, found.row, shared)
        : found.source === "CORRECTION"
          ? await correctionItem(ctx, found.row, shared)
          : await requestItem(ctx, found.row, shared),
    attachments: await attachmentViews(
      ctx,
      found.source === "CORRECTION"
        ? []
        : found.source === "LEAVE"
          ? (found.row.attachmentIds ?? [])
          : [
              ...found.row.attachmentIds,
              ...(found.row.details.kind === "EXPENSE"
                ? found.row.details.lines.flatMap((line) => line.attachmentIds)
                : []),
            ],
    ),
    history: await Promise.all(
      history.map(async ({ action, at, actorUserId, reason }) => ({
        action:
          found.source === "CORRECTION" &&
          action === "RETURNED" &&
          actorUserId === found.row.submittedByUserId
            ? "WITHDRAWN"
            : action,
        at,
        name: await memberName(ctx, actorUserId, names),
        reason,
      })),
    ),
    /** The days leave takes, and how many of them are paid. */
    leave:
      found.source === "LEAVE"
        ? { dates: found.row.dates, paidDays: found.row.paidDays }
        : null,
    /** What the clock and the shift say about the day of a time fix. */
    day: found.source === "CORRECTION" ? dayTimes(day) : null,
    /** The day was changed after this fix was asked for. */
    changedSince:
      found.source === "CORRECTION" &&
      found.row.status === "PENDING" &&
      day !== null &&
      day.revision !== found.row.baseRevision,
    /** What leave was before each correction, the first one first. */
    earlier:
      found.source === "LEAVE"
        ? (await requestRevisions(ctx, found.row._id)).map(({ snapshot }) => ({
            sentAt: snapshot.submittedAt,
            type: snapshot.type,
            from: snapshot.from,
            to: snapshot.to,
            days: snapshot.days,
            reason: snapshot.reason,
          }))
        : [],
  };
}

/**
 * One request the caller sent, found by its ID whatever its kind. Links in
 * notices and messages open it.
 */
export const one = queryWithOrg({
  // Part of an address, so any text; `tenantDb` reads only a real ID.
  args: { id: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const [leave, correction, request] = await Promise.all([
      ctx.tenantDb.get<Leave>("hrLeaveRequests", args.id),
      ctx.tenantDb.get<Correction>("hrCorrectionRequests", args.id),
      ctx.tenantDb.get<Request>("hrRequests", args.id),
    ]);
    const found =
      leave !== null
        ? { source: "LEAVE" as const, row: leave }
        : correction !== null
          ? { source: "CORRECTION" as const, row: correction }
          : request !== null
            ? { source: "REQUEST" as const, row: request }
            : null;
    if (found === null || found.row.employeeId !== employee._id)
      return { ok: false as const, code: "NOT_FOUND" };
    return {
      ok: true as const,
      // Names a command's target, so its answer is found again after a reload.
      employeeId: employee._id,
      today: clock.today,
      timezone: clock.timezone,
      ...(await requestStory(ctx, found, employee)),
    };
  },
});
