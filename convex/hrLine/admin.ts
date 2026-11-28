import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, internalQuery } from "../_generated/server";
import { confirmActor, trustedActor } from "../customerLine/policy";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { connectionOf } from "./bindings";
import {
  checkLineOaClaim,
  releaseLineOaClaim,
  writeLineOaClaim,
} from "./claims";
import {
  isLineUserId,
  MANAGE,
  WEBHOOK_KEY,
  WEBHOOK_PATH_PREFIX,
  type Connection,
} from "./policy";
import { hrLineConnectionState } from "./schema";

/**
 * HR administrators connect the organization's single HR OA. Provisioning
 * runs as an action (bot identity from LINE, never typed by the admin) that
 * hands verified facts to `saveConnection`, which rechecks the caller.
 */

const label = (value: string, fallback: string, max: number) =>
  value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, max) || fallback;

const connectionView = v.object({
  name: v.string(),
  basicId: v.string(),
  state: hrLineConnectionState,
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
  handler: (ctx) => trustedActor(ctx, [MANAGE]),
});

export const saveConnection = internalMutation({
  args: {
    orgId: v.string(),
    actorId: v.string(),
    botUserId: v.string(),
    basicId: v.string(),
    name: v.string(),
    verifierCiphertext: v.string(),
    senderCiphertext: v.string(),
    webhookKey: v.string(),
  },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), code: v.string() }),
  ),
  handler: async (ctx, args) => {
    const refuse = (code: string) => ({ ok: false as const, code });
    const actor = await confirmActor(ctx, args, [MANAGE]);
    if (actor === null) return refuse("FORBIDDEN");
    if (
      !isLineUserId(args.botUserId) ||
      !WEBHOOK_KEY.test(args.webhookKey) ||
      !args.verifierCiphertext ||
      !args.senderCiphertext ||
      args.verifierCiphertext.length > 4096 ||
      args.senderCiphertext.length > 4096
    )
      return refuse("INVALID_CONNECTION");
    const { orgId, actorId } = actor;
    const claimant = {
      botUserId: args.botUserId,
      domain: "hr" as const,
      ownerOrganizationId: orgId,
    };
    if ((await checkLineOaClaim(ctx.db, claimant)) !== "ok")
      return refuse("LINE_OA_IN_USE");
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
      .query("hrLineConnections")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .unique();
    let connectionId: Id<"hrLineConnections">;
    if (existing !== null) {
      // At most one HR OA per organization; another bot needs ลบ OA first.
      if (existing.botUserId !== args.botUserId)
        return refuse("HR_LINE_ALREADY_CONNECTED");
      await ctx.db.patch("hrLineConnections", existing._id, {
        ...fields,
        revision: existing.revision + 1,
      });
      connectionId = existing._id;
    } else {
      const [byKey, byBot] = await Promise.all([
        ctx.db
          .query("hrLineRoutes")
          .withIndex("by_webhookKey", (q) =>
            q.eq("webhookKey", args.webhookKey),
          )
          .unique(),
        ctx.db
          .query("hrLineRoutes")
          .withIndex("by_botUserId", (q) => q.eq("botUserId", args.botUserId))
          .unique(),
      ]);
      if (byKey !== null || byBot !== null) return refuse("LINE_OA_IN_USE");
      connectionId = await ctx.db.insert("hrLineConnections", {
        orgId,
        botUserId: args.botUserId,
        webhookKey: args.webhookKey,
        revision: 1,
        // Soft launch: an organization turns HR LINE on explicitly.
        enabled: false,
        ...fields,
      });
      await ctx.db.insert("hrLineRoutes", {
        webhookKey: args.webhookKey,
        botUserId: args.botUserId,
        ownerOrganizationId: orgId,
        connectionId,
      });
    }
    await writeLineOaClaim(ctx.db, { ...claimant, connectionId });
    return { ok: true as const };
  },
});

/** ลบ OA: delete route and connection, release the claim, one transaction. */
export const removeConnection = internalMutation({
  args: { orgId: v.string(), actorId: v.string() },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    const actor = await confirmActor(ctx, args, [MANAGE]);
    if (actor === null) return { changed: false };
    const connection = await ctx.db
      .query("hrLineConnections")
      .withIndex("by_orgId", (q) => q.eq("orgId", actor.orgId))
      .unique();
    if (connection === null) return { changed: false };
    const routes = await ctx.db
      .query("hrLineRoutes")
      .withIndex("by_ownerOrganizationId", (q) =>
        q.eq("ownerOrganizationId", actor.orgId),
      )
      .take(5);
    for (const route of routes) await ctx.db.delete("hrLineRoutes", route._id);
    await releaseLineOaClaim(ctx.db, {
      botUserId: connection.botUserId,
      domain: "hr",
      ownerOrganizationId: actor.orgId,
    });
    // Bindings, refs and work keep their connectionId and never match again.
    await ctx.db.delete("hrLineConnections", connection._id);
    return { changed: true };
  },
});

export const status = queryWithOrg({
  args: {},
  returns: v.object({ connection: v.union(v.null(), connectionView) }),
  permissionCode: MANAGE,
  target: { table: "hrLineConnections" },
  handler: async (ctx) => {
    const connection = await connectionOf(ctx.tenantDb);
    return { connection: connection === null ? null : project(connection) };
  },
});

export const setEnabled = mutationWithOrg({
  args: { enabled: v.boolean() },
  returns: v.object({ changed: v.boolean() }),
  permissionCode: MANAGE,
  target: { table: "hrLineConnections" },
  handler: async (ctx, { enabled }) => {
    const connection = await connectionOf(ctx.tenantDb);
    if (connection === null || connection.enabled === enabled)
      return { changed: false };
    await ctx.tenantDb.patch("hrLineConnections", connection._id, {
      enabled,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
    return { changed: true };
  },
});

/** ตัดการเชื่อม: credentials cleared, revision bumped, route and claim kept. */
export const disconnect = mutationWithOrg({
  args: {},
  returns: v.object({ changed: v.boolean() }),
  permissionCode: MANAGE,
  target: { table: "hrLineConnections" },
  handler: async (ctx) => {
    const connection = await connectionOf(ctx.tenantDb);
    if (connection === null || connection.state === "disconnected")
      return { changed: false };
    await ctx.tenantDb.patch("hrLineConnections", connection._id, {
      state: "disconnected",
      revision: connection.revision + 1,
      sealedVerifier: undefined,
      sealedSender: undefined,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
    return { changed: true };
  },
});
