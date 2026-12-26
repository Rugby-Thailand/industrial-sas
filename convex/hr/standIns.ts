/** Who the caller approves for today, by name. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { memberName, orgClock } from "./shared";

const MAX_STAND_INS = 20;

/**
 * The stand-ins that count today: started, not over, not taken back, and for
 * somebody who is still a member. The one that ends first comes first.
 */
export const active = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrApprovalDelegations" },
  handler: async (ctx) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const rows = await ctx.tenantDb
      .byIndex<Doc<"hrApprovalDelegations">>(
        "hrApprovalDelegations",
        "by_orgId_delegateUserId_toDate",
        [{ field: "delegateUserId", value: ctx.tenant.actor._id }],
        { field: "toDate", lower: { value: clock.today, inclusive: true } },
      )
      .take(MAX_STAND_INS);
    const items = [];
    for (const row of rows) {
      if (row.revokedAt !== undefined || row.fromDate > clock.today) continue;
      if ((await ctx.members.get(row.delegatorUserId))?.active !== true)
        continue;
      items.push({
        id: row._id,
        name: await memberName(ctx, row.delegatorUserId),
        toDate: row.toDate,
        /** Absent when it covers every kind of request. */
        kinds: row.kinds,
      });
    }
    return { ok: true as const, today: clock.today, items };
  },
});
