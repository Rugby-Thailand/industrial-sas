/** One leave request for whoever reviews it. Links in messages open it. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { waitingLeave } from "./inboxSources";
import { canReadLeave } from "./leaveApproval";
import { pendingConflict } from "./leavePlan";
import { requestStory } from "./myRequests";
import { leaveScope } from "./reach";
import { businessToday } from "./requestReads";
import { holds, orgClock, reviewAccess, type Employee } from "./shared";

/**
 * The request with what happened to it, for somebody who decides, decided or
 * leads the person. `waiting` is its row in the inbox while it waits for the
 * actor, so it is decided here as it is there.
 */
export const one = queryWithOrg({
  args: {
    /** Only makes the client ask again after midnight; see `businessToday`. */
    today: v.string(),
    // Part of an address, so any text; `tenantDb` reads only a real ID.
    id: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const day = businessToday(ctx, args.today);
    if (!day.ok) return day;
    const row = await ctx.tenantDb.get<Doc<"hrLeaveRequests">>(
      "hrLeaveRequests",
      args.id,
    );
    const employee =
      row === null
        ? null
        : await ctx.tenantDb.get<Employee>("hrEmployees", row.employeeId);
    const scope = await leaveScope(ctx);
    if (
      row === null ||
      employee === null ||
      !(await canReadLeave(ctx, scope, employee, row))
    )
      return { ok: false as const, code: "NOT_FOUND" };
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const waiting = await waitingLeave(ctx, day.today, row);
    /** Why approving it would be refused now, such as days already taken. */
    const conflict =
      row.status === "PENDING"
        ? await pendingConflict(ctx, employee, row, clock.offset)
        : null;
    return {
      ok: true as const,
      today: day.today,
      timezone: clock.timezone,
      employee: {
        id: employee._id,
        code: employee.code,
        displayName: employee.displayName,
      },
      ...(await requestStory(ctx, { source: "LEAVE", row }, employee)),
      waiting: waiting && {
        ...waiting,
        // Leave the law gives goes back only when it no longer fits.
        canDecline: waiting.canDecline || conflict !== null,
      },
      conflict,
      /** HR may give days of approved leave back, also after it started. */
      canGiveBack:
        (row.status === "APPROVED" ||
          row.status === "CANCELLATION_REQUESTED") &&
        (await holds(ctx, HR_PERMISSION.requestsManage)) &&
        (await reviewAccess(ctx, scope, employee)) === null,
    };
  },
});
