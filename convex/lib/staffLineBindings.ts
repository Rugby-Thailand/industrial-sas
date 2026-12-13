import type {
  GenericDatabaseReader,
  GenericDatabaseWriter,
} from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "./tenantDb";
import {
  createMutationTenantStorage,
  createQueryTenantStorage,
} from "./tenantStorage";
import type { DataModel } from "../schema";
type Connection = Doc<"staffLineConnections">;
type Binding = Doc<"staffLineBindings">;
export type Tdb = TenantDocumentAccess;

export const tenantWriter = (
  db: GenericDatabaseWriter<DataModel>,
  orgId: Id<"organizations">,
): Tdb => {
  const requestId = crypto.randomUUID();
  return createTenantDocumentAccess(
    { orgId, requestId },
    createMutationTenantStorage({ db }, requestId),
  );
};

export const tenantReader = (
  db: GenericDatabaseReader<DataModel>,
  orgId: Id<"organizations">,
): Tdb => {
  const requestId = crypto.randomUUID();
  return createTenantDocumentAccess(
    { orgId, requestId },
    createQueryTenantStorage({ db }, requestId),
  );
};

const eq = (fields: Record<string, string | number | boolean>) =>
  Object.entries(fields).map(([field, value]) => ({ field, value }));

export const connectionOf = (tdb: Tdb) =>
  tdb.byIndex<Connection>("staffLineConnections", "by_orgId").unique();

export const senderBinding = (tdb: Tdb, lineUserId: string) =>
  tdb
    .byIndex<Binding>(
      "staffLineBindings",
      "by_orgId_lineUserId_state",
      eq({ lineUserId, state: "active" }),
    )
    .unique();
export const memberBinding = (tdb: Tdb, membershipId: Id<"memberships">) =>
  tdb
    .byIndex<Binding>(
      "staffLineBindings",
      "by_orgId_membershipId_state",
      eq({ membershipId, state: "active" }),
    )
    .unique();
export const userBinding = (tdb: Tdb, userId: Id<"users">) =>
  tdb
    .byIndex<Binding>(
      "staffLineBindings",
      "by_orgId_userId_state",
      eq({ userId, state: "active" }),
    )
    .unique();
export const reachability = (
  tdb: Tdb,
  connectionId: Id<"staffLineConnections">,
  lineUserId: string,
) =>
  tdb
    .byIndex<Doc<"staffLineReachability">>(
      "staffLineReachability",
      "by_orgId_connectionId_lineUserId",
      eq({ connectionId, lineUserId }),
    )
    .unique();
export function queueMenuSync(_tdb: Tdb, _bindingId: Id<"staffLineBindings">) {
  // rich menus land in PR 5
}
const fenceRow = (tdb: Tdb, membershipId: Id<"memberships">) =>
  tdb
    .byIndex<Doc<"staffLineFences">>(
      "staffLineFences",
      "by_orgId_membershipId",
      eq({ membershipId }),
    )
    .unique();

export async function fenceOf(
  tdb: Tdb,
  membershipId: Id<"memberships">,
): Promise<number> {
  return (await fenceRow(tdb, membershipId))?.generation ?? 0;
}

async function bumpFence(tdb: Tdb, membershipId: Id<"memberships">) {
  const row = await fenceRow(tdb, membershipId);
  if (row === null)
    await tdb.insert("staffLineFences", { membershipId, generation: 1 });
  else
    await tdb.patch("staffLineFences", row._id, {
      generation: row.generation + 1,
    });
}

export async function revokeBinding(
  tdb: Tdb,
  binding: Binding,
  reason: string,
  now = Date.now(),
): Promise<void> {
  if (binding.state !== "active") return;
  await tdb.patch("staffLineBindings", binding._id, {
    state: "revoked",
    revokedAt: now,
    revokedReason: reason,
  });
  await bumpFence(tdb, binding.membershipId);
  queueMenuSync(tdb, binding._id);
}

export async function latestForMember(
  tdb: Tdb,
  membershipId: Id<"memberships">,
) {
  return (
    await tdb
      .byIndex<Doc<"staffLineLinkAttempts">>(
        "staffLineLinkAttempts",
        "by_orgId_membershipId_createdAt",
        eq({ membershipId }),
      )
      .take(1, "desc")
  )[0];
}
/** The newest link attempt for a LINE user; only that one may proceed. */
export async function latestForLine(
  tdb: Tdb,
  connectionId: Id<"staffLineConnections">,
  lineUserId: string,
) {
  const [latest] = await tdb
    .byIndex<Doc<"staffLineLinkAttempts">>(
      "staffLineLinkAttempts",
      "by_orgId_connectionId_lineUserId_seq",
      eq({ connectionId, lineUserId }),
    )
    .take(1, "desc");
  return latest ?? null;
}
export async function revokeMember(
  tdb: Tdb,
  membershipId: Id<"memberships">,
  reason: string,
) {
  const binding = await memberBinding(tdb, membershipId);
  if (binding) await revokeBinding(tdb, binding, reason);
  else if (await latestForMember(tdb, membershipId))
    await bumpFence(tdb, membershipId);
  return !!binding;
}
