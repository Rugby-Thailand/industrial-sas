import type { Doc } from "../../_generated/dataModel";
import type { TenantFunctionContext } from "../../lib/tenantFunctions";

/** The payment recorded outside payroll for one request, if any. */
export const paymentOf = async (
  ctx: TenantFunctionContext,
  requestId: string,
) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrClaimPayments">>("hrClaimPayments", "by_orgId_requestId", [
      { field: "requestId", value: requestId },
    ])
    .unique();
