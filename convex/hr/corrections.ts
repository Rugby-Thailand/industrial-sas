/** An employee takes back a time correction nobody has decided yet. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { mutationWithOrg } from "../lib/tenantFunctions";
import {
  fail,
  hrCommand,
  linkedEmployee,
  orgClock,
  periodLockCode,
  type AttendanceDay,
} from "./shared";

type Correction = Doc<"hrCorrectionRequests">;
const MAX_HISTORY = 100;

/**
 * The request goes back to RETURNED with the employee as the actor: the day
 * is free again, the record stays, and it can be edited and sent once more.
 */
export const withdraw = mutationWithOrg({
  args: {
    requestId: v.string(),
    correctionId: v.string(),
    expectedVersion: v.number(),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrCorrectionRequests", id: (args) => args.correctionId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.correction.withdraw",
      requestId: args.requestId,
      payload: args,
      table: "hrCorrectionRequests",
      run: async () => {
        const own = await linkedEmployee(ctx);
        const row = await ctx.tenantDb.get<Correction>(
          "hrCorrectionRequests",
          args.correctionId,
        );
        if (own === null || row?.employeeId !== own._id)
          return fail("NOT_FOUND", "correctionId");
        if (row.version !== args.expectedVersion)
          return fail("CORRECTION_STALE", "expectedVersion");
        if (row.status !== "PENDING") return fail("CORRECTION_NOT_PENDING");
        if (row.history.length >= MAX_HISTORY)
          return fail("CORRECTION_HISTORY_LIMIT");
        const locked = await periodLockCode(
          ctx,
          row.warehouseId,
          row.businessDate,
        );
        if (locked !== null) return fail(locked);
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const reason =
          args.reason?.trim().slice(0, 500) || "Withdrawn by the employee";
        const day = await ctx.tenantDb.get<AttendanceDay>(
          "hrAttendanceDays",
          row.dayId,
        );
        if (day?.pendingCorrectionId === row._id)
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            pendingCorrectionId: undefined,
            updatedAt: clock.now,
          });
        await ctx.tenantDb.patch("hrCorrectionRequests", row._id, {
          status: "RETURNED",
          version: row.version + 1,
          decisionReason: reason,
          history: [
            ...row.history,
            {
              action: "RETURNED",
              actorUserId: ctx.tenant.actor._id,
              at: clock.now,
              reason,
            },
          ],
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});
