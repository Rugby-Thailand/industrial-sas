/** Which employees can open HR in the app, asked for many of them at once. */
import type { Doc, Id } from "../_generated/dataModel";
import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import { HR_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { Employee } from "./shared";

/**
 * True for an employee whose linked account holds an HR role in force. No
 * account, one that was taken away and one without a role read nothing.
 */
export async function appReaders(
  ctx: TenantFunctionContext,
): Promise<(employee: Pick<Employee, "userId">) => boolean> {
  const reader = tenantAccessAdministratorReader(ctx.tenantDb);
  const accounts = new Map<Id<"memberships">, Id<"users">>();
  const holders = await permissionHolders(
    {
      ...reader,
      membership: async (id): Promise<Doc<"memberships"> | null> => {
        const membership = await reader.membership(id);
        if (membership !== null) accounts.set(id, membership.userId);
        return membership;
      },
    },
    HR_PERMISSION.selfAccess,
    Date.now(),
  );
  const readers = new Set([...holders.keys()].map((id) => accounts.get(id)));
  return ({ userId }) => userId !== undefined && readers.has(userId);
}
