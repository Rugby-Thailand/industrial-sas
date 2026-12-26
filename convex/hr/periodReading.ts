/**
 * Which periods a member may read. Whoever closes periods sees every state.
 * Whoever may only export sees published versions: a period without one stays
 * unknown to them, and a revision or a close in progress looks like the
 * version that is still current.
 */
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { scopedPeriod } from "./periodData";
import { holds } from "./shared";

type Period = Doc<"hrPeriods">;

export const PERIOD_READ = [
  HR_PERMISSION.periodClose,
  HR_PERMISSION.periodExport,
] as const;

export const readsDrafts = (ctx: TenantFunctionContext) =>
  holds(ctx, HR_PERMISSION.periodClose);

/** By version, not by status: a revision sets a closed period back to DRAFT. */
export function periodFor(period: Period, drafts: boolean): Period | null {
  if (drafts) return period;
  if (period.latestClosedVersion < 1) return null;
  const {
    revisionReason: _reason,
    closingVersionId: _closing,
    closeFailure: _failure,
    ...shown
  } = period;
  return {
    ...shown,
    status: "CLOSED",
    draftVersion: period.latestClosedVersion,
  };
}

export async function readablePeriod(
  ctx: TenantFunctionContext,
  periodId: string,
): Promise<Period | null> {
  const period = await scopedPeriod(ctx, periodId);
  return period === null ? null : periodFor(period, await readsDrafts(ctx));
}

/** One line of the period lists. */
export const periodItem = (period: Period, site: Doc<"warehouses">) => ({
  id: period._id,
  siteId: site._id,
  siteCode: site.code,
  siteName: site.name,
  siteActive: site.status === "ACTIVE",
  startDate: period.startDate,
  endDate: period.endDate,
  status: period.status,
  draftVersion: period.draftVersion,
  latestClosedVersion: period.latestClosedVersion,
});
