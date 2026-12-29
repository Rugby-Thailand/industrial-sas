/**
 * What would still stop somebody from asking for leave. It says so by name
 * and never holds leave back: each of these can be put right any day.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { roleGrants } from "../lib/navigationGrants";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { validateSchedule } from "../model/hr/schedule";
import { LEAST_HOLIDAYS } from "../model/hr/thaiHolidays";
import { someEligibleEmployees } from "./eligiblePeople";
import { HR_REVIEW, hrDeciders } from "./hrPeople";
import { orgClock, type Employee } from "./shared";
import { siteKeepsLabourDay } from "./workWeek";

/** People looked at; a larger company is told that it is not everybody. */
const MAX_PEOPLE = 500;
/** Names in one answer; the count is of everybody. */
const MAX_NAMES = 5;

/**
 * Whether this user may review people of the workplace for as long as they
 * hold their role. Stand-ins are left out: a stand-in ends.
 */
async function reviewsAt(
  ctx: TenantFunctionContext,
  userId: string,
  warehouseId: string,
) {
  const member = await ctx.members.get(userId);
  if (!member?.active) return false;
  const membership = await ctx.tenantDb.get<Doc<"memberships">>(
    "memberships",
    member.membershipId,
  );
  if (!membership) return false;
  if (
    membership.scopeMode !== "ORG_WIDE" &&
    !(await ctx.tenantDb
      .byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_membershipId_warehouseId",
        [
          { field: "membershipId", value: membership._id },
          { field: "warehouseId", value: warehouseId },
        ],
      )
      .unique())
  )
    return false;
  const grants = await ctx.tenantDb
    .byIndex<Doc<"membershipRoles">>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [{ field: "membershipId", value: membership._id }],
    )
    .take(32);
  for (const grant of grants) {
    const role = await ctx.tenantDb.get<Doc<"roles">>("roles", grant.roleId);
    if (
      role &&
      (await roleGrants(ctx.tenantDb, role, HR_PERMISSION.teamReview))
    )
      return true;
  }
  return false;
}

/** One answer per key: many people share a workplace and a team lead. */
function remember<Answer>(read: (key: string) => Promise<Answer>) {
  const known = new Map<string, Promise<Answer>>();
  return (key: string) => {
    const answer = known.get(key) ?? read(key);
    known.set(key, answer);
    return answer;
  };
}

function approverCheck(ctx: TenantFunctionContext) {
  const deciders = remember((site) =>
    hrDeciders(ctx, site, new Set(), HR_REVIEW),
  );
  const leads = remember((key) => {
    const [userId, site] = key.split(":") as [string, string];
    return reviewsAt(ctx, userId, site);
  });
  return async (employee: Employee) => {
    const own = new Set<string>([
      ...(employee.userId ? [employee.userId] : []),
      ...(employee.reviewExcludedUserIds ?? []),
    ]);
    const lead = employee.supervisorUserId;
    return (
      (lead !== undefined &&
        !own.has(lead) &&
        (await leads(`${lead}:${employee.warehouseId}`))) ||
      (await deciders(employee.warehouseId)).some((id) => !own.has(id))
    );
  };
}

async function holidaysSet(
  ctx: TenantFunctionContext,
  warehouseId: string,
  year: string,
  today: string,
) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"hrHolidays">>(
      "hrHolidays",
      "by_orgId_warehouseId_date",
      [{ field: "warehouseId", value: warehouseId }],
      {
        field: "date",
        lower: { value: `${year}-01-01`, inclusive: true },
        upper: { value: `${year}-12-31`, inclusive: true },
      },
    )
    .take(100);
  const dates = new Set(rows.map((row) => row.date));
  return (
    dates.size >= LEAST_HOLIDAYS &&
    (await siteKeepsLabourDay(ctx, warehouseId, dates, year, today))
  );
}

const named = (people: readonly Employee[]) => ({
  count: people.length,
  names: people.slice(0, MAX_NAMES).map((person) => person.displayName),
});

export const current = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrEmployees" },
  handler: async (ctx) => {
    const clock = orgClock(ctx);
    if (!clock) return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
      return { ok: false as const, code: "POLICY_ORG_SCOPE_REQUIRED" };
    const { people, complete } = await someEligibleEmployees(
      ctx,
      clock.today,
      MAX_PEOPLE,
    );
    const mayBeDecided = approverCheck(ctx);
    const decided = await Promise.all(people.map(mayBeDecided));
    const sites = await Promise.all(
      [...new Set(people.map((person) => person.warehouseId))].map(
        async (id) => {
          const year = clock.today.slice(0, 4);
          if (await holidaysSet(ctx, id, year, clock.today)) return [];
          const site = await ctx.tenantDb.get<Doc<"warehouses">>(
            "warehouses",
            id,
          );
          return site ? [site.name] : [];
        },
      ),
    );
    return {
      ok: true as const,
      people: people.length,
      complete,
      /** Workplaces without all the holidays of this year. */
      holidays: sites.flat().sort((a, b) => a.localeCompare(b)),
      /** Leave counts working days, so it needs somebody's week. */
      week: named(
        people.filter(
          ({ schedule }) => !schedule || !validateSchedule(schedule).ok,
        ),
      ),
      approver: named(people.filter((_, index) => !decided[index])),
    };
  },
});
