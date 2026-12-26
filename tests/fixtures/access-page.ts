/**
 * Sends along what the Access page sends with a save: the list the change
 * started from. A test that writes a role or somebody's roles for another
 * reason than that check wraps its caller in `asAccessPage`.
 */
import { getFunctionName, type FunctionReference } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { ConvexTenantWorld } from "./convex-tenant-world";

type Caller = ReturnType<ConvexTenantWorld["t"]["withIdentity"]>;

const { listRoles, listMembers, updateRoleCells, assignMemberRoles } =
  api.authorization.roles;

export async function shownCodes(caller: Caller, roleId: string) {
  const list = await caller.query(listRoles, {});
  return list.ok
    ? list.value.roles.find(({ _id }) => _id === roleId)?.permissionCodes
    : undefined;
}

export async function shownRoleIds(caller: Caller, membershipId: string) {
  const list = await caller.query(listMembers, {});
  return list.ok
    ? list.value.members.find((one) => one.membershipId === membershipId)
        ?.roleIds
    : undefined;
}

export function asAccessPage(caller: Caller): Caller {
  // A repeated request sends the same list again, as the page does.
  const sent = new Map<string, object>();
  const from = async (name: string, args: Record<string, unknown>) => {
    if (name === getFunctionName(updateRoleCells)) {
      const fromCodes = await shownCodes(caller, String(args.roleId));
      return fromCodes && { fromCodes };
    }
    if (name === getFunctionName(assignMemberRoles)) {
      const fromRoleIds = await shownRoleIds(caller, String(args.membershipId));
      return fromRoleIds && { fromRoleIds };
    }
    return undefined;
  };
  const mutation = async (
    reference: FunctionReference<"mutation">,
    args: Record<string, unknown> = {},
  ) => {
    const name = getFunctionName(reference);
    const key = `${name} ${String(args.requestId)}`;
    const extra = sent.get(key) ?? (await from(name, args)) ?? {};
    sent.set(key, extra);
    return (await caller.mutation(reference, { ...extra, ...args })) as unknown;
  };
  return { ...caller, mutation: mutation as Caller["mutation"] };
}
