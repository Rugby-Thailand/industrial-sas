import type { Doc, Id } from "../_generated/dataModel";
import { membershipEffective } from "../lib/accessAdministrators";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import {
  latestForMember,
  memberBinding,
  revokeMember,
  type Tdb,
} from "../lib/staffLineBindings";
import {
  PROCUREMENT_ENTITLEMENT,
  STAFF_LINE_ENTITLEMENT,
} from "../model/authorization/navigationPermissions";
import { canUseChat } from "../model/chat/locks";
import { CHAT_TOPIC_KEYS } from "../model/chat/topics";
import {
  entitlementEnabled,
  membershipRoleRows,
  roleCodes,
  roleHolders,
} from "./roleRules";

export const staffEnabled = (db: Tdb) =>
  entitlementEnabled(db, STAFF_LINE_ENTITLEMENT);

export function chatAccessReader(db: Tdb) {
  // A role edit can affect many members. Read each shared role just once.
  const load = async (roleId: Id<"roles">) => {
    const role = await db.get<Doc<"roles">>("roles", roleId);
    if (role?.status !== "ACTIVE") return null;
    const permissionCodes = await roleCodes(db, roleId);
    const rows = role.seeded
      ? []
      : await db
          .byIndex<Doc<"roleChatLevels">>(
            "roleChatLevels",
            "by_orgId_roleId_topic",
            [{ field: "roleId", value: roleId }],
          )
          .all(CHAT_TOPIC_KEYS.length);
    return {
      permissionCodes,
      levels: Object.fromEntries(rows.map((r) => [r.topic, r.level])),
    };
  };
  const roles = new Map<string, ReturnType<typeof load>>();
  let procurement: boolean | undefined;
  return async (membershipId: Id<"memberships">) => {
    const assignments = await membershipRoleRows(db, membershipId);
    if (assignments.length > MEMBERSHIP_ROLE_LIMIT) return false;
    const active = [];
    for (const { roleId } of assignments) {
      if (!roles.has(roleId)) roles.set(roleId, load(roleId));
      const role = await roles.get(roleId);
      if (role) active.push(role);
    }
    procurement ??= await entitlementEnabled(db, PROCUREMENT_ENTITLEMENT);
    return canUseChat(active, { staffLine: true, procurement });
  };
}

/** Call only inside a Staff LINE entitlement gate. */
export async function eligibleMember(
  db: Tdb,
  membershipId: Id<"memberships">,
  userId: Id<"users">,
  now: number,
) {
  const member = await db.get<Doc<"memberships">>("memberships", membershipId);
  return (
    member?.userId === userId &&
    membershipEffective(member, now) &&
    (await chatAccessReader(db)(membershipId))
  );
}

async function checkMember(
  db: Tdb,
  id: Id<"memberships">,
  canChat: ReturnType<typeof chatAccessReader>,
) {
  if (
    !(await memberBinding(db, id)) &&
    (await latestForMember(db, id))?.state !== "confirmed"
  )
    return;
  if (!(await canChat(id))) await revokeMember(db, id, "NO_CHAT_TOPICS");
}
export async function recheckMemberChat(db: Tdb, id: Id<"memberships">) {
  if (await staffEnabled(db)) await checkMember(db, id, chatAccessReader(db));
}
/** Remove one role grant; unlink Staff LINE when no chat topic remains. */
export async function deleteMemberRole(db: Tdb, row: Doc<"membershipRoles">) {
  await db.delete("membershipRoles", row._id);
  await recheckMemberChat(db, row.membershipId);
}
export async function recheckRoleChat(db: Tdb, id: Id<"roles">) {
  if (!(await staffEnabled(db))) return;
  const canChat = chatAccessReader(db);
  for (const { membershipId } of await roleHolders(db, id))
    await checkMember(db, membershipId, canChat);
}
