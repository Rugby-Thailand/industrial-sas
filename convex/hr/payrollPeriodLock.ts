/** A closed period that paid someone stays closed: reopening it would change
 * the attendance behind money already confirmed or sent. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { normalizeReason } from "../model/hr/employee";
import { fail, type Refusal } from "./shared";

type Period = Doc<"hrPeriods">;

/** Add or remove this run on every period its rows were paid from. */
export async function setPayrollLock(
  ctx: TenantFunctionContext,
  runId: Id<"hrPayrollRuns">,
  rows: readonly Pick<Doc<"hrPayrollRows">, "periodVersionIds">[],
  locked: boolean,
) {
  const versionIds = new Set(rows.flatMap((row) => row.periodVersionIds));
  for (const versionId of versionIds) {
    const version = await ctx.tenantDb.get<Doc<"hrPeriodVersions">>(
      "hrPeriodVersions",
      versionId,
    );
    const period =
      version &&
      (await ctx.tenantDb.get<Period>("hrPeriods", version.periodId));
    if (!period) continue;
    const runs = period.payrollRunIds ?? [];
    if (runs.includes(runId) === locked) continue;
    await ctx.tenantDb.patch("hrPeriods", period._id, {
      payrollRunIds: locked
        ? [...runs, runId]
        : runs.filter((id) => id !== runId),
    });
  }
}

/** The reason to reopen a period, or why it may not be reopened. */
export function revisionReason(period: Period, text: string): string | Refusal {
  if (period.status !== "CLOSED") return fail("PERIOD_NOT_CLOSED");
  const reason = normalizeReason(text);
  if (reason === null) return fail("REASON_REQUIRED", "reason");
  return period.payrollRunIds?.length ? fail("PERIOD_USED_BY_PAYROLL") : reason;
}
