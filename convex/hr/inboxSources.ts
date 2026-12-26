/**
 * What the approvals inbox reads, and who may decide each row: requests,
 * leave, time corrections and access changes. Every rule here is the one of
 * the command that decides, so a listed row is one the actor may act on.
 */
import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { ACCESS_PERMISSION } from "../lib/permissions";
import type { TenantTableName } from "../lib/schemaPolicy";
import type { TenantIndexEquality } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { delegationsToday } from "./approvalFlows";
import { leaveBlocker } from "./leaveApproval";
import { leaveScope, timeReviewAccess, timeScope } from "./reach";
import { summary } from "./requestReads";
import { decidableUnder, decidingActor, HR_LANE } from "./requests";
import {
  employeeReviewIdentities,
  linkedEmployee,
  memberName,
  reviewScope,
  type Employee,
} from "./shared";

export interface StoredRow {
  readonly _id: string;
  readonly _creationTime: number;
}
/** Not the actor's to decide, unknown in this request, or how to show it. */
type Verdict<Shown> = null | "LIMIT_EXCEEDED" | (() => Promise<Shown>);

/** One index range, oldest first. */
export interface InboxRange<Row = StoredRow, Shown = object> {
  /** Names the range in a cursor, so it must not change between pages. */
  readonly key: string;
  readonly table: TenantTableName;
  readonly index: string;
  readonly equality: TenantIndexEquality;
  /** The index field the range is ordered by. */
  readonly order: "submittedAt" | "expiresAt";
  /** Rows up to this value are over and never read. */
  readonly after?: number;
  check(row: Row): Promise<Verdict<Shown>>;
  /** When it was asked: the order across ranges. */
  askedAt(row: Row): number;
}

type Request = Doc<"hrRequests">;
type Leave = Doc<"hrLeaveRequests">;
type Correction = Doc<"hrCorrectionRequests">;
type AccessChange = Doc<"roleChangeApprovals">;
const WAITING_LEAVE = ["PENDING", "CANCELLATION_REQUESTED"] as const;
/** One organization-wide flow and one per department; more just reads leave. */
const MAX_LEAVE_FLOWS = 100;

const personOf = (employee: Employee) => ({
  id: employee._id,
  code: employee.code,
  displayName: employee.displayName,
});

function readers(ctx: TenantFunctionContext) {
  const employees = new Map<string, Promise<Employee | null>>();
  const names = new Map<string, Promise<string | null>>();
  return {
    employee: (id: string) => {
      let entry = employees.get(id);
      if (entry === undefined) {
        entry = ctx.tenantDb.get<Employee>("hrEmployees", id);
        employees.set(id, entry);
      }
      return entry;
    },
    name: (id: string | undefined) => memberName(ctx, id, names),
  };
}
type Readers = ReturnType<typeof readers>;

/* Requests ----------------------------------------------------------------- */

async function requestRanges(
  ctx: TenantFunctionContext,
  today: string,
  read: Readers,
) {
  const { identityCache, identityScanBudget } = await reviewScope(ctx);
  const actor = {
    ...(await decidingActor(ctx, today)),
    identitiesOf: (employee: Employee) => {
      let entry = identityCache.get(employee._id);
      if (entry === undefined) {
        entry = employeeReviewIdentities(ctx, employee, identityScanBudget);
        identityCache.set(employee._id, entry);
      }
      return entry;
    },
  };
  const show = async (
    row: Doc<"hrRequestAssignments">,
    request: Request,
    key: string,
  ) => ({
    ...(await summary(ctx, request)),
    source: "REQUEST" as const,
    purpose: row.purpose,
    details: request.details,
    attachments: request.attachmentIds.length,
    /** The person who is away, when the actor decides for them. */
    onBehalfOf:
      key === HR_LANE || key === ctx.tenant.actor._id
        ? null
        : await read.name(key),
  });
  const range = (key: string, warehouseId?: string) =>
    ({
      key: `request:${key}${warehouseId === undefined ? "" : `:${warehouseId}`}`,
      table: "hrRequestAssignments",
      index:
        warehouseId === undefined
          ? "by_orgId_approverKey_submittedAt"
          : "by_orgId_approverKey_warehouseId_submittedAt",
      equality: [
        { field: "approverKey", value: key },
        ...(warehouseId === undefined
          ? []
          : [{ field: "warehouseId", value: warehouseId }]),
      ],
      order: "submittedAt",
      askedAt: (row) => row.submittedAt,
      check: async (row) => {
        const request = await ctx.tenantDb.get<Request>(
          "hrRequests",
          row.requestId,
        );
        const employee =
          request === null ? null : await read.employee(request.employeeId);
        if (request === null || employee === null) return null;
        const decided = await decidableUnder(ctx, request, employee, actor);
        if (decided === null || decided === "LIMIT_EXCEEDED") return decided;
        // Two approvers of one step may both be the actor's to decide for.
        // The request is listed once, under the key the decision names.
        return decided.key === key ? () => show(row, request, key) : null;
      },
    }) satisfies InboxRange<Doc<"hrRequestAssignments">>;
  const { hrSites } = actor;
  return [
    range(ctx.tenant.actor._id),
    ...[...new Set(actor.delegations.map((row) => row.delegatorUserId))].map(
      (userId) => range(userId),
    ),
    ...(hrSites === null
      ? []
      : hrSites.all || !hrSites.complete
        ? [range(HR_LANE)]
        : // Site by site, so other sites' requests never crowd theirs out.
          [...hrSites.ids].map((id) => range(HR_LANE, id))),
  ];
}

/* Leave -------------------------------------------------------------------- */

/**
 * Whether a leave step can name the actor today, from the flows: a cheap
 * answer that spares ordinary staff the read. It misses somebody who has left
 * the post that made them an approver, so only the count may rely on it.
 */
async function mayBeOnLeaveStep(
  ctx: TenantFunctionContext,
  flows: readonly Doc<"hrApprovalFlows">[],
  decidesForHr: boolean,
) {
  const nodes = flows.flatMap((flow) => flow.nodes);
  const uses = new Set(nodes.map((node) => node.type));
  const actor = ctx.tenant.actor._id;
  if (uses.has("HR") && decidesForHr) return true;
  if (
    nodes.some((node) => node.type === "USERS" && node.userIds.includes(actor))
  )
    return true;
  if (
    uses.has("SUPERVISOR") &&
    (await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", "by_orgId_supervisorUserId", [
        { field: "supervisorUserId", value: actor },
      ])
      .first()) !== null
  )
    return true;
  const own = await linkedEmployee(ctx);
  if (own === null) return false;
  return (
    nodes.some(
      (node) =>
        (node.type === "LEVEL" && node.levelId === own.levelId) ||
        (node.type === "POSITION" && node.positionId === own.positionId),
    ) ||
    (uses.has("DEPARTMENT_MANAGER") &&
      (await ctx.tenantDb
        .byIndex<Doc<"hrDepartments">>(
          "hrDepartments",
          "by_orgId_managerEmployeeId",
          [{ field: "managerEmployeeId", value: own._id }],
        )
        .first()) !== null)
  );
}

async function leaveRanges(
  ctx: TenantFunctionContext,
  today: string,
  read: Readers,
  counting: boolean,
) {
  const scope = await leaveScope(ctx);
  if (!scope.reviews && scope.standIns.length === 0) {
    // Without a flow leave has no steps. A flow switched off keeps its row,
    // because leave sent in under it may still be waiting.
    const flows = await ctx.tenantDb
      .byIndex<Doc<"hrApprovalFlows">>(
        "hrApprovalFlows",
        "by_orgId_kind_departmentKey",
        [{ field: "kind", value: "LEAVE" }],
      )
      .take(MAX_LEAVE_FLOWS);
    if (flows.length === 0) return [];
    if (
      counting &&
      flows.length < MAX_LEAVE_FLOWS &&
      (await delegationsToday(ctx, today)).length === 0 &&
      !(await mayBeOnLeaveStep(ctx, flows, scope.admin))
    )
      return [];
  }
  const grants = new Map<string, Promise<boolean>>();
  const show = async (row: Leave, employee: Employee) => ({
    source: "LEAVE" as const,
    id: row._id,
    version: row.version,
    submittedAt: row.submittedAt,
    employee: personOf(employee),
    reason: row.reason,
    type: row.type,
    fromDate: row.from,
    toDate: row.to,
    days: row.days,
    partial: row.partial ?? null,
    purpose:
      row.status === "PENDING"
        ? ("DECISION" as const)
        : ("CANCELLATION" as const),
    /** With steps `leaveFlow.decide` decides it, without `leave.decide`. */
    hasSteps: row.steps !== undefined,
    currentStep: row.currentStep ?? 0,
    stepCount: row.steps?.length ?? 1,
    attachments: row.attachmentIds?.length ?? 0,
  });
  return WAITING_LEAVE.map(
    (status) =>
      ({
        key: `leave:${status}`,
        table: "hrLeaveRequests",
        index: "by_orgId_status_submittedAt",
        equality: [{ field: "status", value: status }],
        order: "submittedAt",
        askedAt: (row) => row.submittedAt,
        check: async (row) => {
          const employee = await read.employee(row.employeeId);
          if (employee === null) return null;
          const blocker = await leaveBlocker(ctx, scope, employee, row, grants);
          if (blocker === "LIMIT_EXCEEDED") return blocker;
          return blocker === null ? () => show(row, employee) : null;
        },
      }) satisfies InboxRange<Leave>,
  );
}

/* Time corrections --------------------------------------------------------- */

async function correctionRanges(ctx: TenantFunctionContext, read: Readers) {
  const scope = await timeScope(ctx);
  if (scope === null) return [];
  const grants = new Map<string, Promise<boolean>>();
  const show = async (row: Correction, employee: Employee) => {
    const day = await ctx.tenantDb.get<Doc<"hrAttendanceDays">>(
      "hrAttendanceDays",
      row.dayId,
    );
    return {
      source: "CORRECTION" as const,
      id: row._id,
      version: row.version,
      submittedAt: row.submittedAt,
      employee: personOf(employee),
      reason: row.reason,
      businessDate: row.businessDate,
      proposed: { startAt: row.proposedStartAt, endAt: row.proposedEndAt },
      /** What the clock recorded, and the shift it is held against. */
      clocked: {
        startAt: day?.clockInAt ?? null,
        endAt: day?.clockOutAt ?? null,
      },
      planned: {
        startAt: day?.plan.startAt ?? null,
        endAt: day?.plan.endAt ?? null,
      },
    };
  };
  return [
    {
      key: "correction",
      table: "hrCorrectionRequests",
      index: "by_orgId_status_submittedAt",
      equality: [{ field: "status", value: "PENDING" }],
      order: "submittedAt",
      askedAt: (row) => row.submittedAt,
      check: async (row) => {
        const employee = await read.employee(row.employeeId);
        if (employee === null) return null;
        const blocker = await timeReviewAccess(ctx, scope, employee, grants);
        if (blocker === "LIMIT_EXCEEDED") return blocker;
        return blocker === null ? () => show(row, employee) : null;
      },
    } satisfies InboxRange<Correction>,
  ];
}

/* Access changes ----------------------------------------------------------- */

async function accessRanges(
  ctx: TenantFunctionContext,
  now: number,
  read: Readers,
) {
  const manages = await grantedPermissionsAmong(ctx, [
    ACCESS_PERMISSION.rolesManage,
  ]);
  if (manages.length === 0) return [];
  const show = async (row: AccessChange) => {
    const [role, target] = await Promise.all([
      ctx.tenantDb.get<Doc<"roles">>("roles", row.roleId),
      row.targetMembershipId === undefined
        ? null
        : ctx.tenantDb.get<Doc<"memberships">>(
            "memberships",
            row.targetMembershipId,
          ),
    ]);
    return {
      source: "ACCESS" as const,
      id: row._id,
      submittedAt: row.requestedAt,
      kind: row.kind,
      roleName: role?.name ?? "",
      targetName: await read.name(target?.userId),
      requestedByName: await read.name(row.requestedByUserId),
      expiresAt: row.expiresAt,
      addedCodes: row.addedCodes,
    };
  };
  return [
    {
      key: "access",
      table: "roleChangeApprovals",
      index: "by_orgId_status_expiresAt",
      equality: [{ field: "status", value: "PENDING" }],
      // Every change waits equally long, so this is the order of asking too.
      order: "expiresAt",
      after: now,
      askedAt: (row) => row.requestedAt,
      check: async (row) =>
        row.expiresAt > now && row.requestedByUserId !== ctx.tenant.actor._id
          ? () => show(row)
          : null,
    } satisfies InboxRange<AccessChange>,
  ];
}

/** Everything that can wait for the actor, one range per key and status. */
export async function inboxRanges(
  ctx: TenantFunctionContext,
  day: { readonly today: string; readonly now: number },
  counting: boolean,
) {
  const read = readers(ctx);
  return [
    ...(await requestRanges(ctx, day.today, read)),
    ...(await leaveRanges(ctx, day.today, read, counting)),
    ...(await correctionRanges(ctx, read)),
    ...(await accessRanges(ctx, day.now, read)),
  ];
}

type Range = Awaited<ReturnType<typeof inboxRanges>>[number];
type Shower = Extract<Awaited<ReturnType<Range["check"]>>, () => unknown>;
/** A row of the inbox, told apart by its `source`. */
export type InboxRow = Awaited<ReturnType<Shower>>;
