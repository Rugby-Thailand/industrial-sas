import type { Scheduler } from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import { membershipEffective } from "../lib/accessAdministrators";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import {
  kickMenuSync,
  latestForMember,
  memberBinding,
  queueMenuSync,
  revokeMember,
  type Tdb,
} from "../lib/staffLineBindings";
import {
  PROCUREMENT_ENTITLEMENT,
  STAFF_LINE_ENTITLEMENT,
} from "../model/authorization/navigationPermissions";
import { chatAccess, chatTopics } from "../model/chat/locks";
import { CODE } from "../model/authorization/featureRegistry";
import {
  CHAT_TOPIC_KEYS,
  type ChatTopic,
  type ChatLevel,
} from "../model/chat/topics";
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
    const permissionCodes = await roleCodes(db, role);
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
      key: role.key,
      name: role.name,
      seeded: role.seeded,
      permissionCodes,
      levels: Object.fromEntries(rows.map((r) => [r.topic, r.level])),
    };
  };
  const roles = new Map<string, ReturnType<typeof load>>();
  let procurement: boolean | undefined;
  return async (membershipId: Id<"memberships">) => {
    const assignments = await membershipRoleRows(db, membershipId);
    if (assignments.length > MEMBERSHIP_ROLE_LIMIT)
      return {
        topics: [] as ChatTopic[],
        roles: [],
        procurement: false,
      };
    const active = [];
    for (const { roleId } of assignments) {
      if (!roles.has(roleId)) roles.set(roleId, load(roleId));
      const role = await roles.get(roleId);
      if (role) active.push(role);
    }
    procurement ??= await entitlementEnabled(db, PROCUREMENT_ENTITLEMENT);
    return {
      roles: active,
      procurement,
      topics: chatTopics(active, { staffLine: true, procurement }),
    };
  };
}

/** Caller verifies the live binding and staffLine entitlement in the same transaction. */
export async function askAccess(
  db: Tdb,
  membershipId: Id<"memberships">,
  agent: ChatLevel = "ask",
) {
  const { roles, procurement } = await chatRolesReader(db)(membershipId);
  return (topic: ChatTopic) =>
    chatAccess(roles, { staffLine: true, procurement }, topic, "ask", agent);
}

/**
 * Ask and do: the topic's action level for chat (4.4). Callers check it when
 * a confirm card is made and again at the Confirm tap.
 */
export async function doAccess(
  db: Tdb,
  membershipId: Id<"memberships">,
  agent: ChatLevel = "askAndDo",
) {
  const { roles, procurement } = await chatRolesReader(db)(membershipId);
  return (topic: ChatTopic) =>
    chatAccess(
      roles,
      { staffLine: true, procurement },
      topic,
      "askAndDo",
      agent,
    );
}

/** An active role of this member has Access administration (5.6). */
export async function holdsAccessAdministration(
  db: Tdb,
  membershipId: Id<"memberships">,
) {
  const { roles } = await chatRolesReader(db)(membershipId);
  return roles.some((role) =>
    role.permissionCodes.includes(CODE.accessAdministration.update),
  );
}

export function chatAccessReader(db: Tdb) {
  const read = chatRolesReader(db);
  return async (membershipId: Id<"memberships">) =>
    (await read(membershipId)).topics.length > 0;
}

/**
 * The signed-in member's roles and chat topics; no topics unless the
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
  const { roles: held, topics } = await chatRolesReader(db)(membershipId);
  const roles = held.map(({ key, name, seeded }) => ({ key, name, seeded }));
  return member?.userId === userId && membershipEffective(member, now)
    ? { roles, topics }
    : { roles, topics: [] as ChatTopic[] };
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

/**
 * Unlink a member who lost every chat topic; otherwise their topics may have
 * changed, so their rich menu is synced again (3.4).
 */
async function checkMember(
  db: Tdb,
  id: Id<"memberships">,
  canChat: ReturnType<typeof chatAccessReader>,
) {
  const binding = await memberBinding(db, id);
  if (!binding && (await latestForMember(db, id))?.state !== "confirmed")
    return;
  if (!(await canChat(id))) await revokeMember(db, id, "NO_CHAT_TOPICS");
  else if (binding) await queueMenuSync(db, binding._id);
}
export async function recheckMemberChat(db: Tdb, id: Id<"memberships">) {
  if (await staffEnabled(db)) await checkMember(db, id, chatAccessReader(db));
}
/**
 * Remove one role grant; unlink Staff LINE when no chat topic remains, and
 * sync the member's rich menu when the caller can schedule.
 */
export async function deleteMemberRole(
  db: Tdb,
  row: Doc<"membershipRoles">,
  scheduler?: Scheduler,
) {
  await db.delete("membershipRoles", row._id);
  await recheckMemberChat(db, row.membershipId);
  await kickMenuSync(scheduler, db);
}
export async function recheckRoleChat(db: Tdb, id: Id<"roles">) {
  if (!(await staffEnabled(db))) return;
  const canChat = chatAccessReader(db);
  for (const { membershipId } of await roleHolders(db, id))
    await checkMember(db, membershipId, canChat);
}
