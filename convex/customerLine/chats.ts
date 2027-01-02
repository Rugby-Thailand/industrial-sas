/**
 * The chats with customers: who waits for an answer, whose chat it is, and
 * when to come back to it. What was said is in `chatMessages.ts`.
 */
import { v, type Infer } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { CUSTOMER_LINE_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CHAT_LIMITS, cleanName } from "../model/customerLine/chats";
import { NOBODY_WAITS, waitedSince, waitsSince } from "./chatRows";
import { holds, primaryConnection, refused } from "./connection";
import {
  CAPABILITY_GRANTS,
  LIMITS,
  sendProblem,
  type Chat,
  type Connection,
  type Message,
  type Person,
} from "./policy";
import {
  boundedCount,
  chatView,
  mutationResult,
  openChatView,
  pageOf,
  refusal,
} from "./validators";

/** A count stops here ("99+"). */
const MOST_COUNTED = 99;
/** A customer's chats, the last active first, that are looked at for a count. */
const CUSTOMER_CHATS = 20;

/** The chat and its account, only on the account the screens show. */
export async function primaryChat(
  ctx: TenantFunctionContext,
  chatId: string,
): Promise<{ chat: Chat; connection: Connection } | null> {
  const [chat, connection] = await Promise.all([
    ctx.tenantDb.get<Chat>("customerLineChats", chatId),
    primaryConnection(ctx),
  ]);
  return chat === null ||
    connection === null ||
    chat.connectionId !== connection._id
    ? null
    : { chat, connection };
}

export function once<Id extends string, Value>(
  read: (id: Id) => Promise<Value>,
) {
  const values = new Map<Id, Promise<Value>>();
  return (id: Id) => {
    const value = values.get(id) ?? read(id);
    values.set(id, value);
    return value;
  };
}

/** Each row once, however many chats name it. */
export function readersOf(ctx: TenantFunctionContext) {
  return {
    me: ctx.tenant.actor._id,
    customer: once((id) => ctx.tenantDb.get<Doc<"customers">>("customers", id)),
    /** Who wrote a message, or null when LINE did not say. */
    person: once(
      async (id) =>
        (await ctx.tenantDb.get<Person>("customerLinePeople", id))?.name ??
        null,
    ),
    member: once((id) => ctx.members.displayName(id)),
  };
}
type Rows = ReturnType<typeof readersOf>;

async function projectChat(
  chat: Chat,
  rows: Rows,
): Promise<Infer<typeof chatView>> {
  const { last } = chat;
  const [customer, by] = await Promise.all([
    chat.customerId === undefined ? null : rows.customer(chat.customerId),
    last?.personId !== undefined
      ? rows.person(last.personId)
      : last?.from === "STAFF" && last.userId !== undefined
        ? rows.member(last.userId)
        : null,
  ]);
  const known = <Key extends keyof Chat>(...keys: readonly Key[]) =>
    Object.fromEntries(
      keys.flatMap((key) =>
        chat[key] === undefined ? [] : [[key, chat[key]]],
      ),
    ) as { [K in Key]?: NonNullable<Chat[K]> };
  return {
    _id: chat._id,
    kind: chat.kind,
    state: chat.state,
    away: chat.away,
    reminded: chat.reminded === true,
    version: chat.version,
    ...(chat.state === "NOT_CUSTOMER" ? { firstAt: chat._creationTime } : {}),
    ...known(
      "name",
      "lineName",
      "friend",
      "waitingSince",
      "remindAt",
      "lastAt",
      "lastInAt",
    ),
    ...(customer === null
      ? {}
      : {
          customer: {
            customerId: customer._id,
            name: customer.name,
            archived: customer.status !== "ACTIVE",
          },
        }),
    ...(last === undefined
      ? {}
      : {
          last: {
            messageId: last.messageId,
            at: last.at,
            from: last.from,
            kind: last.kind,
            ...(last.text === undefined ? {} : { text: last.text }),
            deleted: last.deleted === true,
            by,
            mine: last.from === "STAFF" && last.userId === rows.me,
          },
        }),
  };
}

const readGate = {
  permissionCode: CUSTOMER_LINE_PERMISSION.read,
  target: { table: "customerLineChats" },
} as const;
const emptyPage = { page: [], continueCursor: null };
/** A missing time sorts before every number, and is not one. */
const has = (field: string) => ({
  field,
  lower: { value: 0, inclusive: false },
});

/**
 * `NEEDS_YOU`: who waits, the longest first. `FOLLOW_UP`: who comes back, the
 * soonest first. `ALL`: the last active first. `NOT_CUSTOMER`: the chats that
 * nothing is saved of, for the settings. With a customer: their chats.
 */
export const list = queryWithOrg({
  ...readGate,
  args: {
    view: v.union(
      v.literal("NEEDS_YOU"),
      v.literal("FOLLOW_UP"),
      v.literal("ALL"),
      v.literal("NOT_CUSTOMER"),
    ),
    /** Only with `ALL`. */
    customerId: v.optional(v.string()),
    cursor: v.optional(v.string()),
  },
  returns: pageOf(chatView),
  handler: async (ctx, { view, customerId, cursor }) => {
    if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return emptyPage;
    const connection = await primaryConnection(ctx);
    if (connection === null) return emptyPage;
    const here = { field: "connectionId", value: connection._id };
    const read = (
      index: string,
      equal: Parameters<typeof ctx.tenantDb.byIndex>[2],
      range?: Parameters<typeof ctx.tenantDb.byIndex>[3],
    ) => ctx.tenantDb.byIndex<Chat>("customerLineChats", index, equal, range);
    const chats =
      view === "NEEDS_YOU"
        ? read(
            "by_orgId_connectionId_waitingSince",
            [here],
            has("waitingSince"),
          )
        : view === "FOLLOW_UP"
          ? read("by_orgId_connectionId_remindAt", [here], has("remindAt"))
          : view === "NOT_CUSTOMER"
            ? read("by_orgId_state_lastAt", [
                { field: "state", value: "NOT_CUSTOMER" },
              ])
            : customerId === undefined
              ? read("by_orgId_connectionId_lastAt", [here], has("lastAt"))
              : read("by_orgId_connectionId_customerId_lastAt", [
                  here,
                  { field: "customerId", value: customerId },
                ]);
    const found = await chats.page({
      limit: LIMITS.page,
      cursor,
      order: view === "NEEDS_YOU" || view === "FOLLOW_UP" ? "asc" : "desc",
    });
    const rows = readersOf(ctx);
    return {
      page: await Promise.all(
        found.page
          .filter((chat) => chat.connectionId === connection._id)
          .map((chat) => projectChat(chat, rows)),
      ),
      continueCursor: found.isDone ? null : found.continueCursor,
    };
  },
});

/** How many wait and how many come back, each up to 99; or of one customer. */
export const counts = queryWithOrg({
  ...readGate,
  args: { customerId: v.optional(v.string()) },
  returns: v.object({ needsYou: boundedCount, followUp: boundedCount }),
  handler: async (ctx, { customerId }) => {
    const counted = (rows: readonly unknown[], more = false) => ({
      count: Math.min(rows.length, MOST_COUNTED),
      more: more || rows.length > MOST_COUNTED,
    });
    const none = { needsYou: counted([]), followUp: counted([]) };
    if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return none;
    const connection = await primaryConnection(ctx);
    if (connection === null) return none;
    const here = { field: "connectionId", value: connection._id };
    if (customerId !== undefined) {
      const chats = await ctx.tenantDb
        .byIndex<Chat>(
          "customerLineChats",
          "by_orgId_connectionId_customerId_lastAt",
          [here, { field: "customerId", value: customerId }],
        )
        .take(CUSTOMER_CHATS + 1, "desc");
      const read = chats.slice(0, CUSTOMER_CHATS);
      const more = chats.length > CUSTOMER_CHATS;
      return {
        needsYou: counted(
          read.filter((chat) => chat.waitingSince !== undefined),
          more,
        ),
        followUp: counted(
          read.filter((chat) => chat.remindAt !== undefined),
          more,
        ),
      };
    }
    const [waiting, later] = await Promise.all(
      (["waitingSince", "remindAt"] as const).map((field) =>
        ctx.tenantDb
          .byIndex<Chat>(
            "customerLineChats",
            `by_orgId_connectionId_${field}`,
            [here],
            has(field),
          )
          .take(MOST_COUNTED + 1),
      ),
    );
    return { needsYou: counted(waiting!), followUp: counted(later!) };
  },
});

export const get = queryWithOrg({
  ...readGate,
  args: { chatId: v.string() },
  returns: v.union(v.null(), openChatView),
  handler: async (ctx, { chatId }) => {
    if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return null;
    const found = await primaryChat(ctx, chatId);
    if (found === null) return null;
    const { chat, connection } = found;
    const rows = readersOf(ctx);
    const customer =
      chat.customerId === undefined
        ? null
        : await rows.customer(chat.customerId);
    const problem = sendProblem(chat, connection, customer);
    return {
      ...(await projectChat(chat, rows)),
      ...(problem === null ? {} : { problem }),
    };
  },
});

const ownChat = {
  table: "customerLineChats",
  id: ({ chatId }: { chatId: string }) => chatId,
} as const;
const manageGate = {
  permissionCode: CUSTOMER_LINE_PERMISSION.manageGroups,
  target: ownChat,
  returns: mutationResult,
} as const;
const versionArgs = { chatId: v.string(), expectedVersion: v.number() };

/** The chat to change, as the person who changes it saw it. */
async function chatToChange(
  ctx: TenantFunctionContext,
  { chatId, expectedVersion }: { chatId: string; expectedVersion: number },
): Promise<Chat | { code: string }> {
  if (!(await holds(ctx, CAPABILITY_GRANTS.manageGroups)))
    return refused("FORBIDDEN");
  const found = await primaryChat(ctx, chatId);
  if (found === null) return refused("CHAT_NOT_FOUND");
  return found.chat.version === expectedVersion
    ? found.chat
    : refused("VERSION_CONFLICT");
}

/** Whose chat it is. Again with another customer to change it. */
export const link = mutationWithOrg({
  ...manageGate,
  args: { ...versionArgs, customerId: v.string() },
  handler: async (ctx, { customerId, ...args }) => {
    const chat = await chatToChange(ctx, args);
    if ("code" in chat) return chat;
    if (chat.state === "NOT_CUSTOMER") return refused("CHAT_NOT_FOUND");
    const customer = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      customerId,
    );
    if (customer?.status !== "ACTIVE") return refused("CUSTOMER_UNAVAILABLE");
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      state: "LINKED",
      customerId: customer._id,
      linkedAt: Date.now(),
      linkedByUserId: ctx.tenant.actor._id,
      // LINE lets nobody keep its names of groups, and we know whose it is.
      ...(chat.kind === "GROUP" ? { lineName: undefined } : {}),
      version: chat.version + 1,
    });
    return null;
  },
});

/** What staff call it. Empty: the customer's name again. */
export const rename = mutationWithOrg({
  ...manageGate,
  args: { ...versionArgs, name: v.string() },
  handler: async (ctx, { name, ...args }) => {
    const chat = await chatToChange(ctx, args);
    if ("code" in chat) return chat;
    if (chat.state === "NOT_CUSTOMER") return refused("CHAT_NOT_FOUND");
    if (name.length > 2 * CHAT_LIMITS.name) return refused("INVALID_NAME");
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      name: cleanName(name),
      version: chat.version + 1,
    });
    return null;
  },
});

/**
 * The chat is not with a customer. Its messages and files are deleted, the
 * account leaves the group, and nothing of it is saved any more. Only LINE's
 * ID stays, as that is how the next message is known.
 */
export const notCustomer = mutationWithOrg({
  ...manageGate,
  args: versionArgs,
  handler: async (ctx, args) => {
    const chat = await chatToChange(ctx, args);
    if ("code" in chat) return chat;
    if (chat.state === "NOT_CUSTOMER") return null;
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      state: "NOT_CUSTOMER",
      customerId: undefined,
      linkedAt: undefined,
      linkedByUserId: undefined,
      lineName: undefined,
      nameAt: undefined,
      name: undefined,
      ...NOBODY_WAITS,
      remindAt: undefined,
      lastAt: undefined,
      lastInAt: undefined,
      last: undefined,
      noticeUntil: undefined,
      version: chat.version + 1,
    });
    await ctx.scheduler!.runAfter(0, internal.customerLine.forget.messages, {
      chatId: chat._id,
      // The time of a row has parts of a millisecond, and the clock has none.
      before: Date.now() + 1,
    });
    if (chat.kind === "GROUP")
      await ctx.scheduler!.runAfter(0, internal.customerLine.forget.leave, {
        chatId: chat._id,
        tries: 0,
      });
    return null;
  },
});

/** It is one after all. What comes from now on is saved. */
export const useAgain = mutationWithOrg({
  ...manageGate,
  args: versionArgs,
  handler: async (ctx, args) => {
    const chat = await chatToChange(ctx, args);
    if ("code" in chat) return chat;
    if (chat.state !== "NOT_CUSTOMER") return null;
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      state: "NEW",
      lastAt: Date.now(),
      version: chat.version + 1,
    });
    return null;
  },
});

const sendGate = {
  permissionCode: CUSTOMER_LINE_PERMISSION.send,
  target: ownChat,
} as const;

/** The chat of somebody who may answer it. */
export async function chatToAnswer(
  ctx: TenantFunctionContext,
  chatId: string,
): Promise<{ chat: Chat; connection: Connection } | { code: string }> {
  if (!(await holds(ctx, CAPABILITY_GRANTS.send))) return refused("FORBIDDEN");
  const found = await primaryChat(ctx, chatId);
  return found === null || found.chat.state === "NOT_CUSTOMER"
    ? refused("CHAT_NOT_FOUND")
    : found;
}

const LOOK_BACK = 50;
/**
 * What came after the last message on somebody's screen, the newest first.
 * Without one the screen showed none at all. One that was deleted since was
 * older than anything that counts here.
 */
export async function messagesAfter(
  ctx: TenantFunctionContext,
  chat: Chat,
  seen: string | undefined,
): Promise<readonly Message[]> {
  const last =
    seen === undefined
      ? null
      : await ctx.tenantDb.get<Message>("customerLineMessages", seen);
  const from = last?.chatId === chat._id ? last : null;
  if (from === null && seen !== undefined) return [];
  const rows = await ctx.tenantDb
    .byIndex<Message>(
      "customerLineMessages",
      "by_orgId_chatId_at",
      [{ field: "chatId", value: chat._id }],
      from === null
        ? undefined
        : { field: "at", lower: { value: from.at, inclusive: true } },
    )
    .take(LOOK_BACK, "desc");
  return from === null
    ? rows
    : rows.filter(
        ({ at, _creationTime }) =>
          at > from.at || _creationTime > from._creationTime,
      );
}

/** The first message of the customer that was not on the screen yet. */
export const firstUnseen = (after: readonly Message[]) =>
  after
    .filter(
      ({ from, deletedAt }) => from === "CUSTOMER" && deletedAt === undefined,
    )
    .at(-1)?.at;

/**
 * It needs no answer, so it goes off the list. Answers since when it waited,
 * to send back as `undo`. A message that was not on the screen still waits.
 */
export const noAnswer = mutationWithOrg({
  ...sendGate,
  args: {
    chatId: v.string(),
    /** The last message on the screen, or in the list; without when empty. */
    seen: v.optional(v.id("customerLineMessages")),
    undo: v.optional(v.number()),
  },
  returns: v.union(
    v.object({ waitedSince: v.union(v.number(), v.null()) }),
    refusal,
  ),
  handler: async (ctx, { chatId, seen, undo }) => {
    const found = await chatToAnswer(ctx, chatId);
    if ("code" in found) return found;
    const { chat } = found;
    const before = waitedSince(chat) ?? null;
    if (undo !== undefined) {
      if (!Number.isFinite(undo) || undo <= 0 || undo > Date.now())
        return refused("INVALID_TIME");
      if (before === null)
        await ctx.tenantDb.patch(
          "customerLineChats",
          chat._id,
          waitsSince(chat, undo),
        );
      return { waitedSince: before };
    }
    if (before !== null)
      await ctx.tenantDb.patch("customerLineChats", chat._id, {
        ...NOBODY_WAITS,
        remindAt: undefined,
        waitingSince: firstUnseen(await messagesAfter(ctx, chat, seen)),
      });
    return { waitedSince: before };
  },
});

/** Whether the time can be used; it is checked again when it comes. */
export const isReminder = (at: number, now: number) =>
  Number.isSafeInteger(at) &&
  at > now &&
  at <= now + CHAT_LIMITS.remindWithinMs;

/** Wakes the chat up then, if the time is still the same one. */
export const scheduleReminder = (
  ctx: TenantFunctionContext,
  chatId: Id<"customerLineChats">,
  remindAt: number,
) =>
  ctx.scheduler!.runAt(remindAt, internal.customerLine.chats.comeBack, {
    chatId,
    remindAt,
  });

/**
 * Put it off until then, move the time, or clear it (null). Until then it does
 * not wait; once cleared it waits as before.
 */
export const remind = mutationWithOrg({
  ...sendGate,
  args: { chatId: v.string(), remindAt: v.union(v.number(), v.null()) },
  returns: mutationResult,
  handler: async (ctx, { chatId, remindAt }) => {
    const found = await chatToAnswer(ctx, chatId);
    if ("code" in found) return found;
    const { chat } = found;
    if (remindAt === null) {
      await ctx.tenantDb.patch("customerLineChats", chat._id, {
        remindAt: undefined,
        putOffSince: undefined,
        waitingSince: waitedSince(chat),
      });
      return null;
    }
    if (!isReminder(remindAt, Date.now())) return refused("INVALID_TIME");
    await ctx.tenantDb.patch("customerLineChats", chat._id, {
      ...NOBODY_WAITS,
      remindAt,
      putOffSince: waitedSince(chat),
    });
    await scheduleReminder(ctx, chat._id, remindAt);
    return null;
  },
});

/** The time of a reminder has come. An older time than the chat's is over. */
export const comeBack = internalMutation({
  args: { chatId: v.id("customerLineChats"), remindAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { chatId, remindAt }) => {
    const chat = await ctx.db.get("customerLineChats", chatId);
    if (chat?.remindAt !== remindAt || chat.state === "NOT_CUSTOMER")
      return null;
    await ctx.db.patch("customerLineChats", chatId, {
      remindAt: undefined,
      putOffSince: undefined,
      waitingSince: waitedSince(chat) ?? remindAt,
      reminded: true,
    });
    return null;
  },
});
