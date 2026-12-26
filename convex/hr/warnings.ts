/** Warning letters: issuing, the employee's acknowledgement, cancelling. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, inclusiveDayCount, isIsoDate } from "../model/hr/calendar";
import { normalizeReason } from "../model/hr/employee";
import { anniversary } from "../model/hr/policy";
import { isEmployedOn } from "../model/hr/schedule";
import {
  attachmentRefusal,
  attachmentViews,
  claimAttachments,
  signAttachment,
} from "./attachments";
import { nextDocumentNumber } from "./documentNumbers";
import { scopedEmployee } from "./employeeProfile";
import { deliverNotification } from "./notifications";
import { recordedRead } from "./recordedRead";
import { warningFields } from "./schema/people";
import {
  employeeReviewIdentities,
  employmentOf,
  fail,
  hrCommand,
  isRefusal,
  linkedEmployee,
  memberName,
  orgClock,
  type Employee,
} from "./shared";

const SELF = HR_PERMISSION.selfAccess;
type Letter = Doc<"hrWarningLetters">;

const letterOf = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Letter>("hrWarningLetters", id);

/** What both HR and the employee see; penalty evidence stays with HR. */
const view = (row: Letter) => ({
  id: row._id,
  number: row.number,
  level: row.level,
  incidentDate: row.incidentDate,
  issuedDate: row.issuedDate,
  validUntil: row.validUntil,
  subject: row.subject,
  details: row.details,
  witness: row.witness,
  suspension: row.suspension,
  status: row.status,
  acknowledgedAt: row.acknowledgedAt,
  employeeStatement: row.employeeStatement,
  version: row.version,
});

/**
 * Earlier letters that still counted when this letter's offence happened:
 * issued on or before the offence date, still valid on it, and issued before
 * this letter. A repeat offence counts against a warning only if the warning
 * came first.
 */
async function earlierLetters(ctx: TenantFunctionContext, letter: Letter) {
  const at = letter.incidentDate;
  const rows = await ctx.tenantDb
    .byIndex<Letter>(
      "hrWarningLetters",
      "by_orgId_employeeId_issuedDate",
      [{ field: "employeeId", value: letter.employeeId }],
      { field: "issuedDate", upper: { value: at, inclusive: true } },
    )
    .take(100, "desc");
  return rows.filter(
    (row) =>
      row._id !== letter._id &&
      row._creationTime < letter._creationTime &&
      row.status !== "CANCELLED" &&
      row.validUntil >= at,
  );
}

export const list = queryWithOrg({
  args: {
    employeeId: v.optional(v.id("hrEmployees")),
    year: v.optional(v.number()),
    /** Part of the letter number, employee code or name. */
    search: v.optional(v.string()),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.warningsManage,
  target: { table: "hrWarningLetters" },
  handler: async (ctx, args) => {
    const range =
      args.year === undefined
        ? undefined
        : {
            field: "issuedDate",
            lower: { value: `${args.year}-01-01`, inclusive: true },
            upper: { value: `${args.year}-12-31`, inclusive: true },
          };
    const reader =
      args.employeeId === undefined
        ? ctx.tenantDb.byIndex<Letter>(
            "hrWarningLetters",
            "by_orgId_issuedDate",
            [],
            range,
          )
        : ctx.tenantDb.byIndex<Letter>(
            "hrWarningLetters",
            "by_orgId_employeeId_issuedDate",
            [{ field: "employeeId", value: args.employeeId }],
            range,
          );
    const page = await reader.page({
      limit: 50,
      order: "desc",
      ...(args.cursor ? { cursor: args.cursor } : {}),
    });
    const text = args.search?.trim().toLowerCase();
    const items = [];
    for (const row of page.page) {
      const employee = await scopedEmployee(ctx, row.employeeId);
      if (employee === null) continue;
      if (
        text &&
        ![row.number, employee.code, employee.displayName].some((value) =>
          value.toLowerCase().includes(text),
        )
      )
        continue;
      items.push({
        ...view(row),
        penalty: row.penalty,
        employeeId: employee._id,
        employeeCode: employee.code,
        employeeName: employee.displayName,
      });
    }
    return { items, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

export const detail = queryWithOrg({
  args: { warningId: v.id("hrWarningLetters") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.warningsManage,
  target: { table: "hrWarningLetters" },
  handler: async (ctx, args) => {
    const row = await letterOf(ctx, args.warningId);
    const employee = row && (await scopedEmployee(ctx, row.employeeId));
    if (row === null || employee === null)
      return { ok: false as const, code: "NOT_FOUND" };
    return {
      ok: true as const,
      ...view(row),
      penalty: row.penalty,
      cancelledReason: row.cancelledReason,
      employeeId: employee._id,
      employeeCode: employee.code,
      employeeName: employee.displayName,
      issuedBy: await memberName(ctx, row.createdByUserId),
      attachments: await attachmentViews(ctx, row.attachmentIds),
      earlier: (await earlierLetters(ctx, row)).map((item) => ({
        id: item._id,
        number: item.number,
        level: item.level,
        issuedDate: item.issuedDate,
      })),
    };
  },
});

/**
 * Penalty points of closed attendance periods, to support a letter. Days in
 * an open period are missing: their results may still change.
 */
export const penaltyPoints = queryWithOrg({
  args: { employeeId: v.id("hrEmployees"), from: v.string(), to: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.warningsManage,
  target: { table: "hrPeriodRows" },
  handler: async (ctx, args) => {
    const days = inclusiveDayCount(args.from, args.to);
    if (!(days >= 1 && days <= 366))
      return { ok: false as const, code: "DATE_RANGE_INVALID" };
    if ((await scopedEmployee(ctx, args.employeeId)) === null)
      return { ok: false as const, code: "NOT_FOUND" };
    const rows = await ctx.tenantDb
      .byIndex<Doc<"hrPeriodRows">>(
        "hrPeriodRows",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: args.employeeId }],
        {
          field: "businessDate",
          lower: { value: args.from, inclusive: true },
          upper: { value: args.to, inclusive: true },
        },
      )
      .all(5000);
    const versions = new Map<string, number | null>();
    const latest = new Map<string, { version: number; points: number }>();
    for (const row of rows) {
      let version = versions.get(row.versionId);
      if (version === undefined) {
        const saved = await ctx.tenantDb.get<Doc<"hrPeriodVersions">>(
          "hrPeriodVersions",
          row.versionId,
        );
        // A version still being built is not a result yet.
        version = saved?.build === undefined ? (saved?.version ?? null) : null;
        versions.set(row.versionId, version);
      }
      if (
        version !== null &&
        version > (latest.get(row.businessDate)?.version ?? 0)
      )
        latest.set(row.businessDate, {
          version,
          points: row.result?.penaltyPoints ?? 0,
        });
    }
    const items = [...latest]
      .filter(([, { points }]) => points > 0)
      .map(([date, { points }]) => ({ date, points }));
    return {
      ok: true as const,
      // Points are kept to two decimals; the sum stays so too.
      points:
        Math.round(items.reduce((sum, item) => sum + item.points, 0) * 100) /
        100,
      closedDays: latest.size,
      items,
    };
  },
});

/** Issue a numbered letter. It is not edited afterwards, only cancelled. */
export const issue = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    ...warningFields,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.warningsManage,
  target: { table: "hrWarningLetters" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.warning.issue",
      requestId: args.requestId,
      payload: args,
      table: "hrWarningLetters",
      replay: async (id) => {
        const row = await letterOf(ctx, id);
        return row === null ? null : { number: row.number };
      },
      run: async () => {
        const employee = await scopedEmployee(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        if (employee.userId === ctx.tenant.actor._id)
          return fail("SELF_REVIEW", "employeeId");
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        if (!isIsoDate(args.incidentDate) || args.incidentDate > clock.today)
          return fail("DATE_INVALID", "incidentDate");
        if (!isEmployedOn(employmentOf(employee), args.incidentDate))
          return fail("HR_OUTSIDE_EMPLOYMENT", "incidentDate");
        const subject = args.subject.trim();
        const details = args.details.trim();
        const witness = args.witness?.trim();
        if (subject === "" || subject.length > 200)
          return fail("SUBJECT_INVALID", "subject");
        if (details.length < 3 || details.length > 5000)
          return fail("DETAILS_INVALID", "details");
        if ((witness?.length ?? 0) > 200)
          return fail("WITNESS_INVALID", "witness");
        const { penalty, suspension } = args;
        if (
          penalty !== undefined &&
          (!isIsoDate(penalty.from) ||
            !isIsoDate(penalty.to) ||
            penalty.from > penalty.to ||
            !Number.isFinite(penalty.points) ||
            penalty.points <= 0)
        )
          return fail("PENALTY_INVALID", "penalty");
        if ((args.level === "SUSPENSION") !== (suspension !== undefined))
          return fail("SUSPENSION_DATES_REQUIRED", "suspension");
        if (
          suspension !== undefined &&
          (!isIsoDate(suspension.from) ||
            !isIsoDate(suspension.to) ||
            suspension.from > suspension.to ||
            suspension.from < args.incidentDate)
        )
          return fail("SUSPENSION_DATES_INVALID", "suspension");
        const refused = await attachmentRefusal(
          ctx,
          args.attachmentIds,
          "WARNING",
        );
        if (refused) return refused;
        const number = await nextDocumentNumber(ctx, "WARNING", clock.today);
        const actor = ctx.tenant.actor._id;
        const id = await ctx.tenantDb.insert("hrWarningLetters", {
          number,
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          level: args.level,
          incidentDate: args.incidentDate,
          subject,
          details,
          ...(witness ? { witness } : {}),
          ...(penalty === undefined ? {} : { penalty }),
          ...(suspension === undefined ? {} : { suspension }),
          attachmentIds: args.attachmentIds,
          issuedDate: clock.today,
          // A written warning counts for one year from the offence.
          validUntil: addDays(
            anniversary(
              args.incidentDate,
              Number(args.incidentDate.slice(0, 4)) + 1,
            ),
            -1,
          ),
          status: "ISSUED",
          version: 1,
          createdAt: clock.now,
          createdByUserId: actor,
          updatedAt: clock.now,
          updatedByUserId: actor,
        });
        await claimAttachments(ctx, args.attachmentIds, id);
        await deliverNotification(ctx, {
          employeeId: employee._id,
          event: "WARNING_ISSUED",
          title: number,
          resourceId: id,
          eventKey: `warning:${id}`,
        });
        return {
          documentId: id,
          warehouseId: employee.warehouseId,
          extra: { number },
          changes: [{ field: "level", to: args.level }],
        };
      },
    }),
});

export const cancel = mutationWithOrg({
  args: {
    requestId: v.string(),
    warningId: v.id("hrWarningLetters"),
    expectedVersion: v.number(),
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.warningsManage,
  target: { table: "hrWarningLetters", id: (args) => args.warningId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.warning.cancel",
      requestId: args.requestId,
      payload: args,
      table: "hrWarningLetters",
      run: async () => {
        const row = await letterOf(ctx, args.warningId);
        const employee = row && (await scopedEmployee(ctx, row.employeeId));
        if (row === null || employee === null)
          return fail("NOT_FOUND", "warningId");
        const identities = await employeeReviewIdentities(ctx, employee);
        if (identities === null) return fail("LIMIT_EXCEEDED");
        if (identities.has(ctx.tenant.actor._id))
          return fail("SELF_REVIEW", "warningId");
        if (row.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (row.status === "CANCELLED") return fail("WARNING_CANCELLED");
        const reason = normalizeReason(args.reason);
        if (reason === null) return fail("REASON_REQUIRED", "reason");
        await ctx.tenantDb.patch("hrWarningLetters", row._id, {
          status: "CANCELLED",
          cancelledReason: reason,
          version: row.version + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});

/* The employee ------------------------------------------------------------- */

async function ownLetter(ctx: TenantFunctionContext, id: string) {
  const own: Employee | null = await linkedEmployee(ctx);
  const row = await letterOf(ctx, id);
  return own !== null && row?.employeeId === own._id ? row : null;
}

export const mine = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrWarningLetters" },
  handler: async (ctx) => {
    const own = await linkedEmployee(ctx);
    if (own === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const rows = await ctx.tenantDb
      .byIndex<Letter>("hrWarningLetters", "by_orgId_employeeId_issuedDate", [
        { field: "employeeId", value: own._id },
      ])
      .take(100, "desc");
    return {
      ok: true as const,
      items: await Promise.all(
        rows.map(async (row) => ({
          ...view(row),
          attachments: await attachmentViews(ctx, row.attachmentIds),
        })),
      ),
    };
  },
});

/** The employee has read the letter; the statement may dispute it. */
export const acknowledge = mutationWithOrg({
  args: {
    requestId: v.string(),
    warningId: v.id("hrWarningLetters"),
    expectedVersion: v.number(),
    statement: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrWarningLetters", id: (args) => args.warningId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.warning.acknowledge",
      requestId: args.requestId,
      payload: args,
      table: "hrWarningLetters",
      run: async () => {
        const row = await ownLetter(ctx, args.warningId);
        if (row === null) return fail("NOT_FOUND", "warningId");
        if (row.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (row.status !== "ISSUED") return fail("WARNING_NOT_OPEN");
        const statement = args.statement?.trim();
        if ((statement?.length ?? 0) > 2000)
          return fail("STATEMENT_INVALID", "statement");
        const now = Date.now();
        await ctx.tenantDb.patch("hrWarningLetters", row._id, {
          status: "ACKNOWLEDGED",
          acknowledgedAt: now,
          ...(statement ? { employeeStatement: statement } : {}),
          version: row.version + 1,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});

const openArgs = {
  warningId: v.id("hrWarningLetters"),
  attachmentId: v.id("hrAttachments"),
};
/** Opening a letter's file records which letter it was, and whose. */
export const openFile = mutationWithOrg({
  args: { ...openArgs, requestId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.warningsManage,
  target: { table: "hrWarningLetters", id: (args) => args.warningId },
  handler: async (ctx, { requestId, warningId, attachmentId }) =>
    await recordedRead(ctx, {
      operation: "hr.warning.openFile",
      requestId,
      payload: { warningId, attachmentId },
      table: "hrWarningLetters",
      read: async () => {
        const row = await letterOf(ctx, warningId);
        const employee = row && (await scopedEmployee(ctx, row.employeeId));
        if (row === null || employee === null)
          return fail("NOT_FOUND", "warningId");
        const file = await signAttachment(
          ctx,
          attachmentId,
          row._id,
          row.attachmentIds,
        );
        return isRefusal(file)
          ? file
          : { documentId: row._id, employee, extra: file };
      },
    }),
});
export const openOwnFile = mutationWithOrg({
  args: openArgs,
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrAttachments" },
  handler: async (ctx, args) => {
    const row = await ownLetter(ctx, args.warningId);
    return row === null
      ? fail("NOT_FOUND", "warningId")
      : await signAttachment(
          ctx,
          args.attachmentId,
          row._id,
          row.attachmentIds,
        );
  },
});
