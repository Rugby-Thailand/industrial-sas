import type { GenericDatabaseReader } from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import { CODE } from "../model/authorization/featureRegistry";
import {
  sourceGrantsTargets,
  splitGranting,
} from "../model/authorization/roleSplits";
import type { DataModel } from "../schema";
import type { TenantDocumentAccess } from "./tenantDb";

/** Most access administrators and role holders the guard reads (E6.2). */
/** Bounded reads; an org past this fails closed rather than guessing. */
const LIMIT = 2_000;

/** The reads the last-administrator guard needs, from either database. */
interface AccessAdministratorReader {
  readonly rolesGranting: (code: string) => Promise<readonly Id<"roles">[]>;
  readonly role: (roleId: Id<"roles">) => Promise<Doc<"roles"> | null>;
  readonly holdersOf: (
    roleId: Id<"roles">,
  ) => Promise<readonly Doc<"membershipRoles">[]>;
  readonly membership: (
    membershipId: Id<"memberships">,
  ) => Promise<Doc<"memberships"> | null>;
}

export function membershipEffective(
  membership: Pick<
    Doc<"memberships">,
    "status" | "effectiveFrom" | "effectiveTo"
  >,
  now: number,
): boolean {
  return (
    membership.status === "ACTIVE" &&
    membership.effectiveFrom <= now &&
    (membership.effectiveTo === undefined || membership.effectiveTo > now)
  );
}

/**
 * Every effective active holder of one permission: an active membership
 * within its effective window holding an active role with the code, mapped to
 * the roles that give it, a bridged role of a split included. Suspended,
 * revoked, expired and future memberships do not count (E6.2).
 */
export async function permissionHolders(
  reader: AccessAdministratorReader,
  code: string,
  now: number,
): Promise<ReadonlyMap<Id<"memberships">, ReadonlySet<Id<"roles">>>> {
  const holders = new Map<Id<"memberships">, Set<Id<"roles">>>();
  const memberships = new Map<string, Doc<"memberships"> | null>();
  const split = splitGranting(code);
  const storing = new Set(await reader.rolesGranting(code));
  const throughSplit =
    split === undefined ? [] : await reader.rolesGranting(split.source);
  for (const roleId of new Set([...storing, ...throughSplit])) {
    const role = await reader.role(roleId);
    if (role === null || role.status !== "ACTIVE") continue;
    if (!storing.has(roleId) && !(split && sourceGrantsTargets(role, split)))
      continue;
    for (const holder of await reader.holdersOf(roleId)) {
      let membership = memberships.get(holder.membershipId);
      if (membership === undefined) {
        membership = await reader.membership(holder.membershipId);
        memberships.set(holder.membershipId, membership);
      }
      if (membership === null || !membershipEffective(membership, now))
        continue;
      const roles = holders.get(membership._id) ?? new Set();
      roles.add(roleId);
      holders.set(membership._id, roles);
    }
  }
  return holders;
}

/** The holders of `access.roles.manage`. */
export const accessAdministrators = (
  reader: AccessAdministratorReader,
  now: number,
) => permissionHolders(reader, CODE.accessAdministration.update, now);

/**
 * Whether any administrator remains after a change: `keeps` says which of a
 * membership's administrator roles survive it.
 */
export function administratorRemains(
  admins: ReadonlyMap<Id<"memberships">, ReadonlySet<Id<"roles">>>,
  keeps: (membershipId: Id<"memberships">, roleId: Id<"roles">) => boolean,
): boolean {
  for (const [membershipId, roles] of admins)
    for (const roleId of roles) if (keeps(membershipId, roleId)) return true;
  return false;
}

export function tenantAccessAdministratorReader(
  tenantDb: TenantDocumentAccess,
): AccessAdministratorReader {
  return {
    rolesGranting: async (code) =>
      (
        await tenantDb
          .byIndex<Doc<"rolePermissions">>(
            "rolePermissions",
            "by_orgId_permissionCode",
            [{ field: "permissionCode", value: code }],
          )
          .all(LIMIT)
      ).map((row) => row.roleId),
    role: (roleId) => tenantDb.get<Doc<"roles">>("roles", roleId),
    holdersOf: async (roleId) => [
      ...(await tenantDb
        .byIndex<Doc<"membershipRoles">>("membershipRoles", "by_orgId_roleId", [
          { field: "roleId", value: roleId },
        ])
        .all(LIMIT)),
    ],
    membership: (membershipId) =>
      tenantDb.get<Doc<"memberships">>("memberships", membershipId),
  };
}

/** The same reads for an internal function that holds the raw database. */
export function rawAccessAdministratorReader(
  db: GenericDatabaseReader<DataModel>,
  orgId: Id<"organizations">,
): AccessAdministratorReader {
  return {
    rolesGranting: async (code) =>
      (
        await db
          .query("rolePermissions")
          .withIndex("by_orgId_permissionCode", (query) =>
            query.eq("orgId", orgId).eq("permissionCode", code),
          )
          .take(LIMIT)
      ).map((row) => row.roleId),
    role: async (roleId) => {
      const role = await db.get("roles", roleId);
      return role?.orgId === orgId ? role : null;
    },
    holdersOf: (roleId) =>
      db
        .query("membershipRoles")
        .withIndex("by_orgId_roleId", (query) =>
          query.eq("orgId", orgId).eq("roleId", roleId),
        )
        .take(LIMIT),
    membership: async (membershipId) => {
      const membership = await db.get("memberships", membershipId);
      return membership?.orgId === orgId ? membership : null;
    },
  };
}
