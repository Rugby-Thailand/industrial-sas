import type {
  GenericDatabaseReader,
  GenericDatabaseWriter,
  Scheduler,
} from "convex/server";

import { internal } from "../_generated/api";

import type { Doc, Id } from "../_generated/dataModel";
import { kickChatPurge, markChatPurge } from "./chatMessages";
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
/**
 * Rich menu writes change the whole bot, and dev and production share one
 * bot, so they run only where `STAFF_LINE_MENU_WRITES=on` (see .env.example).
 */
export const menuWritesOn = () => process.env.STAFF_LINE_MENU_WRITES === "on";

/** Ask for this LINE user's rich menu to be synced; see staffLine/menus.ts. */
export async function queueMenuSync(
  tdb: Tdb,
  bindingId: Id<"staffLineBindings">,
) {
  const binding = await tdb.get<Binding>("staffLineBindings", bindingId);
  if (binding)
    await tdb.patch("staffLineBindings", binding._id, {
      menuPending: true,
      menuSeq: (binding.menuSeq ?? 0) + 1,
    });
}

/** Active bindings handled per transaction by the paginated walks below. */
export const BINDING_BATCH = 100;

/**
 * One page of this organization's active bindings. Walks that revoke what
 * they read still continue correctly: a cursor marks an index position.
 */
export const activeBindingPage = (tdb: Tdb, cursor?: string) =>
  tdb
    .byIndex<Binding>(
      "staffLineBindings",
      "by_orgId_state",
      eq({ state: "active" }),
    )
    .page({ limit: BINDING_BATCH, cursor });

/**
 * Mark every active binding's menu for a sync (topics may have changed), one
 * page per transaction; `menus.queueAllPage` continues from the cursor and
 * starts a sync for each page. Without a scheduler only the first page is
 * marked and the nightly reconcile marks the rest.
 */
export async function queueAllMenus(
  scheduler: Pick<Scheduler, "runAfter"> | undefined,
  tdb: Tdb,
  orgId: Id<"organizations">,
  cursor?: string,
) {
  const page = await activeBindingPage(tdb, cursor);
  for (const binding of page.page) await queueMenuSync(tdb, binding._id);
  if (!page.isDone && scheduler)
    await scheduler.runAfter(0, internal.staffLine.menus.queueAllPage, {
      orgId,
      cursor: page.continueCursor,
    });
}

/**
 * Start the follow-up work every link change may leave: deleting unlinked
 * members' chat text, then a menu sync when this organization has pending
 * menus. Mutations without a scheduler leave both to the nightly jobs.
 */
export async function kickMenuSync(
  scheduler: Pick<Scheduler, "runAfter"> | undefined,
  tdb: Tdb,
) {
  await kickChatPurge(scheduler, tdb);
  if (!scheduler || !menuWritesOn()) return;
  const pending = await tdb
    .byIndex<Binding>(
      "staffLineBindings",
      "by_orgId_menuPending",
      eq({ menuPending: true }),
    )
    .first();
  if (pending)
    await scheduler.runAfter(0, internal.staffLine.menus.sync, {
      orgId: pending.orgId,
    });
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
  await queueMenuSync(tdb, binding._id);
  // Chat text goes at every unlink (5.15); kickMenuSync starts the purge.
  await markChatPurge(tdb, binding);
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
