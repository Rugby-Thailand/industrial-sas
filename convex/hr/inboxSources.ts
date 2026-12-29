/**
 * What the approvals inbox reads, and who may decide each row: requests,
 * leave, time corrections and access changes. Every rule here is the one of
 * the command that decides, so a listed row is one the actor may act on.
 */
import type { Doc } from "../_generated/dataModel";
import { approvalBlockedBy } from "../authorization";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { ACCESS_PERMISSION } from "../lib/permissions";
import type { TenantTableName } from "../lib/schemaPolicy";
import type { TenantIndexEquality } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { DISCRETIONARY_LEAVE_TYPES } from "../model/hr/policy";
import { REQUEST_KINDS } from "../model/hr/requests";
import { delegationsToday } from "./approvalFlows";
import { attachmentViews } from "./attachments";
import {
  dayTimes,
  inboxReaders,
  leaveLeft,
  requestFacts,
  type InboxReaders,
} from "./inboxFacts";
import { leaveBlocker, stepOf } from "./leaveApproval";
import { leaveScope, timeReview, timeScope } from "./reach";
import { summary } from "./requestReads";
import {
  COLLEAGUE,
  decidableUnder,
  decidingActor,
  HR_LANE,
  movingConflicts,
} from "./requests";
import {
  linkedEmployee,
  reviewScope,
  scopedIdentities,
  siteAllowed,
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
  /**
   * The documents `check` reads for a row, so that the next rows' are read
   * together and not one after another. It decides nothing.
   */
  prepare?(row: Row): Promise<unknown>;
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

/* Requests ----------------------------------------------------------------- */

/** Whose accounts an employee is or was, read once and within one budget. */
async function identityReader(ctx: TenantFunctionContext) {
  const scope = await reviewScope(ctx);
  return (employee: Employee) => scopedIdentities(ctx, scope, employee);
}

async function requestRanges(
  ctx: TenantFunctionContext,
  today: string,
  read: InboxReaders,
) {
  const actor = {
    ...(await decidingActor(ctx, today)),
    identitiesOf: await identityReader(ctx),
  };
  const show = async (
    row: Doc<"hrRequestAssignments">,
    request: Request,
    employee: Employee,
    key: string,
  ) => ({
    ...(await summary(ctx, request, employee)),
    ...(await requestFacts(ctx, request, read)),
    source: "REQUEST" as const,
    purpose: row.purpose,
    standsInFor:
      key === HR_LANE ? null : await read.standsInFor(request.kind, [key]),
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
      prepare: async (row) => {
        const request = await read.request(row.requestId);
        if (request !== null) await read.employee(request.employeeId);
      },
      check: async (row) => {
        const request = await read.request(row.requestId);
        const employee =
          request === null ? null : await read.employee(request.employeeId);
        if (request === null || employee === null) return null;
        const decided = await decidableUnder(ctx, request, employee, actor);
        if (decided === null || decided === "LIMIT_EXCEEDED") return decided;
        // Two approvers of one step may both be the actor's to decide for.
        // The request is listed once, under the key the decision names.
        return decided.key === key
          ? () => show(row, request, employee, key)
          : null;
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

/** Requests of each kind looked through, and how many of them are listed. */
const ELSEWHERE_SCAN = 100;
const ELSEWHERE_ROWS = 50;

/**
 * Requests at HR's sites that wait for somebody else, longest waiting first,
 * with the names they wait for. HR may move one, such as when its approver
 * has left, but never decides it.
 */
export async function waitingElsewhere(
  ctx: TenantFunctionContext,
  today: string,
) {
  const read = inboxReaders(ctx, today);
  const [{ hrSites }, identitiesOf, scans] = await Promise.all([
    decidingActor(ctx, today),
    identityReader(ctx),
    Promise.all(
      REQUEST_KINDS.map((kind) =>
        ctx.tenantDb
          .byIndex<Request>("hrRequests", "by_orgId_kind_status_fromDate", [
            { field: "kind", value: kind },
            { field: "status", value: "PENDING" },
          ])
          .take(ELSEWHERE_SCAN),
      ),
    ),
  ]);
  const actor = ctx.tenant.actor._id;
  const others = scans
    .flat()
    .filter((row) => {
      const step = row.steps[row.currentStep];
      return (
        step?.lane === "USERS" &&
        // A colleague's own agreement cannot move to another person.
        step.label !== COLLEAGUE &&
        !step.approverUserIds.includes(actor)
      );
    })
    .sort((left, right) => left.submittedAt - right.submittedAt);
  const waiting: Request[] = [];
  let complete = scans.every((rows) => rows.length < ELSEWHERE_SCAN);
  // The ones likely to be listed, read together instead of one by one.
  await Promise.all(
    others
      .slice(0, ELSEWHERE_ROWS)
      .map(({ employeeId }) => read.employee(employeeId)),
  );
  // The rest is the rule of `reassign`, so a listed row is one HR may move.
  for (const row of others) {
    const employee = await read.employee(row.employeeId);
    if (
      employee === null ||
      hrSites === null ||
      !(await siteAllowed(ctx, hrSites, employee.warehouseId))
    )
      continue;
    const conflicts = await movingConflicts(ctx, row, employee, identitiesOf);
    if (conflicts?.has(actor)) continue;
    if (waiting.length === ELSEWHERE_ROWS) {
      complete = false;
      break;
    }
    if (conflicts === null) complete = false;
    else waiting.push(row);
  }
  return {
    items: await Promise.all(
      waiting.map(async (row) => ({
        ...(await summary(ctx, row, await read.employee(row.employeeId))),
        ...(await requestFacts(ctx, row, read)),
        source: "REQUEST" as const,
        purpose: "DECISION" as const,
        standsInFor: null,
        waitsFor: await Promise.all(
          row.steps[row.currentStep]!.approverUserIds.map(read.name),
        ),
      })),
    ),
    complete,
  };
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
) {
  const nodes = flows.flatMap((flow) => flow.nodes);
  const uses = new Set(nodes.map((node) => node.type));
  const actor = ctx.tenant.actor._id;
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
  read: InboxReaders,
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
      // Any step nobody can take falls to HR, whatever the flow calls it.
      !scope.admin &&
      (await delegationsToday(ctx, today)).length === 0 &&
      !(await mayBeOnLeaveStep(ctx, flows))
    )
      return [];
  }
  const grants = new Map<string, Promise<boolean>>();
  const away = async (row: Leave, employee: Employee) => {
    const step = await stepOf(ctx, row);
    return await read.standsInFor(
      "LEAVE",
      step === undefined ? [employee.supervisorUserId] : step.approverUserIds,
    );
  };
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
    /** The working days it takes; the range may hold days off too. */
    dates: row.dates,
    days: row.days,
    left: await leaveLeft(ctx, employee, row),
    partial: row.partial ?? null,
    purpose:
      row.status === "PENDING"
        ? ("DECISION" as const)
        : ("CANCELLATION" as const),
    /** With steps `leaveFlow.decide` decides it, without `leave.decide`. */
    hasSteps: row.steps !== undefined,
    currentStep: row.currentStep ?? 0,
    stepCount: row.steps?.length ?? 1,
    approvedBy:
      row.status === "PENDING"
        ? await read.name(
            row.steps?.[(row.currentStep ?? 0) - 1]?.decidedByUserId,
          )
        : null,
    /** Leave the law gives can go back only when it no longer fits. */
    canDecline: DISCRETIONARY_LEAVE_TYPES.has(row.type),
    standsInFor:
      scope.reviews && scope.admin ? null : await away(row, employee),
    attachments: await attachmentViews(ctx, row.attachmentIds ?? []),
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
        prepare: (row) => read.employee(row.employeeId),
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

/** The row of one leave request, while it waits for the actor's decision. */
export async function waitingLeave(
  ctx: TenantFunctionContext,
  today: string,
  row: Leave,
) {
  const ranges = await leaveRanges(ctx, today, inboxReaders(ctx, today), false);
  const verdict = await ranges
    .find(({ equality: [status] }) => status?.value === row.status)
    ?.check(row);
  return typeof verdict === "function" ? await verdict() : null;
}

/* Time corrections --------------------------------------------------------- */

async function correctionRanges(
  ctx: TenantFunctionContext,
  read: InboxReaders,
) {
  const scope = await timeScope(ctx);
  if (scope === null) return [];
  const grants = new Map<string, Promise<boolean>>();
  const show = async (
    row: Correction,
    employee: Employee,
    lane: string | null,
  ) => {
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
      ...dayTimes(day),
      // Their own team, a department and everybody at a site are the actor's.
      standsInFor: lane?.startsWith("team:")
        ? await read.standsInFor("TIME", [employee.supervisorUserId])
        : null,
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
      prepare: (row) => read.employee(row.employeeId),
      check: async (row) => {
        const employee = await read.employee(row.employeeId);
        if (employee === null) return null;
        const { blocker, lane } = await timeReview(
          ctx,
          scope,
          employee,
          grants,
        );
        if (blocker === "LIMIT_EXCEEDED") return blocker;
        return blocker === null ? () => show(row, employee, lane) : null;
      },
    } satisfies InboxRange<Correction>,
  ];
}

/* Access changes ----------------------------------------------------------- */

async function accessRanges(
  ctx: TenantFunctionContext,
  now: number,
  read: InboxReaders,
) {
  const manages = await grantedPermissionsAmong(ctx, [
    ACCESS_PERMISSION.rolesManage,
  ]);
  if (manages.length === 0) return [];
  const show = async (row: AccessChange) => {
    const [blockedBy, role, target] = await Promise.all([
      approvalBlockedBy(ctx, row),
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
      // The stored name of a built-in role is English; screens go by the key.
      role: role && { key: role.key, name: role.name, seeded: role.seeded },
      targetName: await read.name(target?.userId),
      requestedByName: await read.name(row.requestedByUserId),
      expiresAt: row.expiresAt,
      addedCodes: row.addedCodes,
      /** Why the actor can only turn it down, or null. */
      blockedBy,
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
  const read = inboxReaders(ctx, day.today);
  const [requests, leave, corrections, access] = await Promise.all([
    requestRanges(ctx, day.today, read),
    leaveRanges(ctx, day.today, read, counting),
    correctionRanges(ctx, read),
    accessRanges(ctx, day.now, read),
  ]);
  return [...requests, ...leave, ...corrections, ...access];
}

type Range = Awaited<ReturnType<typeof inboxRanges>>[number];
type Shower = Extract<Awaited<ReturnType<Range["check"]>>, () => unknown>;
/** A row of the inbox, told apart by its `source`. */
export type InboxRow = Awaited<ReturnType<Shower>>;
