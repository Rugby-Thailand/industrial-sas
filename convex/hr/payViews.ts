/** Who opened whose pay: names, the kind of figure and the time. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { employeeOf, pageArgs, readBlocked } from "./payrollShared";
import { memberName, type MemberNameCache } from "./shared";

/**
 * Newest first, for everybody or for one employee. It opens with access
 * administration: those who decide who may see pay check who did, and they
 * learn no amount from it.
 */
export const list = queryWithOrg({
  args: { employeeId: v.optional(v.string()), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: CODE.accessAdministration.read,
  target: { table: "hrPayViews" },
  handler: async (ctx, { employeeId, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const page = await (
      employeeId === undefined
        ? ctx.tenantDb.byIndex<Doc<"hrPayViews">>(
            "hrPayViews",
            "by_orgId_viewedAt",
            [],
          )
        : ctx.tenantDb.byIndex<Doc<"hrPayViews">>(
            "hrPayViews",
            "by_orgId_employeeId_viewedAt",
            [{ field: "employeeId", value: employeeId }],
          )
    ).page({ ...pageArgs(cursor), order: "desc" });
    const names: MemberNameCache = new Map();
    return {
      ok: true as const,
      items: await Promise.all(
        page.page.map(async (row) => {
          const employee = await employeeOf(ctx, row.employeeId);
          return {
            id: row._id,
            viewer: await memberName(ctx, row.viewerUserId, names),
            employeeId: row.employeeId,
            employeeCode: employee?.code ?? "",
            employeeName: employee?.displayName ?? "",
            kind: row.kind,
            at: row.viewedAt,
          };
        }),
      ),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});
