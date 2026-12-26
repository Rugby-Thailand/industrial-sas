/** Who decides for HR, so that they can be told what waits for them. */
import type { Doc, Id } from "../_generated/dataModel";
import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import { HR_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { MAX_STEP_APPROVERS } from "../model/hr/requests";

/** HR's step of any request. */
const HR_STEP = [HR_PERMISSION.requestsManage] as const;
/** Leave without a flow, which HR decides as a reviewer. */
export const HR_REVIEW = [...HR_STEP, HR_PERMISSION.teamReview] as const;

async function reaches(
  ctx: TenantFunctionContext,
  membership: Doc<"memberships">,
  warehouseId: string,
): Promise<boolean> {
  const member = await ctx.members.get(membership.userId);
  if (!member?.active || member.membershipId !== membership._id) return false;
  if (membership.scopeMode === "ORG_WIDE") return true;
  const site = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [
        { field: "membershipId", value: membership._id },
        { field: "warehouseId", value: warehouseId },
      ],
    )
    .first();
  return site !== null;
}

/**
 * HR people who hold every one of `codes`, reach the workplace and may decide
 * for this employee: `conflictedUserIds` never can. As many as a step takes.
 */
export async function hrDeciders(
  ctx: TenantFunctionContext,
  warehouseId: string,
  conflictedUserIds: ReadonlySet<string>,
  codes: readonly string[] = HR_STEP,
): Promise<readonly Id<"users">[]> {
  const reader = tenantAccessAdministratorReader(ctx.tenantDb);
  const now = Date.now();
  const [first, ...others] = await Promise.all(
    codes.map((code) => permissionHolders(reader, code, now)),
  );
  const found: Id<"users">[] = [];
  for (const id of first?.keys() ?? []) {
    if (found.length === MAX_STEP_APPROVERS) break;
    if (!others.every((holders) => holders.has(id))) continue;
    const membership = await reader.membership(id);
    if (
      membership !== null &&
      !conflictedUserIds.has(membership.userId) &&
      (await reaches(ctx, membership, warehouseId))
    )
      found.push(membership.userId);
  }
  return found;
}
