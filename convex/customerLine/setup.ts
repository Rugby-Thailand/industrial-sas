import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { cleanName } from "../model/customerLine/chats";
import {
  CAPABILITY_GRANTS,
  confirmActor,
  LIMITS,
  projectConnection,
  trustedActor,
} from "./policy";
import { isRetryKey } from "./transportInput";
import { connectionView } from "./validators";

/**
 * Connecting an Official Account, and the test that turns it on. Every handler
 * takes the organization from persisted rows or from the authenticated
 * identity; what a caller says about them is only compared, never trusted.
 */

const LINE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const trustedActorView = v.union(
  v.null(),
  v.object({ orgId: v.id("organizations"), actorId: v.id("users") }),
);

/** Run with the authenticated action caller; both grants are required. */
export const authorizeConnection = internalQuery({
  args: {},
  returns: trustedActorView,
  handler: async (ctx) => trustedActor(ctx, CAPABILITY_GRANTS.manageConnection),
});

const claimedActor = { orgId: v.string(), actorId: v.string() };

async function primaries(ctx: QueryCtx, orgId: Id<"organizations">) {
  return ctx.db
    .query("customerLineConnections")
    .withIndex("by_orgId_primary", (q) =>
      q.eq("orgId", orgId).eq("primary", true),
    )
    .take(10);
}

export const saveConnection = internalMutation({
  args: {
    ...claimedActor,
    botUserId: v.string(),
    basicId: v.string(),
    name: v.string(),
    secretCiphertext: v.string(),
    tokenCiphertext: v.string(),
    webhookKey: v.string(),
    primary: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), connection: connectionView }),
    v.object({ ok: v.literal(false), code: v.string() }),
  ),
  handler: async (ctx, args) => {
    const refuse = (code: string) => ({ ok: false as const, code });
    const actor = await confirmActor(
      ctx,
      args,
      CAPABILITY_GRANTS.manageConnection,
    );
    if (actor === null) return refuse("FORBIDDEN");
    if (
      !LINE_ID.test(args.botUserId) ||
      !isRetryKey(args.webhookKey) ||
      args.secretCiphertext.length === 0 ||
      args.tokenCiphertext.length === 0 ||
      args.secretCiphertext.length > 4096 ||
      args.tokenCiphertext.length > 4096
    )
      return refuse("INVALID_CONNECTION");
    const { orgId, actorId } = actor;
    const primary = args.primary ?? true;
    const now = Date.now();
    const route = await ctx.db
      .query("customerLineRoutes")
      .withIndex("by_botUserId", (q) => q.eq("botUserId", args.botUserId))
      .unique();
    // The two route tables are also the global OA claims. Read both before
    // writing so simultaneous Staff and Customer reservations serialize.
    if (
      await ctx.db
        .query("staffLineRoutes")
        .withIndex("by_botUserId", (q) => q.eq("botUserId", args.botUserId))
        .unique()
    )
      return refuse("BOT_CLAIMED");
    // One owner per bot: another organization's OA is never adopted.
    if (route !== null && route.ownerOrganizationId !== orgId)
      return refuse("BOT_CLAIMED");
    const fields = {
      name: cleanName(args.name, LIMITS.accountName) ?? "LINE Official Account",
      basicId: cleanName(args.basicId, LIMITS.lineId) ?? "",
      sealedVerifier: args.secretCiphertext,
      sealedSender: args.tokenCiphertext,
      state: "setup" as const,
      primary,
      identityVerifiedAt: now,
      updatedAt: now,
      updatedByUserId: actorId,
    };
    let connectionId: Id<"customerLineConnections">;
    if (route !== null) {
      // Same bot: keep its stable route and its chats; require fresh proof.
      // Messages are saved meanwhile, and nothing is sent.
      const existing = await ctx.db.get(
        "customerLineConnections",
        route.connectionId,
      );
      if (existing === null || existing.orgId !== orgId)
        return refuse("ROUTE_BROKEN");
      if (existing.primary && !primary) return refuse("PRIMARY_ACCOUNT");
      await ctx.db.patch("customerLineConnections", existing._id, {
        ...fields,
        webhookVerifiedAt: undefined,
        testSentAt: undefined,
        revision: existing.revision + 1,
      });
      connectionId = existing._id;
    } else {
      const taken = await ctx.db
        .query("customerLineRoutes")
        .withIndex("by_webhookKey", (q) => q.eq("webhookKey", args.webhookKey))
        .first();
      if (taken !== null) return refuse("ROUTE_TAKEN");
      connectionId = await ctx.db.insert("customerLineConnections", {
        orgId,
        botUserId: args.botUserId,
        webhookKey: args.webhookKey,
        revision: 1,
        ...fields,
      });
      await ctx.db.insert("customerLineRoutes", {
        webhookKey: args.webhookKey,
        botUserId: args.botUserId,
        ownerOrganizationId: orgId,
        connectionId,
      });
    }
    // A replaced OA keeps its chats but can no longer send.
    for (const other of primary ? await primaries(ctx, orgId) : []) {
      if (other._id === connectionId) continue;
      await ctx.db.patch("customerLineConnections", other._id, {
        primary: false,
        ...(other.state === "disconnected"
          ? {}
          : {
              state: "disconnected" as const,
              revision: other.revision + 1,
              sealedVerifier: undefined,
              sealedSender: undefined,
            }),
        updatedAt: now,
        updatedByUserId: actorId,
      });
    }
    const saved = await ctx.db.get("customerLineConnections", connectionId);
    return { ok: true as const, connection: projectConnection(saved!) };
  },
});

/**
 * The chat a setup test goes to: a new one, so that no customer gets it, on an
 * account whose webhook has proven itself.
 */
async function connectionTestTarget(
  ctx: QueryCtx,
  orgId: Id<"organizations">,
  connectionId: string,
  chatId: string,
) {
  const cid = ctx.db.normalizeId("customerLineConnections", connectionId);
  const hid = ctx.db.normalizeId("customerLineChats", chatId);
  if (cid === null || hid === null) return null;
  const [connection, chat] = await Promise.all([
    ctx.db.get("customerLineConnections", cid),
    ctx.db.get("customerLineChats", hid),
  ]);
  if (
    connection === null ||
    chat === null ||
    connection.orgId !== orgId ||
    chat.orgId !== orgId ||
    connection.state === "disconnected" ||
    connection.sealedSender === undefined ||
    connection.webhookVerifiedAt === undefined ||
    chat.connectionId !== connection._id ||
    chat.away ||
    chat.state !== "NEW"
  )
    return null;
  return { connection, chat, sealedSender: connection.sealedSender };
}

const testArgs = {
  ...claimedActor,
  connectionId: v.string(),
  chatId: v.string(),
};

export const readConnectionTest = internalQuery({
  args: testArgs,
  returns: v.union(
    v.null(),
    v.object({
      to: v.string(),
      tokenCiphertext: v.string(),
      revision: v.number(),
      chatVersion: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await confirmActor(
      ctx,
      args,
      CAPABILITY_GRANTS.manageConnection,
    );
    if (actor === null) return null;
    const target = await connectionTestTarget(
      ctx,
      actor.orgId,
      args.connectionId,
      args.chatId,
    );
    if (target === null) return null;
    return {
      to: target.chat.lineId,
      tokenCiphertext: target.sealedSender,
      revision: target.connection.revision,
      chatVersion: target.chat.version,
    };
  },
});

export const finishConnectionTest = internalMutation({
  args: { ...testArgs, revision: v.number(), chatVersion: v.number() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const actor = await confirmActor(
      ctx,
      args,
      CAPABILITY_GRANTS.manageConnection,
    );
    if (actor === null) return false;
    const target = await connectionTestTarget(
      ctx,
      actor.orgId,
      args.connectionId,
      args.chatId,
    );
    if (
      target === null ||
      target.connection.revision !== args.revision ||
      target.chat.version !== args.chatVersion
    )
      return false;
    await ctx.db.patch("customerLineConnections", target.connection._id, {
      testSentAt: Date.now(),
      state: "active",
    });
    return true;
  },
});
