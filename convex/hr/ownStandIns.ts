/** Who stands in for the actor, for whom they stand in, and who could. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsForMembership } from "../lib/navigationGrants";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { activeMembersPage } from "./memberLists";
import { hrListInput, hrPageArgs } from "./pagination";
import { businessToday } from "./requestReads";
import { memberName } from "./shared";

type Delegation = Doc<"hrApprovalDelegations">;
const MAX_STAND_INS = 50;

/**
 * The actor's stand-ins that run today or start later, given and received,
 * with names. One counts only while the person who is away is a member.
 */
export const list = queryWithOrg({
  args: {
    /** Only makes the client ask again after midnight; see `businessToday`. */
    today: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrApprovalDelegations" },
  handler: async (ctx, args) => {
    const day = businessToday(ctx, args.today);
    if (!day.ok) return day;
    const names = new Map<string, Promise<string | null>>();
    const read = async (
      index: string,
      field: "delegatorUserId" | "delegateUserId",
      other: "delegatorUserId" | "delegateUserId",
    ) => {
      const rows = await ctx.tenantDb
        .byIndex<Delegation>(
          "hrApprovalDelegations",
          index,
          [{ field, value: ctx.tenant.actor._id }],
          { field: "toDate", lower: { value: day.today, inclusive: true } },
        )
        .take(MAX_STAND_INS);
      const live: Delegation[] = [];
      for (const row of rows)
        if (
          row.revokedAt === undefined &&
          (await ctx.members.get(row[other]))?.active === true
        )
          live.push(row);
      return await Promise.all(
        live.map(async (row) => ({
          id: row._id,
          name: (await memberName(ctx, row[other], names)) ?? "",
          fromDate: row.fromDate,
          toDate: row.toDate,
          kinds: row.kinds ?? null,
        })),
      );
    };
    return {
      ok: true as const,
      given: await read(
        "by_orgId_delegatorUserId_toDate",
        "delegatorUserId",
        "delegateUserId",
      ),
      received: await read(
        "by_orgId_delegateUserId_toDate",
        "delegateUserId",
        "delegatorUserId",
      ),
    };
  },
});

/**
 * Members a decision can be handed to: names only, never the actor. Staff may
 * not look their colleagues up, so it needs Team review or HR requests. A
 * member without HR access could not open the decision, so none is offered.
 * A page may be short; the cursor still advances.
 */
export const choices = queryWithOrg({
  args: { ...hrPageArgs, search: v.optional(v.string()) },
  returns: v.any(),
  anyPermissionCodes: [HR_PERMISSION.teamReview, HR_PERMISSION.requestsManage],
  target: { table: "hrApprovalDelegations" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const page = await activeMembersPage(
      ctx,
      args,
      input,
      "stand-in-choices",
      async (member) => ({
        userId: member.userId,
        displayName: member.displayName,
        usable:
          member.userId !== ctx.tenant.actor._id &&
          (
            await grantedPermissionsForMembership(
              ctx.tenantDb,
              member.membershipId,
              [HR_PERMISSION.selfAccess],
            )
          ).length > 0,
      }),
    );
    return {
      ok: true as const,
      ...page,
      page: page.page
        .filter((row) => row.usable)
        .map(({ userId, displayName }) => ({ userId, displayName })),
    };
  },
});
