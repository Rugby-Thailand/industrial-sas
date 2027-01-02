/**
 * Names from LINE. An event only has IDs, so a name is asked for once, and
 * again after a week when that person writes. LINE's name of a group is not
 * kept once staff said whose the group is.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { Chat, Person } from "./policy";
import { openToken } from "./transportCrypto";
import { getLineChatName, getLinePersonName } from "./transportProvider";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const isOld = ({ nameAt }: Pick<Person, "nameAt">, now: number) =>
  nameAt === undefined || nameAt < now - WEEK;

const wantsGroupName = (chat: Chat) =>
  chat.kind === "GROUP" && chat.state === "NEW";

/** Writes down that LINE is asked, so that the next message does not ask too. */
export async function askNames(
  ctx: MutationCtx,
  db: TenantDocumentAccess,
  chat: Chat,
  person: Person | null,
  now: number,
) {
  const ask = (personId?: Person["_id"]) =>
    ctx.scheduler.runAfter(0, internal.customerLine.names.lookup, {
      chatId: chat._id,
      ...(personId === undefined ? {} : { personId }),
    });
  if (wantsGroupName(chat) && isOld(chat, now)) {
    await db.patch("customerLineChats", chat._id, { nameAt: now });
    await ask();
  }
  if (person !== null && isOld(person, now)) {
    await db.patch("customerLinePeople", person._id, { nameAt: now });
    await ask(person._id);
  }
}

const target = {
  chatId: v.id("customerLineChats"),
  /** Missing: the name of the group. */
  personId: v.optional(v.id("customerLinePeople")),
};

export const read = internalQuery({
  args: target,
  returns: v.union(
    v.null(),
    v.object({
      tokenCiphertext: v.string(),
      lineId: v.string(),
      lineUserId: v.optional(v.string()),
      kind: v.union(v.literal("GROUP"), v.literal("PERSON")),
    }),
  ),
  handler: async (ctx, { chatId, personId }) => {
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (chat === null || chat.state === "NOT_CUSTOMER") return null;
    const [connection, person] = await Promise.all([
      ctx.db.get("customerLineConnections", chat.connectionId),
      personId === undefined
        ? null
        : ctx.db.get("customerLinePeople", personId),
    ]);
    if (
      connection?.sealedSender === undefined ||
      (personId === undefined
        ? !wantsGroupName(chat)
        : person?.chatId !== chatId)
    )
      return null;
    return {
      tokenCiphertext: connection.sealedSender,
      lineId: chat.lineId,
      kind: chat.kind,
      ...(person === null ? {} : { lineUserId: person.lineUserId }),
    };
  },
});

export const save = internalMutation({
  /** `name` null: LINE has none. Missing: LINE did not answer, ask again. */
  args: { ...target, name: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { chatId, personId, name }) => {
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (chat === null || chat.state === "NOT_CUSTOMER") return null;
    const again = name === undefined ? { nameAt: undefined } : {};
    if (personId === undefined) {
      if (wantsGroupName(chat))
        await ctx.db.patch("customerLineChats", chatId, {
          ...again,
          ...(name ? { lineName: name } : {}),
        });
      return null;
    }
    const person = await ctx.db.get("customerLinePeople", personId);
    if (person?.chatId !== chatId) return null;
    await ctx.db.patch("customerLinePeople", personId, {
      ...again,
      ...(name ? { name } : {}),
    });
    if (name && chat.kind === "PERSON")
      await ctx.db.patch("customerLineChats", chatId, { lineName: name });
    return null;
  },
});

export const lookup = internalAction({
  args: target,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const asked = await ctx.runQuery(internal.customerLine.names.read, args);
    if (asked === null) return null;
    const { lineId, lineUserId, kind } = asked;
    const token = await openToken(asked.tokenCiphertext);
    const name =
      token === null
        ? undefined
        : await (
            lineUserId === undefined
              ? getLineChatName(token, lineId)
              : getLinePersonName(
                  token,
                  lineUserId,
                  kind === "GROUP" ? lineId : undefined,
                )
          ).catch(() => undefined);
    await ctx.runMutation(internal.customerLine.names.save, {
      ...args,
      ...(name === undefined ? {} : { name }),
    });
    return null;
  },
});
