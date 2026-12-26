/**
 * Lists of active members, shared by the employee editor (`setup.ts`) and HR
 * access (`memberAccess.ts`), so neither imports the other.
 */
import type { Doc } from "../_generated/dataModel";
import type { OrganizationMember } from "../lib/memberDirectory";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  containsSearch,
  HR_MAX_CHUNK,
  hrScanPage,
  type HrPageSize,
} from "./pagination";

/** Most members the unpaged lists answer with; past it they refuse. */
export const MAX_MEMBERS = 200;

/**
 * Active members for one page of a searchable picker or access list. The
 * membership index is traversed in account order; the display name search
 * covers every active member, not only a first bounded read.
 */
export async function activeMembersPage<
  Row extends { readonly displayName: string },
>(
  ctx: TenantFunctionContext,
  args: {
    readonly cursor?: string | undefined;
    readonly scanCursor?: string | undefined;
  },
  input: { readonly pageSize: HrPageSize; readonly search: string },
  surface: string,
  hydrate: (member: OrganizationMember) => Promise<Row>,
) {
  const members = new Map<string, OrganizationMember | null>();
  const memberOf = async (userId: string) => {
    if (!members.has(userId))
      members.set(userId, await ctx.members.get(userId));
    return members.get(userId) ?? null;
  };
  const page = await hrScanPage(ctx, {
    surface,
    criteria: { search: input.search },
    pageSize: input.pageSize,
    cursor: args.cursor,
    scanCursor: args.scanCursor,
    table: "memberships",
    lanes: [
      {
        key: "ACTIVE",
        index: "by_orgId_status_userId",
        equality: [{ field: "status", value: "ACTIVE" }],
      },
    ],
    chunk: input.search === "" ? input.pageSize : HR_MAX_CHUNK,
    match: async (membership: Doc<"memberships">) => {
      if (membership.status !== "ACTIVE") return false;
      const member = await memberOf(membership.userId);
      return (
        member !== null &&
        member.active &&
        containsSearch(input.search, member.displayName)
      );
    },
    hydrate: async (membership) => {
      const member = await memberOf(membership.userId);
      return member === null ? null : await hydrate(member);
    },
  });
  // Account order across pages; names read alphabetically within a page.
  return {
    ...page,
    page: [...page.page].sort((a, b) =>
      a.displayName.localeCompare(b.displayName),
    ),
  };
}
