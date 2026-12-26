/** Requests that wait go along when their employee changes workplace. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { REQUEST_KINDS } from "../model/hr/requests";
import { fail, type Refusal } from "./shared";

type Request = Doc<"hrRequests">;
const WAITING = ["PENDING", "CANCELLATION_REQUESTED"] as const;
/** Far more than one person has waiting; more is refused, never left behind. */
const MAX_WAITING = 50;
const MAX_ASSIGNMENTS = 50;

/**
 * HR decides by the employee's workplace, but the lists of what waits go by
 * the one on the request and its assignments. So a move changes both, or the
 * request would wait where nobody can see it. The version stays, because
 * nothing an approver has read has changed. Finished requests keep the
 * workplace they were decided at.
 */
export async function planRequestMoves(
  ctx: TenantFunctionContext,
  employeeId: Id<"hrEmployees">,
  warehouseId: Id<"warehouses">,
): Promise<Refusal | { readonly write: () => Promise<void> }> {
  const waiting: Request[] = [];
  for (const kind of REQUEST_KINDS)
    for (const status of WAITING)
      waiting.push(
        ...(await ctx.tenantDb
          .byIndex<Request>(
            "hrRequests",
            "by_orgId_employeeId_kind_status_fromDate",
            [
              { field: "employeeId", value: employeeId },
              { field: "kind", value: kind },
              { field: "status", value: status },
            ],
          )
          .take(MAX_WAITING + 1)),
      );
  if (waiting.length > MAX_WAITING)
    return fail("LIMIT_EXCEEDED", "warehouseId");
  return {
    write: async () => {
      for (const { _id } of waiting) {
        await ctx.tenantDb.patch("hrRequests", _id, { warehouseId });
        for (const row of await ctx.tenantDb
          .byIndex<Doc<"hrRequestAssignments">>(
            "hrRequestAssignments",
            "by_orgId_requestId",
            [{ field: "requestId", value: _id }],
          )
          .take(MAX_ASSIGNMENTS))
          await ctx.tenantDb.patch("hrRequestAssignments", row._id, {
            warehouseId,
          });
      }
    },
  };
}
