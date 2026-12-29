/** The value beside each row of HR settings, read once for the whole list. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { HR_PERMISSION } from "../lib/permissions";
import { TENANT_INDEX_MAX_BATCH_SIZE } from "../lib/tenantDb";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { flowChoice } from "../model/hr/flowChoice";
import {
  documentNumber,
  FLOW_KINDS,
  REQUEST_KINDS,
} from "../model/hr/requests";
import { MAX_SITE_SHIFTS } from "../model/hr/roster";
import { rulesOn } from "../model/hr/workRuleConfig";
import { MAX_SITE_DEVICES } from "./clockDevices";
import { sitePlaces } from "./clockEvidence";
import { ruleVersions } from "./dayResults";
import { documentFormat } from "./documentNumbers";
import { leaveRules } from "./leaveOpening";
import { companyProfile } from "./org";
import { policyRow } from "./peoplePolicy";
import { activePolicy } from "./policies";
import { advanceSettings } from "./requestKinds/advance";
import { requestSetting, requestSettingRows } from "./requestSettings";
import { scopedSites, siteScope } from "./shared";

type Site = Doc<"warehouses">;

const active = async (
  ctx: TenantFunctionContext,
  table: "hrBranches" | "hrDepartments" | "hrPositions",
) =>
  (
    await ctx.tenantDb
      .byIndex(table, "by_orgId_status_name", [
        { field: "status", value: "ACTIVE" },
      ])
      .all(TENANT_INDEX_MAX_BATCH_SIZE)
  ).length;

const expenseCategories = async (ctx: TenantFunctionContext) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrExpenseCategories">>(
      "hrExpenseCategories",
      "by_orgId_nameKey",
      [],
    )
    .all(1000);

/** Steps for everybody, and how many departments decide for themselves. */
async function approvals(ctx: TenantFunctionContext) {
  const departments = new Set<string>();
  const kinds = await Promise.all(
    FLOW_KINDS.map(async (kind) => {
      const rows = await ctx.tenantDb
        .byIndex<Doc<"hrApprovalFlows">>(
          "hrApprovalFlows",
          "by_orgId_kind_departmentKey",
          [{ field: "kind", value: kind }],
        )
        .all(1000);
      const used = rows.filter((row) => row.active);
      for (const row of used)
        if (row.departmentKey !== "*") departments.add(row.departmentKey);
      const shared = used.find((row) => row.departmentKey === "*");
      return { kind, choice: flowChoice(shared?.nodes ?? null) };
    }),
  );
  return { kinds, departments: departments.size };
}

async function rulesPart(
  ctx: TenantFunctionContext,
  sites: readonly Site[],
  today: string,
) {
  const orgWide = ctx.tenant.membership.scopeMode === "ORG_WIDE";
  const policy = async (capability: "ANNOUNCEMENTS" | "PAYSLIPS") =>
    (await activePolicy(ctx, capability, today))?.effectiveDate ?? null;
  const [
    versions,
    steps,
    requestKinds,
    places,
    devices,
    people,
    company,
    branches,
    departments,
    positions,
    overtimeNumber,
    leave,
    notices,
    payslips,
    categories,
    advances,
  ] = await Promise.all([
    ruleVersions(ctx),
    approvals(ctx),
    Promise.all(REQUEST_KINDS.map((kind) => requestSetting(ctx, kind))),
    Promise.all(
      sites.map(async (site) => ({
        name: site.name,
        set: (await sitePlaces(ctx, site._id)).some(
          (place) => place.status === "ACTIVE",
        ),
      })),
    ),
    Promise.all(
      sites.map(async (site) => {
        const rows = await ctx.tenantDb
          .byIndex<Doc<"hrClockDevices">>(
            "hrClockDevices",
            "by_orgId_warehouseId",
            [{ field: "warehouseId", value: site._id }],
          )
          .take(MAX_SITE_DEVICES);
        return rows.filter((row) => row.status === "ACTIVE").length;
      }),
    ),
    policyRow(ctx),
    companyProfile(ctx),
    active(ctx, "hrBranches"),
    active(ctx, "hrDepartments"),
    active(ctx, "hrPositions"),
    documentFormat(ctx, "OVERTIME"),
    leaveRules(ctx).then(
      (rules) =>
        (rules.filter((rule) => rule.effectiveDate <= today).at(-1) ?? rules[0])
          ?.effectiveDate ?? null,
    ),
    policy("ANNOUNCEMENTS"),
    policy("PAYSLIPS"),
    expenseCategories(ctx),
    advanceSettings(ctx),
  ]);
  const rules = rulesOn(versions, today);
  return {
    late:
      rules === null
        ? null
        : {
            after: rules.attendance.lateAfterMinutes,
            absentAfter: rules.attendance.absentAfterMinutes ?? null,
          },
    overtime: rules?.overtime?.rates ?? null,
    reminders: {
      in: rules?.reminders?.missingClockIn ?? null,
      out: rules?.reminders?.forgottenClockOut ?? null,
    },
    approvals: steps,
    requestsOn: requestKinds.filter((row) => row.enabled).length,
    requestsTotal: REQUEST_KINDS.length,
    places,
    devices: devices.reduce((sum, count) => sum + count, 0),
    leavers: {
      from: people?.leaverAccessFrom ?? null,
      days: people?.leaverAccessDays ?? 0,
    },
    money: {
      expenseTypes: categories.filter((row) => row.active).length,
      advances: advances?.enabled === true,
    },
    company: company?.name ?? null,
    branches,
    departments,
    positions,
    documentExample: documentNumber(overtimeNumber, today, 1),
    // Policies cover every workplace, so only an organization-wide member
    // may read or change them.
    policies: orgWide ? { leave, notices, payslips } : null,
  };
}

/** The first holiday from today on, at any of the actor's sites. */
async function nextHoliday(
  ctx: TenantFunctionContext,
  sites: readonly Site[],
  today: string,
) {
  const next = await Promise.all(
    sites.map(async (site) => {
      const [row] = await ctx.tenantDb
        .byIndex<Doc<"hrHolidays">>(
          "hrHolidays",
          "by_orgId_warehouseId_date",
          [{ field: "warehouseId", value: site._id }],
          { field: "date", lower: { value: today, inclusive: true } },
        )
        .take(1);
      return row === undefined ? [] : [{ date: row.date, name: row.name }];
    }),
  );
  return next.flat().sort((a, b) => (a.date < b.date ? -1 : 1))[0] ?? null;
}

async function shiftCount(ctx: TenantFunctionContext, sites: readonly Site[]) {
  const rows = await Promise.all(
    sites.map((site) =>
      ctx.tenantDb
        .byIndex<Doc<"hrShifts">>("hrShifts", "by_orgId_warehouseId_code", [
          { field: "warehouseId", value: site._id },
        ])
        .take(MAX_SITE_SHIFTS),
    ),
  );
  return rows.flat().filter((shift) => shift.status === "ACTIVE").length;
}

/**
 * Settings opens for whoever keeps the rules or the shifts. Each part is there only for a reader who may open its own page.
 */
export const current = queryWithOrg({
  args: {
    /** The caller's business date; the query itself never reads the clock. */
    today: v.string(),
  },
  returns: v.any(),
  anyPermissionCodes: [HR_PERMISSION.rulesManage, HR_PERMISSION.scheduleManage],
  target: { table: "hrWorkRuleVersions" },
  handler: async (ctx, { today }) => {
    if (!isIsoDate(today)) return { ok: false as const, code: "DATE_INVALID" };
    const held = new Set<string>(
      await grantedPermissionsAmong(ctx, [
        HR_PERMISSION.rulesManage,
        HR_PERMISSION.scheduleManage,
        CODE.companyHolidays.read,
      ]),
    );
    const { sites } = await scopedSites(ctx, await siteScope(ctx));
    const [rules, shifts, holiday] = await Promise.all([
      held.has(HR_PERMISSION.rulesManage) ? rulesPart(ctx, sites, today) : null,
      held.has(HR_PERMISSION.scheduleManage) ? shiftCount(ctx, sites) : null,
      held.has(CODE.companyHolidays.read)
        ? nextHoliday(ctx, sites, today)
        : null,
    ]);
    return { ok: true as const, rules, shifts, holiday };
  },
});

/**
 * What staff may ask for, to change it. `requestSettings.list` answers the
 * same for the person asking; whoever keeps the rules may have no HR page of
 * their own.
 */
export const requestTypes = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrRequestSettings" },
  handler: async (ctx) => ({
    ok: true as const,
    items: await requestSettingRows(ctx),
  }),
});

/**
 * What staff may claim and borrow, to change it. The person asking reads the
 * same from `claims.categories` and `claims.getAdvanceSettings`.
 */
export const money = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrExpenseCategories" },
  handler: async (ctx) => ({
    ok: true as const,
    categories: await expenseCategories(ctx),
    advances: await advanceSettings(ctx),
  }),
});
