/**
 * What goes out with the free answer of an event, so it costs nothing and has
 * one minute: the notice, which tells a chat once that its messages are saved,
 * and the thanks for a tap on a button. When the notice does not go, the next
 * event tries again.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { appOrigin } from "../lib/appOrigin";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import { defaultNote } from "../model/customerLine/chats";
import type { Chat, Connection } from "./policy";
import { openToken } from "./transportCrypto";
import { replyLineMessage } from "./transportProvider";

/** A free answer is good for a minute, so a try is over by then. */
const CLAIM_MS = 60_000;

/** Two events at once tell it once: who claims the chat sends it. */
export async function claimNotice(
  ctx: MutationCtx,
  db: TenantDocumentAccess,
  chat: Chat,
  replyToken: string | undefined,
  now: number,
) {
  if (
    replyToken === undefined ||
    chat.noticeAt !== undefined ||
    (chat.noticeUntil ?? 0) > now ||
    chat.state === "NOT_CUSTOMER" ||
    chat.away
  )
    return;
  const until = now + CLAIM_MS;
  await db.patch("customerLineChats", chat._id, { noticeUntil: until });
  await ctx.scheduler.runAfter(0, internal.customerLine.notice.send, {
    chatId: chat._id,
    until,
    replyToken,
  });
}

const claimArgs = { chatId: v.id("customerLineChats"), until: v.number() };
const isMine = (chat: Chat | null, until: number): chat is Chat =>
  chat?.noticeUntil === until &&
  chat.noticeAt === undefined &&
  chat.state !== "NOT_CUSTOMER";

export const noticeWords = (connection: Connection) =>
  connection.note ?? defaultNote(connection.name, appOrigin());

export const read = internalQuery({
  args: claimArgs,
  returns: v.union(
    v.null(),
    v.object({ tokenCiphertext: v.string(), text: v.string() }),
  ),
  handler: async (ctx, { chatId, until }) => {
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (!isMine(chat, until)) return null;
    const connection = await ctx.db.get(
      "customerLineConnections",
      chat.connectionId,
    );
    return connection?.sealedSender === undefined
      ? null
      : {
          tokenCiphertext: connection.sealedSender,
          text: noticeWords(connection),
        };
  },
});

export const finish = internalMutation({
  args: { ...claimArgs, told: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { chatId, until, told }) => {
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (isMine(chat, until))
      await ctx.db.patch("customerLineChats", chatId, {
        noticeUntil: undefined,
        ...(told ? { noticeAt: Date.now() } : {}),
      });
    return null;
  },
});

export const send = internalAction({
  args: { ...claimArgs, replyToken: v.string() },
  returns: v.null(),
  handler: async (ctx, { replyToken, ...claim }): Promise<null> => {
    const notice = await ctx.runQuery(internal.customerLine.notice.read, claim);
    const token = notice && (await openToken(notice.tokenCiphertext));
    const told =
      !!token && (await replyLineMessage(token, replyToken, notice.text));
    await ctx.runMutation(internal.customerLine.notice.finish, {
      ...claim,
      told,
    });
    return null;
  },
});

/** A few words back to whoever pressed a button. */
export async function answerTap(
  ctx: MutationCtx,
  { _id: connectionId }: Connection,
  replyToken: string | undefined,
  text: string,
) {
  if (replyToken !== undefined)
    await ctx.scheduler.runAfter(0, internal.customerLine.notice.reply, {
      connectionId,
      replyToken,
      text,
    });
}

export const senderOf = internalQuery({
  args: { connectionId: v.id("customerLineConnections") },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { connectionId }) =>
    (await ctx.db.get("customerLineConnections", connectionId))?.sealedSender ??
    null,
});

export const reply = internalAction({
  args: {
    connectionId: v.id("customerLineConnections"),
    replyToken: v.string(),
    text: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, replyToken, text }): Promise<null> => {
    const sealed = await ctx.runQuery(internal.customerLine.notice.senderOf, {
      connectionId,
    });
    const token = sealed && (await openToken(sealed));
    if (token) await replyLineMessage(token, replyToken, text);
    return null;
  },
});
