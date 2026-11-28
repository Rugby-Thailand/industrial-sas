import { ConvexError, v } from "convex/values";
import { makeFunctionReference } from "convex/server";

import { action, type ActionCtx } from "../_generated/server";
import {
  encryptLineCredential,
  lineCredential,
} from "../customerLine/transportCrypto";
import { toPublicAuthorizationDenial } from "../lib/authorization";
import { mintRequestId } from "../lib/tenantFunctions";
import { getLineBotInfo } from "./provider";
import { authorizeHrAdmin, saveHrConnection } from "./references";

const removeHrConnection = makeFunctionReference<
  "mutation",
  { orgId: string; actorId: string },
  { changed: boolean }
>("hrLine/admin:removeConnection");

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

async function adminActor(ctx: ActionCtx) {
  if (!(await ctx.auth.getUserIdentity())) return null;
  return await ctx.runQuery(authorizeHrAdmin, {}).catch(() => null);
}

const failure = (code: string, requestId: string) =>
  new ConvexError({ code, requestId });

/** Connect (or reconnect) the organization's HR OA. */
export const connect = action({
  args: { channelSecret: v.string(), accessToken: v.string() },
  returns: outcome(v.object({ connected: v.literal(true) })),
  handler: async (ctx, args) => {
    const requestId = mintRequestId();
    const actor = await adminActor(ctx);
    if (!actor) return denied(requestId);
    const channelSecret = lineCredential(args.channelSecret, "channel-secret");
    const accessToken = lineCredential(args.accessToken, "access-token");
    if (!channelSecret || !accessToken)
      throw failure("LINE_CREDENTIALS_INVALID", requestId);
    const envKey = process.env.LINE_SECRETS_KEY;
    const [verifierCiphertext, senderCiphertext] = await Promise.all([
      encryptLineCredential(channelSecret, "channel-secret", envKey, "hr-line"),
      encryptLineCredential(accessToken, "access-token", envKey, "hr-line"),
    ]).catch(() => {
      throw failure("LINE_STORAGE_UNAVAILABLE", requestId);
    });
    // The bot identity comes from LINE; a failure claims and stores nothing.
    const info = await getLineBotInfo(accessToken).catch(() => {
      throw failure("LINE_PROVIDER_UNAVAILABLE", requestId);
    });
    if (!info) throw failure("LINE_BOT_VERIFICATION_FAILED", requestId);
    const saved = await ctx
      .runMutation(saveHrConnection, {
        ...actor,
        ...info,
        verifierCiphertext,
        senderCiphertext,
        webhookKey: crypto.randomUUID(),
      })
      .catch(() => {
        throw failure("LINE_CONNECTION_UNAVAILABLE", requestId);
      });
    if (!saved.ok) {
      if (saved.code === "FORBIDDEN") return denied(requestId);
      if (
        saved.code === "LINE_OA_IN_USE" ||
        saved.code === "HR_LINE_ALREADY_CONNECTED"
      )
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
    const value = await ctx.runMutation(removeHrConnection, actor);
    return { ok: true as const, requestId, value };
  },
});
