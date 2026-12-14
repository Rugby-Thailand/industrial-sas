import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalAction, type ActionCtx } from "../_generated/server";
import {
  encryptLineCredential,
  getLineBotInfo,
  lineCredential,
} from "../customerLine";
import { toPublicAuthorizationDenial } from "../lib/authorization";
import { mintRequestId } from "../lib/tenantFunctions";
const denial = v.object({
  kind: v.literal("AUTHORIZATION_DENIED"),
  code: v.literal("AUTHORIZATION_DENIED"),
  requestId: v.string(),
  message: v.string(),
});
const outcome = <T extends ReturnType<typeof v.object>>(value: T) =>
  v.union(
    v.object({ ok: v.literal(true), requestId: v.string(), value }),
    v.object({ ok: v.literal(false), requestId: v.string(), denial }),
  );

const denied = (requestId: string) => ({
  ok: false as const,
  requestId,
  denial: toPublicAuthorizationDenial(requestId),
});

type Actor = { orgId: Id<"organizations">; actorId: Id<"users"> };

async function adminActor(ctx: ActionCtx): Promise<Actor | null> {
  if (!(await ctx.auth.getUserIdentity())) return null;
  return await ctx
    .runQuery(internal.staffLine.admin.authorizeAdmin, {})
    .catch(() => null);
}

const failure = (code: string, requestId: string) =>
  new ConvexError({ code, requestId });

/** Sealed keys and the bot's identity from LINE, or the failure code. */
async function sealBot(
  args: { channelSecret: string; accessToken: string },
  requestId: string,
) {
  const channelSecret = lineCredential(args.channelSecret, "channel-secret");
  const accessToken = lineCredential(args.accessToken, "access-token");
  if (!channelSecret || !accessToken)
    throw failure("LINE_CREDENTIALS_INVALID", requestId);
  const envKey = process.env.LINE_SECRETS_KEY;
  const [verifierCiphertext, senderCiphertext] = await Promise.all([
    encryptLineCredential(
      channelSecret,
      "channel-secret",
      envKey,
      "staff-line",
    ),
    encryptLineCredential(accessToken, "access-token", envKey, "staff-line"),
  ]).catch(() => {
    throw failure("LINE_STORAGE_UNAVAILABLE", requestId);
  });
  // The bot identity comes from LINE; a failure claims and stores nothing.
  const info = await getLineBotInfo(accessToken).catch(() => {
    throw failure("LINE_PROVIDER_UNAVAILABLE", requestId);
  });
  if (!info) throw failure("LINE_BOT_VERIFICATION_FAILED", requestId);
  return { ...info, verifierCiphertext, senderCiphertext };
}

/**
 * Operator only, from the CLI: connect the platform's own staff bot for an
 * organization, so its admin never holds the bot's keys. The organization
 * can later connect its own bot on the Staff LINE page instead.
 */
export const connectForOrganization = internalAction({
  args: {
    orgId: v.id("organizations"),
    operatorUserId: v.id("users"),
    channelSecret: v.string(),
    accessToken: v.string(),
    confirmEndLinks: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), code: v.string() }),
  ),
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: true } | { ok: false; code: string }> => {
    const sealed = await sealBot(args, mintRequestId());
    return await ctx.runMutation(
      internal.staffLine.admin.saveOperatorConnection,
      {
        ...sealed,
        orgId: args.orgId,
        operatorUserId: args.operatorUserId,
        confirmEndLinks: args.confirmEndLinks === true,
        webhookKey: crypto.randomUUID(),
      },
    );
  },
});

/** Connect (or reconnect) the organization's Staff OA. */
export const connect = action({
  args: {
    channelSecret: v.string(),
    accessToken: v.string(),
    confirmEndLinks: v.optional(v.boolean()),
  },
  returns: outcome(v.object({ connected: v.literal(true) })),
  handler: async (ctx, args) => {
    const requestId = mintRequestId();
    const actor = await adminActor(ctx);
    if (!actor) return denied(requestId);
    const sealed = await sealBot(args, requestId);
    const saved: { ok: true } | { ok: false; code: string } = await ctx
      .runMutation(internal.staffLine.admin.saveConnection, {
        ...actor,
        ...sealed,
        confirmEndLinks: args.confirmEndLinks === true,
        webhookKey: crypto.randomUUID(),
      })
      .catch(() => {
        throw failure("LINE_CONNECTION_UNAVAILABLE", requestId);
      });
    if (!saved.ok) {
      if (saved.code === "FORBIDDEN") return denied(requestId);
      if (saved.code === "LINE_OA_IN_USE" || saved.code === "CONFIRM_END_LINKS")
        throw failure(saved.code, requestId);
      throw failure("LINE_CONNECTION_UNAVAILABLE", requestId);
    }
    return {
      ok: true as const,
      requestId,
      value: { connected: true as const },
    };
  },
});

/** ลบ OA. An action because the route and claim are global rows. */
export const remove = action({
  args: {},
  returns: outcome(v.object({ changed: v.boolean() })),
  handler: async (ctx) => {
    const requestId = mintRequestId();
    const actor = await adminActor(ctx);
    if (!actor) return denied(requestId);
    const value: { changed: boolean } = await ctx.runMutation(
      internal.staffLine.admin.removeConnection,
      actor,
    );
    return { ok: true as const, requestId, value };
  },
});
