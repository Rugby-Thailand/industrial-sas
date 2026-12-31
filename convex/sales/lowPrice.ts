/**
 * Whether a finished price may leave the Price setter.
 *
 * A quotation under the organization's limit needs a yes, and nobody says yes
 * to their own price, except the only person who has that right.
 *
 * Part S3 adds asking and answering here: a status that waits for `APPROVE`
 * (`model/sales/quotations.ts`), a table with the question, the reason and
 * the answer for one version, and `ALLOWED` below when that version, with
 * these exact sums, has a yes. Until then `NEEDS_YES` is the end of the way.
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import type { QuotationProfit } from "../model/sales/money";
import { STEP_PERMISSION, type Rights } from "../model/sales/quotations";

export type LowPriceVerdict = "NOT_LOW" | "ONLY_APPROVER" | "NEEDS_YES";

export async function judgeLowPrice(
  ctx: TenantFunctionContext,
  {
    profit,
    rights,
    now,
  }: {
    readonly profit: Pick<QuotationProfit, "under">;
    readonly rights: Rights;
    readonly now: number;
  },
): Promise<LowPriceVerdict> {
  if (!profit.under) return "NOT_LOW";
  if (!rights.has("APPROVE")) return "NEEDS_YES";
  const approvers = await permissionHolders(
    tenantAccessAdministratorReader(ctx.tenantDb),
    STEP_PERMISSION.APPROVE,
    now,
  );
  return approvers.size === 1 && approvers.has(ctx.tenant.membership._id)
    ? "ONLY_APPROVER"
    : "NEEDS_YES";
}
