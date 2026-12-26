/** Who decided an item before the actor could, and when. */
import type { Doc } from "../_generated/dataModel";
import { ACCESS_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { canReadLeave } from "./leaveApproval";
import { leaveScope, timeReviewAccess, timeScope } from "./reach";
import { canRead } from "./requestReads";
import { holds, memberName, type Employee } from "./shared";

export const INBOX_SOURCES = [
  "REQUEST",
  "LEAVE",
  "CORRECTION",
  "ACCESS",
] as const;
export type InboxSource = (typeof INBOX_SOURCES)[number];

/** What became of it, in the words the four records share. */
export type InboxResult =
  | "APPROVED"
  | "RETURNED"
  | "REJECTED"
  | "CANCELLED"
  | "KEPT"
  | "WITHDRAWN"
  | "MOVED"
  | "EXPIRED"
  /** Nobody decided: it changed, or is no longer the actor's. */
  | "CHANGED";

const RESULTS: Readonly<Record<string, InboxResult>> = {
  APPROVED: "APPROVED",
  STEP_APPROVED: "APPROVED",
  CERTIFIED: "APPROVED",
  RETURNED: "RETURNED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
  CANCELLATION_REFUSED: "KEPT",
  WITHDRAWN: "WITHDRAWN",
  REASSIGNED: "MOVED",
  EXPIRED: "EXPIRED",
};

interface Entry {
  readonly action: string;
  readonly at: number;
  readonly actorUserId?: string | undefined;
}

/** Its last event, or nothing new while it still has the version seen. */
const last = (
  row: { readonly version: number; readonly history: readonly Entry[] },
  seen: number | undefined,
) => (row.version === seen ? undefined : row.history.at(-1));

/** The last thing that happened to it; null when the actor may not know. */
async function lastEntry(
  ctx: TenantFunctionContext,
  source: InboxSource,
  id: string,
  seen: number | undefined,
): Promise<Entry | undefined | null> {
  const employeeOf = (employeeId: string) =>
    ctx.tenantDb.get<Employee>("hrEmployees", employeeId);
  switch (source) {
    case "REQUEST": {
      const row = await ctx.tenantDb.get<Doc<"hrRequests">>("hrRequests", id);
      return row !== null && (await canRead(ctx, row)) ? last(row, seen) : null;
    }
    case "LEAVE": {
      const row = await ctx.tenantDb.get<Doc<"hrLeaveRequests">>(
        "hrLeaveRequests",
        id,
      );
      const employee = row && (await employeeOf(row.employeeId));
      return row &&
        employee &&
        (await canReadLeave(ctx, await leaveScope(ctx), employee, row))
        ? last(row, seen)
        : null;
    }
    case "CORRECTION": {
      const [row, scope] = await Promise.all([
        ctx.tenantDb.get<Doc<"hrCorrectionRequests">>(
          "hrCorrectionRequests",
          id,
        ),
        timeScope(ctx),
      ]);
      const employee = row && (await employeeOf(row.employeeId));
      return row &&
        scope &&
        employee &&
        (await timeReviewAccess(ctx, scope, employee)) === null
        ? last(row, seen)
        : null;
    }
    case "ACCESS": {
      if (!(await holds(ctx, ACCESS_PERMISSION.rolesManage))) return null;
      const row = await ctx.tenantDb.get<Doc<"roleChangeApprovals">>(
        "roleChangeApprovals",
        id,
      );
      if (row === null) return null;
      // Nothing marks a change whose 48 hours are over until it is decided.
      return row.status === "EXPIRED" ||
        (row.status === "PENDING" && row.expiresAt <= Date.now())
        ? { action: "EXPIRED", at: row.expiresAt }
        : {
            action: row.status,
            at: row.decidedAt ?? row.requestedAt,
            actorUserId: row.decidedByUserId,
          };
    }
  }
}

export async function inboxOutcome(
  ctx: TenantFunctionContext,
  source: InboxSource,
  id: string,
  seen: number | undefined,
) {
  const entry = await lastEntry(ctx, source, id, seen);
  if (entry === null) return { ok: false as const, code: "NOT_FOUND" };
  const result = RESULTS[entry?.action ?? ""];
  return entry === undefined || result === undefined
    ? { ok: true as const, result: "CHANGED" as const, by: null, at: null }
    : {
        ok: true as const,
        result,
        by: await memberName(ctx, entry.actorUserId),
        at: entry.at,
      };
}
