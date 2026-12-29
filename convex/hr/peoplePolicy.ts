/** Probation, retirement and reminder settings, and the lists they produce. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { dueMilestone } from "../model/hr/milestones";
import { peoplePolicyFields } from "./schema/people";
import {
  fail,
  holds,
  hrCommand,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

type Policy = Doc<"hrPeoplePolicies">;

export const DEFAULT_PEOPLE_POLICY = {
  /** One day short of the 120 that bring severance pay. */
  probationDays: 119,
  maleRetirementAge: 60,
  femaleRetirementAge: 60,
  socialSecurityAge: 60,
  noticeDays: 30,
  leaverAccessDays: 0,
};
const LIMITS: Readonly<
  Record<keyof typeof DEFAULT_PEOPLE_POLICY, readonly [number, number]>
> = {
  probationDays: [1, 365],
  maleRetirementAge: [50, 80],
  femaleRetirementAge: [50, 80],
  socialSecurityAge: [50, 80],
  noticeDays: [1, 180],
  leaverAccessDays: [0, 365],
};

export const policyRow = async (ctx: Pick<TenantFunctionContext, "tenantDb">) =>
  await ctx.tenantDb
    .byIndex<Policy>("hrPeoplePolicies", "by_orgId", [])
    .unique();

export const get = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPeoplePolicies" },
  handler: async (ctx) => {
    const row = await policyRow(ctx);
    return {
      ...DEFAULT_PEOPLE_POLICY,
      ...(row === null
        ? {}
        : Object.fromEntries(
            Object.keys(DEFAULT_PEOPLE_POLICY).map((key) => [
              key,
              row[key as keyof typeof DEFAULT_PEOPLE_POLICY],
            ]),
          )),
      leaverAccessFrom: row?.leaverAccessFrom ?? null,
      version: row?.version ?? 0,
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    expectedVersion: v.number(),
    ...peoplePolicyFields,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPeoplePolicies" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.peoplePolicy.save",
      requestId: args.requestId,
      payload: args,
      table: "hrPeoplePolicies",
      run: async () => {
        const { requestId: _requestId, expectedVersion, ...fields } = args;
        void _requestId;
        for (const [key, [min, max]] of Object.entries(LIMITS)) {
          const value = fields[key as keyof typeof LIMITS];
          if (!Number.isInteger(value) || value < min || value > max)
            return fail("VALUE_INVALID", key);
        }
        if (
          fields.leaverAccessFrom !== undefined &&
          !isIsoDate(fields.leaverAccessFrom)
        )
          return fail("DATE_INVALID", "leaverAccessFrom");
        const row = await policyRow(ctx);
        if ((row?.version ?? 0) !== expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const now = Date.now();
        const next = {
          ...fields,
          version: expectedVersion + 1,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert("hrPeoplePolicies", {
              ...next,
              createdAt: now,
              createdByUserId: ctx.tenant.actor._id,
            }),
          };
        await ctx.tenantDb.patch("hrPeoplePolicies", row._id, {
          ...next,
          // A patch keeps a field that is left out. Switching off leaves the
          // date out, so it has to be cleared by name.
          leaverAccessFrom: fields.leaverAccessFrom,
        });
        return { documentId: row._id };
      },
    }),
});

/**
 * Active employees whose probation ends, or who reach retirement or the
 * Social Security age, by the end of the notice period. Nothing changes by
 * itself: HR confirms, extends or plans each case.
 */
export const due = queryWithOrg({
  args: {
    kind: v.union(
      v.literal("PROBATION"),
      v.literal("RETIREMENT"),
      v.literal("SOCIAL_SECURITY"),
    ),
    /** The caller's business date; the query itself never reads the clock. */
    today: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleRead,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    if (!isIsoDate(args.today))
      return { ok: false as const, code: "DATE_INVALID" };
    // Both age milestones give away the birth date, a private detail.
    if (
      args.kind !== "PROBATION" &&
      !(await holds(ctx, HR_PERMISSION.privateRead))
    )
      return { ok: false as const, code: "PRIVATE_ACCESS_REQUIRED" };
    const policy = (await policyRow(ctx)) ?? DEFAULT_PEOPLE_POLICY;
    const until = addDays(args.today, policy.noticeDays);
    const scope = await siteScope(ctx);
    const page = await ctx.tenantDb
      .byIndex<Employee>(
        "hrEmployees",
        "by_orgId_status_employmentStartDate_code",
        [{ field: "status", value: "ACTIVE" }],
      )
      .page({
        limit: 100,
        ...(args.cursor ? { cursor: args.cursor } : {}),
      });
    const items = [];
    const grants = new Map<string, Promise<boolean>>();
    const people = await Promise.all(
      page.page.map(async (employee) => {
        if (!(await siteAllowed(ctx, scope, employee.warehouseId, grants)))
          return null;
        const profile =
          args.kind === "PROBATION"
            ? null
            : await ctx.tenantDb
                .byIndex<Doc<"hrEmployeeProfiles">>(
                  "hrEmployeeProfiles",
                  "by_orgId_employeeId",
                  [{ field: "employeeId", value: employee._id }],
                )
                .unique();
        return { employee, profile };
      }),
    );
    for (const person of people) {
      if (person === null) continue;
      const { employee, profile } = person;
      const dueDate = dueMilestone(args.kind, policy, employee, profile);
      if (dueDate === null || dueDate > until) continue;
      // Without a date of their own only a new starter is on probation.
      if (
        args.kind === "PROBATION" &&
        employee.probationEndDate === undefined &&
        dueDate < args.today
      )
        continue;
      items.push({
        employeeId: employee._id,
        code: employee.code,
        displayName: employee.displayName,
        dueDate,
        overdue: dueDate < args.today,
        /** Probation can only be confirmed once its end date is saved. */
        dateSaved:
          args.kind !== "PROBATION" || employee.probationEndDate !== undefined,
      });
    }
    return {
      ok: true as const,
      items,
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});
