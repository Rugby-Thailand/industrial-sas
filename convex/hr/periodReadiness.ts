/** How far each workplace's oldest open period is, for Today. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { compareDates } from "../model/hr/calendar";
import type { PeriodRow } from "../model/hr/period";
import { liveRows } from "./periodData";
import {
  orgClock,
  scopedSitesAnyStatus,
  sitePeriods,
  siteScope,
} from "./shared";

type Period = Doc<"hrPeriods">;

/**
 * People whose days are counted in one read. The workplace that passes it is
 * still counted whole, and the ones after it come without a count.
 */
const MAX_COUNTED = 100;

/**
 * People, not days: somebody is finished when no day needs a decision and,
 * once the period is over, every day is ready. Month end counts the same way.
 */
function countPeople(
  byEmployee: readonly (readonly PeriodRow[])[],
  ended: boolean,
) {
  const left = byEmployee.filter((rows) =>
    rows.some(
      (row) => row.status === "EXCEPTION" || (ended && row.status !== "READY"),
    ),
  ).length;
  return { done: byEmployee.length - left, total: byEmployee.length };
}

/**
 * The oldest period of each workplace that is not closed, the one that ends
 * first at the front. `done` and `total` are null while a period is closing,
 * and for a workplace too large to count in one read. Read it once: any punch
 * at the workplace would run it again.
 */
export const open = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.periodClose,
  target: { table: "hrPeriods" },
  handler: async (ctx) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const { sites, complete } = await scopedSitesAnyStatus(
      ctx,
      await siteScope(ctx),
    );
    const found = await Promise.all(
      sites.map(async (site) => ({
        site,
        // Periods come oldest first.
        period: (await sitePeriods(ctx, site._id)).find(
          (period) =>
            period.status !== "CLOSED" && period.startDate <= clock.today,
        ),
      })),
    );
    const waiting = found
      .filter(
        (item): item is typeof item & { readonly period: Period } =>
          item.period !== undefined,
      )
      .sort((a, b) => compareDates(a.period.endDate, b.period.endDate));
    const items = [];
    let counted = 0;
    for (const { site, period } of waiting) {
      const ended = period.endDate < clock.today;
      const live =
        period.status === "DRAFT" && counted < MAX_COUNTED
          ? await liveRows(ctx, period, clock)
          : null;
      const people = live === null ? null : countPeople(live.byEmployee, ended);
      counted += people?.total ?? 0;
      items.push({
        periodId: period._id,
        siteCode: site.code,
        siteName: site.name,
        startDate: period.startDate,
        endDate: period.endDate,
        status: period.status,
        ended,
        done: people?.done ?? null,
        total: people?.total ?? null,
      });
    }
    return { ok: true as const, today: clock.today, complete, items };
  },
});
