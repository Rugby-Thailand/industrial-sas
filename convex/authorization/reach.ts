/**
 * Who reaches what matters most, for the first tab of the Access page: the
 * people behind salaries, private details, warnings and giving access, and
 * the people who left but still hold a role.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  membershipEffective,
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  AREA_RULES,
  BASIC_ROLES_CODE,
  PARTLY_REASONS,
  SENSITIVE_AREAS,
  reachesFar,
  workplacesOf,
  type Workplaces,
} from "../model/authorization/sensitiveAreas";
import { businessDateOf, timezoneOffsetMinutes } from "../model/hr/calendar";
import { endsByItself } from "../model/hr/lifecycle";
import { listOrgRoles, roleHolders } from "./roleRules";

type MembershipId = Id<"memberships">;
type RoleId = Id<"roles">;

const readAccess = { permissionCode: CODE.accessAdministration.read } as const;

const namedRole = v.object({
  _id: v.id("roles"),
  key: v.string(),
  name: v.string(),
  seeded: v.boolean(),
});
const holder = v.object({
  membershipId: v.id("memberships"),
  displayName: v.string(),
  isSelf: v.boolean(),
  /** Set when they see only this part of the area. */
  partly: v.nullable(v.union(...PARTLY_REASONS.map((key) => v.literal(key)))),
  /** The roles that open it, to know what to change. */
  roles: v.array(namedRole),
});
type Holder = Infer<typeof holder>;

const named = (role: Doc<"roles">): Infer<typeof namedRole> => ({
  _id: role._id,
  key: role.key,
  name: role.name,
  seeded: role.seeded,
});

/**
 * Where a member's roles count, and null when none of them does: the
 * membership or the account has ended, or another membership answers for them.
 */
async function activeWorkplaces(
  ctx: TenantFunctionContext,
  membership: Doc<"memberships"> | null,
): Promise<Workplaces | null> {
  if (membership === null) return null;
  const member = await ctx.members.get(membership.userId);
  if (!member?.active || member.membershipId !== membership._id) return null;
  if (membership.scopeMode === "ORG_WIDE") return "all";
  const workplace = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [{ field: "membershipId", value: membership._id }],
    )
    .first();
  return workplacesOf(membership.scopeMode, workplace !== null);
}

/** Only who really gets in: a role counts where its member's workplaces do. */
export const sensitiveHolders = queryWithOrg({
  ...readAccess,
  args: {},
  returns: {
    areas: v.array(
      v.object({
        area: v.union(...SENSITIVE_AREAS.map((key) => v.literal(key))),
        holders: v.array(holder),
        /** Access only: they give Staff and Team lead, which open no area. */
        basicRolesOnly: v.array(holder),
      }),
    ),
  },
  target: { table: "roles" },
  handler: async (ctx) => {
    // eslint-disable-next-line convex/no-clock-in-query -- Who holds a sensitive role depends on when roles and memberships start and end.
    const now = Date.now();
    const reader = tenantAccessAdministratorReader(ctx.tenantDb);
    // The areas share roles and people, so each is read once.
    const shared = {
      rolesGranting: memoizeLookup(reader.rolesGranting),
      role: memoizeLookup(reader.role),
      holdersOf: memoizeLookup(reader.holdersOf),
      membership: memoizeLookup(reader.membership),
    };
    const workplaces = memoizeLookup(async (id: MembershipId) =>
      activeWorkplaces(ctx, await shared.membership(id)),
    );
    const holding = async (codes: readonly string[], needs: Workplaces) => {
      const found = new Map<MembershipId, Set<RoleId>>();
      for (const members of await Promise.all(
        codes.map((code) => permissionHolders(shared, code, now)),
      ))
        for (const [membershipId, roleIds] of members) {
          const all = found.get(membershipId) ?? new Set();
          for (const roleId of roleIds) all.add(roleId);
          found.set(membershipId, all);
        }
      const has = await Promise.all([...found.keys()].map(workplaces));
      return new Map(
        [...found].filter((_, index) => {
          const own = has[index] ?? null;
          return own !== null && reachesFar(own, needs);
        }),
      );
    };
    const describe = async (
      [membershipId, roleIds]: readonly [MembershipId, ReadonlySet<RoleId>],
      partly: Holder["partly"],
    ): Promise<Holder> => {
      const membership = await shared.membership(membershipId);
      const roles = await Promise.all([...roleIds].map(shared.role));
      return {
        membershipId,
        displayName:
          (membership && (await ctx.members.nameOf(membership))) ?? "",
        isSelf: membershipId === ctx.tenant.membership._id,
        partly,
        roles: roles.flatMap((role) => (role === null ? [] : [named(role)])),
      };
    };
    const areas = await Promise.all(
      SENSITIVE_AREAS.map(async (area) => {
        const { codes, needs, partly } = AREA_RULES[area];
        const [whole, part, basic] = await Promise.all([
          holding(codes, needs),
          partly === undefined
            ? undefined
            : holding([partly.code], partly.needs),
          // They give the two roles to people of their own workplaces.
          area === "access" ? holding([BASIC_ROLES_CODE], "some") : undefined,
        ]);
        const besides = (
          found: Awaited<ReturnType<typeof holding>> = new Map(),
        ) => [...found].filter(([membershipId]) => !whole.has(membershipId));
        return {
          area,
          holders: [
            ...byName(
              await Promise.all([...whole].map((one) => describe(one, null))),
            ),
            ...byName(
              await Promise.all(
                besides(part).map((one) =>
                  describe(one, partly?.reason ?? null),
                ),
              ),
            ),
          ],
          basicRolesOnly: byName(
            await Promise.all(besides(basic).map((one) => describe(one, null))),
          ),
        };
      }),
    );
    return { areas };
  },
});

const byName = (holders: readonly Holder[]) =>
  [...holders].sort((one, other) =>
    one.displayName.localeCompare(other.displayName, "th"),
  );

/** The two roles HR takes away itself (`convex/hr/leaverAccess.ts`). */
const TAKEN_BY_HR: ReadonlySet<string> = new Set([
  "HR_EMPLOYEE",
  "HR_SUPERVISOR",
]);

/**
 * Active members whose employment ended before today and who still hold a
 * role that nothing takes away by itself.
 */
export const leaversWithRoles = queryWithOrg({
  ...readAccess,
  args: {},
  returns: {
    /** False when no last day can be compared with today. */
    checked: v.boolean(),
    leavers: v.array(
      v.object({
        membershipId: v.id("memberships"),
        displayName: v.string(),
        isSelf: v.boolean(),
        lastWorkingDate: v.string(),
        /** The roles to take away; `keptRoleIds` is what then remains. */
        roles: v.array(namedRole),
        keptRoleIds: v.array(v.id("roles")),
      }),
    ),
  },
  target: { table: "memberships" },
  handler: async (ctx) => {
    // eslint-disable-next-line convex/no-clock-in-query -- Who has left is decided by today and by when memberships end.
    const now = Date.now();
    const offset = timezoneOffsetMinutes(
      ctx.tenant.organization.settings.timezone,
    );
    // Without a supported time zone no HR date can be compared with today.
    if (!offset.ok) return { checked: false, leavers: [] };
    const today = businessDateOf(now, offset.value);
    const [roles, policy] = await Promise.all([
      listOrgRoles(ctx.tenantDb),
      ctx.tenantDb
        .byIndex<Doc<"hrPeoplePolicies">>("hrPeoplePolicies", "by_orgId", [])
        .unique(),
    ]);
    const held = new Map<MembershipId, Doc<"roles">[]>();
    await Promise.all(
      roles
        .filter((role) => role.status === "ACTIVE")
        .map(async (role) => {
          for (const row of await roleHolders(ctx.tenantDb, role._id))
            held.set(row.membershipId, [
              ...(held.get(row.membershipId) ?? []),
              role,
            ]);
        }),
    );
    const leavers = await Promise.all(
      [...held].map(async ([membershipId, all]) => {
        const membership = await ctx.tenantDb.get<Doc<"memberships">>(
          "memberships",
          membershipId,
        );
        if (membership === null || !membershipEffective(membership, now))
          return [];
        // Nearly everybody still works here: their account is not looked at.
        const left = await lastDayOf(ctx, membership.userId, today);
        if (
          left === null ||
          !(await ctx.members.get(membership.userId))?.active
        )
          return [];
        const byItself = endsByItself(left.separation, policy);
        const taken = all.filter(
          ({ key }) => !(byItself && TAKEN_BY_HR.has(key)),
        );
        if (taken.length === 0) return [];
        return [
          {
            membershipId,
            displayName: (await ctx.members.nameOf(membership)) ?? "",
            isSelf: membershipId === ctx.tenant.membership._id,
            lastWorkingDate: left.lastWorkingDate,
            roles: taken.map(named),
            keptRoleIds: all
              .filter((role) => !taken.includes(role))
              .map(({ _id }) => _id),
          },
        ];
      }),
    );
    return {
      checked: true,
      leavers: leavers
        .flat()
        .sort((one, other) =>
          other.lastWorkingDate.localeCompare(one.lastWorkingDate),
        ),
    };
  },
});

/** The last day of somebody none of whose records says they still work. */
async function lastDayOf(
  ctx: TenantFunctionContext,
  userId: Id<"users">,
  today: string,
) {
  const records = await ctx.tenantDb
    .byIndex<Doc<"hrEmployees">>("hrEmployees", "by_orgId_userId", [
      { field: "userId", value: userId },
    ])
    .take(10);
  let last: {
    lastWorkingDate: string;
    separation: Doc<"hrEmployees">["separation"];
  } | null = null;
  for (const { separation, employmentEndDate } of records) {
    const lastWorkingDate = separation?.lastWorkingDate ?? employmentEndDate;
    if (lastWorkingDate === undefined || lastWorkingDate >= today) return null;
    if (last === null || lastWorkingDate > last.lastWorkingDate)
      last = { lastWorkingDate, separation };
  }
  return last;
}
