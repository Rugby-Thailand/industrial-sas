import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import { CHAT_LIMITS } from "../model/customerLine/chats";
import {
  chatDb,
  dropFiles,
  firstFromCustomer,
  NOBODY_WAITS,
  waitedSince,
  waitsSince,
  withLast,
} from "./chatRows";
import { FETCH } from "./incoming";
import { askNames } from "./names";
import { provedThere } from "./messages";
import { answerTap, claimNotice } from "./notice";
import {
  LIMITS,
  type Chat,
  type ChatFields,
  type Connection,
  type Message,
  type Person,
} from "./policy";
import { isRetryKey } from "./transportInput";
import { lineEvent } from "./validators";

/**
 * What LINE tells us, after transport checked the signature. LINE may send an
 * event twice, several at once and in any order, so each one is applied by its
 * own time and ID, and in a transaction of its own inside the webhook's: one
 * that fails takes none of the others with it, and LINE sends it again.
 */

export const findConnection = internalQuery({
  args: { webhookKey: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("customerLineConnections"),
      botUserId: v.string(),
      secretCiphertext: v.string(),
      tokenCiphertext: v.optional(v.string()),
      state: v.union(v.literal("setup"), v.literal("active")),
      revision: v.number(),
    }),
  ),
  handler: async (ctx, { webhookKey }) => {
    if (!isRetryKey(webhookKey)) return null;
    const route = await ctx.db
      .query("customerLineRoutes")
      .withIndex("by_webhookKey", (q) => q.eq("webhookKey", webhookKey))
      .unique();
    if (route === null) return null;
    const [connection, organization] = await Promise.all([
      ctx.db.get("customerLineConnections", route.connectionId),
      ctx.db.get("organizations", route.ownerOrganizationId),
    ]);
    if (
      connection === null ||
      organization?.status !== "ACTIVE" ||
      connection.orgId !== route.ownerOrganizationId ||
      connection.webhookKey !== webhookKey ||
      connection.botUserId !== route.botUserId ||
      connection.state === "disconnected" ||
      connection.sealedVerifier === undefined
    )
      return null;
    return {
      _id: connection._id,
      botUserId: connection.botUserId,
      secretCiphertext: connection.sealedVerifier,
      ...(connection.sealedSender === undefined
        ? {}
        : { tokenCiphertext: connection.sealedSender }),
      state: connection.state,
      revision: connection.revision,
    };
  },
});

type LineEvent = typeof lineEvent.type;
interface Arrived {
  readonly ctx: MutationCtx;
  readonly db: TenantDocumentAccess;
  readonly connection: Connection;
  readonly e: LineEvent;
  readonly now: number;
}

const chatWith = ({ db, connection, e }: Arrived) =>
  db
    .byIndex<Chat>("customerLineChats", "by_orgId_connectionId_lineId", [
      { field: "connectionId", value: connection._id },
      { field: "lineId", value: e.lineId },
    ])
    .unique();

async function openChat(
  { db, connection, e }: Arrived,
  fields: ChatFields = {},
): Promise<Chat> {
  const chatId = await db.insert("customerLineChats", {
    connectionId: connection._id,
    lineId: e.lineId,
    kind: e.kind,
    state: "NEW" as const,
    away: false,
    version: 1,
    ...fields,
  });
  return await db.getX<Chat>("customerLineChats", chatId);
}

/**
 * The account joined or left the group, or the person added or blocked it. A
 * chat that is left before we knew it is kept too, in no list: its time is
 * what stops a join that LINE sends late.
 */
async function onMoved(arrived: Arrived): Promise<Chat | null> {
  const { db, e } = arrived;
  const here = e.type === "join" || e.type === "follow";
  const moved = {
    away: !here,
    ...(e.kind === "PERSON" ? { friend: here } : {}),
    movedAt: e.timestamp,
  };
  const chat = await chatWith(arrived);
  // A group is listed once the account is in it. A person is once they write:
  // we keep no list of friends.
  const listed = e.type === "join" ? { lastAt: e.timestamp } : {};
  if (chat === null) return await openChat(arrived, { ...moved, ...listed });
  if (e.timestamp < (chat.movedAt ?? 0)) return null;
  await db.patch("customerLineChats", chat._id, {
    ...moved,
    ...(chat.state === "NOT_CUSTOMER" || chat.lastAt !== undefined
      ? {}
      : listed),
  });
  return { ...chat, ...moved };
}

const messageWith = ({ db, connection, e }: Arrived) =>
  db
    .byIndex<Message>(
      "customerLineMessages",
      "by_orgId_connectionId_lineMessageId",
      [
        { field: "connectionId", value: connection._id },
        { field: "lineMessageId", value: e.messageId! },
      ],
    )
    .unique();

/** Whether the customer deleted it before it came here. */
const wasUnsent = async ({ db, connection, e }: Arrived) =>
  (await db
    .byIndex("customerLineEvents", "by_orgId_connectionId_unsentMessageId", [
      { field: "connectionId", value: connection._id },
      { field: "unsentMessageId", value: e.messageId! },
    ])
    .first()) !== null;

async function personOf(
  { db, e }: Arrived,
  chat: Chat,
): Promise<Person | null> {
  if (e.senderId === undefined) return null;
  const known = await db
    .byIndex<Person>("customerLinePeople", "by_orgId_chatId_lineUserId", [
      { field: "chatId", value: chat._id },
      { field: "lineUserId", value: e.senderId },
    ])
    .unique();
  if (known !== null) return known;
  const personId = await db.insert("customerLinePeople", {
    chatId: chat._id,
    lineUserId: e.senderId,
  });
  return await db.getX<Person>("customerLinePeople", personId);
}

/** The file of a message, which is fetched after the webhook has answered. */
function fileOf({ file }: NonNullable<LineEvent["message"]>) {
  if (file === undefined) return undefined;
  const { name, size, atLine } = file;
  return [
    {
      state: !atLine
        ? ("GONE" as const)
        : (size ?? 0) > CHAT_LIMITS.incomingBytes
          ? ("TOO_LARGE" as const)
          : ("LOADING" as const),
      ...(name === undefined ? {} : { name }),
      ...(size === undefined ? {} : { size }),
    },
  ];
}

/** Every message is kept, whoever wrote it and whether the chat is linked. */
async function onMessage(arrived: Arrived): Promise<Chat | null> {
  const { ctx, db, connection, e, now } = arrived;
  if (e.messageId === undefined || e.message === undefined) return null;
  const chat = (await chatWith(arrived)) ?? (await openChat(arrived));
  if (chat.state === "NOT_CUSTOMER") return null;
  // Ours never have a later time than the clock here, so an answer that is
  // made after a message also stands after it.
  const at = Math.min(e.timestamp, now);
  const earlier = await messageWith(arrived);
  if (earlier !== null) {
    // Its edit came first and had only its own time.
    if (earlier.editedAt !== undefined && at < earlier.at) {
      await db.patch("customerLineMessages", earlier._id, { at });
      await db.patch("customerLineChats", chat._id, {
        ...(chat.waitingSince === earlier.at ? { waitingSince: at } : {}),
        ...(chat.putOffSince === earlier.at ? { putOffSince: at } : {}),
        ...(chat.last?.messageId === earlier._id
          ? { last: { ...chat.last, at } }
          : {}),
      });
    }
    return null;
  }
  const unsent = await wasUnsent(arrived);
  const person = await personOf(arrived, chat);
  const { kind, text, place } = e.message;
  const files = fileOf(e.message);
  const messageId = (await db.insert("customerLineMessages", {
    connectionId: connection._id,
    chatId: chat._id,
    lineMessageId: e.messageId,
    at,
    from: "CUSTOMER" as const,
    kind,
    ...(person === null ? {} : { personId: person._id }),
    ...(unsent
      ? { deletedAt: now }
      : {
          ...(text === undefined ? {} : { text }),
          ...(place === undefined ? {} : { place }),
          ...(files === undefined ? {} : { files }),
          ...(e.type === "edit" ? { editedAt: e.timestamp } : {}),
        }),
  })) as Id<"customerLineMessages">;
  const message = await db.getX<Message>("customerLineMessages", messageId);
  // Somebody who writes is here, whatever we heard before.
  const isBack = chat.away && e.timestamp > (chat.movedAt ?? 0);
  const fields = {
    ...withLast(chat, message),
    ...(isBack ? { away: false, movedAt: e.timestamp } : {}),
    // Nobody can write to an account they block, and who stops is a friend.
    ...(isBack && chat.kind === "PERSON" ? { friend: true } : {}),
    ...(unsent ? {} : waitsSince(chat, at)),
  };
  await db.patch("customerLineChats", chat._id, fields);
  if (message.files?.[0]?.state === "LOADING")
    // Again on its own, in case the first run stops before it claims.
    for (const wait of [0, FETCH.leaseMs])
      await ctx.scheduler.runAfter(
        wait,
        internal.customerLine.incomingFetch.run,
        { messageId },
      );
  await askNames(ctx, db, chat, person, now);
  return await db.getX<Chat>("customerLineChats", chat._id);
}

/** The same message with other words. */
async function onEdit(arrived: Arrived): Promise<Chat | null> {
  const { db, e } = arrived;
  if (e.messageId === undefined || e.message?.kind !== "TEXT") return null;
  const message = await messageWith(arrived);
  if (message === null) return await onMessage(arrived);
  const { text } = e.message;
  if (
    message.deletedAt !== undefined ||
    text === undefined ||
    e.timestamp <= (message.editedAt ?? 0)
  )
    return null;
  const edited = { text, editedAt: e.timestamp };
  await db.patch("customerLineMessages", message._id, edited);
  const chat = await db.getX<Chat>("customerLineChats", message.chatId);
  if (chat.last?.messageId === message._id)
    await db.patch(
      "customerLineChats",
      chat._id,
      withLast(chat, { ...message, ...edited }),
    );
  return chat;
}

/**
 * The customer deleted a message: its words, its file and the line in the list
 * go, and the row stays. The event itself is kept, for a message that comes
 * after it.
 */
async function onUnsend(arrived: Arrived) {
  const { ctx, db, e, now } = arrived;
  if (e.messageId === undefined) return;
  const message = await messageWith(arrived);
  if (message === null || message.deletedAt !== undefined) return;
  await dropFiles(ctx, message.files, now);
  const gone = {
    text: undefined,
    place: undefined,
    files: undefined,
    editedAt: undefined,
    deletedAt: now,
  };
  await db.patch("customerLineMessages", message._id, gone);
  const chat = await db.getX<Chat>("customerLineChats", message.chatId);
  await db.patch("customerLineChats", chat._id, {
    ...(chat.last?.messageId === message._id
      ? withLast(chat, { ...message, ...gone })
      : {}),
    ...(await waitsWithout(db, chat, message.at)),
  });
}

/** When it was the only message that waited, nobody waits any more. */
async function waitsWithout(db: TenantDocumentAccess, chat: Chat, at: number) {
  const since = waitedSince(chat);
  if (since === undefined || at < since) return {};
  const first = await firstFromCustomer(db, chat._id, since);
  // A reminder is about more than one message, so it stays.
  if (chat.waitingSince === undefined) return { putOffSince: first };
  if (first === undefined) return chat.reminded ? {} : NOBODY_WAITS;
  return { waitingSince: first };
}

/**
 * Somebody pressed the button of a question. It counts once, and only in the
 * chat that got it, as long as that is still the customer's. Also one that does
 * not count says that the question arrived. Whatever else comes here, such as a
 * code that somebody made up, does nothing at all.
 */
async function onTap(arrived: Arrived) {
  const { ctx, db, connection, e } = arrived;
  if (e.codeHash === undefined) return;
  const chat = await chatWith(arrived);
  if (chat?.state !== "LINKED") return;
  const question = await db
    .byIndex<Message>("customerLineMessages", "by_orgId_chatId_codeHash", [
      { field: "chatId", value: chat._id },
      { field: "codeHash", value: e.codeHash },
    ])
    .unique();
  if (question === null || question.customerId !== chat.customerId) return;
  await provedThere(ctx, question);
  const { counts, text } = await ctx.runMutation(internal.stock.asking.tapped, {
    orgId: connection.orgId,
    messageId: question._id,
  });
  if (counts) {
    const person = await personOf(arrived, chat);
    await db.patch("customerLineMessages", question._id, {
      answered: {
        at: Math.min(e.timestamp, arrived.now),
        ...(person === null ? {} : { personId: person._id }),
      },
    });
    await askNames(ctx, db, chat, person, arrived.now);
  }
  await answerTap(ctx, connection, e.replyToken, text);
}

/** One event. `false`: it was here before. */
export const acceptEvent = internalMutation({
  args: { connectionId: v.id("customerLineConnections"), event: lineEvent },
  returns: v.boolean(),
  handler: async (ctx, { connectionId, event: e }): Promise<boolean> => {
    const connection = await ctx.db.get(
      "customerLineConnections",
      connectionId,
    );
    if (connection === null) return false;
    const db = chatDb(ctx, connection.orgId);
    const seen = await db
      .byIndex("customerLineEvents", "by_orgId_connectionId_eventId", [
        { field: "connectionId", value: connection._id },
        { field: "eventId", value: e.eventId },
      ])
      .unique();
    if (seen !== null) return false;
    const now = Date.now();
    await db.insert("customerLineEvents", {
      connectionId: connection._id,
      eventId: e.eventId,
      receivedAt: now,
      ...(e.type === "unsend" && e.messageId !== undefined
        ? { unsentMessageId: e.messageId }
        : {}),
    });
    const arrived = { ctx, db, connection, e, now };
    let chat: Chat | null = null;
    switch (e.type) {
      case "message":
        chat = await onMessage(arrived);
        break;
      case "edit":
        chat = await onEdit(arrived);
        break;
      case "unsend":
        await onUnsend(arrived);
        break;
      case "tap":
        await onTap(arrived);
        break;
      default:
        chat = await onMoved(arrived);
        if (chat !== null && e.type === "join")
          await askNames(ctx, db, chat, null, now);
    }
    if (chat !== null) await claimNotice(ctx, db, chat, e.replyToken, now);
    return true;
  },
});

export const acceptEvents = internalMutation({
  args: {
    connectionId: v.id("customerLineConnections"),
    revision: v.number(),
    destination: v.string(),
    /** In the order of LINE's time. */
    events: v.array(lineEvent),
  },
  returns: v.union(
    /** `failed`: how many were not applied, so LINE has to send them again. */
    v.object({ status: v.literal("ok"), failed: v.number() }),
    v.object({ status: v.literal("stale") }),
  ),
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(
      "customerLineConnections",
      args.connectionId,
    );
    if (
      connection === null ||
      connection.revision !== args.revision ||
      connection.botUserId !== args.destination ||
      connection.state === "disconnected" ||
      connection.sealedVerifier === undefined ||
      args.events.length > LIMITS.events
    )
      return { status: "stale" as const };
    // Any signed delivery, including LINE's empty verify ping, proves the route.
    if (connection.webhookVerifiedAt === undefined)
      await ctx.db.patch("customerLineConnections", connection._id, {
        webhookVerifiedAt: Date.now(),
      });
    let failed = 0;
    for (const event of args.events)
      try {
        await ctx.runMutation(internal.customerLine.events.acceptEvent, {
          connectionId: connection._id,
          event,
        });
      } catch (error) {
        failed += 1;
        // What kind of event, and never what was in it or whose it was.
        console.error(
          `A customer's LINE event was not applied: ${event.type}`,
          error instanceof Error ? error.name : "",
        );
      }
    return { status: "ok" as const, failed };
  },
});
