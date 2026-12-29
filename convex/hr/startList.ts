/**
 * What is still missing before a company can work with HR: at most five
 * steps, each only for who may do it, and none once everything is there.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate, type IsoDate } from "../model/hr/calendar";
import { LEAST_HOLIDAYS } from "../model/hr/thaiHolidays";
import { MAX_SITE_DEVICES } from "./clockDevices";
import { clockSettingsOf, sitePlaces } from "./clockEvidence";
import { leaveRules } from "./leaveOpening";
import { scopedSites, siteScope, type Employee } from "./shared";

type Site = Doc<"warehouses">;
type Step = { warehouseId: Site["_id"]; name: string };

const people = (ctx: TenantFunctionContext, site: Site, limit: number) =>
  ctx.tenantDb
    .byIndex<Employee>(
      "hrEmployees",
      "by_orgId_warehouseId_status_employmentStartDate_code",
      [
        { field: "warehouseId", value: site._id },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .take(limit);

/** No place, no device and nothing decided about how people clock in. */
async function noClock(ctx: TenantFunctionContext, site: Site) {
  if ((await clockSettingsOf(ctx, site._id)) !== null) return false;
  if ((await sitePlaces(ctx, site._id)).some((row) => row.status === "ACTIVE"))
    return false;
  const devices = await ctx.tenantDb
    .byIndex<Doc<"hrClockDevices">>("hrClockDevices", "by_orgId_warehouseId", [
      { field: "warehouseId", value: site._id },
    ])
    .take(MAX_SITE_DEVICES);
  return !devices.some((row) => row.status === "ACTIVE");
}

/** No shift to choose, and somebody whose working week is not known. */
async function noShifts(ctx: TenantFunctionContext, site: Site) {
  const shifts = await ctx.tenantDb
    .byIndex<Doc<"hrShifts">>("hrShifts", "by_orgId_warehouseId_code", [
      { field: "warehouseId", value: site._id },
    ])
    .take(100);
  if (shifts.some((row) => row.status === "ACTIVE")) return false;
  const rows = await people(ctx, site, 100);
  return rows.length === 0 || rows.some((row) => row.schedule === undefined);
}

const missesHolidays = async (
  ctx: TenantFunctionContext,
  site: Site,
  year: string,
) =>
  (
    await ctx.tenantDb
      .byIndex<Doc<"hrHolidays">>(
        "hrHolidays",
        "by_orgId_warehouseId_date",
        [{ field: "warehouseId", value: site._id }],
        {
          field: "date",
          lower: { value: `${year}-01-01`, inclusive: true },
          upper: { value: `${year}-12-31`, inclusive: true },
        },
      )
      .take(LEAST_HOLIDAYS)
  ).length < LEAST_HOLIDAYS;

/** The first workplace that still needs the step; the page shows the rest. */
async function firstOf(
  sites: readonly Site[],
  needs: (site: Site) => Promise<boolean>,
): Promise<Step | null> {
  for (const site of sites)
    if (await needs(site)) return { warehouseId: site._id, name: site.name };
  return null;
}

/** Next year's holidays are due in its last month. */
const yearsOf = (today: IsoDate) => {
  const year = today.slice(0, 4);
  return today.slice(5, 7) === "12" ? [year, String(Number(year) + 1)] : [year];
};

export const current = queryWithOrg({
  args: {
    /** The caller's business date; the query itself never reads the clock. */
    today: v.string(),
  },
  returns: v.any(),
  anyPermissionCodes: [
    HR_PERMISSION.peopleManage,
    HR_PERMISSION.rulesManage,
    HR_PERMISSION.scheduleManage,
    CODE.companyHolidays.create,
  ],
  target: { table: "hrEmployees" },
  handler: async (ctx, { today }) => {
    if (!isIsoDate(today)) return { ok: false as const, code: "DATE_INVALID" };
    const held = new Set<string>(
      await grantedPermissionsAmong(ctx, [
        HR_PERMISSION.peopleManage,
        HR_PERMISSION.rulesManage,
        HR_PERMISSION.scheduleManage,
        CODE.companyHolidays.create,
      ]),
    );
    const { sites } = await scopedSites(ctx, await siteScope(ctx));
    const crews = await Promise.all(
      sites.map(async (site) => ({
        site,
        // Whoever sets HR up is often in it already; that is nobody added.
        others: (await people(ctx, site, 2)).filter(
          (row) => row.userId !== ctx.tenant.actor._id,
        ).length,
      })),
    );
    const used = crews.filter((row) => row.others > 0).map((row) => row.site);
    // Before anybody is added, every workplace may be the one that counts.
    const where = used.length > 0 ? used : sites;
    const step = <Answer>(code: string, read: () => Promise<Answer>) =>
      held.has(code) ? read() : null;
    const [clock, shifts, holidays, leave] = await Promise.all([
      step(HR_PERMISSION.rulesManage, () =>
        firstOf(where, (site) => noClock(ctx, site)),
      ),
      step(HR_PERMISSION.scheduleManage, () =>
        firstOf(where, (site) => noShifts(ctx, site)),
      ),
      step(CODE.companyHolidays.create, async () => {
        for (const year of yearsOf(today)) {
          const missing = await firstOf(where, (site) =>
            missesHolidays(ctx, site, year),
          );
          if (missing !== null) return { ...missing, year };
        }
        return null;
      }),
      step(
        HR_PERMISSION.rulesManage,
        async () =>
          ctx.tenant.membership.scopeMode === "ORG_WIDE" &&
          (await leaveRules(ctx)).length === 0,
      ),
    ]);
    return {
      ok: true as const,
      people:
        held.has(HR_PERMISSION.peopleManage) &&
        sites.length > 0 &&
        used.length === 0,
      clock,
      shifts,
      holidays,
      leave: leave === true,
    };
  },
});
