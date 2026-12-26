/** Who changed somebody's bank account, from the company's own history. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

/** The command that writes an account, as the history names it. */
export const ACCOUNT_SAVED = "hr.employee.payment.save";
/** Entries of one account since an approval: changes, and looks at it. */
const MAX_ENTRIES = 1000;

/**
 * Whether the reader changed any of the account after `since`. The account
 * itself names only the last one who did, so a colleague who then puts the
 * branch right would hide who entered the number.
 */
export async function changedByReader(
  ctx: TenantFunctionContext,
  account: Doc<"hrEmployeePayments">,
  since: number,
): Promise<boolean> {
  const reader = ctx.tenant.actor._id;
  if (account.updatedByUserId === reader) return true;
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"auditEvents">>(
      "auditEvents",
      "by_orgId_entityTable_entityId_occurredAt",
      [
        { field: "entityTable", value: "hrEmployeePayments" },
        { field: "entityId", value: account._id },
      ],
      { field: "occurredAt", lower: { value: since, inclusive: false } },
    )
    .upTo(MAX_ENTRIES);
  // Too much to look through: better ask somebody else than miss one.
  return (
    truncated ||
    rows.some(
      (entry) =>
        entry.action === ACCOUNT_SAVED &&
        entry.outcome === "ALLOWED" &&
        entry.actorUserId === reader,
    )
  );
}
