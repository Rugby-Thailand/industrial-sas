import { v, type ObjectType } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import {
  confirmActor,
  trustedActor,
  isLineUserId,
  isRetryKey,
} from "../customerLine";
import { staffEnabled } from "../authorization";
import {
  activeBindingPage,
  connectionOf,
  kickMenuSync,
  tenantWriter,
  tenantReader,
  revokeBinding,
  type Tdb,
} from "../lib/staffLineBindings";
import { kickChatPurge } from "../lib/chatMessages";
import { forgetMenus, requestMenuBuild } from "./menus";
import { latestReplyCount } from "./replyCounts";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import {
  MANAGE,
  adminGate,
  readGate,
  WEBHOOK_PATH_PREFIX,
  type Binding,
  type Connection,
} from "./policy";
import { staffLineConnectionState } from "./schema";

async function release(ctx: MutationCtx, connection: Connection) {
  const db = tenantWriter(ctx.db, connection.orgId);
  // The bot's keys go with the connection, so its menus can't be removed.
  await forgetMenus(db, connection._id);
  const route = await ctx.db
    .query("staffLineRoutes")
    .withIndex("by_ownerOrganizationId", (q) =>
      q.eq("ownerOrganizationId", connection.orgId),
    )
    .unique();
  if (route) await ctx.db.delete("staffLineRoutes", route._id);
  await ctx.db.delete("staffLineConnections", connection._id);
  await releaseBindingPage(ctx, db, connection.orgId);
}

/**
 * Unlink one page of bindings left by a removed or replaced bot: every active
 * binding not on the organization's current connection. Later pages run in
 * `releaseBindings`; the chat text purge starts after the last page.
 */
async function releaseBindingPage(
  ctx: MutationCtx,
  db: Tdb,
  orgId: Id<"organizations">,
  cursor?: string,
) {
  const current = (await connectionOf(db))?._id;
  const page = await activeBindingPage(db, cursor);
  for (const binding of page.page)
    if (binding.connectionId !== current)
      await revokeBinding(db, binding, "ACCOUNT_REMOVED");
  if (page.isDone) await kickChatPurge(ctx.scheduler, db);
  else
    await ctx.scheduler.runAfter(0, internal.staffLine.admin.releaseBindings, {
      orgId,
      cursor: page.continueCursor,
    });
}

export const releaseBindings = internalMutation({
  args: { orgId: v.id("organizations"), cursor: v.string() },
  returns: v.null(),
  handler: async (ctx, { orgId, cursor }) => {
    if ((await ctx.db.get("organizations", orgId)) === null) return null;
    await releaseBindingPage(ctx, tenantWriter(ctx.db, orgId), orgId, cursor);
    return null;
  },
});
const label = (value: string, fallback: string, max: number) =>
  value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, max) || fallback;

const connectionView = v.object({
  name: v.string(),
  basicId: v.string(),
  state: staffLineConnectionState,
  enabled: v.boolean(),
  webhookPath: v.string(),
  identityVerifiedAt: v.number(),
});

const project = (connection: Connection) => ({
  name: connection.name,
  basicId: connection.basicId,
  state: connection.state,
  enabled: connection.enabled,
  webhookPath: `${WEBHOOK_PATH_PREFIX}${connection.webhookKey}`,
  identityVerifiedAt: connection.identityVerifiedAt,
});

export const authorizeAdmin = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ orgId: v.id("organizations"), actorId: v.id("users") }),
  ),
  handler: async (ctx) => {
    const actor = await trustedActor(ctx, [MANAGE]);
    return actor && (await staffEnabled(tenantReader(ctx.db, actor.orgId)))
      ? actor
      : null;
  },
});

const connectionArgs = {
  botUserId: v.string(),
  basicId: v.string(),
  name: v.string(),
  verifierCiphertext: v.string(),
  senderCiphertext: v.string(),
  webhookKey: v.string(),
  confirmEndLinks: v.optional(v.boolean()),
};
const saved = v.union(
  v.object({ ok: v.literal(true) }),
  v.object({ ok: v.literal(false), code: v.string() }),
);
type ConnectionArgs = ObjectType<typeof connectionArgs>;
const refuse = (code: string) => ({ ok: false as const, code });

export const saveConnection = internalMutation({
  args: { orgId: v.string(), actorId: v.string(), ...connectionArgs },
  returns: saved,
  handler: async (ctx, args) => {
    const actor = await confirmActor(ctx, args, [MANAGE]);
    if (
      actor === null ||
      !(await staffEnabled(tenantReader(ctx.db, actor.orgId)))
    )
      return refuse("FORBIDDEN");
    return await storeConnection(ctx, actor.orgId, actor.actorId, args);
  },
});

/** The platform operator connects a bot for an organization (CLI only). */
export const saveOperatorConnection = internalMutation({
  args: {
    orgId: v.id("organizations"),
    operatorUserId: v.id("users"),
    ...connectionArgs,
  },
  returns: saved,
  handler: async (ctx, args) => {
    const operator = await ctx.db.get("users", args.operatorUserId);
    if (
      operator === null ||
      !(await staffEnabled(tenantReader(ctx.db, args.orgId)))
    )
      return refuse("FORBIDDEN");
    return await storeConnection(ctx, args.orgId, operator._id, args);
  },
});

async function storeConnection(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  actorId: Id<"users">,
  args: ConnectionArgs,
) {
  if (
    !isLineUserId(args.botUserId) ||
    !isRetryKey(args.webhookKey) ||
    !args.verifierCiphertext ||
    !args.senderCiphertext ||
    args.verifierCiphertext.length > 4096 ||
    args.senderCiphertext.length > 4096
  )
    return refuse("INVALID_CONNECTION");
  const customer = await ctx.db
    .query("customerLineRoutes")
    .withIndex("by_botUserId", (q) => q.eq("botUserId", args.botUserId))
    .unique();
  if (customer) return refuse("LINE_OA_IN_USE");
  const now = Date.now();
  const fields = {
    basicId: label(args.basicId, "", 64),
    name: label(args.name, "LINE Official Account", 100),
    state: "active" as const,
    sealedVerifier: args.verifierCiphertext,
    sealedSender: args.senderCiphertext,
    identityVerifiedAt: now,
    updatedAt: now,
    updatedByUserId: actorId,
  };
  const existing = await ctx.db
    .query("staffLineConnections")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .unique();
  if (existing?.botUserId === args.botUserId) {
    await ctx.db.patch("staffLineConnections", existing._id, {
      ...fields,
      revision: existing.revision + 1,
    });
    // New keys for the same bot: check its menus (a new bot builds on On).
    if (existing.enabled)
      await requestMenuBuild(
        ctx.scheduler,
        tenantWriter(ctx.db, orgId),
        existing,
      );
  } else {
    if (existing && !args.confirmEndLinks) return refuse("CONFIRM_END_LINKS");
    const [byKey, byBot] = await Promise.all([
      ctx.db
        .query("staffLineRoutes")
        .withIndex("by_webhookKey", (q) => q.eq("webhookKey", args.webhookKey))
        .unique(),
      ctx.db
        .query("staffLineRoutes")
        .withIndex("by_botUserId", (q) => q.eq("botUserId", args.botUserId))
        .unique(),
    ]);
    if (byKey !== null || byBot !== null) return refuse("LINE_OA_IN_USE");
    if (existing) await release(ctx, existing);
    const connectionId = await ctx.db.insert("staffLineConnections", {
      orgId,
      botUserId: args.botUserId,
      webhookKey: args.webhookKey,
      revision: 1,
      // Soft launch: an organization turns Staff LINE on explicitly.
      enabled: false,
      ...fields,
    });
    await ctx.db.insert("staffLineRoutes", {
      webhookKey: args.webhookKey,
      botUserId: args.botUserId,
      ownerOrganizationId: orgId,
      connectionId,
    });
  }

  return { ok: true as const };
}

/** ลบ OA: delete route and connection, release the claim, one transaction. */
export const removeConnection = internalMutation({
  args: { orgId: v.string(), actorId: v.string() },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    const actor = await confirmActor(ctx, args, [MANAGE]);
    if (
      actor === null ||
      !(await staffEnabled(tenantReader(ctx.db, actor.orgId)))
    )
      return { changed: false };
    const connection = await ctx.db
      .query("staffLineConnections")
      .withIndex("by_orgId", (q) => q.eq("orgId", actor.orgId))
      .unique();
    if (connection === null) return { changed: false };
    await release(ctx, connection);
    return { changed: true };
  },
});

/** Admin screens only: replies are counted, chat text is never returned. */
export const status = queryWithOrg({
  args: {},
  returns: v.object({
    connection: v.union(v.null(), connectionView),
    replies: v.union(
      v.null(),
      v.object({ month: v.string(), count: v.number() }),
    ),
  }),
  ...readGate,
  target: { table: "staffLineConnections" },
  handler: async (ctx) => {
    const connection = await connectionOf(ctx.tenantDb);
    if (connection === null) return { connection: null, replies: null };
    return {
      connection: project(connection),
      replies: await latestReplyCount(ctx.tenantDb, connection._id),
    };
  },
});

export const setEnabled = mutationWithOrg({
  args: { enabled: v.boolean() },
  returns: v.object({ changed: v.boolean() }),
  ...adminGate,
  target: { table: "staffLineConnections" },
  handler: async (ctx, { enabled }) => {
    const connection = await connectionOf(ctx.tenantDb);
    if (connection?.state !== "active" || connection.enabled === enabled)
      return { changed: false };
    await ctx.tenantDb.patch("staffLineConnections", connection._id, {
      enabled,
      revision: connection.revision + 1,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
    if (enabled)
      await requestMenuBuild(ctx.scheduler, ctx.tenantDb, connection);
    return { changed: true };
  },
});

/** ตัดการเชื่อม: credentials cleared, revision bumped, route and claim kept. */
export const disconnect = mutationWithOrg({
  args: {},
  returns: v.object({ changed: v.boolean() }),
  ...adminGate,
  target: { table: "staffLineConnections" },
  handler: async (ctx) => {
    const connection = await connectionOf(ctx.tenantDb);
    if (connection === null || connection.state === "disconnected")
      return { changed: false };
    await ctx.tenantDb.patch("staffLineConnections", connection._id, {
      state: "disconnected",
      enabled: false,
      revision: connection.revision + 1,
      sealedVerifier: undefined,
      sealedSender: undefined,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
    return { changed: true };
  },
});

export const linkedPeople = queryWithOrg({
  ...readGate,
  args: { cursor: v.optional(v.string()) },
  target: { table: "staffLineBindings" },
  returns: v.object({
    people: v.array(
      v.object({
        bindingId: v.id("staffLineBindings"),
        displayName: v.string(),
        linkedAt: v.number(),
        reachable: v.boolean(),
      }),
    ),
    cursor: v.union(v.null(), v.string()),
  }),
  handler: async (ctx, { cursor }) => {
    const result = await ctx.tenantDb
      .byIndex<Binding>("staffLineBindings", "by_orgId_state", [
        { field: "state", value: "active" },
      ])
      .page({ limit: 50, cursor });
    const people = await Promise.all(
      result.page.map(async (binding) => ({
        bindingId: binding._id,
        displayName: (await ctx.members.displayName(binding.userId)) ?? "",
        linkedAt: binding.linkedAt,
        reachable: binding.reachable,
      })),
    );
    return { people, cursor: result.isDone ? null : result.continueCursor };
  },
});
export const unlinkMember = mutationWithOrg({
  ...adminGate,
  args: { bindingId: v.id("staffLineBindings") },
  target: { table: "staffLineBindings", id: (args) => args.bindingId },
  returns: v.object({ unlinked: v.boolean() }),
  handler: async (ctx, { bindingId }) => {
    const binding = await ctx.tenantDb.get<Binding>(
      "staffLineBindings",
      bindingId,
    );
    if (binding?.state !== "active") return { unlinked: false };
    await revokeBinding(ctx.tenantDb, binding, "ADMIN_UNLINK");
    await kickMenuSync(ctx.scheduler, ctx.tenantDb);
    return { unlinked: true };
  },
});
