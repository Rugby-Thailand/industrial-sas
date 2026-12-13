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
import { chatTopics } from "../model/chat/locks";
import { CHAT_TOPIC_KEYS, type ChatTopic } from "../model/chat/topics";
import {
  entitlementEnabled,
  membershipRoleRows,
  roleCodes,
  roleHolders,
} from "./roleRules";

export const staffEnabled = (db: Tdb) =>
  entitlementEnabled(db, STAFF_LINE_ENTITLEMENT);

/** Reads each member's active roles and chat topics; shares role reads. */
function chatRolesReader(db: Tdb) {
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
      name: role.name,
      permissionCodes,
      levels: Object.fromEntries(rows.map((r) => [r.topic, r.level])),
    };
  };
  const roles = new Map<string, ReturnType<typeof load>>();
  let procurement: boolean | undefined;
  return async (membershipId: Id<"memberships">) => {
    const assignments = await membershipRoleRows(db, membershipId);
    if (assignments.length > MEMBERSHIP_ROLE_LIMIT)
      return { roleNames: [], topics: [] as ChatTopic[] };
    const active = [];
    for (const { roleId } of assignments) {
      if (!roles.has(roleId)) roles.set(roleId, load(roleId));
      const role = await roles.get(roleId);
      if (role) active.push(role);
    }
    procurement ??= await entitlementEnabled(db, PROCUREMENT_ENTITLEMENT);
    return {
      roleNames: active.map((role) => role.name),
      topics: chatTopics(active, { staffLine: true, procurement }),
    };
  };
}

export function chatAccessReader(db: Tdb) {
  const read = chatRolesReader(db);
  return async (membershipId: Id<"memberships">) =>
    (await read(membershipId)).topics.length > 0;
}

/**
 * The signed-in member's role names and chat topics; no topics unless the
 * membership is theirs and in effect. Call only inside a Staff LINE
 * entitlement gate.
 */
export async function memberChat(
  db: Tdb,
  membershipId: Id<"memberships">,
  userId: Id<"users">,
  now: number,
) {
  const member = await db.get<Doc<"memberships">>("memberships", membershipId);
  const { roleNames, topics } = await chatRolesReader(db)(membershipId);
  return member?.userId === userId && membershipEffective(member, now)
    ? { roleNames, topics }
    : { roleNames, topics: [] as ChatTopic[] };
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
