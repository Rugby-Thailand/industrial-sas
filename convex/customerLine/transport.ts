import { ConvexError, v, type Validator } from "convex/values";

import { internal } from "../_generated/api";
import {
  action,
  internalAction,
  internalQuery,
  type ActionCtx,
} from "../_generated/server";
import { toPublicAuthorizationDenial } from "../lib/authorization";
import {
  mintRequestId,
  type TenantFunctionOutcome,
} from "../lib/tenantFunctions";
import { messageRoom } from "./messages";
import { CAPABILITY_GRANTS, trustedActor, type TrustedActor } from "./policy";
import {
  decryptLineCredential,
  encryptLineCredential,
  lineCredential,
} from "./transportCrypto";
import { isLocalId } from "./transportInput";
import { getLineBotInfo, pushLineMessage } from "./transportProvider";
import { connectionView } from "./validators";

const TEST_MESSAGE = "ข้อความทดสอบการเชื่อมต่อ LINE จาก Yongkit";

function outcome<Value>(value: Validator<Value, "required", string>) {
  return v.union(
    v.object({ ok: v.literal(true), requestId: v.string(), value }),
    v.object({
      ok: v.literal(false),
      requestId: v.string(),
      denial: v.object({
        kind: v.literal("AUTHORIZATION_DENIED"),
        code: v.literal("AUTHORIZATION_DENIED"),
        requestId: v.string(),
        message: v.string(),
      }),
    }),
  );
}

async function currentConnectionActor(
  ctx: ActionCtx,
): Promise<TrustedActor | null> {
  if (!(await ctx.auth.getUserIdentity())) return null;
  return await ctx.runQuery(
    internal.customerLine.setup.authorizeConnection,
    {},
  );
}

function denied(requestId: string) {
  return {
    ok: false as const,
    requestId,
    denial: toPublicAuthorizationDenial(requestId),
  };
}

function lineFailure(code: string, requestId: string) {
  return new ConvexError({ code, requestId });
}

async function connectAccount(
  ctx: ActionCtx,
  args: { channelSecret: string; accessToken: string },
  primary: boolean,
): Promise<TenantFunctionOutcome<typeof connectionView.type>> {
  const requestId = mintRequestId();
  const actor = await currentConnectionActor(ctx).catch(() => null);
  if (!actor) return denied(requestId);
  const channelSecret = lineCredential(args.channelSecret, "channel-secret");
  const accessToken = lineCredential(args.accessToken, "access-token");
  if (!channelSecret || !accessToken) {
    throw lineFailure("LINE_CREDENTIALS_INVALID", requestId);
  }

  const envKey = process.env.LINE_SECRETS_KEY;
  const [secretCiphertext, tokenCiphertext] = await Promise.all([
    encryptLineCredential(channelSecret, "channel-secret", envKey),
    encryptLineCredential(accessToken, "access-token", envKey),
  ]).catch(() => {
    throw lineFailure("LINE_STORAGE_UNAVAILABLE", requestId);
  });
  const info = await getLineBotInfo(accessToken).catch(() => {
    throw lineFailure("LINE_PROVIDER_UNAVAILABLE", requestId);
  });
  if (!info) throw lineFailure("LINE_BOT_VERIFICATION_FAILED", requestId);

  const result = await ctx
    .runMutation(internal.customerLine.setup.saveConnection, {
      ...actor,
      ...info,
      secretCiphertext,
      tokenCiphertext,
      webhookKey: crypto.randomUUID(),
      primary,
    })
    .catch(() => {
      throw lineFailure("LINE_CONNECTION_UNAVAILABLE", requestId);
    });
  if (!result.ok) {
    if (result.code === "FORBIDDEN") return denied(requestId);
    // Staff LINE or another organization already holds this LINE account.
    if (result.code === "BOT_CLAIMED")
      throw lineFailure("BOT_CONFLICT", requestId);
    throw lineFailure("LINE_CONNECTION_UNAVAILABLE", requestId);
  }
  return { ok: true as const, requestId, value: result.connection };
}

const accountCredentials = {
  channelSecret: v.string(),
  accessToken: v.string(),
};

export const connectPrimary = action({
  args: accountCredentials,
  returns: outcome(connectionView),
  handler: (ctx, args) => connectAccount(ctx, args, true),
});

export const connectAdditional = internalAction({
  args: accountCredentials,
  returns: outcome(connectionView),
  handler: (ctx, args) => connectAccount(ctx, args, false),
});

export const testConnection = action({
  args: { connectionId: v.string(), chatId: v.string() },
  returns: outcome(v.null()),
  handler: async (ctx, args) => {
    const requestId = mintRequestId();
    const actor = await currentConnectionActor(ctx).catch(() => null);
    if (!actor) return denied(requestId);
    if (!isLocalId(args.connectionId) || !isLocalId(args.chatId)) {
      throw lineFailure("LINE_TEST_TARGET_UNAVAILABLE", requestId);
    }
    const target = { ...actor, ...args };
    const initial = await ctx
      .runQuery(internal.customerLine.setup.readConnectionTest, target)
      .catch(() => null);
    if (!initial) throw lineFailure("LINE_TEST_TARGET_UNAVAILABLE", requestId);
    const token = await decryptLineCredential(
      initial.tokenCiphertext,
      "access-token",
      process.env.LINE_SECRETS_KEY,
    ).catch(() => {
      throw lineFailure("LINE_STORAGE_UNAVAILABLE", requestId);
    });

    const current = await ctx
      .runQuery(internal.customerLine.setup.readConnectionTest, target)
      .catch(() => null);
    if (
      !current ||
      initial.revision !== current.revision ||
      initial.chatVersion !== current.chatVersion ||
      initial.to !== current.to
    ) {
      throw lineFailure("LINE_TEST_TARGET_UNAVAILABLE", requestId);
    }
    const result = await pushLineMessage(token, {
      to: current.to,
      messages: [{ type: "text", text: TEST_MESSAGE }],
      retryKey: crypto.randomUUID(),
    });
    if (result.state !== "accepted") {
      throw lineFailure(
        result.state === "unknown"
          ? "LINE_TEST_UNCONFIRMED"
          : "LINE_TEST_FAILED",
        requestId,
      );
    }

    const recorded = await ctx
      .runMutation(internal.customerLine.setup.finishConnectionTest, {
        ...target,
        revision: current.revision,
        chatVersion: current.chatVersion,
      })
      .catch(() => false);
    if (!recorded) throw lineFailure("LINE_TEST_PROOF_UNAVAILABLE", requestId);
    return { ok: true as const, requestId, value: null };
  },
});

/** Where a message to this chat would go, for somebody who may send one. */
export const roomTarget = internalQuery({
  args: { chatId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      target: v.union(
        v.null(),
        v.object({ to: v.string(), tokenCiphertext: v.string() }),
      ),
    }),
  ),
  handler: async (ctx, { chatId }) => {
    const actor = await trustedActor(ctx, CAPABILITY_GRANTS.send);
    if (actor === null) return null;
    const id = ctx.db.normalizeId("customerLineChats", chatId);
    const chat = id && (await ctx.db.get("customerLineChats", id));
    if (chat?.orgId !== actor.orgId) return { target: null };
    const connection = await ctx.db.get(
      "customerLineConnections",
      chat.connectionId,
    );
    return {
      target:
        connection?.orgId === actor.orgId &&
        connection.sealedSender !== undefined
          ? { to: chat.lineId, tokenCiphertext: connection.sealedSender }
          : null,
    };
  },
});

const room = v.object({
  /** `NOT_KNOWN`: LINE did not say. Sending still answers for itself. */
  room: v.union(
    v.literal("ENOUGH"),
    v.literal("NOT_ENOUGH"),
    v.literal("NOT_KNOWN"),
  ),
  /** Messages left this month, and how many one answer here counts for. */
  left: v.optional(v.number()),
  needs: v.optional(v.number()),
});

/**
 * How many messages LINE's month has left, and what one more to this chat
 * needs: one for each person who gets it. It sends nothing.
 */
export const checkLimit = action({
  args: { chatId: v.string() },
  returns: outcome(room),
  handler: async (
    ctx,
    { chatId },
  ): Promise<TenantFunctionOutcome<typeof room.type>> => {
    const requestId = mintRequestId();
    const found = (await ctx.auth.getUserIdentity())
      ? await ctx.runQuery(internal.customerLine.transport.roomTarget, {
          chatId,
        })
      : null;
    return found === null
      ? denied(requestId)
      : {
          ok: true as const,
          requestId,
          value: await messageRoom(found.target),
        };
  },
});
