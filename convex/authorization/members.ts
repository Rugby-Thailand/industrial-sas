/**
 * The people of the Access page: everybody a page at a time, found by name
 * on the server, and one person on their own. Every read asks for the right
 * to see access.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { paginatedScan } from "../lib/cataloguePagination";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { membershipScopeMode, membershipStatus } from "../lib/validators";
import { CODE } from "../model/authorization/featureRegistry";
import {
  containsNormalized,
  MAX_SEARCH_TEXT,
  normalizeSearchText,
} from "../model/search/text";
import { pendingByRole } from "./roleChanges";
import {
  listOrgRoles,
  membershipRoleRows,
  pendingApprovals,
} from "./roleRules";

const readAccess = { permissionCode: CODE.accessAdministration.read } as const;

export const memberRow = v.object({
  membershipId: v.id("memberships"),
  displayName: v.string(),
  status: membershipStatus,
  isSelf: v.boolean(),
  scopeMode: membershipScopeMode,
  warehouses: v.array(
    v.object({
      warehouseId: v.id("warehouses"),
      code: v.string(),
      name: v.string(),
    }),
  ),
  /** Active roles only. */
  roleIds: v.array(v.id("roles")),
  pendingRoleIds: v.array(v.string()),
});
type MemberRow = Infer<typeof memberRow>;

const MEMBER_WAREHOUSES = 100;

/** Tells of a member what the page shows; what they share is read once. */
export async function memberTeller(ctx: TenantFunctionContext) {
  const [roles, pending] = await Promise.all([
    listOrgRoles(ctx.tenantDb),
    pendingApprovals(ctx.tenantDb, Date.now()),
  ]);
  const activeRoles = roles.filter(({ status }) => status === "ACTIVE");
  const active = new Set(activeRoles.map(({ _id }) => _id));
  const { assignments } = pendingByRole(pending);
  const warehouse = memoizeLookup((id: Id<"warehouses">) =>
    ctx.tenantDb.get<Doc<"warehouses">>("warehouses", id),
  );
  const warehousesOf = async (membership: Doc<"memberships">) => {
    if (membership.scopeMode === "ORG_WIDE") return [];
    const rows = await ctx.tenantDb
      .byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_membershipId_warehouseId",
        [{ field: "membershipId", value: membership._id }],
      )
      .take(MEMBER_WAREHOUSES);
    return (
      await Promise.all(rows.map(({ warehouseId }) => warehouse(warehouseId)))
    ).flatMap((found) =>
      found === null
        ? []
        : [{ warehouseId: found._id, code: found.code, name: found.name }],
    );
  };
  const tell = async (membership: Doc<"memberships">): Promise<MemberRow> => {
    const [warehouses, held, displayName] = await Promise.all([
      warehousesOf(membership),
      membershipRoleRows(ctx.tenantDb, membership._id),
      ctx.members.displayName(membership.userId),
    ]);
    return {
      membershipId: membership._id,
      displayName: displayName ?? "",
      status: membership.status,
      isSelf: membership._id === ctx.tenant.membership._id,
      scopeMode: membership.scopeMode,
      warehouses,
      roleIds: held.map(({ roleId }) => roleId).filter((id) => active.has(id)),
      pendingRoleIds: [...(assignments.get(membership._id) ?? [])],
    };
  };
  return { activeRoles, tell };
}

/** Who can get in comes first; a closed membership last. */
const RANK: Readonly<Record<Doc<"memberships">["status"], number>> = {
  ACTIVE: 0,
  SUSPENDED: 1,
  REVOKED: 2,
};
const PAGE_SIZE = 50;
/** Every page is chosen from everybody, one bounded read after another. */
const READ_SIZE = 100;

export const membersPage = queryWithOrg({
  ...readAccess,
  args: {
    search: v.optional(v.string()),
    cursor: v.optional(v.string()),
    scanCursor: v.optional(v.string()),
  },
  returns: {
    /** Scanning: ask again with `scanCursor`. Reset: ask for the first page. */
    status: v.union(
      v.literal("ready"),
      v.literal("scanning"),
      v.literal("reset"),
    ),
    page: v.array(memberRow),
    isDone: v.boolean(),
    continueCursor: v.string(),
    scanCursor: v.optional(v.string()),
  },
  target: { table: "memberships" },
  handler: async (ctx, args) => {
    const search = normalizeSearchText(
      (args.search ?? "").slice(0, MAX_SEARCH_TEXT),
    );
    const { status, page, isDone, continueCursor, scanCursor } =
      await paginatedScan(ctx, {
        scope: ["access-members", search],
        pageSize: PAGE_SIZE,
        cursor: args.cursor,
        scanCursor: args.scanCursor,
        read: (cursor, endCursor) =>
          ctx.tenantDb
            .byIndex<Doc<"memberships">>(
              "memberships",
              "by_orgId_status_userId",
              [],
            )
            .page({
              limit: READ_SIZE,
              ...(cursor === undefined ? {} : { cursor }),
              ...(endCursor === undefined ? {} : { endCursor }),
            }),
        get: (id) => ctx.tenantDb.get<Doc<"memberships">>("memberships", id),
        // Only the page itself needs more than a name.
        hydrate: async (membership) => ({
          _id: membership._id,
          membership,
          name: (await ctx.members.displayName(membership.userId)) ?? "",
        }),
        matches: ({ name }) =>
          search === "" || containsNormalized(name, search),
        compare: (one, other) =>
          RANK[one.membership.status] - RANK[other.membership.status] ||
          one.name.localeCompare(other.name, "th") ||
          (one._id < other._id ? -1 : one._id > other._id ? 1 : 0),
      });
    const teller = page.length === 0 ? null : await memberTeller(ctx);
    return {
      status,
      page:
        teller === null
          ? []
          : await Promise.all(page.map((row) => teller.tell(row.membership))),
      isDone,
      continueCursor,
      ...(scanCursor === undefined ? {} : { scanCursor }),
    };
  },
});

/** One person, wherever they are in the list; null when they are not in it. */
export const member = queryWithOrg({
  ...readAccess,
  args: { membershipId: v.string() },
  returns: { member: v.nullable(memberRow) },
  target: { table: "memberships", id: (args) => args.membershipId },
  handler: async (ctx, { membershipId }) => {
    const membership = await ctx.tenantDb.get<Doc<"memberships">>(
      "memberships",
      membershipId,
    );
    if (membership === null) return { member: null };
    return { member: await (await memberTeller(ctx)).tell(membership) };
  },
});
