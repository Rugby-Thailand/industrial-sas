/**
 * Deletes what a chat holds, a batch at a time: when somebody said it is not a
 * customer's, and when nobody linked it for long (`retention.ts`). A message
 * that a saved problem uses stays, and so does the record of a quotation,
 * which has no words of the customer.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "../_generated/server";
import { chatDb, deleteMessage, NOBODY_WAITS } from "./chatRows";
import type { Chat, Message, Person } from "./policy";
import { openToken } from "./transportCrypto";
import { leaveLineGroup } from "./transportProvider";

const BATCH = 50;

/** Nobody linked it, and nobody wrote in it since then. */
export const isForgotten = (chat: Chat, cutoff: number) =>
  chat.state === "NEW" &&
  (chat.lastAt ?? chat.movedAt ?? chat._creationTime) < cutoff;

export const messages = internalMutation({
  args: {
    chatId: v.id("customerLineChats"),
    /** Only what was saved until then: a chat can be used again meanwhile. */
    before: v.number(),
    /** The chat goes too, as long as nobody wrote in it since this time. */
    unlessSince: v.optional(v.number()),
    cursor: v.optional(v.string()),
    /** A problem uses something of it, so the chat stays. */
    kept: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const { chatId, before, unlessSince, cursor } = args;
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (chat === null) return null;
    if (unlessSince !== undefined && !isForgotten(chat, unlessSince))
      return null;
    const db = chatDb(ctx, chat.orgId);
    const now = Date.now();
    const found = await db
      .byIndex<Message>("customerLineMessages", "by_orgId_chatId_at", [
        { field: "chatId", value: chatId },
      ])
      .page({ limit: BATCH, cursor });
    let kept = args.kept ?? false;
    for (const message of found.page) {
      if (message.keep) kept = true;
      else if (
        message.sourceId === undefined &&
        message._creationTime <= before
      )
        await deleteMessage(ctx, db, message, now);
    }
    if (found.isDone) {
      if (kept && unlessSince !== undefined) {
        // What the list shows of it goes as well, like the message it is of.
        const last =
          chat.last &&
          (await db.get<Message>("customerLineMessages", chat.last.messageId));
        await db.patch("customerLineChats", chatId, {
          ...NOBODY_WAITS,
          ...(last ? {} : { last: undefined }),
        });
        return null;
      }
      await ctx.scheduler.runAfter(0, internal.customerLine.forget.people, {
        chatId,
        before,
        ...(unlessSince === undefined ? {} : { unlessSince }),
      });
    } else
      await ctx.scheduler.runAfter(0, internal.customerLine.forget.messages, {
        ...args,
        cursor: found.continueCursor,
        kept,
      });
    return null;
  },
});

/** Who wrote in it, and then the chat itself when nobody linked it. */
export const people = internalMutation({
  args: {
    chatId: v.id("customerLineChats"),
    before: v.number(),
    unlessSince: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const { chatId, before, unlessSince, cursor } = args;
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (chat === null) return null;
    // Used again since: who wrote then may be who writes now.
    if (
      unlessSince === undefined
        ? chat.state !== "NOT_CUSTOMER"
        : !isForgotten(chat, unlessSince)
    )
      return null;
    const db = chatDb(ctx, chat.orgId);
    const found = await db
      .byIndex<Person>("customerLinePeople", "by_orgId_chatId_lineUserId", [
        { field: "chatId", value: chatId },
      ])
      .page({ limit: BATCH, cursor });
    for (const person of found.page)
      if (person._creationTime <= before)
        await db.delete("customerLinePeople", person._id);
    if (!found.isDone)
      await ctx.scheduler.runAfter(0, internal.customerLine.forget.people, {
        ...args,
        cursor: found.continueCursor,
      });
    else if (unlessSince !== undefined)
      await db.delete("customerLineChats", chatId);
    return null;
  },
});

const LEAVE_WAITS_MS = [60_000, 10 * 60_000];

/** The group to leave, as long as it still is not a customer's. */
export const groupToLeave = internalQuery({
  args: { chatId: v.id("customerLineChats") },
  returns: v.union(
    v.null(),
    v.object({ lineId: v.string(), tokenCiphertext: v.string() }),
  ),
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (chat?.state !== "NOT_CUSTOMER" || chat.kind !== "GROUP" || chat.away)
      return null;
    const connection = await ctx.db.get(
      "customerLineConnections",
      chat.connectionId,
    );
    return connection?.sealedSender === undefined
      ? null
      : { lineId: chat.lineId, tokenCiphertext: connection.sealedSender };
  },
});

/** LINE tells us with an event that the account left. */
export const leave = internalAction({
  args: { chatId: v.id("customerLineChats"), tries: v.number() },
  returns: v.null(),
  handler: async (ctx, { chatId, tries }): Promise<null> => {
    const group = await ctx.runQuery(
      internal.customerLine.forget.groupToLeave,
      { chatId },
    );
    if (group === null) return null;
    const token = await openToken(group.tokenCiphertext);
    const left =
      token !== null &&
      (await leaveLineGroup(token, group.lineId).catch(() => false));
    const wait = LEAVE_WAITS_MS[tries];
    if (!left && wait !== undefined)
      await ctx.scheduler.runAfter(wait, internal.customerLine.forget.leave, {
        chatId,
        tries: tries + 1,
      });
    return null;
  },
});
