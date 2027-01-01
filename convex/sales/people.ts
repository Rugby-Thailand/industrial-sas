/** Who has each step now, to say who something waits for. */
import { v } from "convex/values";

import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import { memoizeLookup } from "../lib/tenantContextLookups";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

const MAX_NAMES = 20;

export const stepHolderFields = {
  names: v.array(v.string()),
  more: v.boolean(),
};

/** `at`: a role counts while its member's time in the organization runs. */
export async function stepHolders<Step extends string>(
  ctx: TenantFunctionContext,
  steps: readonly (readonly [step: Step, permission: string])[],
  at: number,
) {
  const reader = tenantAccessAdministratorReader(ctx.tenantDb);
  // The steps share roles and people, so each is read once.
  const shared = {
    rolesGranting: memoizeLookup(reader.rolesGranting),
    role: memoizeLookup(reader.role),
    holdersOf: memoizeLookup(reader.holdersOf),
    membership: memoizeLookup(reader.membership),
  };
  return await Promise.all(
    steps.map(async ([step, permission]) => {
      const holders = [
        ...(await permissionHolders(shared, permission, at)).keys(),
      ];
      const names = await Promise.all(
        holders.slice(0, MAX_NAMES).map(async (id) => {
          const membership = await shared.membership(id);
          return membership && (await ctx.members.nameOf(membership));
        }),
      );
      return {
        step,
        names: names.filter((name) => name !== null),
        more: holders.length > MAX_NAMES,
      };
    }),
  );
}
